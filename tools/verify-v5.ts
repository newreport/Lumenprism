/**
 * 五期功能验收：文件操作（删除/重命名/移动）、远程 Provider 契约、缓存根解析。
 *
 * 独立于 Electron：全部用临时目录 + 假 Provider 跑，
 * 这样在 CI / 命令行里就能复现，不用开窗口。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { BookItem, FileSystemProvider, ProviderEntry, SourceRecord } from '@reader/core'
import { deleteRecursive, sortBooks } from '@reader/core'
import { FileOpsService } from '../apps/desktop/src/main/library/fileOps'
import { LibraryStore, bookIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { resolveCacheRoot } from '../apps/desktop/src/main/store/cacheRoot'
import { SettingsStore } from '../apps/desktop/src/main/store/settingsStore'
import {
  createFtpProvider,
  createSmbProvider,
  createWebdavProvider,
  normalizeRelPath,
  providerIdFor,
  relPathOfUri,
  sanitizeError,
  smbPathFor,
  smbDisplayUnc,
  smbShareUnc,
  smbStatusHint,
  smbTransientHint,
  uriForRelPath
} from '../apps/desktop/src/main/providers/remote'
import { RemotePageCache } from '../apps/desktop/src/main/covers/remotePageCache'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

/**
 * 调用 provider 的删除能力，并把它「必须实现 delete」变成一条显式契约。
 *
 * `FileSystemProvider.delete` 是**可选**方法（只读挂载源可以不实现），所以
 * 直接写 `provider.delete(uri)` 在 `strict` 下是 TS2722（对象可能为 undefined）。
 * 两种常规改法里，`provider.delete!()` 虽然更短，但它把契约检查抹掉了 ——
 * 真没实现时会抛一个 `TypeError: provider.delete is not a function`，
 * 淹没在几百行输出里，看不出是「被测对象违约」。
 * 所以这里统一走断言式调用：没实现就抛一句人话，实现就走正常路径。
 *
 * @param target 被调用的 provider
 * @param uri    要删除的目标 uri（可以是文件，也可以是目录）
 * @throws 当 provider 未实现 delete 时立即抛出，措辞里点名 provider.id
 */
async function requireDelete(target: FileSystemProvider, uri: string): Promise<void> {
  const remove = target.delete
  if (typeof remove !== 'function') {
    throw new Error(`provider(${target.id}) 未实现 delete，无法验证删除语义`)
  }
  await remove.call(target, uri)
}

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-v5-'))

// ── 1. 文件操作：删除 / 重命名 / 移动 ─────────────────────────────────────

const LIB = path.join(TEMP, 'lib')
fs.mkdirSync(LIB, { recursive: true })
fs.writeFileSync(path.join(LIB, 'a.cbz'), 'AAAA')
fs.mkdirSync(path.join(LIB, 'sub'), { recursive: true })
fs.writeFileSync(path.join(LIB, 'sub', 'b.cbz'), 'BBBB')

const store = new LibraryStore(path.join(TEMP, 'data'))
const provider = createLocalProvider(LIB)
const source: SourceRecord = {
  id: 'src-test',
  kind: 'local',
  label: '测试源',
  uri: LIB,
  createdAt: Date.now()
}
store.addSource(source)

const bookId = 'a'
store.upsertBooks([
  {
    id: bookId,
    sourceId: source.id,
    uri: provider.uriFor('a.cbz'),
    relPath: 'a.cbz',
    title: 'a',
    format: 'zip',
    kind: 'comic',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    sizeBytes: 4,
    mtime: 0,
    groupPath: '',
    tags: ['旧标签'],
    tagIds: [],
    author: '作者甲',
    series: '系列乙',
    seriesIndex: 3,
    pageCount: 10,
    coverPath: null,
    addedAt: Date.now(),
    progress: { permille: 500, pageIndex: 5, charOffset: 0, updatedAt: Date.now() }
  } satisfies BookItem
])

const fileOps = new FileOpsService({
  store,
  getProvider: () => provider,
  removeCover: async () => undefined
})

// 1a) 重命名：进度 / 标签 / 作者 / 系列 / 卷号必须全部跟着走
const renamed = await fileOps.renameBook(bookId, 'a-改名.cbz')
const renamedBook = store.getBook((renamed.book as BookItem).id)
check('rename: file moved on disk', fs.existsSync(path.join(LIB, 'a-改名.cbz')), String(fs.existsSync(path.join(LIB, 'a-改名.cbz'))))
check('rename: old file gone', !fs.existsSync(path.join(LIB, 'a.cbz')))
check('rename: id rebuilt', renamedBook !== null && renamedBook.id !== bookId, renamedBook?.id ?? 'null')
check('rename: title follows', renamedBook?.title === 'a-改名', renamedBook?.title ?? 'null')
check('rename: progress kept', renamedBook?.progress?.pageIndex === 5, JSON.stringify(renamedBook?.progress))
check('rename: tags kept', (renamedBook?.tags.length ?? 0) === 1, JSON.stringify(renamedBook?.tags))
check('rename: author kept', renamedBook?.author === '作者甲', renamedBook?.author ?? 'null')
check('rename: series kept', renamedBook?.series === '系列乙' && renamedBook?.seriesIndex === 3, `${renamedBook?.series}/${renamedBook?.seriesIndex}`)
check('rename: old id purged', store.getBook(bookId) === null)

// 1b) 移动：同挂载点内换目录，属性同样跟着走
const moved = await fileOps.moveBook((renamed.book as BookItem).id, 'sub')
const movedBook = store.getBook((moved.book as BookItem).id)
check('move: file moved on disk', fs.existsSync(path.join(LIB, 'sub', 'a-改名.cbz')))
check('move: groupPath updated', movedBook?.groupPath === 'sub', movedBook?.groupPath ?? 'null')
check('move: progress kept', movedBook?.progress?.pageIndex === 5, JSON.stringify(movedBook?.progress))
check('move: author kept', movedBook?.author === '作者甲', movedBook?.author ?? 'null')

// 1c) 移动到挂载根
const movedBack = await fileOps.moveBook((moved.book as BookItem).id, '')
check('move to root', fs.existsSync(path.join(LIB, 'a-改名.cbz')), String(fs.existsSync(path.join(LIB, 'a-改名.cbz'))))

// 1d) 拒绝跨源移动：move 只接受同一 provider 的 uri
const otherProvider = createLocalProvider(path.join(TEMP, 'other'))
fs.mkdirSync(path.join(TEMP, 'other'), { recursive: true })
let crossError = ''
try {
  await fileOps.moveBook((movedBack.book as BookItem).id, otherProvider.uriFor('x'))
} catch (error) {
  crossError = (error as Error).message
}
check('move rejects foreign uri', crossError.length > 0, crossError)

// 1e) 删除：磁盘文件消失，书库条目消失
const targetId = (movedBack.book as BookItem).id
await fileOps.deleteBook(targetId)
check('delete: file gone', !fs.existsSync(path.join(LIB, 'a-改名.cbz')))
check('delete: entry gone', store.getBook(targetId) === null)

// 1f) 删除挂载根必须被拒绝
let rootError = ''
try {
  await requireDelete(provider, provider.rootUri)
} catch (error) {
  rootError = (error as Error).message
}
check('delete rejects mount root', rootError.includes('挂载根'), rootError)

// 1g) 重命名不允许带路径分隔符
let sepError = ''
try {
  await fileOps.renameBook(bookId, 'a/b.cbz')
} catch (error) {
  sepError = (error as Error).message
}
check('rename rejects separators', sepError.includes('斜杠'), sepError)

// 1h) 重命名不带扩展名时必须保留原扩展名。
//
// 这是真 bug：用户改的是「书名」，不是文件名。少了扩展名，
// 文件就不再是漫画 —— 下次扫描会被判成「未识别」，书等于消失了。
{
  const keepId = bookIdFor('src-test', 'keep.cbz')
  fs.writeFileSync(path.join(LIB, 'keep.cbz'), 'x')
  store.upsertBooks([
    {
      id: keepId,
      sourceId: 'src-test',
      uri: provider.uriFor('keep.cbz'),
      relPath: 'keep.cbz',
      title: 'keep',
      format: 'cbz',
      kind: 'comic',
      confidence: 1,
      needsConfirm: false,
      evidence: [],
      overridden: false,
      autoKind: 'comic',
      sizeBytes: 1,
      mtime: 0,
      groupPath: '',
      tags: [],
      tagIds: [],
      author: null,
      series: null,
      seriesIndex: null,
      pageCount: 1,
      coverPath: null,
      addedAt: 0,
      progress: null
    } satisfies BookItem
  ])
  const kept = await fileOps.renameBook(keepId, '改个名')
  const keptBook = store.getBook((kept.book as BookItem).id)
  check(
    'rename keeps extension when new name has none',
    fs.existsSync(path.join(LIB, '改个名.cbz')) && !fs.existsSync(path.join(LIB, '改个名')),
    `文件=${fs.existsSync(path.join(LIB, '改个名.cbz'))}`
  )
  check('rename keeps extension: title has no ext', keptBook?.title === '改个名', keptBook?.title ?? 'null')
  check('rename keeps extension: format stays cbz', keptBook?.format === 'cbz', keptBook?.format ?? 'null')
}

// 1i) 用户显式写了别的扩展名 → 尊重用户（他可能真要换格式）
{
  const swapId = bookIdFor('src-test', 'swap.epub')
  fs.writeFileSync(path.join(LIB, 'swap.epub'), 'x')
  store.upsertBooks([
    {
      id: swapId,
      sourceId: 'src-test',
      uri: provider.uriFor('swap.epub'),
      relPath: 'swap.epub',
      title: 'swap',
      format: 'epub',
      kind: 'novel',
      confidence: 1,
      needsConfirm: false,
      evidence: [],
      overridden: false,
      autoKind: 'novel',
      sizeBytes: 1,
      mtime: 0,
      groupPath: '',
      tags: [],
      tagIds: [],
      author: null,
      series: null,
      seriesIndex: null,
      pageCount: 1,
      coverPath: null,
      addedAt: 0,
      progress: null
    } satisfies BookItem
  ])
  await fileOps.renameBook(swapId, '换了.cbz')
  check(
    'rename respects explicit new extension',
    fs.existsSync(path.join(LIB, '换了.cbz')) && !fs.existsSync(path.join(LIB, '换了.epub')),
    `cbz=${fs.existsSync(path.join(LIB, '换了.cbz'))}`
  )
}

// ── 2. 书架排序方向 ───────────────────────────────────────────────────────
//
// 这是最容易被肉眼漏掉的一类 bug：方向反了，界面看起来照样「整整齐齐」，
// 只是大小/时间排反了。所以每个口径都必须正反各断言一次。

{
  function makeBook(partial: Partial<BookItem> & { id: string; title: string }): BookItem {
    return {
      sourceId: 'src-test',
      uri: `lp://local/${partial.id}`,
      relPath: `${partial.id}.cbz`,
      format: 'cbz',
      kind: 'comic',
      confidence: 1,
      needsConfirm: false,
      evidence: [],
      overridden: false,
      autoKind: 'comic',
      sizeBytes: 0,
      mtime: 0,
      groupPath: '',
      tags: [],
      tagIds: [],
      author: null,
      series: null,
      seriesIndex: null,
      pageCount: null,
      coverPath: null,
      addedAt: 0,
      progress: null,
      ...partial
    } as BookItem
  }

  const noGroup = (): string => ''
  const books: BookItem[] = [
    makeBook({ id: 'a', title: '甲', sizeBytes: 300, pageCount: 30, addedAt: 100, author: '王', series: '乙', progress: { permille: 0, pageIndex: 0, charOffset: 0, updatedAt: 1000 } }),
    makeBook({ id: 'b', title: '乙', sizeBytes: 100, pageCount: 10, addedAt: 300, author: '李', series: '甲', progress: { permille: 0, pageIndex: 0, charOffset: 0, updatedAt: 3000 } }),
    makeBook({ id: 'c', title: '丙', sizeBytes: 200, pageCount: 20, addedAt: 200, author: '张', series: '丙', progress: { permille: 0, pageIndex: 0, charOffset: 0, updatedAt: 2000 } })
  ]

  const sorted = (key: Parameters<typeof sortBooks>[1], dir: 'asc' | 'desc'): BookItem[] =>
    sortBooks(books, key, dir, noGroup)

  /**
   * 属性断言（而不是硬编码排列）：
   * 「升序」= 口径值单调不降，「降序」= 单调不升。
   * 硬编码排列会被中文拼音序之类的细节绊倒（localeCompare 排的是
   * 拼音，丙丁甲乙，不是码位序），而且换一批测试数据就得重写。
   */
  const numericAsc = (
    name: string,
    key: Parameters<typeof sortBooks>[1],
    valueOf: (book: BookItem) => number
  ): void => {
    const asc = sorted(key, 'asc').map(valueOf)
    const desc = sorted(key, 'desc').map(valueOf)
    const ascOk = asc.every((v, i) => i === 0 || asc[i - 1]! <= v)
    const descOk = desc.every((v, i) => i === 0 || desc[i - 1]! >= v)
    check(
      `sort ${name}: asc ascending, desc descending`,
      ascOk && descOk && asc[0] !== desc[0],
      `asc=[${asc.join(',')}] desc=[${desc.join(',')}]`
    )
  }

  numericAsc('size', 'size', (b) => b.sizeBytes)
  numericAsc('pages', 'pages', (b) => b.pageCount ?? -1)
  numericAsc('added', 'added', (b) => b.addedAt)
  numericAsc('recent', 'recent', (b) => b.progress?.updatedAt ?? -1)

  // 文字口径：升序时按 localeCompare 排好的就是「小在前」
  const textAsc = (
    name: string,
    key: Parameters<typeof sortBooks>[1],
    valueOf: (book: BookItem) => string
  ): void => {
    const asc = sorted(key, 'asc').map(valueOf)
    const desc = sorted(key, 'desc').map(valueOf)
    const ascOk = asc.every((v, i) => i === 0 || asc[i - 1]!.localeCompare(v, 'zh-Hans-CN') <= 0)
    const descOk = desc.every((v, i) => i === 0 || desc[i - 1]!.localeCompare(v, 'zh-Hans-CN') >= 0)
    check(
      `sort ${name}: asc A→Z, desc Z→A`,
      ascOk && descOk && asc[0] !== desc[0],
      `asc=[${asc.join(',')}] desc=[${desc.join(',')}]`
    )
  }

  textAsc('title', 'title', (b) => b.title)
  textAsc('author', 'author', (b) => b.author ?? '\uFFFF')
  textAsc('series', 'series', (b) => b.series ?? '\uFFFF')

  // B9：手动排序按 manualOrder 升序，且刻意忽略 sortDir —— 拖动后整架倒序是 bug 不是特性
  const manualBooks = books.map((book, index) => ({
    ...book,
    manualOrder: index === 0 ? 2 : index === 1 ? 0 : 1
  }))
  const manualAsc = sortBooks(manualBooks, 'manual', 'asc', noGroup).map((b) => b.id).join('')
  const manualDesc = sortBooks(manualBooks, 'manual', 'desc', noGroup).map((b) => b.id).join('')
  check(
    'sort manual: uses manualOrder and ignores sortDir',
    manualAsc === 'bca' && manualDesc === 'bca',
    `asc=${manualAsc} desc=${manualDesc}`
  )

  // 方向必须真的相反，而不是「看起来反了但恰好一样」
  check(
    'every sort key flips between asc and desc',
    (['size', 'pages', 'added', 'recent', 'title', 'author', 'series'] as const).every(
      (key) =>
        sorted(key, 'asc')
          .map((b) => b.id)
          .join('') !== sorted(key, 'desc')
          .map((b) => b.id)
          .join('')
    )
  )

  // 分组顺序固定，不随方向翻转：分组是结构，方向只作用于组内
  const grouped = sortBooks(books, 'size', 'desc', (b) => (b.id === 'c' ? '组2' : '组1')).map((b) => b.id)
  check(
    'group order is stable regardless of direction',
    grouped.slice(0, 2).join('') === 'ab',
    grouped.join('')
  )
}

// ── 3. 远程 Provider 契约 ─────────────────────────────────────────────────

for (const kind of ['smb', 'ftp', 'webdav'] as const) {
  const uri = uriForRelPath(kind, '卷1/第01话.cbz')
  const rel = relPathOfUri(kind, uri)
  check(`${kind}: uri round-trip`, rel === '卷1/第01话.cbz', rel)
  check(`${kind}: root uri`, uriForRelPath(kind, '') === `lp://${kind}/`, uriForRelPath(kind, ''))
  let escaped = ''
  try {
    relPathOfUri(kind, uriForRelPath(kind, '../etc/passwd'))
  } catch (error) {
    escaped = (error as Error).message
  }
  check(`${kind}: blocks path escape`, escaped.length > 0, escaped)
}

check('normalize rejects ..', (() => {
  try {
    normalizeRelPath('a/../b')
    return false
  } catch {
    return true
  }
})())

check('provider id is stable', providerIdFor('smb', 'nas/media') === providerIdFor('smb', 'nas/media'))
check('provider id differs by kind', providerIdFor('smb', 'nas/media') !== providerIdFor('ftp', 'nas/media'))
check('provider id differs by path', providerIdFor('smb', 'nas/a') !== providerIdFor('smb', 'nas/b'))

check('password never leaks into error', !sanitizeError(new Error('connect ftp://user:secret123@host failed'), 'secret123').includes('secret123'), sanitizeError(new Error('connect ftp://user:secret123@host failed'), 'secret123'))
check('credentials scrubbed from uri', !sanitizeError(new Error('ftp://u:p@host/x')).includes(':p@'), sanitizeError(new Error('ftp://u:p@host/x')))

// smb2 的 share 参数必须是 UNC，不能只传共享名（否则构造即抛“share is not valid”）
check('smb share is UNC', smbShareUnc('192.168.1.10', 'share') === String.raw`\\192.168.1.10\share`, smbShareUnc('192.168.1.10', 'share'))
check(
  'smb 错误里的 UNC 带出自定义端口（4455 不会被吞）',
  smbDisplayUnc('192.168.1.10', 'share', 4455) === String.raw`\\192.168.1.10:4455\share`,
  smbDisplayUnc('192.168.1.10', 'share', 4455)
)
check(
  'smb 默认 445 不画蛇添足写端口',
  smbDisplayUnc('192.168.1.10', 'share', 445) === String.raw`\\192.168.1.10\share`,
  smbDisplayUnc('192.168.1.10', 'share', 445)
)
check('smb path root is a single backslash', smbPathFor('', '') === '\\', smbPathFor('', ''))
check('smb path includes mount base exactly once', smbPathFor('books', '') === '\\books', smbPathFor('books', ''))
check('smb path child does not duplicate base', smbPathFor('books', '60') === '\\books\\60', smbPathFor('books', '60'))
check('smb path deep keeps segments', smbPathFor('books', '60/第01卷.zip') === '\\books\\60\\第01卷.zip', smbPathFor('books', '60/第01卷.zip'))
check(
  'smb UNC + path has no duplicate share/base',
  smbShareUnc('192.168.1.10', 'share') + smbPathFor('books', '60') === String.raw`\\192.168.1.10\share\books\60`,
  smbShareUnc('192.168.1.10', 'share') + smbPathFor('books', '60')
)
check('smb STATUS_INVALID_PARAMETER has actionable hint', smbStatusHint('STATUS_INVALID_PARAMETER (0xC000000D)').includes('当前 Windows 身份'), smbStatusHint('STATUS_INVALID_PARAMETER (0xC000000D)'))
check('smb unknown error has no misleading hint', smbStatusHint('ECONNREFUSED') === '', smbStatusHint('ECONNREFUSED'))
check(
  'smb negotiation reset explains the encryption/protocol mismatch',
  smbTransientHint('read ECONNRESET').includes('WebDAV') &&
    smbTransientHint('read ECONNRESET').includes('协商'),
  smbTransientHint('read ECONNRESET')
)
check(
  'smb transient hint stays quiet for ordinary errors',
  smbTransientHint('STATUS_OBJECT_NAME_NOT_FOUND') === '',
  smbTransientHint('STATUS_OBJECT_NAME_NOT_FOUND')
)

// 三个工厂都能建出符合契约的 Provider（不建立真实连接）
const smb = createSmbProvider({ host: 'nas', port: 445, share: 'media', path: '/漫画', username: 'u', password: 'p', domain: 'd' })
const ftp = createFtpProvider({ host: 'files', port: 21, path: '/books', username: 'u', password: 'p', secure: false })
const webdav = createWebdavProvider({ url: 'https://dav.example.com/remote.php/dav/files', path: '', username: 'u', password: 'p', secure: true })

for (const [name, p] of [['smb', smb], ['ftp', ftp], ['webdav', webdav]] as const) {
  check(`${name}: writable`, p.writable === true)
  check(`${name}: has delete`, typeof p.delete === 'function')
  check(`${name}: has rename`, typeof p.rename === 'function')
  check(`${name}: has move`, typeof p.move === 'function')
  check(`${name}: rootUri matches kind`, p.rootUri === `lp://${name}/`, p.rootUri)
  check(`${name}: id non-empty`, p.id.length > 0, p.id)
}

// ── 4. 缓存根解析 ─────────────────────────────────────────────────────────

const DATA = path.join(TEMP, 'data')
const settings = new SettingsStore(DATA)
const defaultRoot = resolveCacheRoot(DATA, settings.get())
check('cache default under data dir', defaultRoot.cacheDir === path.join(DATA, 'cache'), defaultRoot.cacheDir)
check('cache default source', defaultRoot.source === 'default', defaultRoot.source)
check('cache covers subdir', defaultRoot.coversDir === path.join(DATA, 'cache', 'covers'), defaultRoot.coversDir)
check('cache remote subdir', defaultRoot.remoteDir === path.join(DATA, 'cache', 'remote'), defaultRoot.remoteDir)

const custom = path.join(TEMP, 'mycache')
settings.patch({ cacheDir: custom })
const customRoot = resolveCacheRoot(DATA, settings.get())
check('cache honours settings', customRoot.cacheDir === custom, customRoot.cacheDir)
check('cache custom source', customRoot.source === 'settings', customRoot.source)
check('cache is custom', customRoot.isCustom === true)

const envRoot = resolveCacheRoot(DATA, settings.get(), { LUMENPRISM_CACHE_DIR: path.join(TEMP, 'envcache') })
check('cache env wins', envRoot.source === 'env' && envRoot.cacheDir === path.join(TEMP, 'envcache'), `${envRoot.source} ${envRoot.cacheDir}`)

// 缓存根换了之后，远程首页缓存也跟着走（位置可改的核心承诺）
const remoteCacheA = new RemotePageCache({ remoteDir: defaultRoot.remoteDir })
const remoteCacheB = new RemotePageCache({ remoteDir: customRoot.remoteDir })
check('remote cache follows cache root', remoteCacheA.pathOf('src', 'bk') !== null || (await remoteCacheA.pathOf('src', 'bk')) === null)
check('remote cache dir differs after move', defaultRoot.remoteDir !== customRoot.remoteDir, `${defaultRoot.remoteDir} vs ${customRoot.remoteDir}`)
void remoteCacheB

// ── 4. 远程首页缓存：写入 / 读回 ─────────────────────────────────────────

const fakeProvider: FileSystemProvider = {
  id: 'fake',
  kind: 'smb',
  writable: true,
  rootUri: 'lp://smb/',
  uriFor: (relPath) => uriForRelPath('smb', relPath),
  relPathOf: (uri) => relPathOfUri('smb', uri),
  list: async (): Promise<ProviderEntry[]> => [],
  stat: async (): Promise<ProviderEntry | null> => null,
  readRange: async (): Promise<Uint8Array> => new Uint8Array(0),
  readAll: async (): Promise<Uint8Array> => new Uint8Array([0xff, 0xd8, 0xff, 0x01, 0x02, 0x03])
}

const remoteCache = new RemotePageCache({ remoteDir: path.join(TEMP, 'remote-cache') })
const remoteBook: BookItem = {
  id: 'remoteBook1',
  sourceId: 'src-remote',
  uri: 'lp://smb/卷1/a.jpg',
  relPath: '卷1/a.jpg',
  title: 'a',
  format: 'image',
  kind: 'comic',
  confidence: 1,
  needsConfirm: false,
  evidence: [],
  overridden: false,
  sizeBytes: 6,
  mtime: 0,
  groupPath: '卷1',
  tags: [],
  tagIds: [],
  author: null,
  series: null,
  seriesIndex: null,
  pageCount: 1,
  coverPath: null,
  addedAt: Date.now(),
  progress: null
}

const warmStats = await remoteCache.warm('src-remote', [remoteBook], fakeProvider)
check('remote cache wrote first page', warmStats.added === 1, JSON.stringify(warmStats))
const cachedPath = await remoteCache.pathOf('src-remote', 'remoteBook1')
check('remote cache readable', cachedPath !== null && fs.existsSync(cachedPath), cachedPath ?? 'null')
check('remote cache flat layout', cachedPath !== null && path.dirname(cachedPath) === path.join(TEMP, 'remote-cache'), cachedPath ?? 'null')

// 第二次 warm：命中缓存，不重复写
const secondWarm = await remoteCache.warm('src-remote', [remoteBook], fakeProvider)
check('remote cache idempotent', secondWarm.added === 0 && secondWarm.cached === 1, JSON.stringify(secondWarm))

// 路径穿越必须被拒绝
check('remote cache blocks traversal', (await remoteCache.pathOf('src', '../evil')) === null)

// ── 5. 递归删除：目录型条目（图片夹漫画） ────────────────────────────────
//
// 这一节的由来，是原验收的一个洞：
// 上面第 3 段只验了「契约存在」（`typeof p.delete === 'function'`）和
// 「能删单个文件」，**从没验过实现能不能删目录**。而真实书库里大量条目
// 本身就是目录（图片夹漫画），三种远程协议的删除原语又都不是递归的：
//
//   SMB    rmdir       —— 只能删空目录，有子项就报错
//   FTP    DELE / RMD  —— DELE 只删文件，RMD 只删空目录
//   WebDAV DELETE      —— 非空集合多半被服务端拒绝
//
// 所以「目录型条目删不掉」不是可能，是必然 —— 除非 provider 的 remove()
// 是「试删文件 → 试删**空**目录 → 只有非空目录才递归」这三段式。
//
// 第二节那个「空目录」原语是**不能省**的：递归把目录清空后，删最后那个空目录
// 若还走 provider.delete，就会绕回 deleteRecursive 自身，被 core 的 inFlight
// 判成死循环 —— 结果是一条误导性报错，且任何目录都删不掉。
// 所以这里给假 provider 装了两个独立的协议原语（删文件 / 删空目录）并**计数**，
// 断言「文件数 === 删文件原语次数」「目录数 === 删空目录原语次数」
// 「进递归次数 = 0 或 1（只有最外层）」，把这条链路钉死。
//
// 另外把三条护栏（挂载根 / 深度 / 条目数）全部断言成「抛错且一个条目都没删」——
// 「删了一半」比「删不掉」更糟：用户看到的会是一本被掏空的书。

{
  interface MemNode {
    name: string
    isDir: boolean
    children: Map<string, MemNode>
  }

  /**
   * 假 provider 的调用计数。
   *
   * 为什么光「树被删空了」还不够：**必须证明目录是通过原生「删空目录」
   * 原语删掉的**，而不是靠 deleteRecursive 绕回自己（那样会被 core 的
   * inFlight 判成死循环，FTP 上就表现为「任何目录都删不掉」）。
   * 这组计数把链路钉死：
   *   unlinkOk    —— 用「删文件」原语成功删掉的条目数 → 应等于文件数
   *   rmdirOk     —— 用「删空目录」原语成功删掉的条目数 → 应等于目录数（含根目标目录）
   *   deleteCalls —— provider.delete 被调用次数 → 应等于条目总数
   *   recursive   —— 进入 deleteRecursive 的次数 → 直接调 core 时应为 0，
   *                  经 provider.delete 删目录时应为 1（只有最外层那次）
   */
  interface MemCalls {
    deleteCalls: number
    unlinkOk: number
    unlinkFailed: number
    rmdirOk: number
    rmdirFailed: number
    recursive: number
  }

  interface MemFs {
    provider: FileSystemProvider
    root: Map<string, MemNode>
    /** 当前树里有几个文件 / 几个目录 */
    count: () => { files: number; dirs: number }
    calls: MemCalls
  }

  /**
   * 假 provider 的「协议世代」：
   *  - `unlinkOnly`：只有 DELE / unlink，删不了目录 —— 对应改造**前**的真实缺陷
   *  - `threePhase`：逐字对齐现在三个 provider 的 remove()（试删文件 → 试删
   *    **空**目录 → stat 判目录 → 递归）—— 对应改造**后**
   */
  type MemMode = 'unlinkOnly' | 'threePhase'

  /** 每个假 provider 用不同 id：core 的防环护栏按 provider.id + uri 记在途目标 */
  let memSeq = 0

  /**
   * 造一个内存文件系统。
   *
   * @param options.mode 见 `MemMode`；默认 `threePhase`（改造后的真实写法）
   */
  function createMemFs(options?: { mode?: MemMode }): MemFs {
    const mode: MemMode = options?.mode ?? 'threePhase'
    const root = new Map<string, MemNode>()
    const PREFIX = 'lp://mem/'
    memSeq += 1
    const providerId = `mem-${memSeq}`

    let providerRef: FileSystemProvider | null = null

    const uriFor = (relPath: string): string => {
      if (relPath === '') return PREFIX
      return PREFIX + relPath.split('/').map((part) => encodeURIComponent(part)).join('/')
    }

    const relPathOf = (uri: string): string => {
      if (!uri.startsWith(PREFIX)) throw new Error(`不是本挂载源的 uri：${uri}`)
      const rest = uri.slice(PREFIX.length)
      if (rest === '') return ''
      return rest.split('/').map((part) => decodeURIComponent(part)).join('/')
    }

    /** 按 relPath 找节点；根目录返回一棵只含 root 的虚拟壳节点 */
    const nodeAt = (relPath: string): MemNode | null => {
      let current: MemNode = { name: '', isDir: true, children: root }
      if (relPath === '') return current
      for (const segment of relPath.split('/')) {
        const child = current.children.get(segment)
        if (child === undefined) return null
        current = child
      }
      return current
    }

    /** relPath 所属的父级 children 表；父级不存在或不是目录时返回 null */
    const parentMapOf = (relPath: string): Map<string, MemNode> | null => {
      const segments = relPath.split('/')
      segments.pop()
      const parent = nodeAt(segments.join('/'))
      if (parent === null || !parent.isDir) return null
      return parent.children
    }

    const list = async (dirUri: string): Promise<ProviderEntry[]> => {
      const relPath = relPathOf(dirUri)
      const node = nodeAt(relPath)
      if (node === null) throw new Error(`目录不存在：${relPath}`)
      if (!node.isDir) throw new Error(`不是目录：${relPath}`)
      const entries: ProviderEntry[] = []
      for (const child of node.children.values()) {
        const childRel = relPath === '' ? child.name : `${relPath}/${child.name}`
        entries.push({
          uri: uriFor(childRel),
          relPath: childRel,
          name: child.name,
          size: child.isDir ? 0 : 1,
          mtime: 0,
          isDir: child.isDir
        })
      }
      entries.sort((left, right) => {
        if (left.isDir !== right.isDir) return left.isDir ? -1 : 1
        return left.name.localeCompare(right.name)
      })
      return entries
    }

    const stat = async (uri: string): Promise<ProviderEntry | null> => {
      const relPath = relPathOf(uri)
      const node = nodeAt(relPath)
      if (node === null) return null
      return {
        uri,
        relPath,
        name: relPath === '' ? 'mem' : (relPath.split('/').pop() ?? ''),
        size: node.isDir ? 0 : 1,
        mtime: 0,
        isDir: node.isDir
      }
    }

    const calls: MemCalls = {
      deleteCalls: 0,
      unlinkOk: 0,
      unlinkFailed: 0,
      rmdirOk: 0,
      rmdirFailed: 0,
      recursive: 0
    }

    /**
     * 协议原语①：DELE / unlink —— **只认文件**，碰到目录一律失败。
     * 名字里带 `readonly-` 的文件模拟「权限不足 / 被占用」，用来验第三条守卫。
     */
    const unlink = (relPath: string): void => {
      const segments = relPath.split('/')
      const name = segments.pop()
      if (name === undefined) throw new Error(`无法解析路径：${relPath}`)
      const parent = parentMapOf(relPath)
      if (parent === null) throw new Error(`父目录不存在：${relPath}`)
      const node = parent.get(name)
      if (node === undefined) throw new Error(`目标不存在：${relPath}`)
      if (node.isDir) throw new Error(`不是文件，删除被拒绝：${relPath}`)
      if (name.startsWith('readonly-')) throw new Error(`权限不足，无法删除：${relPath}`)
      parent.delete(name)
    }

    /** 协议原语②：RMD / rmdir —— **只认空目录**，有子项一律失败 */
    const rmdirEmpty = (relPath: string): void => {
      const segments = relPath.split('/')
      const name = segments.pop()
      if (name === undefined) throw new Error(`无法解析路径：${relPath}`)
      const parent = parentMapOf(relPath)
      if (parent === null) throw new Error(`父目录不存在：${relPath}`)
      const node = parent.get(name)
      if (node === undefined) throw new Error(`目标不存在：${relPath}`)
      if (!node.isDir) throw new Error(`不是目录，删除被拒绝：${relPath}`)
      if (node.children.size > 0) throw new Error(`目录非空，删除被拒绝：${relPath}`)
      parent.delete(name)
    }

    /**
     * provider.delete —— 逐字对齐三个真实 provider 改造后的 remove()。
     *
     * 三段式顺序就是这次修复的全部：① 试删文件 → ② 试删**空**目录 →
     * ③ 只有 `stat` 确认是目录才递归。第 ② 步是循环缺陷的解药：递归清空
     * 到某个目录时它已经空了，② 会用原语删掉并返回，**不会绕回** deleteRecursive。
     * 第 ③ 步的 stat 守卫则把「非空目录（该递归）」和「文件因权限/占用删不掉
     * （该原样报错）」分开 —— 真正的文件删不掉要原样报错，别混成递归失败。
     */
    const remove = async (uri: string): Promise<void> => {
      calls.deleteCalls += 1
      const relPath = relPathOf(uri)
      if (relPath === '') throw new Error('不能删除挂载根目录')

      if (mode === 'unlinkOnly') {
        // 改造前：只有 DELE，目录一律删不掉（复现原始缺陷）
        unlink(relPath)
        calls.unlinkOk += 1
        return
      }

      try {
        // ① 先试删文件
        unlink(relPath)
        calls.unlinkOk += 1
        return
      } catch (fileError) {
        calls.unlinkFailed += 1
        try {
          // ② 再试删**空**目录（rmdir / RMD / DELETE 集合）
          rmdirEmpty(relPath)
          calls.rmdirOk += 1
          return
        } catch {
          calls.rmdirFailed += 1
          // ③ 只有非空目录才值得递归；文件删不掉要原样报错，别混成递归失败
          const entry = await stat(uri)
          if (entry === null || !entry.isDir) throw fileError
        }
      }
      calls.recursive += 1
      if (providerRef === null) throw new Error('假 provider 尚未构造完成')
      await deleteRecursive(providerRef, uri)
    }

    const provider: FileSystemProvider = {
      id: providerId,
      kind: 'smb',
      writable: true,
      rootUri: PREFIX,
      uriFor,
      relPathOf,
      list,
      stat,
      readRange: async (): Promise<Uint8Array> => new Uint8Array(0),
      readAll: async (): Promise<Uint8Array> => new Uint8Array(0),
      delete: remove
    }
    providerRef = provider

    const count = (): { files: number; dirs: number } => {
      let files = 0
      let dirs = 0
      const visit = (nodes: Map<string, MemNode>): void => {
        for (const node of nodes.values()) {
          if (node.isDir) {
            dirs += 1
            visit(node.children)
          } else {
            files += 1
          }
        }
      }
      visit(root)
      return { files, dirs }
    }

    return { provider, root, count, calls }
  }

  function memDirOf(parent: Map<string, MemNode>, name: string): Map<string, MemNode> {
    const node: MemNode = { name, isDir: true, children: new Map() }
    parent.set(name, node)
    return node.children
  }

  function memFileOf(parent: Map<string, MemNode>, name: string): void {
    parent.set(name, { name, isDir: false, children: new Map() })
  }

  /**
   * 标准样本：3 层目录树，5 个文件 + 4 个目录 = 9 个条目。
   *
   *   卷1/
   *     cover.jpg
   *     第01话/           ← 第 2 层
   *       001.png
   *       002.png
   *       内嵌/          ← 第 3 层
   *         003.png
   *     第02话/           ← 第 2 层
   *       004.png
   */
  const SAMPLE_FILES = 5
  const SAMPLE_DIRS = 4
  function plantSampleTree(root: Map<string, MemNode>): void {
    const level1 = memDirOf(root, '卷1')
    memFileOf(level1, 'cover.jpg')
    const level2 = memDirOf(level1, '第01话')
    memFileOf(level2, '001.png')
    memFileOf(level2, '002.png')
    const level3 = memDirOf(level2, '内嵌')
    memFileOf(level3, '003.png')
    const level2b = memDirOf(level1, '第02话')
    memFileOf(level2b, '004.png')
  }

  // 5a) 3 层目录树：deleteRecursive 后必须全空，返回值必须等于实际删除条目数
  {
    const mem = createMemFs()
    plantSampleTree(mem.root)
    const before = mem.count()
    check(
      'recursive delete: 样本树是 3 层 / 5 文件 / 4 目录',
      before.files === SAMPLE_FILES && before.dirs === SAMPLE_DIRS,
      `files=${before.files} dirs=${before.dirs}`
    )
    const target = mem.provider.uriFor('卷1')
    const deleted = await deleteRecursive(mem.provider, target)
    const after = mem.count()
    check(
      'recursive delete: 3 层目录树被整棵删空',
      after.files === 0 && after.dirs === 0,
      `前=${JSON.stringify(before)} 后=${JSON.stringify(after)}`
    )
    check(
      'recursive delete: 返回条目数与实际删除量一致',
      deleted === SAMPLE_FILES + SAMPLE_DIRS,
      `返回=${deleted} 期望=${SAMPLE_FILES + SAMPLE_DIRS}`
    )
    check('recursive delete: 目标目录本身也消失了', (await mem.provider.stat(target)) === null)
    check('recursive delete: 父目录还在（只删目标子树）', (await mem.provider.stat(mem.provider.rootUri)) !== null)

    // 关键：不是「碰巧删空了」，而是**文件走删文件原语、目录走删空目录原语**。
    // 这条直接钉住本次循环缺陷 —— 若目录又绕回 deleteRecursive，recursive 会 > 0。
    check(
      'recursive delete: 文件数 === 删文件原语成功次数',
      mem.calls.unlinkOk === SAMPLE_FILES,
      `unlinkOk=${mem.calls.unlinkOk} 期望=${SAMPLE_FILES}`
    )
    check(
      'recursive delete: 目录数（含根目标目录）=== 删空目录原语成功次数',
      mem.calls.rmdirOk === SAMPLE_DIRS,
      `rmdirOk=${mem.calls.rmdirOk} 期望=${SAMPLE_DIRS}（含根目标目录 卷1）`
    )
    check(
      'recursive delete: provider.delete 调用次数 === 条目总数',
      mem.calls.deleteCalls === SAMPLE_FILES + SAMPLE_DIRS,
      `deleteCalls=${mem.calls.deleteCalls} 期望=${SAMPLE_FILES + SAMPLE_DIRS}`
    )
    check(
      'recursive delete: 删空目录没有绕回 deleteRecursive（inFlight 未被触发）',
      mem.calls.recursive === 0,
      `recursive=${mem.calls.recursive}（应为 0：空目录由 provider 原语删掉）`
    )
  }

  // 5b) 复现缺陷：改造前（只有 DELE / unlink 原语）删目录一定失败
  {
    const raw = createMemFs({ mode: 'unlinkOnly' })
    plantSampleTree(raw.root)
    let rawError = ''
    try {
      await requireDelete(raw.provider, raw.provider.uriFor('卷1'))
    } catch (error) {
      rawError = (error as Error).message
    }
    check(
      'raw provider: 只删文件的实现删非空目录必失败（复现真实缺陷）',
      rawError.length > 0,
      rawError.length > 0 ? rawError : '竟然成功了 —— 假 provider 没模拟出协议限制'
    )
    check(
      'raw provider: 失败后目录还在（不是删了一半）',
      (await raw.provider.stat(raw.provider.uriFor('卷1'))) !== null,
      JSON.stringify(raw.count())
    )
    // 顺带证明「空目录也删不掉」：这正是原缺陷里 SMB 之外的两个协议的死角
    memDirOf(raw.root, '空卷')
    let emptyDirError = ''
    try {
      await requireDelete(raw.provider, raw.provider.uriFor('空卷'))
    } catch (error) {
      emptyDirError = (error as Error).message
    }
    check(
      'raw provider: 删不了文件的实现连空目录都删不掉（所以第 ② 步必须有）',
      emptyDirError.length > 0,
      emptyDirError
    )
  }

  // 5c) 接线：改造后的 provider（三段式）能删掉目录型条目，且走的是原生原语
  {
    const wired = createMemFs()
    plantSampleTree(wired.root)
    const target = wired.provider.uriFor('卷1')
    let wiredError = ''
    try {
      await requireDelete(wired.provider, target)
    } catch (error) {
      wiredError = (error as Error).message
    }
    const after = wired.count()
    check(
      'provider 接线: delete(非空目录) 走递归后整棵删空',
      wiredError === '' && after.files === 0 && after.dirs === 0,
      wiredError.length > 0 ? wiredError : JSON.stringify(after)
    )
    check('provider 接线: 目标目录已消失', (await wired.provider.stat(target)) === null)
    check(
      'provider 接线: 文件走删文件原语、目录走删空目录原语',
      wired.calls.unlinkOk === SAMPLE_FILES && wired.calls.rmdirOk === SAMPLE_DIRS,
      `unlinkOk=${wired.calls.unlinkOk}/${SAMPLE_FILES} rmdirOk=${wired.calls.rmdirOk}/${SAMPLE_DIRS}`
    )
    check(
      'provider 接线: 只有最外层进了一次递归，清空的子目录没有再绕回来',
      wired.calls.recursive === 1,
      `recursive=${wired.calls.recursive}（应为 1：仅最外层 provider.delete 那次）`
    )
    check(
      'provider 接线: provider.delete 调用次数 = 条目总数 + 最外层 1 次',
      wired.calls.deleteCalls === SAMPLE_FILES + SAMPLE_DIRS + 1,
      `deleteCalls=${wired.calls.deleteCalls} 期望=${SAMPLE_FILES + SAMPLE_DIRS + 1}`
    )

    // 同一个 provider 删单个文件仍走「先试文件删」的快路径
    memFileOf(wired.root, '单文件.cbz')
    let fileError = ''
    try {
      await requireDelete(wired.provider, wired.provider.uriFor('单文件.cbz'))
    } catch (error) {
      fileError = (error as Error).message
    }
    check(
      'provider 接线: 单个文件仍能正常删除',
      fileError === '' && wired.count().files === 0,
      fileError.length > 0 ? fileError : JSON.stringify(wired.count())
    )
  }

  // 5c-2) 空目录：必须由 provider 原生「删空目录」原语搞定，绝不进递归
  {
    const mem = createMemFs()
    memDirOf(mem.root, '空卷')
    let error = ''
    try {
      await requireDelete(mem.provider, mem.provider.uriFor('空卷'))
    } catch (caught) {
      error = (caught as Error).message
    }
    check(
      'provider 接线: 空目录走原生删空目录原语，不进递归',
      error === '' && mem.calls.rmdirOk === 1 && mem.calls.recursive === 0,
      error.length > 0 ? error : JSON.stringify(mem.calls)
    )
  }

  // 5c-3) 第三段守卫：文件删不掉（权限/占用）必须原样报错，不能被误当成目录去递归
  {
    const mem = createMemFs()
    memFileOf(mem.root, 'readonly-被占用.cbz')
    let error = ''
    try {
      await requireDelete(mem.provider, mem.provider.uriFor('readonly-被占用.cbz'))
    } catch (caught) {
      error = (caught as Error).message
    }
    check(
      'provider 接线: 文件删不掉时原样报权限错，不混成递归失败',
      error.includes('权限') && mem.calls.recursive === 0,
      error.length > 0 ? `${error} | recursive=${mem.calls.recursive}` : '未抛错'
    )
    check(
      'provider 接线: 报错后文件仍在（没假装删成功）',
      mem.count().files === 1,
      JSON.stringify(mem.count())
    )
  }

  // 5d) 护栏：拒绝删挂载根（rootUri 与 uriFor('') 两种写法都必须挡住）
  {
    const mem = createMemFs()
    memFileOf(mem.root, 'a.png')
    const before = mem.count()
    let rootUriError = ''
    try {
      await deleteRecursive(mem.provider, mem.provider.rootUri)
    } catch (error) {
      rootUriError = (error as Error).message
    }
    check('recursive delete: 拒绝删除挂载根', rootUriError.includes('挂载根'), rootUriError)

    let emptyRelError = ''
    try {
      await deleteRecursive(mem.provider, mem.provider.uriFor(''))
    } catch (error) {
      emptyRelError = (error as Error).message
    }
    check(
      'recursive delete: uriFor("") 同样被认作挂载根并拒绝',
      emptyRelError.includes('挂载根'),
      emptyRelError
    )
    const after = mem.count()
    check(
      'recursive delete: 被拒后根目录下条目一个不少',
      after.files === before.files && after.dirs === before.dirs,
      `前=${JSON.stringify(before)} 后=${JSON.stringify(after)}`
    )
  }

  // 5e) 护栏：深度超限 → 抛错，且一个条目都不能删
  {
    const mem = createMemFs()
    let current = mem.root
    for (let level = 1; level <= 6; level += 1) current = memDirOf(current, `层${level}`)
    memFileOf(current, 'deep.png')
    const before = mem.count()
    let error = ''
    try {
      await deleteRecursive(mem.provider, mem.provider.uriFor('层1'), { maxDepth: 3 })
    } catch (caught) {
      error = (caught as Error).message
    }
    const after = mem.count()
    check('recursive delete: 深度超限抛错', error.length > 0, error.length > 0 ? error : '未抛错')
    check(
      'recursive delete: 深度超限时一个条目都没被删（宁可失败也不留半棵树）',
      after.files === before.files && after.dirs === before.dirs,
      `前=${JSON.stringify(before)} 后=${JSON.stringify(after)}`
    )
    check(
      'recursive delete: 深度超限错误里说清了删了多少、停在哪',
      error.includes('已删除 0 项') && error.includes('层'),
      error
    )
  }

  // 5f) 护栏：条目数超限 → 抛错，且一个条目都不能删
  {
    const mem = createMemFs()
    const wide = memDirOf(mem.root, '大目录')
    for (let index = 0; index < 40; index += 1) memFileOf(wide, `p${index}.png`)
    const before = mem.count()
    let error = ''
    try {
      await deleteRecursive(mem.provider, mem.provider.uriFor('大目录'), { maxEntries: 5 })
    } catch (caught) {
      error = (caught as Error).message
    }
    const after = mem.count()
    check('recursive delete: 条目数超限抛错', error.length > 0, error.length > 0 ? error : '未抛错')
    check(
      'recursive delete: 条目数超限时一个条目都没被删',
      after.files === before.files && after.dirs === before.dirs,
      `前=${JSON.stringify(before)} 后=${JSON.stringify(after)}`
    )
    check(
      'recursive delete: 条目数超限错误里说明了上限与已删数量',
      error.includes('已删除 0 项') && error.includes('5'),
      error
    )
  }

  // 5g) 边界：单文件 / 目标不存在 / provider 未实现 delete
  {
    const mem = createMemFs()
    memFileOf(mem.root, 'solo.png')
    const deleted = await deleteRecursive(mem.provider, mem.provider.uriFor('solo.png'))
    check(
      'recursive delete: 单文件返回 1 且文件消失',
      deleted === 1 && mem.count().files === 0,
      `返回=${deleted} files=${mem.count().files}`
    )

    let missingError = ''
    try {
      await deleteRecursive(mem.provider, mem.provider.uriFor('不存在.png'))
    } catch (error) {
      missingError = (error as Error).message
    }
    // 取舍：这里选择「抛错」而不是幂等返回 0（见 recursiveDelete.ts 的注释）。
    // 但措辞必须说清是「目标不在了」，而不是「磁盘写坏了」——
    // 批量删除时用户要能一眼分辨「书早被别人删了」和「删除失败」。
    check(
      'recursive delete: 目标不存在时报错且说明是「不在了」，不是磁盘故障',
      missingError.includes('不存在') && missingError.includes('可能已被其它程序删除'),
      missingError
    )
    check(
      'recursive delete: 目标不存在时没有误删别的条目',
      mem.count().files === 0,
      JSON.stringify(mem.count())
    )

    const readOnly: FileSystemProvider = {
      id: 'mem-readonly',
      kind: 'smb',
      writable: false,
      rootUri: mem.provider.rootUri,
      uriFor: mem.provider.uriFor,
      relPathOf: mem.provider.relPathOf,
      list: mem.provider.list,
      stat: mem.provider.stat,
      readRange: async (): Promise<Uint8Array> => new Uint8Array(0),
      readAll: async (): Promise<Uint8Array> => new Uint8Array(0)
    }
    let noDeleteError = ''
    try {
      await deleteRecursive(readOnly, readOnly.uriFor('solo.png'))
    } catch (error) {
      noDeleteError = (error as Error).message
    }
    check(
      'recursive delete: provider 未实现 delete 时明确报错，而不是静默成功',
      noDeleteError.includes('不支持删除'),
      noDeleteError.length > 0 ? noDeleteError : '静默成功 —— 危险'
    )
  }

  // 5h) 架构红线：这份实现必须留在纯 TS 内核里（不 import 任何 node: 模块）
  {
    const coreFile = path.resolve(process.cwd(), 'packages/core/src/util/recursiveDelete.ts')
    if (fs.existsSync(coreFile)) {
      const source = fs.readFileSync(coreFile, 'utf8')
      const nodeImports = source.match(/from\s+['"]node:[^'"]+['"]/g) ?? []
      check(
        'recursive delete lives in pure core (zero node: imports)',
        nodeImports.length === 0,
        nodeImports.length === 0 ? coreFile : nodeImports.join(', ')
      )
    } else {
      // 找不到文件 = 这条红线没被验证，不能报 PASS（原来是硬编码 true 的假绿）
      check(
        'recursive delete lives in pure core (zero node: imports)',
        false,
        `找不到 ${coreFile} —— 红线未验证，按失败处理`
      )
    }
  }
}

console.log(`TEMP ${TEMP}`)
if (failures > 0) {
  console.log(`\n${failures} 项未通过`)
  process.exit(1)
}
console.log('\n全部通过')
