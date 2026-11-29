/**
 * 独立复核脚本：四期扫描语义（schema v3）的真实验收。
 *
 * 验证点（对应用户需求）：
 *  1. 目录分组：本地书库下顶层目录成为 groupPath，书架可按「连载 / 短篇 / …」分组显示
 *  2. 目录型漫画：文件夹里只有图片才算漫画，页数 = 图片数，大小 = 图片字节和
 *  3. EPUB 漫画：vol.moe 风格的图片型 EPUB 判为 comic，spine 顺序出页可翻
 *  4. 标签 / 作者 / 系列字段随扫描落库，meta 覆盖表在重扫时不被冲掉
 *
 * 安全边界：临时书库写在系统临时目录，绝不碰项目里的 data。
 * 真实书库段（目录分组 / 目录名正则 / EPUB 判定）依赖外部样本：
 *   设 `LUMEN_VERIFY_LIBRARY=<书库根>`（其下需有 benzi / mh / xs 三个子目录）才跑，
 *   不设或目录不存在时逐段 SKIP —— 源码里不写死任何本机路径。
 * 运行方式：
 *   npx esbuild tools/verify-scan-v3.ts --bundle --platform=node --format=esm --outfile=.tmp/verify-scan-v3.mjs && node .tmp/verify-scan-v3.mjs
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEpubPageSource } from '@reader/core'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { LibraryStore, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { Scanner } from '../apps/desktop/src/main/library/scanner'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-scan-'))

/** 真实书库根（可选）：只从环境变量取，缺失时返回空串让各段自然 SKIP。 */
const LIBRARY_ROOT = process.env['LUMEN_VERIFY_LIBRARY'] ?? ''
const BENZI_ROOT = LIBRARY_ROOT === '' ? '' : path.join(LIBRARY_ROOT, 'benzi')
const MH_ROOT = LIBRARY_ROOT === '' ? '' : path.join(LIBRARY_ROOT, 'mh')
const XS_ROOT = LIBRARY_ROOT === '' ? '' : path.join(LIBRARY_ROOT, 'xs')

/**
 * 从 `libraryStore.ts` 源码读出当前的 `SNAPSHOT_VERSION`。
 *
 * ★ 为什么不用硬编码：schema 版本每加一个字段就 +1
 *   （v3 progress 分离 / v5 标签树与合集 / v6 coverAspect …）。
 *   断言里写死版本号 ⇒ **每次升 schema 都红一轮**，那个红不是「行为坏了」，
 *   于是人开始习惯性改断言 —— 断言就失去了意义。
 *   抓不到就报错（不静默退回默认值：那是「断言悄悄失效」的开始）。
 */
function readSnapshotVersionFromSource(): number {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.join(here, '../apps/desktop/src/main/store/libraryStore.ts'),
    path.join(here, '../../apps/desktop/src/main/store/libraryStore.ts')
  ]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    const m = /const\s+SNAPSHOT_VERSION\s*=\s*(\d+)/.exec(fs.readFileSync(candidate, 'utf8'))
    if (m !== null) return Number(m[1])
  }
  console.log('FAIL 读取 SNAPSHOT_VERSION :: 未找到 libraryStore.ts')
  failed += 1
  return -1
}

let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  const tag = ok ? 'PASS' : 'FAIL'
  if (!ok) failed += 1
  console.log(`${tag} ${name}${detail ? ` :: ${detail}` : ''}`)
}

/** 封面服务 stub：不落盘、不抽取，扫描器只要求 pathOf/ensure 两个方法 */
const coverStub = {
  pathOf: async (): Promise<string | null> => null,
  ensure: async (): Promise<boolean> => false,
  remove: async (): Promise<void> => undefined,
  ingest: async (): Promise<string | null> => null,
  stats: async (): Promise<{ count: number; bytes: number }> => ({ count: 0, bytes: 0 })
}

const providers = new Map<string, ReturnType<typeof createLocalProvider>>()
const getProvider = (source: { uri: string }): ReturnType<typeof createLocalProvider> => {
  let provider = providers.get(source.uri)
  if (provider === undefined) {
    provider = createLocalProvider(source.uri)
    providers.set(source.uri, provider)
  }
  return provider
}

const store = new LibraryStore(ROOT)
/**
 * 目录名正则（模拟 settings.folderNamePattern）。
 *
 * 只在 xs 扫描时打开：真实目录名就是 `[完结][作者]书名` 的形态，
 * 用它验证「扫描器 → parseFolderName → BookItem」这条线真的通了。
 */
let folderNamePattern = ''
const scanner = new Scanner({
  store,
  getProvider,
  coverService: coverStub as never,
  emit: () => undefined,
  getFolderNamePattern: () => folderNamePattern
})

async function scanRoot(label: string, absolute: string): Promise<void> {
  if (!fs.existsSync(absolute)) {
    console.log(`SKIP ${label} :: ${absolute} 不存在`)
    return
  }
  const sourceId = sourceIdFor('local', absolute)
  store.addSource({
    id: sourceId,
    kind: 'local',
    label,
    uri: absolute,
    createdAt: Date.now()
  })
  const result = await scanner.scan(sourceId)
  console.log(
    `SCAN ${label} :: comic=${result.comic} novel=${result.novel} unsupported=${result.unsupported} pending=${result.pending} ms=${result.elapsedMs}`
  )
  for (const warning of result.warnings.slice(0, 3)) console.log(`  warn: ${warning}`)
}

async function main(): Promise<void> {
  // ── 1) 真实目录扫描 ───────────────────────────────────────────────
  await scanRoot('benzi', BENZI_ROOT)
  await scanRoot('mh', MH_ROOT)
  folderNamePattern =
    '^\\[(?<status>[^\\]]+)\\](?:\\[(?<author1>[^\\]]+)\\])?(?:\\[(?<author2>[^\\]]+)\\])?(?:\\[(?<author3>[^\\]]+)\\])?\\s*(?<title>.+)$'
  await scanRoot('xs', XS_ROOT)
  folderNamePattern = ''

  const books = store.listBooks()

  /*
   * 目录名正则 → 扫描结果 的端到端断言（不依赖具体书名）：
   * 凡是解析出 series 的书，status 与 author 必须同时落上 —— 三者来自同一条正则，
   * 只落一半说明分组语义又被拆散了。
   */
  const seriesBooks = XS_ROOT === '' ? [] : books.filter((book) => book.sourceId === sourceIdFor('local', XS_ROOT) && book.series !== null)
  if (XS_ROOT === '' || seriesBooks.length === 0) {
    console.log('SKIP 目录名正则 :: 没有样本（设 LUMEN_VERIFY_LIBRARY 指向含 xs 的书库根）')
  } else {
    check(
      '目录名正则：series / status / author 同时落库',
      seriesBooks.every((book) => book.status !== null && book.author !== null),
      `${seriesBooks.length} 本带系列名；样例=${seriesBooks[0] === undefined ? 'none' : `${seriesBooks[0].title} | ${seriesBooks[0].status} | ${seriesBooks[0].author}`}`
    )
  }
  // ★ 版本号从源码读，不写死 —— 升 schema 时这条断言不该跟着改
  //   （写死的话每次升版本都会红一轮，人会习惯性改断言，那就失去了断言的意义）
  const expectedVersion = readSnapshotVersionFromSource()
  check(
    'schema version matches source',
    store.schemaVersion === expectedVersion,
    `got=${String(store.schemaVersion)} want=${String(expectedVersion)}`
  )

  // ── 2) 分组语义：groupPath 覆盖所有顶层目录 ──────────────────────
  const groups = new Map<string, number>()
  for (const book of books) {
    const key = book.groupPath === '' ? '' : (book.groupPath.split('/')[0] ?? '')
    groups.set(key, (groups.get(key) ?? 0) + 1)
  }
  const benziBooks = books.filter((book) => book.sourceId === sourceIdFor('local', BENZI_ROOT))
  const benziGroups = new Set(
    benziBooks
      .filter((book) => book.groupPath !== '')
      .map((book) => book.groupPath.split('/')[0])
  )
  const onDisk = BENZI_ROOT === '' ? [] : fs
    .readdirSync(BENZI_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
  const missingGroups = onDisk.filter((name) => !benziGroups.has(name))
  if (BENZI_ROOT === '' || !fs.existsSync(BENZI_ROOT)) {
    console.log('SKIP benzi 分组 :: 没有样本（设 LUMEN_VERIFY_LIBRARY 指向含 benzi 的书库根）')
  } else {
    check(
      'benzi 顶层目录全部成为分组',
      missingGroups.length === 0,
      `磁盘 ${onDisk.length} 个目录 vs 分组 ${benziGroups.size} 个${missingGroups.length > 0 ? `，缺：${missingGroups.join('/')}` : ''}`
    )
  }
  console.log(`GROUPS benzi :: ${[...benziGroups].join(' / ')}`)
  console.log(`GROUPS all :: ${[...groups.entries()].map(([k, v]) => `${k === '' ? '(根)' : k}:${v}`).join(' · ')}`)

  // ── 3) 目录型漫画：页数 / 大小（benzi 实测全是 zip/cbz；folder 语义由 verify-core 覆盖） ──
  const folderComic = books.find((book) => book.format === 'folder')
  if (folderComic !== undefined) {
    const source = store.getSource(folderComic.sourceId)
    const provider = source !== null ? getProvider(source) : null
    if (provider !== null) {
      const children = await provider.list(folderComic.uri)
      const images = children.filter((child) => !child.isDir && /\.(jpg|jpeg|png|webp|gif|avif|bmp|jxl)$/i.test(child.name))
      check(
        'folder 漫画页数 = 目录图片数',
        folderComic.pageCount === images.length,
        `${folderComic.title}: ${folderComic.pageCount}P vs ${images.length} 图`
      )
      const imageBytes = images.reduce((sum, image) => sum + image.size, 0)
      check(
        'folder 漫画大小 = 图片字节和',
        folderComic.sizeBytes === imageBytes,
        `${folderComic.sizeBytes} vs ${imageBytes}`
      )
      console.log(`SAMPLE folder :: 「${folderComic.title}」 ${folderComic.pageCount}P / ${folderComic.sizeBytes}B / series=${folderComic.series ?? 'null'}`)
    }
  } else {
    console.log('SKIP folder-comic :: 本次扫描没有目录型漫画（benzi 全是 zip/cbz，folder 语义由 verify-core 覆盖）')
  }

  // ── 4) EPUB 漫画（图片 spine）：能按页翻 ─────────────────────────
  const epubComic = books.find((book) => book.format === 'epub' && book.kind === 'comic')
  if (epubComic !== undefined) {
    const source = store.getSource(epubComic.sourceId)
    check('epub 漫画所属源存在', source !== null, epubComic.sourceId)
    if (source !== null) {
      const provider = getProvider(source)
      const stats = await provider.stat(epubComic.uri)
      check('epub 漫画文件可 stat', stats !== null, epubComic.relPath)
      if (stats !== null) {
        const source2 = await createEpubPageSource({
          size: stats.size,
          range: (offset: number, length: number) => provider.readRange(epubComic.uri, offset, length)
        })
        const first = await source2.getPage(0)
        check(
          'epub 漫画第 1 页可解码',
          first.data.byteLength > 0 && first.mediaType.startsWith('image/'),
          `${first.mediaType} / ${first.data.byteLength}B / 共 ${source2.pageCount} 页`
        )
        console.log(`SAMPLE epub-comic :: 「${epubComic.title}」 ${source2.pageCount}P`)
        await source2.close()
      }
    }
  } else {
    console.log('SKIP epub-comic :: mh/xs 里没有图片型 EPUB')
  }

  // ── 4b) 带插图的文本小说必须是 novel（v4 抽样判据的核心回归点） ──
  const epubNovels = books.filter((book) => book.format === 'epub' && book.kind === 'novel')
  const epubComics = books.filter((book) => book.format === 'epub' && book.kind === 'comic')
  console.log(`EPUB 判定 :: comic=${epubComics.length} novel=${epubNovels.length}`)
  // xs 主体是文本小说：novel 应占绝对多数
  if (XS_ROOT !== '' && fs.existsSync(XS_ROOT)) {
    const xsSourceId = sourceIdFor('local', XS_ROOT)
    const xsEpubs = books.filter((book) => book.sourceId === xsSourceId && book.format === 'epub')
    const xsComic = xsEpubs.filter((book) => book.kind === 'comic').length
    check(
      'xs 文本 EPUB 不再被误判成漫画',
      xsComic <= Math.max(3, Math.floor(xsEpubs.length * 0.05)),
      `${xsComic}/${xsEpubs.length} 被判 comic`
    )
  }

  // ── 5) 小说 EPUB 的作者回填 ──────────────────────────────────────
  const withAuthor = books.filter((book) => book.kind === 'novel' && book.author !== null)
  console.log(`AUTHOR :: ${withAuthor.length}/${books.filter((book) => book.kind === 'novel').length} 本小说带作者`)
  console.log(`SAMPLE author :: ${withAuthor.slice(0, 3).map((book) => `「${book.title}」→${book.author}`).join(' · ')}`)

  // ── 6) meta 覆盖表：打标签后重扫不丢 ─────────────────────────────
  const target = books[0]
  if (target !== undefined) {
    const patched = store.updateMeta(target.id, { tags: ['验收'], author: '测试作者' })
    check('setMeta 生效', patched !== null && patched.tags.includes('验收') && patched.author === '测试作者', target.title)
    // 重扫同一源：meta 必须保留
    await scanner.scan(target.sourceId)
    const after = store.getBook(target.id)
    check(
      '重扫不冲掉标签/作者',
      after !== null && after.tags.includes('验收') && after.author === '测试作者',
      after?.title ?? ''
    )
    // progress 分离：主库 books 里没有 progress 字段
    store.flush()
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'library.json'), 'utf8')) as {
      books: Array<Record<string, unknown>>
    }
    check('落盘 books 不含 progress', raw.books.every((book) => !('progress' in book)))
  }

  // ── 7) 远程边界：0 字节占位 & 目录全列失败不盖章 ─────────────────
  /*
   * 这两条都来自真实 NAS 故障：
   *  ① 共享里 575/581 个文件是 0 字节占位，旧逻辑会去读中央目录，最后报「损坏」；
   *  ② SMB 协商被对端 reset 时，根目录一次都没列出来，旧逻辑仍把 classifierVersion
   *     写成最新，导致下次启动再也不重扫，书架永远卡在 unknown。
   */
  const edgeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-scan-edge-'))
  const emptyZip = path.join(edgeRoot, 'empty.zip')
  fs.writeFileSync(emptyZip, '')
  const edgeSourceId = sourceIdFor('local', edgeRoot)
  store.addSource({
    id: edgeSourceId,
    kind: 'local',
    label: 'empty',
    uri: edgeRoot,
    createdAt: Date.now()
  })
  await scanner.scan(edgeSourceId)
  const emptyBook = store.listBooks().find((book) => book.sourceId === edgeSourceId)
  check(
    '0 字节文件直接判未同步，不再报「损坏」',
    emptyBook !== undefined &&
      emptyBook.format === 'unknown' &&
      emptyBook.kind === 'unsupported' &&
      (emptyBook.evidence[0] ?? '').includes('0 字节'),
    emptyBook === undefined ? '没有落库' : `${emptyBook.format}/${emptyBook.kind} ${emptyBook.evidence[0] ?? ''}`
  )

  const failStore = new LibraryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'lp-scan-fail-')))
  const failSourceId = 'fail-source'
  failStore.addSource({
    id: failSourceId,
    kind: 'smb',
    label: 'fail',
    uri: 'smb://192.168.1.x/share',
    createdAt: Date.now()
  })
  const beforeVersion = failStore.getSource(failSourceId)?.classifierVersion ?? null
  const failingScanner = new Scanner({
    store: failStore,
    getProvider: (() => ({
      list: async () => {
        throw new Error('read ECONNRESET')
      }
    })) as never,
    coverService: coverStub as never,
    emit: () => undefined,
    getFolderNamePattern: () => ''
  })
  const failResult = await failingScanner.scan(failSourceId)
  check(
    '目录一次都没列出来时不推进 classifierVersion（下次启动还能重扫）',
    (failStore.getSource(failSourceId)?.classifierVersion ?? null) === beforeVersion &&
      failResult.warnings.some((warning) => warning.includes('不更新分类器版本')),
    `version=${String(failStore.getSource(failSourceId)?.classifierVersion)} warnings=${failResult.warnings.join(' | ')}`
  )

  console.log(`TEMP ${ROOT}`)
  if (failed > 0) {
    console.log(`RESULT ${failed} 项失败`)
    process.exitCode = 1
  } else {
    console.log('RESULT 全部通过')
  }
}

void main()
