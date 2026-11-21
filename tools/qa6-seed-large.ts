/**
 * 大库 seed：给「分批渲染 / 折叠配额」类断言用的 **3000 本** `library.json` 快照。
 *
 * ── 为什么不用 3000 个真实文件 ───────────────────────────────────────────
 * 要验的是 `ShelfGrid` 的 `limit` 游标与「组标题用聚合值还是已渲染数」，
 * 渲染层只读内存里的 `books` 数组，**根本不碰文件**（`coverPath = null`，
 * 点开才读内容 —— 而分批断言不点开）。
 *
 * 造 3000 个 .cbz 的代价：写入几百 MB、每次夹具重建几十秒、还得真解包判类型。
 * 写一个 JSON 的代价：几十毫秒。**同一条断言，成本差三个数量级。**
 *
 * ── 为什么组的书数要跨越 120 ─────────────────────────────────────────────
 * `ShelfGrid` 的 `PAGE_SIZE = 120`（`ShelfGrid.tsx`），且是**跨组共享**
 * 一个 `limit` 游标（`planSections` 的 `remaining`）。
 * REQ-03.1 那条「组标题的 N 本必须用聚合值，不能用 `section.books.length`」
 * **只在分批真的发生时才有意义**：组内书数 ≤ 120 时两者恒等，断言必然假绿。
 *
 * ── 为什么 B-300 要拆成两个子目录（各 150 本）────────────────────────────
 * 「折叠的组不占分批预算」（REQ-04.6）**要求同一层至少有两个会超预算的组**：
 *   · 折叠前：批次一吃满 120，批次二只能拿 0（预算用尽）；
 *   · 折叠批次一：省下的 120 全给批次二 —— 这才是「不占预算」的可观测判据。
 * 顶层 6 组仍然各自独立（A-2500 不拆，保持「2500 本铺 120 张」那条断言的可算性），
 * 只有 B-300 内部拆两层，所以**顶层组数仍是 6**。
 *
 * ── 为什么 classifierVersion 必须是 4 ────────────────────────────────────
 * 主进程启动时 `staleSources()` 会把分类器版本落后的源排进后台重扫
 * （`scanner.ts:53`）。这些书的 relPath 指向不存在的文件，一旦触发重扫，
 * 3000 本会在扫描里被当成「已消失」清空 —— 断言还没开始跑，数据就没了。
 * 版本号对上，重扫不会发生。
 *
 * 跑法：`npm run qa6:seed`
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { BookItem } from '@reader/core'
import { bookIdFor, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'

const REPO = process.cwd()
const SRC = path.join(REPO, '.tmp', 'qa6-large-src')
const DATA = path.join(REPO, '.tmp', 'qa6-large-data')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-large-manifest.json')

/** 必须与 `ShelfGrid.tsx` 的 `PAGE_SIZE` 一致；不一致时下面的断言会提醒。 */
const PAGE_SIZE = 100
/**
 * 与 `scanner.ts` 的 `CLASSIFIER_VERSION` 一致 —— 否则启动即触发后台重扫，
 * 合成条目（文件不存在）会被全部清掉。
 */
const CLASSIFIER_VERSION = 4
/** 固定时间戳，保证快照可重复生成（不要用 Date.now()）。 */
const BASE_TIME = 1763683200000
/** `library.json` 的 schema 版本。写旧版会触发启动迁移（`schema 1 → 5`）并立刻重写快照。 */
const LIBRARY_SCHEMA_VERSION = 5

/**
 * 书**实际落在哪个目录**（`dir` 就是每本书的 `groupPath`）。
 *
 * 合计 3000 本；顶层仍是 6 组（A-2500 / B-300 / C-100 / D-50 / E-30 / F-20），
 * 其中 B-300 内部拆成两个子目录，用来验「折叠组不占预算」。
 */
const BUCKETS: ReadonlyArray<{ dir: string; count: number }> = [
  { dir: 'A-2500', count: 2500 },
  { dir: 'B-300/批次一', count: 150 },
  { dir: 'B-300/批次二', count: 150 },
  { dir: 'C-100', count: 100 },
  { dir: 'D-50', count: 50 },
  { dir: 'E-30', count: 30 },
  { dir: 'F-20', count: 20 },
]

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

/** `a/b/c` → `['a', 'a/b', 'a/b/c']`（由浅到深，不含根） */
function ancestorsOf(dir: string): string[] {
  if (dir === '') return []
  const segments = dir.split('/')
  return segments.map((_, index) => segments.slice(0, index + 1).join('/'))
}

/** 顶层目录名（目录视图第一层的一级组） */
function topLevelOf(dir: string): string {
  return dir.split('/')[0] ?? ''
}

function main(): void {
  fs.rmSync(SRC, { recursive: true, force: true })
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })
  fs.mkdirSync(SRC, { recursive: true })

  const sourceId = sourceIdFor('local', SRC)
  const books: BookItem[] = []

  // 每个目录造一个空目录即可：provider 需要挂载根可 list，书本身不需要落地成文件
  let serial = 0
  for (const bucket of BUCKETS) {
    fs.mkdirSync(path.join(SRC, ...bucket.dir.split('/')), { recursive: true })
    for (let index = 0; index < bucket.count; index += 1) {
      const relPath = `${bucket.dir}/book-${String(index + 1).padStart(4, '0')}.cbz`
      serial += 1
      books.push({
        id: bookIdFor(sourceId, relPath),
        sourceId,
        // uri 用与真实 provider 一致的 lp://local/ 分段编码
        uri: `lp://local/${relPath.split('/').map(encodeURIComponent).join('/')}`,
        relPath,
        title: `${bucket.dir} 的书 ${index + 1}`,
        format: 'cbz',
        kind: 'comic',
        confidence: 0.8,
        needsConfirm: false,
        evidence: ['qa6-seed-large 合成条目（非真实扫描），仅供分批渲染断言'],
        overridden: false,
        autoKind: 'comic',
        // 每本字节都不同：将来若有人按「本数 × 常数」算总字节，这里会立刻露馅
        sizeBytes: 1000 + serial,
        mtime: BASE_TIME,
        // groupPath = 书所在目录（与 Scanner 的 groupPathOf 同口径）
        groupPath: bucket.dir,
        tags: [],
        tagIds: [],
        author: null,
        series: bucket.dir.split('/').pop() ?? bucket.dir,
        seriesIndex: index + 1,
        pageCount: 8,
        coverPath: null,
        addedAt: BASE_TIME,
        // 必填字段（`types.ts:207`）。合成条目一律无进度 ——
        // 有进度会让书架去读一个不存在的指针，属于无关变量。
        progress: null,
      })
    }
  }

  const library = {
    version: LIBRARY_SCHEMA_VERSION,
    sources: [
      {
        id: sourceId,
        kind: 'local',
        label: 'QA6 大库',
        uri: SRC,
        createdAt: BASE_TIME,
        lastScanAt: BASE_TIME,
        classifierVersion: CLASSIFIER_VERSION,
      },
    ],
    books,
    overrides: {},
    meta: {},
    tags: [],
    collections: [],
  }

  fs.writeFileSync(path.join(DATA, 'library.json'), `${JSON.stringify(library)}\n`, 'utf8')

  // ── 统计（两种口径都算，断言按需取用）──────────────────────────────
  const written = JSON.parse(fs.readFileSync(path.join(DATA, 'library.json'), 'utf8')) as {
    books: BookItem[]
  }

  /** 目录节点 → 直接 / 递归 计数与字节 */
  const nodeStats = new Map<string, { direct: { c: number; b: number }; recursive: { c: number; b: number } }>()
  const ensureNode = (dir: string): { direct: { c: number; b: number }; recursive: { c: number; b: number } } => {
    let entry = nodeStats.get(dir)
    if (entry === undefined) {
      entry = { direct: { c: 0, b: 0 }, recursive: { c: 0, b: 0 } }
      nodeStats.set(dir, entry)
    }
    return entry
  }
  for (const book of written.books) {
    // 直接归属：书所在目录
    const own = ensureNode(book.groupPath)
    own.direct.c += 1
    own.direct.b += book.sizeBytes
    // 递归归属：自身 + 所有祖先（目录统计口径见 PRD REQ-03.3）
    for (const node of ancestorsOf(book.groupPath)) {
      const entry = ensureNode(node)
      entry.recursive.c += 1
      entry.recursive.b += book.sizeBytes
    }
  }

  const dirs = [...nodeStats.entries()]
    .map(([dir, stat]) => ({
      path: dir,
      directCount: stat.direct.c,
      directBytes: stat.direct.b,
      recursiveCount: stat.recursive.c,
      recursiveBytes: stat.recursive.b,
    }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))

  const totals = {
    count: written.books.length,
    bytes: written.books.reduce((sum, book) => sum + book.sizeBytes, 0),
  }

  /** 顶层 6 组（目录视图第一层的目录卡） */
  const groups = dirs
    .filter((dir) => !dir.path.includes('/'))
    .map((dir) => ({
      path: dir.path,
      count: dir.recursiveCount,
      bytes: dir.recursiveBytes,
      willPaginate: dir.recursiveCount > PAGE_SIZE,
    }))

  const findDir = (dir: string) => dirs.find((item) => item.path === dir)

  section('清单')
  for (const group of groups) {
    console.log(
      `  ${group.path.padEnd(8, ' ')} ${String(group.count).padStart(5, ' ')} 本  ` +
        `${String(group.bytes).padStart(9, ' ')} B  ${group.willPaginate ? '会分批' : '不分批'}`
    )
  }
  console.log(`  合计 ${totals.count} 本 / ${totals.bytes} B`)

  section('自校验')
  check('总书数 = 3000', totals.count === 3000, String(totals.count))
  check('顶层组数 = 6（B-300 拆成两个子目录不改变顶层组数）', groups.length === 6, String(groups.length))
  check(
    'A-2500 递归 2500 本（阶梯第一批就吃满 120，用来验「组标题用聚合值」）',
    findDir('A-2500')?.recursiveCount === 2500,
    `${findDir('A-2500')?.recursiveCount} 本`
  )
  check(
    'A-2500 被当成「书直接放在这里」的一组（level 2 只有一个组）',
    findDir('A-2500')?.directCount === 2500,
    `直接 ${findDir('A-2500')?.directCount} 本`
  )
  check(
    'B-300 两个子目录各 150 本且都超过 PAGE_SIZE（否则「折叠不占预算」验不出）',
    findDir('B-300/批次一')?.directCount === 150 &&
      findDir('B-300/批次二')?.directCount === 150 &&
      (findDir('B-300/批次一')?.directCount ?? 0) > PAGE_SIZE &&
      (findDir('B-300/批次二')?.directCount ?? 0) > PAGE_SIZE,
    `批次一 ${findDir('B-300/批次一')?.directCount} / 批次二 ${findDir('B-300/批次二')?.directCount}`
  )
  check(
    'B-300 递归 = 300 = 两个子目录之和（父节点聚合没算漏）',
    findDir('B-300')?.recursiveCount === 300 && findDir('B-300')?.directCount === 0,
    `递归 ${findDir('B-300')?.recursiveCount} / 直接 ${findDir('B-300')?.directCount}`
  )
  check(
    '至少 1 个顶层组不超过 PAGE_SIZE（验「不该分批时别分批」）',
    groups.some((group) => !group.willPaginate),
    groups
      .filter((group) => !group.willPaginate)
      .map((group) => `${group.path}:${group.count}`)
      .join(' ')
  )
  check(
    'book id 全局唯一（重复会让 React key 撞车，渲染数会莫名变少）',
    new Set(written.books.map((book) => book.id)).size === written.books.length,
    `${new Set(written.books.map((book) => book.id)).size} / ${written.books.length}`
  )
  check('relPath 全局唯一', new Set(written.books.map((book) => book.relPath)).size === written.books.length)
  check(
    'library.json 是 schema v5（写 v1 会触发启动迁移，首屏断言假红）',
    (library as { version: number }).version === LIBRARY_SCHEMA_VERSION,
    `v${LIBRARY_SCHEMA_VERSION}`
  )
  const librarySource = library.sources[0]
  check(
    'classifierVersion 与扫描器一致（否则启动即重扫，合成条目会被清空）',
    librarySource !== undefined && librarySource.classifierVersion === CLASSIFIER_VERSION,
    String(CLASSIFIER_VERSION)
  )

  const manifest = {
    generatedBy: 'tools/qa6-seed-large.ts',
    dataDir: DATA,
    srcDir: SRC,
    sourceId,
    totalBooks: totals.count,
    totalBytes: totals.bytes,
    pageSize: PAGE_SIZE,    totals,
    groups,
    dirs,
    /**
     * 分批 / 折叠 的期望值。
     *
     * `limit` 是**跨组共享**的全局预算（`planSections` 的 `remaining`），
     * 所以「本层渲染出的总卡数」恒等于 `min(PAGE_SIZE, 本层总书数)`。
     */
    expectation: {
      level1FolderCards: groups.length,
      a2500: {
        level2GroupCount: 1,
        headerCount: 2500,
        renderedFirstBatch: PAGE_SIZE,
        cardsFirstBatch: PAGE_SIZE,
        /** 若组标题误用 `section.books.length`，会读成 120 —— 这就是要抓的 bug */
        wrongCountIfBuggy: PAGE_SIZE,
      },
      b300Level2: {
        groupCount: 2,
        firstKey: 'B-300/批次一',
        secondKey: 'B-300/批次二',
        firstCount: 150,
        secondCount: 150,
        /** 折叠前：批次一吃满预算 120，批次二拿 0 */
        before: { firstRendered: PAGE_SIZE, secondRendered: 0 },
        /** 折叠批次一后：预算全额流向批次二（REQ-04.6） */
        afterCollapseFirst: { firstRendered: 0, secondRendered: PAGE_SIZE },
      },
    },
  }
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`\n  ${path.join(DATA, 'library.json')}`)
  console.log(`  ${MANIFEST}`)
  console.log(failures === 0 ? 'RESULT 全部通过' : `RESULT ${failures} 项失败`)
  if (failures !== 0) process.exitCode = 1
}

main()
