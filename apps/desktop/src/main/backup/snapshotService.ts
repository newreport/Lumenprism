/**
 * WebDAV 快照：把本机备份 ZIP 传到同目录，按保留份数清理。
 *
 * 与同步包刻意分文件：同步包是“可合并的状态”，快照是“整库某一刻的完整副本”。
 * 快照文件名带时间戳，正常上传不会互相覆盖；下载前比对列表返回的 ETag，
 * 若云端文件已被另一台设备替换（ETag 变化），宁可报冲突让用户重选，也不静默读取错版本。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import type { WebdavSnapshotItem, WebdavSnapshotResult, WebdavDownloadResult } from '../../shared/ipc'
import type { BackupService } from './backupService'

const SNAPSHOT_PREFIX = 'lumenprism-backup-'
const SNAPSHOT_MAX_KEEP = 50

export interface SnapshotClient {
  ensureDir(): Promise<void>
  list(): Promise<Array<{ name: string; href: string; bytes: number; modifiedAt: number | null; etag: string | null }>>
  putBytes(
    name: string,
    bytes: Uint8Array,
    ifMatch?: string | null,
    timeoutMs?: number,
    contentType?: string
  ): Promise<string | null>
  getBytes(name: string): Promise<{ bytes: Uint8Array; etag: string | null } | null>
  delete(name: string): Promise<void>
}

export interface SnapshotServiceOptions {
  backup: BackupService
  getClient(): SnapshotClient
  maxKeep?: number
}

function normalizeKeep(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(SNAPSHOT_MAX_KEEP, Math.max(1, Math.round(value)))
}

function isSnapshotName(name: string): boolean {
  return (
    name.startsWith(SNAPSHOT_PREFIX) &&
    name.toLowerCase().endsWith('.zip') &&
    !name.includes('/') &&
    !name.includes('\\')
  )
}

/** PROPFIND 解析会把 ETag 的引号剥掉，GET 头通常还带着；比对前统一成裸值。 */
function normalizeEtag(etag: string | null): string | null {
  if (etag === null) return null
  return etag.replace(/^W\//, '').replace(/^"|"$/g, '')
}

export class SnapshotService {
  private readonly options: SnapshotServiceOptions

  constructor(options: SnapshotServiceOptions) {
    this.options = options
  }

  private async remoteItems(client: SnapshotClient): Promise<WebdavSnapshotItem[]> {
    const entries = await client.list()
    return entries
      .filter((entry) => isSnapshotName(entry.name))
      .map((entry) => ({
        fileName: entry.name,
        href: entry.href,
        bytes: entry.bytes,
        modifiedAt: entry.modifiedAt,
        etag: entry.etag
      }))
      .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
  }

  async upload(keep = 5): Promise<WebdavSnapshotResult> {
    const client = this.options.getClient()
    const retain = normalizeKeep(keep, this.options.maxKeep ?? 5)
    await client.ensureDir()
    const created = await this.options.backup.create()
    const bytes = await fs.promises.readFile(created.item.path)
    await client.putBytes(created.item.fileName, new Uint8Array(bytes), null, 120_000, 'application/zip')
    const items = await this.remoteItems(client)
    const pruned = await this.pruneRemote(client, items, retain)
    return { uploaded: 1, pruned, items: await this.remoteItems(client) }
  }

  async list(): Promise<WebdavSnapshotItem[]> {
    const client = this.options.getClient()
    await client.ensureDir()
    return await this.remoteItems(client)
  }

  async prune(keep = 5): Promise<WebdavSnapshotResult> {
    const client = this.options.getClient()
    await client.ensureDir()
    const items = await this.remoteItems(client)
    const pruned = await this.pruneRemote(client, items, normalizeKeep(keep, this.options.maxKeep ?? 5))
    return { uploaded: 0, pruned, items: await this.remoteItems(client) }
  }

  private async pruneRemote(client: SnapshotClient, items: WebdavSnapshotItem[], keep: number): Promise<number> {
    let pruned = 0
    for (const item of items.slice(keep)) {
      await client.delete(item.fileName)
      pruned += 1
    }
    return pruned
  }

  async download(item: WebdavSnapshotItem): Promise<WebdavDownloadResult> {
    if (!isSnapshotName(item.fileName)) throw new Error('快照文件名不合法')
    const client = this.options.getClient()
    await client.ensureDir()
    const remote = await client.getBytes(item.fileName)
    if (remote === null) throw new Error('云端快照不存在，可能已被另一台设备清理')
    if (item.etag !== null && remote.etag !== null && normalizeEtag(item.etag) !== normalizeEtag(remote.etag)) {
      throw new Error('云端快照已被另一台设备更新（ETag 变化），请刷新列表后重试')
    }
    const target = path.join(this.options.backup.backupsDir, item.fileName)
    const temp = `${target}.download-${process.pid}`
    await fs.promises.writeFile(temp, Buffer.from(remote.bytes))
    await fs.promises.rename(temp, target)
    return { downloaded: true, path: target, bytes: remote.bytes.byteLength }
  }
}
