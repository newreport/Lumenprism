/**
 * 备份 / 恢复复核（B3-T29/T30/T32/T36）。
 *
 * 真实建一个 SQLite 书库，走 VACUUM INTO + ZIP + 解压校验 + 启动前替换，
 * 而不是只测 manifest 字段。重点断言：
 *  - 备份里只有 db / covers / manifest，没有挂载源原文件与 .display 缓存；
 *  - 恢复先留下当前库的安全备份；
 *  - 替换后的库仍能读出原来的书。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import yauzl from 'yauzl'
import type { BookItem } from '@reader/core'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import { BackupService, applyPendingRestoreFiles } from '../apps/desktop/src/main/backup/backupService'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

function makeBook(id: string, sourceId: string): BookItem {
  return {
    id,
    sourceId,
    uri: `D:\\library\\${id}.cbz`,
    relPath: `${id}.cbz`,
    title: `测试书 ${id}`,
    format: 'cbz',
    kind: 'comic',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    autoKind: undefined,
    sizeBytes: 1234,
    mtime: 1,
    groupPath: '',
    tags: [],
    tagIds: [],
    author: null,
    series: null,
    status: null,
    folderNameParsed: false,
    seriesIndex: null,
    pageCount: 10,
    coverPath: null,
    coverAspect: null,
    coverCustom: null,
    favorite: false,
    addedAt: 1,
    syncKey: undefined,
    userUpdatedAt: 0,
    progress: null
  }
}

function zipNames(filePath: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true }, (error, zip) => {
      if (error !== null || zip === undefined) {
        reject(error ?? new Error('open zip failed'))
        return
      }
      const names: string[] = []
      zip.on('entry', (entry: yauzl.Entry) => {
        names.push(entry.fileName)
        zip.readEntry()
      })
      zip.on('end', () => resolve(names))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

async function main(): Promise<void> {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'verify-backup-'))
  const dataDir = path.join(root, 'data')
  const cacheDir = path.join(root, 'cache')
  const coversDir = path.join(cacheDir, 'covers')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(path.join(coversDir, '.display'), { recursive: true })
  fs.writeFileSync(path.join(coversDir, 'b1.jpg'), 'cover-one')
  fs.writeFileSync(path.join(coversDir, '.display', 'b1_240.jpg'), 'display-cache')
  fs.writeFileSync(path.join(dataDir, 'mounted-source-original.cbz'), 'must-not-be-in-backup')

  const store = new LibraryStore(dataDir, cacheDir)
  store.addSource({ id: 'src-local', kind: 'local', label: '本地', uri: 'D:\\library', createdAt: Date.now() })
  store.upsertBooks([makeBook('b1', 'src-local')])
  store.flush()

  const backup = new BackupService({
    dataDir,
    coversDir,
    appVersion: '0.1.0',
    getDeviceId: () => store.getDeviceId(),
    getSchemaVersion: () => store.schemaVersion,
    getCounts: () => store.backupCounts(),
    vacuumDatabase: (filePath) => store.backupDatabaseTo(filePath)
  })

  const created = await backup.create()
  check('B1 备份文件存在且大小 > 0', fs.existsSync(created.item.path) && created.item.bytes > 0, created.item.path)
  check('B2 manifest 记录 schema v9 / 1 本书', created.item.schemaVersion === 9 && created.item.books === 1)
  const names = await zipNames(created.item.path)
  check('B3 ZIP 含 db 与 manifest', names.includes('lumenprism.db') && names.includes('manifest.json'), JSON.stringify(names))
  check('B4 ZIP 含封面且不含 .display 缓存', names.includes('covers/b1.jpg') && !names.some((name) => name.includes('.display')))
  check('B5 ZIP 不含挂载源原文件', !names.some((name) => name.includes('mounted-source-original')))
  check('B6 本地列表能读回同一份', (await backup.list()).length === 1)

  const probeA = await backup.create('probe-')
  const probeB = await backup.create('probe-')
  check('B6b 同一秒内连续备份不撞名', probeA.item.fileName !== probeB.item.fileName, `${probeA.item.fileName} / ${probeB.item.fileName}`)
  await backup.remove(probeA.item.path)
  await backup.remove(probeB.item.path)

  const staged = await backup.stageRestore(created.item.path)
  check('B7 恢复已暂存且记录安全备份', staged.staged && fs.existsSync(staged.safetyBackup))
  check('B8 暂存目录含 pending 标记', fs.existsSync(path.join(dataDir, '.restore', 'pending.json')))

  store.close()
  const applied = applyPendingRestoreFiles(dataDir, coversDir)
  const reopened = new LibraryStore(dataDir, cacheDir)
  check('B9 启动前完成替换且书还在', applied && reopened.listBooks().some((book) => book.id === 'b1'))
  check('B10 恢复后封面恢复', fs.existsSync(path.join(coversDir, 'b1.jpg')))
  check('B11 安全备份目录存在', fs.readdirSync(path.join(dataDir, 'backups')).some((name) => name.startsWith('pre-restore-files-')))
  reopened.close()

  fs.rmSync(root, { recursive: true, force: true })
  console.log('verify-backup done')
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
