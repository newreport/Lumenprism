/**
 * IPC 域：数据位置与迁移、系统目录打开。
 */

import { app, BrowserWindow, dialog, shell } from 'electron'
import { promises as fsp, readFileSync } from 'node:fs'
import * as path from 'node:path'
import type {
  BackupCreateResult,
  BackupListItem,
  DataLocationInfo,
  MigrationProgress,
  MigrationResult,
  RestoreStageResult,
  UpdateCheckResult,
  WebdavDownloadResult,
  WebdavSnapshotItem,
  WebdavSnapshotResult
} from '../../shared/ipc'
import { IPC } from '../../shared/ipc'
import type { IpcMainInvokeEvent } from 'electron'
import { writeRootPointer } from '../store/dataRoot'
import { DATABASE_FILE } from '../store/sqliteStore'
import { migrateDataRoot } from '../store/migrateStore'
import { BackupService } from '../backup/backupService'
import { SnapshotService } from '../backup/snapshotService'
import { messageOf, requireString, type IpcContext, type IpcHandle } from './shared'
import { t } from '../../shared/i18n'

/** 统计数据根占用时的最大递归深度（covers 在第二层，够用） */
const SIZE_SCAN_MAX_DEPTH = 3

/**
 * 更新检查的目标仓库。
 *
 * 用户口径：「目前是私有仓库也按公有的做」—— 不做 token 认证，直接打 GitHub 的
 * 公开 Releases 接口；仓库若仍是私有的，接口会 404，界面据此说明「查不到」，
 * 而不是假装已是最新。
 */
const UPDATE_REPO = 'newreport/Lumenprism'
const RELEASES_URL = `https://github.com/${UPDATE_REPO}/releases`
const LATEST_RELEASE_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`

/**
 * 产品版本号。
 *
 * `app.getVersion()` 只在「打包后的 exe」与「electron .」下读到本应用的
 * package.json；用 `electron tools/xxx.cjs` 跑 QA 时 app path 落在 tools 目录，
 * 它会回落成 **Electron 自己的版本**（39.x），拿这个去比 GitHub tag 会永远
 * 「已是最新」。所以先读入口旁边/上层的 package.json，读不到才退回 app API。
 */
function productVersion(): string {
  const candidates = [
    path.join(app.getAppPath(), 'package.json'),
    path.join(__dirname, '..', '..', 'package.json')
  ]
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version.trim() !== '') {
        return parsed.version.trim()
      }
    } catch {
      // 文件不存在 / 不是 JSON：换下一个候选
    }
  }
  return app.getVersion()
}

/** `v1.2.3` / `1.2.3-beta.1` → 可比较的段数组；非法版本返回 null。 */
function versionParts(raw: string): number[] | null {
  const cleaned = raw.trim().replace(/^v/i, '')
  if (cleaned === '') return null
  const main = cleaned.split('-')[0] ?? ''
  const parts = main.split('.')
  if (parts.length === 0 || parts.some((part) => part !== '' && !/^\d+$/.test(part))) return null
  return parts.map((part) => (part === '' ? 0 : Number(part)))
}

/** `a` 比 `b` 新返回正数；同版本 0；预发布版本比同号正式版旧。 */
function compareVersions(a: string, b: string): number {
  const left = versionParts(a)
  const right = versionParts(b)
  if (left === null || right === null) return 0
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff
  }
  const leftPre = a.includes('-')
  const rightPre = b.includes('-')
  if (leftPre !== rightPre) return leftPre ? -1 : 1
  return 0
}

/**
 * 查 GitHub 最近一个正式 Release。
 *
 * 只用公开接口：私有仓库会 404 → `reason: 'private'`；
 * 限流 / 网关错误 → `reason: 'http'`；断网 / 超时 → `reason: 'network'`。
 */
async function checkGithubRelease(): Promise<UpdateCheckResult> {
  const currentVersion = productVersion()
  const checkedAt = new Date().toISOString()
  const base = { currentVersion, releasesUrl: RELEASES_URL, checkedAt }
  try {
    const response = await fetch(LATEST_RELEASE_API, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': `Lumenprism/${currentVersion}`
      },
      signal: AbortSignal.timeout(10_000)
    })
    if (response.status === 404) {
      return { ...base, status: 'unavailable', reason: 'private', message: '404' }
    }
    if (!response.ok) {
      return { ...base, status: 'unavailable', reason: 'http', message: `HTTP ${String(response.status)}` }
    }
    const payload = (await response.json()) as {
      tag_name?: string
      name?: string
      body?: string
      published_at?: string
      html_url?: string
      draft?: boolean
      prerelease?: boolean
    }
    if (payload.draft === true || payload.prerelease === true) {
      return { ...base, status: 'unavailable', reason: 'private', message: 'draft/prerelease' }
    }
    const tagName = (payload.tag_name ?? payload.name ?? '').trim()
    const latestVersion = tagName.replace(/^v/i, '')
    if (latestVersion === '') {
      return { ...base, status: 'unavailable', reason: 'http', message: 'empty tag' }
    }
    return {
      ...base,
      status: compareVersions(latestVersion, currentVersion) > 0 ? 'outdated' : 'up-to-date',
      latestVersion,
      tagName,
      publishedAt: payload.published_at,
      notes: (payload.body ?? '').slice(0, 2000),
      releasesUrl: payload.html_url ?? RELEASES_URL
    }
  } catch (error) {
    return { ...base, status: 'unavailable', reason: 'network', message: messageOf(error) }
  }
}

/** 数据根占用：限深递归，跳过符号链接（防环）。 */
async function directorySize(dir: string, depth: number): Promise<number> {
  if (depth > SIZE_SCAN_MAX_DEPTH) return 0
  let dirents
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink()) continue
    const full = path.join(dir, dirent.name)
    if (dirent.isDirectory()) {
      total += await directorySize(full, depth + 1)
      continue
    }
    if (!dirent.isFile()) continue
    try {
      total += (await fsp.stat(full)).size
    } catch {
      // 统计失败不影响设置页展示
    }
  }
  return total
}

export function registerDataHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { store, covers, dataRoot } = context
  const { handle, handleWithEvent } = ipc

  const backup = new BackupService({
    dataDir: dataRoot.dataDir,
    coversDir: context.cacheRoot.coversDir,
    appVersion: productVersion(),
    getDeviceId: () => store.getDeviceId(),
    getSchemaVersion: () => store.schemaVersion,
    getCounts: () => store.backupCounts(),
    vacuumDatabase: (filePath) => store.backupDatabaseTo(filePath)
  })
  const snapshots = new SnapshotService({
    backup,
    getClient: () => context.sync.createWebdavClient()
  })

  const sendMigrationProgress = (event: IpcMainInvokeEvent, progress: MigrationProgress): void => {
    if (event.sender.isDestroyed()) return
    try {
      event.sender.send(IPC.dataMigrationProgress, progress)
    } catch {
      // 窗口在迁移过程中被关掉：进度没人收，迁移本身继续
    }
  }

  handleWithEvent(IPC.openFolder, async (event, folderArg): Promise<void> => {
    if (typeof folderArg !== 'string' || folderArg.trim() === '') throw new Error('目录路径无效')
    const resolved = path.resolve(folderArg)
    /*
     * 渲染层只能打开应用自己的目录。
     * 以前接受任意绝对路径：一个被注入的调用就能把资源管理器开到
     * C:\Windows\System32 之类的位置，或者配合社工把用户引到伪造目录。
     */
    const allowedRoots = [
      dataRoot.dataDir,
      dataRoot.migratedFrom ?? null,
      context.cacheRoot.cacheDir,
      context.cacheRoot.coversDir,
      context.cacheRoot.remoteDir,
      app.getPath('userData'),
      app.getPath('logs')
    ]
      .filter((root): root is string => typeof root === 'string' && root.length > 0)
      .map((root) => path.resolve(root))
    const inside = allowedRoots.some(
      (root) => resolved === root || resolved.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
    )
    if (!inside) throw new Error('只能打开应用自己的数据 / 缓存 / 日志目录')
    const stat = await fsp.stat(resolved).catch(() => null)
    if (stat === null || !stat.isDirectory()) throw new Error('目录不存在或不是文件夹')
    // 只允许从本窗口触发，避免别的 webContents 借这个通道乱开目录
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win === null) throw new Error('窗口无效')
    const failure = await shell.openPath(resolved)
    if (failure !== '') throw new Error(failure)
  })

  handle(IPC.appVersion, async (): Promise<string> => productVersion())

  handle(IPC.updateCheck, async (): Promise<UpdateCheckResult> => {
    const result = await checkGithubRelease()
    return result
  })

  handle(IPC.updateOpenReleases, async (): Promise<void> => {
    await shell.openExternal(RELEASES_URL)
  })

  handle(IPC.dataInfo, async (): Promise<DataLocationInfo> => {
    const { bookCount, sourceCount } = store.stats()
    const coverStats = await covers.stats()
    // 只统计书库自身的占用：把 Electron 的 Cache/GPUCache 算进来会让设置页卡住，
    // 而且那个体积和「我的数据在哪」没有关系。
    const snapshotBytes = await fsp
      .stat(path.join(dataRoot.dataDir, 'library.json'))
      .then((stats) => stats.size)
      .catch(() => 0)
    const backupBytes = await directorySize(path.join(dataRoot.dataDir, 'backups'), 0).catch(() => 0)
    // 磁盘占用分三段给用户看（书库文件 / 封面缓存 / 数据），各自能单独打开、单独清：
    // 只给一个总数时用户不知道「到底是谁占了地方」。
    // 书库文件按书目记录的大小汇总（含远程源的书，它们不在本机，但用户关心的是「我的书多大」）；
    // 不去遍历源目录 —— 几千本时会把设置页卡住，而且远程源根本不该被遍历。
    // B15：用户要求把「书库文件」再拆成漫画 / 小说 / 未判三个桶，
    // 和「数据文件」（封面缓存、数据库、备份）分开看。
    const books = store.listBooks()
    const libraryBytesByKind = { comic: 0, novel: 0, unsupported: 0 }
    const bookCountByKind = { comic: 0, novel: 0, unsupported: 0 }
    let libraryBytes = 0
    for (const book of books) {
      const bucket =
        book.kind === 'comic' ? 'comic' : book.kind === 'novel' ? 'novel' : 'unsupported'
      libraryBytes += book.sizeBytes
      libraryBytesByKind[bucket] += book.sizeBytes
      bookCountByKind[bucket] += 1
    }
    const databaseBytes = (
      await Promise.all(
        [DATABASE_FILE, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`].map((name) =>
          fsp.stat(path.join(dataRoot.dataDir, name)).then((stats) => stats.size).catch(() => 0)
        )
      )
    ).reduce((sum, size) => sum + size, 0)
    const totalBytes = snapshotBytes + backupBytes + coverStats.bytes + databaseBytes
    const migratedFromExists =
      dataRoot.migratedFrom !== null &&
      (await fsp
        .stat(dataRoot.migratedFrom)
        .then((stats) => stats.isDirectory())
        .catch(() => false))
    return {
      dataDir: dataRoot.dataDir,
      configPath: dataRoot.configPath,
      defaultDir: dataRoot.defaultDir,
      isCustom: dataRoot.isCustom,
      source: dataRoot.source,
      portableDir: dataRoot.portableDir,
      portableConfigPath: dataRoot.portableConfigPath,
      schemaVersion: store.schemaVersion,
      bookCount,
      sourceCount,
      coverCount: coverStats.count,
      coverBytes: coverStats.bytes,
      libraryBytes,
      libraryBytesByKind,
      bookCountByKind,
      databaseBytes,
      backupBytes,
      totalBytes,
      migratedFrom: dataRoot.migratedFrom,
      migratedFromExists,
      warning: dataRoot.warning,
    }
  })

  handle(IPC.dataBackupCreate, async (): Promise<BackupCreateResult> => backup.create())

  handle(IPC.dataBackupList, async (): Promise<BackupListItem[]> => backup.list())

  handle(IPC.dataBackupDelete, async (filePathArg) => {
    const filePath = path.resolve(requireString(filePathArg, 'filePath'))
    await backup.remove(filePath)
  })

  handle(IPC.dataBackupReveal, async (filePathArg) => {
    const filePath = path.resolve(requireString(filePathArg, 'filePath'))
    // inspect 同时校验“必须位于 backups 目录”，避免这个通道变成任意文件定位
    const item = await backup.inspect(filePath)
    if (!item.valid) throw new Error(item.error ?? '备份文件无效')
    shell.showItemInFolder(filePath)
  })

  handle(IPC.dataBackupRestore, async (filePathArg): Promise<RestoreStageResult> => {
    const filePath = path.resolve(requireString(filePathArg, 'filePath'))
    const result = await backup.stageRestore(filePath)
    // 先关连接再重启：Windows 上 SQLite 的 -wal/-shm 被占用时 rename 会失败。
    // 给 IPC 回包留一拍，随后由主进程重启，在打开任何连接前完成替换。
    setTimeout(() => {
      try {
        store.close()
      } finally {
        app.relaunch()
        app.exit(0)
      }
    }, 400)
    return result
  })

  handle(IPC.dataSnapshotUpload, async (keepArg): Promise<WebdavSnapshotResult> => {
    const keep = Number(keepArg)
    return await snapshots.upload(Number.isFinite(keep) ? keep : 5)
  })

  handle(IPC.dataSnapshotRemoteList, async (): Promise<WebdavSnapshotItem[]> => snapshots.list())

  handle(IPC.dataSnapshotDownload, async (itemArg): Promise<WebdavDownloadResult> => {
    if (typeof itemArg !== 'object' || itemArg === null) throw new Error('参数 item 无效')
    const raw = itemArg as Record<string, unknown>
    const fileName = requireString(raw['fileName'], 'fileName')
    const item: WebdavSnapshotItem = {
      fileName,
      href: typeof raw['href'] === 'string' ? raw['href'] : '',
      bytes: Number.isFinite(Number(raw['bytes'])) ? Number(raw['bytes']) : 0,
      modifiedAt: Number.isFinite(Number(raw['modifiedAt'])) ? Number(raw['modifiedAt']) : null,
      etag: typeof raw['etag'] === 'string' ? raw['etag'] : null
    }
    return await snapshots.download(item)
  })

  handle(IPC.dataSnapshotPrune, async (keepArg): Promise<WebdavSnapshotResult> => {
    const keep = Number(keepArg)
    return await snapshots.prune(Number.isFinite(keep) ? keep : 5)
  })

  handle(IPC.dataChooseLocation, async () => {
    const result = await dialog.showOpenDialog({
      title: t('dialog.choose-data-dir'),
      buttonLabel: t('dialog.use-this-folder'),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    if (picked === undefined || picked.length === 0) return null
    return path.resolve(picked)
  })

  handleWithEvent(IPC.dataMigrate, async (event, targetArg): Promise<MigrationResult> => {
    const targetDir = requireString(targetArg, 'targetDir')
    const fromDir = dataRoot.dataDir
    // 环境变量优先级最高，迁移后写了指针也压不过它；与其让用户对着「重启还在老地方」发呆，不如直接说清
    if (dataRoot.source === 'env') {
      throw new Error('当前数据位置由环境变量 LUMENPRISM_DATA_DIR 指定，清掉这个变量后才能迁移')
    }

    try {
      // 先落盘：拷贝的必须是最新快照，而不是 150ms 防抖窗口里的旧状态
      store.flush()

      const result = await migrateDataRoot({
        fromDir,
        toDir: targetDir,
        onProgress: (progress) => sendMigrationProgress(event, progress),
      })

      sendMigrationProgress(event, {
        phase: 'switching',
        copiedFiles: result.copiedFiles,
        totalFiles: result.copiedFiles,
        copiedBytes: result.copiedBytes,
        totalBytes: result.copiedBytes,
        currentFile: '',
        message: '正在切换数据目录指针',
      })

      // 指针写到哪由数据根策略决定（便携 / 旧指针 / 环境变量覆盖不写）
      writeRootPointer(dataRoot, { dataDir: result.dataDir, migratedFrom: fromDir, reason: 'migrate' })

      sendMigrationProgress(event, {
        phase: 'done',
        copiedFiles: result.copiedFiles,
        totalFiles: result.copiedFiles,
        copiedBytes: result.copiedBytes,
        totalBytes: result.copiedBytes,
        currentFile: '',
        message: '迁移完成，重启后生效',
      })

      return result
    } catch (error) {
      sendMigrationProgress(event, {
        phase: 'failed',
        copiedFiles: 0,
        totalFiles: 0,
        copiedBytes: 0,
        totalBytes: 0,
        currentFile: '',
        message: messageOf(error),
      })
      throw error
    }
  })

  handle(IPC.dataRelaunch, () => {
    app.relaunch()
    setTimeout(() => app.exit(0), 120)
  })
}
