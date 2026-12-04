/**
 * WebDAV 快照复核（B3-T31）。
 * 用内存假客户端跑上传 / 列表 / 保留 N 份 / 下载 / ETag 冲突，不连真实 WebDAV。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { WebdavSnapshotItem, BackupCreateResult } from '../apps/desktop/src/shared/ipc'
import type { BackupService } from '../apps/desktop/src/main/backup/backupService'
import { SnapshotService, type SnapshotClient } from '../apps/desktop/src/main/backup/snapshotService'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

class FakeClient implements SnapshotClient {
  files = new Map<string, { bytes: Uint8Array; modifiedAt: number; etag: string }>()
  seq = 0
  /** 模拟真实 WebDAV：PROPFIND 去掉引号，GET 仍带 `"etag"`。 */
  quoteGet = false

  async ensureDir(): Promise<void> {}
  async list(): Promise<Array<{ name: string; href: string; bytes: number; modifiedAt: number | null; etag: string | null }>> {
    return [...this.files.entries()].map(([name, file]) => ({
      name,
      href: `/dav/${name}`,
      bytes: file.bytes.byteLength,
      modifiedAt: file.modifiedAt,
      etag: file.etag
    }))
  }
  async putBytes(name: string, bytes: Uint8Array): Promise<string | null> {
    this.seq += 1
    const etag = `etag-${this.seq}`
    this.files.set(name, { bytes, modifiedAt: Date.now() + this.seq, etag })
    return etag
  }
  async getBytes(name: string): Promise<{ bytes: Uint8Array; etag: string | null } | null> {
    const file = this.files.get(name)
    if (file === undefined) return null
    return { bytes: file.bytes, etag: this.quoteGet ? `"${file.etag}"` : file.etag }
  }
  async delete(name: string): Promise<void> {
    this.files.delete(name)
  }
}

async function main(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-snapshot-'))
  let counter = 0
  const fakeBackup = {
    backupsDir: path.join(root, 'backups'),
    async create(): Promise<BackupCreateResult> {
      counter += 1
      fs.mkdirSync(path.join(root, 'backups'), { recursive: true })
      const filePath = path.join(root, 'backups', `lumenprism-backup-fake-${counter}.zip`)
      fs.writeFileSync(filePath, `zip-${counter}`)
      return {
        item: {
          fileName: path.basename(filePath),
          path: filePath,
          bytes: 6,
          createdAt: Date.now() + counter,
          schemaVersion: 9,
          deviceId: 'dev-test',
          books: 1,
          valid: true
        },
        skippedCovers: 0
      }
    }
  } as unknown as BackupService

  const client = new FakeClient()
  for (let index = 0; index < 4; index += 1) {
    client.files.set(`lumenprism-backup-old-${index}.zip`, {
      bytes: new Uint8Array([1]),
      modifiedAt: index,
      etag: `old-${index}`
    })
  }
  client.files.set('lumenprism-sync.json.gz', { bytes: new Uint8Array([2]), modifiedAt: 99, etag: 'sync' })
  const service = new SnapshotService({ backup: fakeBackup, getClient: () => client })

  const uploaded = await service.upload(2)
  check('W1 上传一份快照', uploaded.uploaded === 1)
  check('W2 保留 2 份：旧快照被清理', uploaded.items.filter((item) => item.fileName.startsWith('lumenprism-backup-')).length === 2, JSON.stringify(uploaded.items.map((item) => item.fileName)))
  check('W3 同步包不会被当作快照清理', client.files.has('lumenprism-sync.json.gz'))

  const listed = await service.list()
  check('W4 列表只返快照文件', listed.every((item) => item.fileName.startsWith('lumenprism-backup-')), JSON.stringify(listed.map((item) => item.fileName)))

  const target: WebdavSnapshotItem = listed[0] as WebdavSnapshotItem
  client.quoteGet = true
  const downloaded = await service.download(target)
  check('W5 下载写入本地备份目录（GET 带引号 ETag 也不误判冲突）', downloaded.downloaded && fs.existsSync(downloaded.path))

  const conflict = await service.download({ ...target, etag: 'stale-etag' }).then(
    () => null,
    (error: unknown) => error
  )
  check('W6 ETag 变化时拒绝下载', conflict instanceof Error && conflict.message.includes('ETag'))

  const pruned = await service.prune(1)
  check('W7 手动清理保留 1 份', pruned.pruned === 1 && pruned.items.length === 1, JSON.stringify(pruned))

  fs.rmSync(root, { recursive: true, force: true })
  console.log('verify-backup-webdav done')
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
