/**
 * 批量删除 / 批量移动验收。
 *
 * 重点不是「函数能跑」，而是三条现场最容易出事的合同：
 *  1. 批量删除部分失败时，成功的删、失败的原样留在书库（不假装全成功）；
 *  2. 批量移动只能同源，跨源必须在动手前拒绝；
 *  3. 移动后 id 会变，但进度/标签/作者/改判必须跟着走。
 *
 * 跑法：`npm run verify:fileops`
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { BookItem, FileSystemProvider, ScanProgress } from '@reader/core'
import { FileOpsService } from '../apps/desktop/src/main/library/fileOps'
import { Scanner } from '../apps/desktop/src/main/library/scanner'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { LibraryStore, bookIdFor, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { readIpcSource, readStoreSource } from './lib/sourceText'
import type { CoverService } from '../apps/desktop/src/main/covers/coverService'

const REPO = process.cwd()
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-fileops-'))
let failures = 0

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  if (!ok) failures += 1
}

function coverStub(): CoverService {
  return {
    has: async (): Promise<boolean> => false,
    pathOf: async (): Promise<string | null> => null,
    ensure: async (): Promise<boolean> => false,
    remove: async (): Promise<void> => undefined,
    stats: async (): Promise<{ count: number; bytes: number }> => ({ count: 0, bytes: 0 })
  } as unknown as CoverService
}

function manualBook(sourceId: string, uri: string, relPath: string): BookItem {
  return {
    id: bookIdFor(sourceId, relPath),
    sourceId,
    uri,
    relPath,
    title: path.basename(relPath),
    format: 'zip',
    kind: 'comic',
    confidence: 0.9,
    needsConfirm: false,
    evidence: ['verify-fileops'],
    overridden: false,
    sizeBytes: 0,
    mtime: Date.now(),
    groupPath: '',
    tags: [],
    tagIds: [],
    author: null,
    series: null,
    seriesIndex: null,
    pageCount: null,
    coverPath: null,
    addedAt: Date.now(),
    progress: null
  }
}

async function main(): Promise<void> {
  const dataDir = path.join(ROOT, 'data')
  const coversDir = path.join(ROOT, 'covers')
  const libraryRoot = path.join(ROOT, 'library')
  const destDir = path.join(libraryRoot, 'dest')
  fs.mkdirSync(coversDir, { recursive: true })
  fs.mkdirSync(destDir, { recursive: true })

  fs.copyFileSync(
    path.join(REPO, 'fixtures', '漫画', '测试漫画 第01话.zip'),
    path.join(libraryRoot, 'vol01.zip')
  )
  fs.copyFileSync(
    path.join(REPO, 'fixtures', '小说', '测试小说 UTF8.txt'),
    path.join(libraryRoot, 'novel.txt')
  )

  const provider = createLocalProvider(libraryRoot)
  const sourceId = sourceIdFor('local', `file:///${libraryRoot.replace(/\\/g, '/')}`)
  const store = new LibraryStore(dataDir, coversDir)
  store.addSource({
    id: sourceId,
    kind: 'local',
    label: 'fileops',
    uri: `file:///${libraryRoot.replace(/\\/g, '/')}`,
    createdAt: Date.now()
  })

  const scanner = new Scanner({
    store,
    getProvider: (): FileSystemProvider => provider,
    coverService: coverStub(),
    emit: (_progress: ScanProgress): void => undefined
  })
  await scanner.scan(sourceId)
  const books = store.listBooksOfSource(sourceId)
  check('扫描出两本书', books.length === 2, `${books.length} 本`)
  const comic = books.find((book) => book.kind === 'comic')
  check('漫画识别成功', comic !== undefined, comic?.title ?? 'null')

  if (comic !== undefined) {
    store.saveProgress(comic.id, { permille: 420, pageIndex: 8, charOffset: 0 })
    store.updateMeta(comic.id, { tags: ['保留标签'], author: '原作者', series: '测试系列', seriesIndex: 3 })
    store.setKind(comic.id, 'novel')
    // 改名 / 移动最容易连带清掉的三个 sidecar，先造出来再验它们跟不跟着走
    store.toggleBookmark(comic.id, 3, '第 3 页')
    store.writePageSizes(comic.id, '1000-1-10', [{ pageIndex: 0, width: 800, height: 1200 }])
    store.createAnnotation({
      bookId: comic.id,
      kind: 'highlight',
      color: 'yellow',
      chapterId: 'c1',
      chapterIndex: 0,
      chapterTitle: '第一章',
      startOffset: 1,
      endOffset: 3,
      quote: '样例原文'
    })
  }

  const ops = new FileOpsService({
    store,
    getProvider: () => provider,
    removeCover: async (): Promise<void> => undefined
  })

  // ① 跨源移动：动手前拒绝，磁盘不能有任何变化
  const otherSourceId = 'fileops-other-source'
  store.addSource({
    id: otherSourceId,
    kind: 'local',
    label: 'other',
    uri: `file:///${path.join(ROOT, 'other').replace(/\\/g, '/')}`,
    createdAt: Date.now()
  })
  const otherFile = path.join(ROOT, 'other.zip')
  fs.writeFileSync(otherFile, 'other')
  store.upsertBooks([manualBook(otherSourceId, provider.uriFor('other.zip'), 'other.zip')])
  const beforeSnapshot = books.map((book) => book.id)
  let crossSourceError = ''
  try {
    await ops.moveBooks([books[0]!.id, store.listBooksOfSource(otherSourceId)[0]!.id], 'dest')
  } catch (error) {
    crossSourceError = error instanceof Error ? error.message : String(error)
  }
  check('跨源批量移动被拒绝', crossSourceError.includes('同一挂载源'), crossSourceError)
  check(
    '跨源拒绝发生在动手前（书库与磁盘都没变）',
    store.listBooksOfSource(sourceId).length === 2 &&
      store.listBooksOfSource(otherSourceId).length === 1 &&
      fs.existsSync(path.join(libraryRoot, 'vol01.zip'))
  )
  store.removeSource(otherSourceId)

  // ② 批量移动：两本都进 dest，id 重建、进度/元信息跟着走
  const destResult = await ops.moveBooks(
    store.listBooksOfSource(sourceId).map((book) => book.id),
    'dest'
  )
  check('批量移动两本都成功', destResult.moved.length === 2 && destResult.failed.length === 0, JSON.stringify({
    moved: destResult.moved.length,
    failed: destResult.failed.length
  }))
  check('磁盘文件已经进 dest', fs.existsSync(path.join(destDir, 'vol01.zip')) && fs.existsSync(path.join(destDir, 'novel.txt')))
  const movedComic = destResult.moved.find((book) => book.title === 'vol01')
  check(
    '移动后 id 按新路径重建',
    movedComic !== undefined && movedComic.id !== comic?.id && movedComic.groupPath === 'dest',
    `${comic?.id} -> ${movedComic?.id}`
  )
  check('移动后阅读进度保留', movedComic?.progress?.permille === 420, String(movedComic?.progress?.permille))
  check('移动后标签保留', movedComic?.tags.includes('保留标签') === true, JSON.stringify(movedComic?.tags))
  check('移动后作者/系列保留', movedComic?.author === '原作者' && movedComic?.series === '测试系列' && movedComic?.seriesIndex === 3)
  check('移动后改判保留', movedComic?.kind === 'novel' && movedComic?.overridden === true, `${movedComic?.kind}/${String(movedComic?.overridden)}`)
  check('移动后旧 id 不残留', store.getBook(comic!.id) === null)

  // ②b sidecar 必须跟着新 id 走，不能当成「书被删了」清掉
  const movedId = movedComic?.id
  check(
    '移动后页书签保留',
    movedId !== undefined && store.listBookmarks(movedId).some((mark) => mark.pageIndex === 3),
    JSON.stringify(movedId === undefined ? [] : store.listBookmarks(movedId))
  )
  check(
    '移动后页尺寸保留',
    movedId !== undefined && store.readPageSizes(movedId).sizes.length === 1
  )
  const movedAnnotations = movedId === undefined ? [] : store.listAnnotations(movedId)
  check(
    '移动后标注保留且书键跟着更新',
    movedAnnotations.length === 1 && movedAnnotations[0]?.bookSyncKey === movedComic?.syncKey,
    JSON.stringify(movedAnnotations.map((item) => ({ id: item.id, key: item.bookSyncKey })))
  )
  check(
    '旧 id 上不再残留 sidecar',
    store.listBookmarks(comic!.id).length === 0 && store.listAnnotations(comic!.id).length === 0
  )

  // ③ 已在目标目录：跳过，不产生空 rename
  const again = await ops.moveBooks(store.listBooksOfSource(sourceId).map((book) => book.id), 'dest')
  check('已在目标目录的书计为 skipped', again.moved.length === 0 && again.skipped === 2, `moved=${again.moved.length} skipped=${again.skipped}`)

  // ④ 部分失败：先手动删掉一个磁盘文件，再批量删除两本
  const current = store.listBooksOfSource(sourceId)
  const doomed = current.find((book) => book.title === 'novel')
  check('找到小说用于制造失败', doomed !== undefined, doomed?.title ?? 'null')
  fs.rmSync(path.join(destDir, 'novel.txt'))
  const deleted = await ops.deleteBooks(current.map((book) => book.id))
  check('批量删除部分成功如实报告', deleted.deletedIds.length === 1 && deleted.failed.length === 1, JSON.stringify({
    deleted: deleted.deletedIds.length,
    failed: deleted.failed.length
  }))
  check('删除成功的书从书库消失', store.getBook(current.find((book) => book.title === 'vol01')!.id) === null)
  check('删除失败的书仍留在书库（可重试）', store.getBook(current.find((book) => book.title === 'novel')!.id) !== null)
  check('磁盘已删的原文件不存在', !fs.existsSync(path.join(destDir, 'vol01.zip')))
  check(
    '失败原因给到用户',
    deleted.failed[0]?.message.includes('删除失败') === true,
    deleted.failed[0]?.message ?? ''
  )

  // ⑤ 静态接线：UI/IPC/preload 三处都必须真的接上
  const appText = [
    fs.readFileSync(path.join(REPO, 'apps/desktop/src/renderer/src/App.tsx'), 'utf8'),
    fs.readFileSync(path.join(REPO, 'apps/desktop/src/renderer/src/features/library/LibraryWorkspace.tsx'), 'utf8'),
    fs.readFileSync(path.join(REPO, 'apps/desktop/src/renderer/src/features/library/LibraryBulkBar.tsx'), 'utf8')
  ].join('\n')
  check('书架有批量删除按钮', appText.includes('data-testid="bulk-delete"'))
  check('书架有批量移动按钮', appText.includes('data-testid="bulk-move"'))
  check('批量删除弹窗单独存在', fs.existsSync(path.join(REPO, 'apps/desktop/src/renderer/src/components/BatchFileOpsDialog.tsx')))
  const dialogText = fs.readFileSync(
    path.join(REPO, 'apps/desktop/src/renderer/src/components/BatchFileOpsDialog.tsx'),
    'utf8'
  )
  check('批量删除要求输入 2', dialogText.includes("confirmText.trim() !== '2'") && dialogText.includes('batch-delete-confirm-input'))
  check('键盘 2 也能确认', dialogText.includes("event.key === '2'") && dialogText.includes("setConfirmText('2')"))
  const ipcText = readIpcSource(REPO)
  check('IPC 注册批量删除', ipcText.includes('IPC.libraryDeleteBooks') && ipcText.includes('fileOps.deleteBooks('))
  check('IPC 注册批量移动', ipcText.includes('IPC.libraryMoveBooks') && ipcText.includes('fileOps.moveBooks('))
  const preloadText = fs.readFileSync(path.join(REPO, 'apps/desktop/src/preload/index.ts'), 'utf8')
  check('preload 暴露 deleteBooks / moveBooks', preloadText.includes('deleteBooks(') && preloadText.includes('moveBooks('))
  const storeText = readStoreSource(REPO)
  check('renderer store 有批量动作', storeText.includes('async deleteBooks(') && storeText.includes('async moveBooks('))

  store.close()
}

main()
  .then(() => {
    fs.rmSync(ROOT, { recursive: true, force: true })
    console.log(`TEMP ${ROOT}`)
    if (failures > 0) {
      console.log(`\n${failures} 项未通过`)
      process.exit(1)
    }
    console.log('\n全部通过')
  })
  .catch((error: unknown) => {
    console.error(error)
    fs.rmSync(ROOT, { recursive: true, force: true })
    process.exit(1)
  })

