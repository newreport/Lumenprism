/**
 * 跨设备同步服务（WebDAV，v7）。
 *
 * 数据模型见 docs/SCHEMA.md §5：
 *   本机状态（SQLite）→ 导出 → 与云端合并（后写者胜 + 墓碑）→ 落本地 → 回写云端
 *
 * 设计取舍：
 * - **不整库上传**：只传用户产生的阅读状态（进度 / 收藏 / 改判 / 标签 / 书签 /
 *   会话 / 阅读偏好）。书目清单来自各设备自己的扫描，文件本身不经这里搬运。
 * - **云端只有一个文件**：`<同步目录>/lumenprism-sync.json.gz`。多设备靠
 *   `If-Match` 条件写避免互相覆盖；412 时重新下载合并后再试一次。
 * - **失败不阻断启动**：自动同步是后台任务，任何错误只写日志与状态，不弹窗。
 */

import { hostname, platform } from 'node:os'
import { promisify } from 'node:util'
import { gzip, gunzip } from 'node:zlib'
const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
/**
 * 同步包上限。
 *
 * 同步包只含阅读状态，正常几百 KB；给到 64MB 是为了不误伤超长书签/笔记，
 * 同时挡住「云端文件被换成几个 GB」把主进程内存打爆。
 */
const MAX_SYNC_BYTES = 64 * 1024 * 1024
import {
  SYNC_FORMAT,
  SYNC_VERSION,
  mergeSyncPayloads,
  parseSyncPayload
} from '@reader/core'
import type { SyncMergeStats, SyncPayload } from '@reader/core'
import type { SyncCounts, SyncRunResult, SyncStatus } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { SettingsStore } from '../store/settingsStore'
import type { CredentialStore } from '../store/credentialStore'
import { WebdavClient } from './webdavClient'

const CREDENTIAL_KEY = 'sync:webdav'
const REMOTE_FILE = 'lumenprism-sync.json.gz'
const AUTO_TICK_MS = 60_000
const SYNC_SCHEMA_VERSION = 7

export interface SyncServiceOptions {
  store: LibraryStore
  settings: SettingsStore
  credentials: CredentialStore
  appVersion: string
}

export const SYNC_CREDENTIAL_ID = CREDENTIAL_KEY

export class SyncService {
  private readonly store: LibraryStore
  private readonly settings: SettingsStore
  private readonly credentials: CredentialStore
  private readonly appVersion: string
  private running = false
  private timer: NodeJS.Timeout | null = null
  private startTimer: NodeJS.Timeout | null = null
  private lastAttemptAt = 0

  constructor(options: SyncServiceOptions) {
    this.store = options.store
    this.settings = options.settings
    this.credentials = options.credentials
    this.appVersion = options.appVersion
  }

  private deviceName(): string {
    const configured = this.settings.get().syncDeviceName.trim()
    return configured.length > 0 ? configured : hostname() || 'Lumenprism'
  }

  private password(): string {
    return this.credentials.get(CREDENTIAL_KEY)?.password ?? ''
  }

  private configOf(): { url: string; dir: string; user: string; password: string } {
    const settings = this.settings.get()
    return {
      url: settings.syncUrl.trim(),
      dir: settings.syncDir.trim(),
      user: settings.syncUser.trim(),
      password: this.password()
    }
  }

  private clientOf(): WebdavClient {
    const config = this.configOf()
    if (config.url.length === 0) throw new Error('还没有填写 WebDAV 地址')
    if (config.user.length === 0) throw new Error('还没有填写 WebDAV 用户名')
    if (config.password.length === 0) throw new Error('还没有填写 WebDAV 密码')
    return new WebdavClient({
      baseUrl: config.url,
      dir: config.dir,
      username: config.user,
      password: config.password
    })
  }

  /** 给快照上传复用同一套地址 / 凭据校验，避免第二份 WebDAV 配置。 */
  createWebdavClient(): WebdavClient {
    return this.clientOf()
  }

  private counts(): SyncCounts {
    // 数数不要再把五个集全导出一遍（见 countSyncRows 注释）
    return {
      ...this.store.countSyncRows(),
      settings: this.settings.syncSettingEntries().length
    }
  }

  status(): SyncStatus {
    const settings = this.settings.get()
    const state = this.store.readSyncState()
    const config = this.configOf()
    return {
      configured: config.url.length > 0 && config.user.length > 0 && config.password.length > 0,
      hasCredential: config.password.length > 0,
      enabled: settings.syncEnabled,
      running: this.running,
      deviceId: this.store.getDeviceId(),
      deviceName: this.deviceName(),
      remoteUrl:
        config.url.length === 0
          ? ''
          : `${config.url.replace(/\/+$/, '')}${config.dir.length > 0 ? `/${config.dir}` : ''}`,
      lastSyncAt: numeric(state['sync_last_at']),
      lastError: state['sync_last_error'] ?? null,
      lastMessage: state['sync_last_message'] ?? null,
      local: this.counts()
    }
  }

  /** 本机载荷（导出）。 */
  private localPayload(): SyncPayload {
    const deviceId = this.store.getDeviceId()
    return {
      format: SYNC_FORMAT,
      version: SYNC_VERSION,
      schema: SYNC_SCHEMA_VERSION,
      generatedAt: Date.now(),
      device: {
        id: deviceId,
        name: this.deviceName(),
        platform: platform()
      },
      books: this.store.exportBookStates(deviceId),
      progress: this.store.exportProgress(deviceId),
      bookmarks: this.store.exportBookmarks(),
      annotations: this.store.exportAnnotations(),
      tombstones: this.store.listSyncTombstones(),
      sessions: this.store.listReadingSessions(0).map((row) => ({
        id: row.id,
        key: row.bookSyncKey,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        seconds: row.seconds,
        pagesRead: row.pagesRead,
        deviceId: row.deviceId
      })),
      settings: this.settings.syncSettingEntries()
    }
  }

  private async download(
    client: WebdavClient
  ): Promise<{ payload: SyncPayload | null; etag: string | null }> {
    const file = await client.getBytes(REMOTE_FILE, MAX_SYNC_BYTES)
    if (file === null) return { payload: null, etag: null }
    let text: string
    try {
      const raw = await gunzipAsync(Buffer.from(file.bytes), { maxOutputLength: MAX_SYNC_BYTES })
      text = raw.toString('utf8')
    } catch {
      throw new Error(
        '云端同步包无法解压（不是有效的 gzip）。可能是旧版本写坏了文件，删除 WebDAV 同步目录里的 lumenprism-sync.json.gz 后重试'
      )
    }
    return { payload: parseSyncPayload(JSON.parse(text) as unknown), etag: file.etag }
  }

  /** 序列化 + 异步压缩；JSON 先过一遍体积上限，避免把主线程压死。 */
  private async encodePayload(payload: SyncPayload): Promise<Uint8Array> {
    const json = Buffer.from(JSON.stringify(payload), 'utf8')
    if (json.byteLength > MAX_SYNC_BYTES) {
      throw new Error(
        `同步数据过大（${(json.byteLength / 1024 / 1024).toFixed(1)} MB，上限 ${MAX_SYNC_BYTES / 1024 / 1024} MB）`
      )
    }
    return new Uint8Array(await gzipAsync(json))
  }

  /** 立即同步。并发调用会被拒绝（不排队，避免两次写入交错）。 */
  async run(): Promise<SyncRunResult> {
    if (this.running) throw new Error('同步正在进行中，请稍候')
    this.running = true
    this.lastAttemptAt = Date.now()
    try {
      const client = this.clientOf()
      await client.ensureDir()

      const local = this.localPayload()
      const first = await this.download(client)
      let merged =
        first.payload === null
          ? { payload: local, stats: emptyStats(), remoteChanged: true }
          : mergeSyncPayloads(local, first.payload)

      const applied = this.store.applySyncPayload(merged.payload)
      const settingsApplied = this.settings.applySyncSettingEntries(merged.payload.settings)

      let uploaded = false
      if (
        first.payload === null ||
        merged.remoteChanged ||
        settingsApplied > 0 ||
        applied.booksChanged > 0
      ) {
        const body = await this.encodePayload(merged.payload)
        try {
          await client.putBytes(REMOTE_FILE, body, first.etag)
          uploaded = true
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes('412')) throw error
          // 两台设备同时上传：重新拉一遍合并后再写一次
          const second = await this.download(client)
          merged =
            second.payload === null ? merged : mergeSyncPayloads(merged.payload, second.payload)
          this.store.applySyncPayload(merged.payload)
          this.settings.applySyncSettingEntries(merged.payload.settings)
          await client.putBytes(REMOTE_FILE, await this.encodePayload(merged.payload), second.etag)
          uploaded = true
        }
      }

      const at = Date.now()
      this.store.writeSyncState('sync_last_at', String(at))
      this.store.writeSyncState('sync_last_error', '')
      const message = summarize(
        merged.stats,
        applied.booksChanged,
        applied.progressChanged,
        applied.bookmarksChanged,
        applied.annotationsChanged
      )
      this.store.writeSyncState('sync_last_message', message)
      console.info(`[sync] ${message}${uploaded ? '（已回写云端）' : '（云端无变化）'}`)
      return {
        ok: true,
        uploaded,
        at,
        stats: merged.stats,
        local: this.counts(),
        message
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.store.writeSyncState('sync_last_error', message)
      console.warn('[sync] 同步失败：', message)
      throw error
    } finally {
      this.running = false
    }
  }

  /** 只测连通与写权限，不碰书库。 */
  async test(): Promise<{ ok: boolean; message: string; elapsedMs: number }> {
    const started = Date.now()
    const client = this.clientOf()
    await client.test()
    return {
      ok: true,
      message: '连接成功，目录可写',
      elapsedMs: Date.now() - started
    }
  }

  savePassword(password: string): SyncStatus {
    if (password.length === 0) {
      this.credentials.remove(CREDENTIAL_KEY)
      return this.status()
    }
    this.credentials.set(CREDENTIAL_KEY, {
      username: this.settings.get().syncUser.trim(),
      password
    })
    return this.status()
  }

  clearPassword(): SyncStatus {
    this.credentials.remove(CREDENTIAL_KEY)
    return this.status()
  }

  /**
   * 自动同步调度。
   *
   * 用「每分钟检查一次」而不是固定 setInterval(ms)：用户在设置页改间隔 / 关开关后
   * 不需要重启，也不需要在设置写入路径上反向依赖同步服务。
   */
  startAuto(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => {
      void this.tick()
    }, AUTO_TICK_MS)
    this.timer.unref?.()
    this.startTimer = setTimeout(() => {
      const settings = this.settings.get()
      if (settings.syncEnabled && settings.syncOnStart) void this.tick(true)
    }, 8_000)
    this.startTimer.unref?.()
  }

  private async tick(force = false): Promise<void> {
    if (this.running) return
    const settings = this.settings.get()
    if (!settings.syncEnabled) return
    const intervalMs = Math.max(0, settings.syncIntervalMinutes) * 60_000
    if (!force) {
      if (intervalMs <= 0) return
      if (this.lastAttemptAt !== 0 && Date.now() - this.lastAttemptAt < intervalMs) return
    }
    // 只判「配置齐不齐」，不要为此调用 status()（那会顺带数一遍全库）
    if (
      settings.syncUrl.trim().length === 0 ||
      settings.syncUser.trim().length === 0 ||
      this.password().length === 0
    ) {
      return
    }
    try {
      await this.run()
    } catch {
      // run() 已经记了错误状态；自动同步不打扰用户
    }
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer)
    if (this.startTimer !== null) clearTimeout(this.startTimer)
    this.timer = null
    this.startTimer = null
  }
}

function numeric(value: string | undefined): number | null {
  if (value === undefined || value.length === 0) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function emptyStats(): SyncMergeStats {
  return {
    booksFromRemote: 0,
    booksKeptLocal: 0,
    progressFromRemote: 0,
    progressKeptLocal: 0,
    bookmarksFromRemote: 0,
    bookmarksRemovedByTombstone: 0,
    annotationsFromRemote: 0,
    annotationsRemovedByTombstone: 0,
    sessionsFromRemote: 0,
    settingsFromRemote: 0,
    tombstonesFromRemote: 0,
    conflicts: 0
  }
}

function summarize(
  stats: SyncMergeStats,
  booksApplied: number,
  progressApplied: number,
  bookmarksApplied: number,
  annotationsApplied: number
): string {
  const parts: string[] = []
  if (booksApplied > 0) parts.push(`书目信息 ${booksApplied} 本`)
  if (progressApplied > 0) parts.push(`进度 ${progressApplied} 本`)
  if (bookmarksApplied > 0) parts.push(`书签 ${bookmarksApplied} 处`)
  if (annotationsApplied > 0) parts.push(`标注 ${annotationsApplied} 条`)
  if (stats.sessionsFromRemote > 0) parts.push(`阅读记录 ${stats.sessionsFromRemote} 条`)
  if (stats.settingsFromRemote > 0) parts.push(`偏好 ${stats.settingsFromRemote} 项`)
  if (parts.length === 0) return '已是最新，没有需要合并的内容'
  return `已合并：${parts.join('、')}`
}
