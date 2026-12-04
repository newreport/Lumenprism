/**
 * v6 增量验收（M1 地基）—— node 直跑，不开 Electron。
 *
 * 只用两个东西：真实 `LibraryStore` / `SettingsStore` + 临时目录。
 * 不 mock store 内部（mock 只能证明 mock 自己是对的），
 * 也不假设实现细节的名字 —— 断言一律走**公共读接口**观察结果。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 本脚本的断言分两类：
 *
 *   【绿】回归护栏：现在就应该过，防止修复时把已有行为弄坏。
 *   【红】先红后绿：断言写得比实现强，**现在故意失败**，
 *         等 M1.2 / M1.4 / M1.5 落地后自然转绿。
 *         每条红断言都在名字里带上了对应的实现任务编号。
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 分组：
 *   A  自动合集统一重算入口        M1.2 / REQ-15.1 ~ 15.7
 *   B  settings.json v2 白名单      M1.4 / PRD §7.2
 *   C  方向 / 布局类型契约          M1.5
 *   D  远程递归删除（契约级）       M1.1（深度断言在 verify-v5.ts，这里不重复）
 *   E  书架视图切换的状态清理       M1.3（store 层；渲染层在 tools/qa-harness6.cjs）
 *   F  目录统计纯函数               M2 / REQ-03.3 ~ 03.5、REQ-02
 *   G  分组折叠记忆的清洗           M2 / 设置持久化（D 组折叠行为的前置）
 *   H  折叠判定与分批预算           M2 / REQ-04.1、04.6、04.7、04.9
 *   I  可钻取目录集合               M2 / REQ-02.4（`group-drill` 的渲染条件）
 *
 * 运行：npm run verify:v6
 *
 * ─────────────────────────────────────────────────────────────────────────
 * ⚠️ 「变异有效性的两个边界」（这一批踩出来的，别重复踩）
 *
 * 变异测试（把实现改坏、看断言会不会红）是自检断言有没有真在守东西的
 * 唯一手段。但**变异转红不代表断言有效**，红要成立必须满足两个边界：
 *
 *   ① 不能太粗 —— 把整个组件改崩（如 `showTagFilters={true}`）会让十几条
 *      断言同时红，连 `[aria-label=视图模式]` 都找不到。那只证明「页面坏了」，
 *      证明不了任何一条具体断言。
 *   ② 不能太细 —— 变异必须真的落在那条断言的失效模式上。M-D 那次的变异是
 *      「忘记 sort」，但我用的是 `sameIds` 比较顺序，而它内部会 `sort()`，
 *      是集合比较 → 变异转绿（假绿）。换成 `join('|')` 才立刻红。
 *
 * 推论：每次变异都要问两句 ——「红的是不是**那一条**」「它红的原因是不是
 * **那条断言**要守的原因」。第二问答不上来，这次变异就等于没做。
 *
 * 另一半（同一批踩的）：两侧共用同一实现时，变异根本无效 —— 改坏被测侧
 * 会连基准一起改坏，对照仍然全绿。`tools/qa6-prepare.ts` 里的
 * `aggregateByRelPath` 就是为此写的镜像复算。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { BookItem, Collection, CollectionRule } from '@reader/core'
import { LibraryStore, bookIdFor } from '../apps/desktop/src/main/store/libraryStore'
import {
  GROUP_COLLAPSE_MAX_KEYS,
  SettingsStore,
  defaultSettings,
  sanitizeCollapseMap,
  sanitizeSettings,
} from '../apps/desktop/src/main/store/settingsStore'
// F 组直接 import 渲染层的目录统计纯函数。
// 这条路径没有别名（`@/lib/...` 只有 vite 认），所以用相对路径 —— 好处是
// esbuild 打包 verify-v6 时不需要额外配 alias，`npm run verify:v6` 命令一行不改。
// `directoryStats.ts` 自身只有 `import type`，运行时零依赖，node 直跑安全。
import {
  ancestorPathsOf,
  buildDirectoryStats,
  buildDrillableDirs,
  buildRootBucketStat,
  DIRECTORY_STATS_INCLUDE_UNSUPPORTED,
  firstLevelEntries,
  isCountedInDirectoryStats,
  isInBrowsingDir,
  lastSegmentOf,
  nextLevelKeyOf,
  topLevelDirOf,
} from '../apps/desktop/src/renderer/src/lib/directoryStats'
// H 组：分组折叠 / 分批预算的**纯计算层**（`lib/groupCollapse.ts`）。
// 它零 React 依赖（只有 `import type`），所以「折叠的组不占预算」这种口径
// 可以在 node 里用固定数字手算复核，不必起 Electron 数 DOM。
//
// ★ REQ-17.2 删除了全局折叠三件套（全部显示 / 部分显示 / 全折叠 + 全部展开 / 全部收起），
//   随之消失的是：全局默认分支（expandMode）、部分显示预铺（PARTIAL_GROUP_LIMIT）、
//   以及只为 partial 服务的 ⊞ 强制全开（groupFull / toggleFull）。
//   **单组折叠保留** —— 它不在用户列举的 5 个控件内。
//   所以本组现在只验「单组折叠」这一条线：折叠判定、视图命名空间隔离、折叠组不占预算。
import {
  collapseKeyOf,
  isGroupCollapsed,
  planSections,
  toggleCollapse,
  toggleFull,
} from '../apps/desktop/src/renderer/src/lib/groupCollapse'
import type { GroupViewState, SectionSize } from '../apps/desktop/src/renderer/src/lib/groupCollapse'

// ── 断言基础设施（照 verify-v5.ts 的风格）─────────────────────────────────

let failures = 0
let passes = 0
let skips = 0
let notes = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

/** 依赖尚未落地的架构：跳过不算失败，但要在报告里列明。 */
function skip(name: string, reason: string): void {
  skips += 1
  console.log(`SKIP ${name} :: ${reason}`)
}

/**
 * 已知缺陷记录（**不是断言**）：既不算通过也不算失败，只为留痕。
 * 用于「确认过、决定本期不修」的问题 —— 写成 FAIL 会让 `npm run verify`
 * 永久红、把真问题淹掉；写成 PASS 又会让人误以为行为正确。
 */
function note(name: string, detail: string): void {
  notes += 1
  console.log(`NOTE ${name} :: ${detail}`)
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-v6-'))
const ROOT = process.cwd()

/** 打开一个 store 并登记，收尾统一 close（释放 SQLite 句柄，否则 Windows 下删临时目录报 EBUSY）。 */
const opened: Array<{ flush: () => void; close: () => void }> = []
function openStore(dataDir: string): LibraryStore {
  fs.mkdirSync(dataDir, { recursive: true })
  const store = new LibraryStore(dataDir)
  opened.push(store)
  return store
}
function openSettings(dataDir: string): SettingsStore {
  fs.mkdirSync(dataDir, { recursive: true })
  const store = new SettingsStore(dataDir)
  opened.push(store)
  return store
}

/** 造一本最小的 BookItem。 */
function makeBook(partial: Partial<BookItem> & { id: string; sourceId: string }): BookItem {
  return {
    uri: `lp://local/${partial.id}`,
    relPath: partial.id,
    title: partial.id,
    format: 'cbz',
    kind: 'comic',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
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
    ...partial,
  }
}

/** id 集合比较：排序后拼串，比 Set 相等好读日志。 */
const sameIds = (left: string[], right: string[]): boolean =>
  [...left].sort().join('\u0000') === [...right].sort().join('\u0000')

const ids = (list: string[]): string => JSON.stringify([...list].sort())

// ═══════════════════════════════════════════════════════════════════════
// A · 自动合集统一重算入口（M1.2 / REQ-15.1 ~ 15.7）
// ═══════════════════════════════════════════════════════════════════════
//
// 缺陷 E：`refreshAutoCollections(books)` **零调用点** → 用户建的自动合集恒为空。
//
// 断言写法约定（重要，勿改成「验 UI 出现」）：
//   一律通过 `listCollections()` / `getCollection()` 读**成员 id 集合**，
//   再与「规则在全库上的匹配结果」做**全等**比较。
//   只验「合集存在」是现有 qa-harness5.cjs:716 的盲区 —— 它验不出空合集。
//
// 期望值不硬编码本数，而是现算：`store.listBooks()` 按同一条规则筛一遍。
// 这样即使前面某条断言改了书的状态，后面也不会因为数字写死而误判。

section('A · 自动合集统一重算入口（M1.2 / REQ-15.1~15.7）')

const SRC_A = 'src-a'
const SRC_B = 'src-b'
const a1 = bookIdFor(SRC_A, 'a1.cbz')
const a2 = bookIdFor(SRC_A, 'a2.cbz')
const a3 = bookIdFor(SRC_A, 'a3.cbz')
const b1 = bookIdFor(SRC_B, 'b1.cbz')
const b2 = bookIdFor(SRC_B, 'b2.cbz')
const n1 = bookIdFor(SRC_A, 'n1.txt')

const COMIC_RULE: CollectionRule = { kind: 'kind', value: 'comic' }

const store = openStore(path.join(TEMP, 'a-auto'))
store.addSource({ id: SRC_A, kind: 'local', label: '源 A', uri: '/tmp/lp/a', createdAt: Date.now() })
store.addSource({ id: SRC_B, kind: 'local', label: '源 B', uri: '/tmp/lp/b', createdAt: Date.now() })
store.upsertBooks([
  makeBook({ id: a1, sourceId: SRC_A, relPath: 'a1.cbz', title: 'A 漫画 1' }),
  makeBook({ id: a2, sourceId: SRC_A, relPath: 'a2.cbz', title: 'A 漫画 2' }),
  makeBook({ id: b1, sourceId: SRC_B, relPath: 'b1.cbz', title: 'B 漫画 1' }),
  makeBook({ id: b2, sourceId: SRC_B, relPath: 'b2.cbz', title: 'B 漫画 2' }),
  makeBook({ id: n1, sourceId: SRC_A, relPath: 'n1.txt', title: 'A 小说 1', format: 'txt', kind: 'novel' }),
])

/**
 * 规则在**全库**上的匹配结果 —— 自动合集成员的唯一正确口径。
 *
 * @param from 从哪个书库取全量。默认主场景那个 `store`；
 *             凡是 `openStore()` 另建的独立实例，**必须显式传自己的实例** ——
 *             否则会拿 A 库的书去比 B 库的成员，永远不相等（这种断言 bug
 *             比实现 bug 更难发现：失败信息看起来像「成员算错了」）。
 */
const expectedMembers = (rule: CollectionRule, from: LibraryStore = store): string[] =>
  from
    .listBooks()
    .filter((book) => {
      switch (rule.kind) {
        case 'kind':
          return book.kind === rule.value
        case 'tag':
          return book.tagIds.includes(rule.value) || book.tags.includes(rule.value)
        case 'source':
          return book.sourceId === rule.value
        case 'series':
          return book.series === rule.value
        default:
          return false
      }
    })
    .map((book) => book.id)

/**
 * 读某个合集的成员 id。
 *
 * @param from 从哪个书库读。默认主场景 `store`；用 `openStore()` 另建的独立实例
 *             **必须显式传**，否则读到的是别人的合集成員（与 `expectedMembers` 同一个坑）。
 */
const membersOf = (collectionId: string, from: LibraryStore = store): string[] =>
  from.listCollections().find((item) => item.id === collectionId)?.bookIds ?? []

// 手动合集：用户挑的快照。作为「重算不得改写手动成员」的对照组（REQ-15.6）
const manual = store.createCollection('手动合集', [a1, n1], null, '用户挑的')
const manualId = manual?.id ?? ''

// ── A-1 建自动合集后成员立即非空 ────────────────────────────────────────
//
// 架构 §4.15 明确要求 `createCollection()` 的**返回值**就已经展开成员
// （`CollectionPanel` 靠它做乐观 UI），因此这里返回值和读边界各验一次。
const auto = store.createCollection('自动漫画合集', [], COMIC_RULE, '按类型=漫画')
const autoId = auto?.id ?? ''

if (auto === null) {
  skip('V6-A-1 ~ A-8 自动合集', 'createCollection 返回 null（名称或数量超限）')
} else {
  const expectedComics = expectedMembers(COMIC_RULE)
  check(
    'V6-A-1 【M1.2】建自动合集后成员立即非空（返回值已展开）',
    expectedComics.length > 0 && sameIds(auto.bookIds, expectedComics),
    `返回=${ids(auto.bookIds)} 期望=${ids(expectedComics)}`
  )
  check(
    'V6-A-1b 【M1.2】读边界 listCollections 与返回值一致（不是两份真相）',
    sameIds(membersOf(autoId), expectedComics),
    `读出=${ids(membersOf(autoId))}`
  )
  check(
    'V6-A-1c 【M1.2】getCollection 读边界同样已展开',
    sameIds(store.getCollection(autoId)?.bookIds ?? [], expectedComics),
    `读出=${ids(store.getCollection(autoId)?.bookIds ?? [])}`
  )

  // ── A-2 扫描后成员更新（新增一本漫画）────────────────────────────────
  store.upsertBooks([makeBook({ id: a3, sourceId: SRC_A, relPath: 'a3.cbz', title: 'A 漫画 3' })])
  check(
    'V6-A-2 【M1.2】扫描入库后自动合集成员自动更新',
    sameIds(membersOf(autoId), expectedMembers(COMIC_RULE)),
    `成员=${ids(membersOf(autoId))} 期望=${ids(expectedMembers(COMIC_RULE))}`
  )

  // ── A-3 改判 kind 后立即变 ───────────────────────────────────────────
  //
  // 断言写成「与全库匹配结果全等」而不是「不含 a2」：
  // 后者在成员恒为空（缺陷 E 现状）时会**假通过** —— 空集合当然不含 a2。
  store.setKind(a2, 'novel')
  check(
    'V6-A-3 【M1.2】人工改判 kind 后自动合集成员立即变化（a2 被移出，其余按规则全等）',
    !membersOf(autoId).includes(a2) && sameIds(membersOf(autoId), expectedMembers(COMIC_RULE)),
    `成员=${ids(membersOf(autoId))} 期望=${ids(expectedMembers(COMIC_RULE))}`
  )
  store.clearKind(a2)
  check(
    'V6-A-3b 【M1.2】撤销改判后成员自动恢复（clearKind 同样触发重算）',
    sameIds(membersOf(autoId), expectedMembers(COMIC_RULE)),
    `成员=${ids(membersOf(autoId))} 期望=${ids(expectedMembers(COMIC_RULE))}`
  )

  // ── A-4 删书后收缩：自动合集与手动合集分别验 ─────────────────────────
  //
  // 两者语义不同，必须分开断言：
  //   手动合集 = 用户挑的快照 → 删书就少一本（现有行为，绿）
  //   自动合集 = 规则算出来的   → 重算后自然不含它（缺陷 E，红）
  store.removeBooks([a1])
  check(
    'V6-A-4 【M1.2】删书后**自动**合集成员收缩且不含已删书',
    !membersOf(autoId).includes(a1) && sameIds(membersOf(autoId), expectedMembers(COMIC_RULE)),
    `成员=${ids(membersOf(autoId))} 期望=${ids(expectedMembers(COMIC_RULE))}`
  )
  check(
    'V6-A-4b 删书后**手动**合集成员同步收缩（用户挑的快照 → 少一本）',
    manualId.length > 0 && !membersOf(manualId).includes(a1) && membersOf(manualId).includes(n1),
    `手动=${ids(membersOf(manualId))}`
  )

  // ── A-5 删标签后立即变（tag 规则命中集变了）──────────────────────────
  {
    const tag = store.createTag('A 组标签', null)
    const tagId = tag?.id ?? ''
    store.updateMeta(b1, { tagIds: [tagId] })
    const tagAuto = store.createCollection(
      '按标签合集',
      [],
      { kind: 'tag', value: tagId },
      'tag 规则'
    )
    const tagAutoId = tagAuto?.id ?? ''
    const beforeDelete = membersOf(tagAutoId)

    store.deleteTag(tagId)
    const afterDelete = membersOf(tagAutoId)
    check(
      'V6-A-5 【M1.2】删标签后 tag 规则合集成员立即变化（且不抛错）',
      beforeDelete.includes(b1) && afterDelete.length === 0,
      `删前=${ids(beforeDelete)} 删后=${ids(afterDelete)}`
    )
  }

  // ── A-6 移除挂载源后不得有悬空 id ────────────────────────────────────
  //
  // 第 6 个已存在缺陷：`removeSource` 删了源和书、清了 overrides/meta，
  // **没清 collections[].bookIds**（对比 removeBooks 是清了的）。
  // 悬空 id 会让合集里出现「幽灵成员」。手动 + 自动**都要**验。
  {
    const crossManual = store.createCollection('跨源手动合集', [b1, a3], null, '含源 B 的书')
    const crossManualId = crossManual?.id ?? ''
    store.removeSource(SRC_B)

    const alive = new Set(store.listBooks().map((book) => book.id))
    const dangling: string[] = []
    for (const collection of store.listCollections()) {
      for (const id of collection.bookIds) {
        if (!alive.has(id)) dangling.push(`${collection.name}:${id}`)
      }
    }
    check(
      'V6-A-6 【M1.2】移除挂载源后任何合集都没有悬空 bookId（手动+自动）',
      dangling.length === 0,
      `悬空=${JSON.stringify(dangling)} 跨源手动=${ids(membersOf(crossManualId))}`
    )
    check(
      'V6-A-6b 【M1.2】移除挂载源后自动合集成员按重算收缩（源 B 的书消失）',
      sameIds(membersOf(autoId), expectedMembers(COMIC_RULE)) &&
        !membersOf(autoId).includes(b1) &&
        !membersOf(autoId).includes(b2),
      `成员=${ids(membersOf(autoId))} 期望=${ids(expectedMembers(COMIC_RULE))}`
    )
  }
}

// ── A-7 多源场景防「子集抹除」回归（关键护栏）──────────────────────────
//
// 架构 §4.15 实测过的坑：若调用方把「本次扫描那一个源的书」传给重算入口，
// 因内部是**整体替换**而非并集，会把**其它源的成员整个抹掉**（4 本 → 2 本）。
// 造两个源各 2 本、规则命中全部 4 本，断言第二次扫描后仍是 4 本。
{
  const multi = openStore(path.join(TEMP, 'a-multi'))
  const srcX = 'src-x'
  const srcY = 'src-y'
  multi.addSource({ id: srcX, kind: 'local', label: 'X', uri: '/tmp/lp/x', createdAt: Date.now() })
  multi.addSource({ id: srcY, kind: 'local', label: 'Y', uri: '/tmp/lp/y', createdAt: Date.now() })

  const x1 = bookIdFor(srcX, 'x1.cbz')
  const x2 = bookIdFor(srcX, 'x2.cbz')
  const y1 = bookIdFor(srcY, 'y1.cbz')
  const y2 = bookIdFor(srcY, 'y2.cbz')

  // 先扫源 X（只有 X 的书）
  multi.upsertBooks([
    makeBook({ id: x1, sourceId: srcX, relPath: 'x1.cbz', title: 'X1' }),
    makeBook({ id: x2, sourceId: srcX, relPath: 'x2.cbz', title: 'X2' }),
  ])
  const multiAuto: Collection | null = multi.createCollection('多源自动合集', [], COMIC_RULE, '跨源')
  const multiId = multiAuto?.id ?? ''
  const readMulti = (): string[] =>
    multi.listCollections().find((item) => item.id === multiId)?.bookIds ?? []

  const afterX = readMulti()
  check(
    'V6-A-7a 【M1.2】单源阶段：自动合集只含源 X 的 2 本',
    sameIds(afterX, [x1, x2]),
    `members=${ids(afterX)}`
  )

  // 再扫源 Y（只有 Y 的书）—— 这一步最容易被「传子集」的修法弄坏
  multi.upsertBooks([
    makeBook({ id: y1, sourceId: srcY, relPath: 'y1.cbz', title: 'Y1' }),
    makeBook({ id: y2, sourceId: srcY, relPath: 'y2.cbz', title: 'Y2' }),
  ])
  const afterY = readMulti()
  check(
    'V6-A-7b 【M1.2】多源场景：自动合集同时含源 X 与源 Y 共 4 本（防子集抹除）',
    afterY.length === 4 && sameIds(afterY, [x1, x2, y1, y2]),
    `members=${ids(afterY)} 期望 4 本（实测过的错误修法会退化成 2 本）`
  )
}

// ── A-8 dirty 标志合并：一次操作内多次写只触发一次重算 ──────────────────
//
// 架构 §4.15 的性能要求：扫描 4214 本不能算 N 次。
// 测法：给实例装一个**计数桩**（只在实例自己的 `refreshAutoCollections` 上，
// 不动原型），数「重算被调了几次」。方法名沿用架构裁决里的名字；
// 若工程师用了别的名字 → 本条 SKIP 并注明（不误判成失败）。
{
  const stubDir = path.join(TEMP, 'a-dirty')
  const stub = openStore(stubDir)
  const stubSource = 'src-dirty'
  stub.addSource({ id: stubSource, kind: 'local', label: 'D', uri: '/tmp/lp/d', createdAt: Date.now() })
  const d1 = bookIdFor(stubSource, 'd1.cbz')
  const d2 = bookIdFor(stubSource, 'd2.cbz')
  stub.upsertBooks([
    makeBook({ id: d1, sourceId: stubSource, relPath: 'd1.cbz' }),
    makeBook({ id: d2, sourceId: stubSource, relPath: 'd2.cbz' }),
  ])

  const target = stub as unknown as Record<string, unknown>
  const original = target['refreshAutoCollections'] as
    | ((...args: unknown[]) => void)
    | undefined

  if (typeof original !== 'function') {
    skip(
      'V6-A-8 dirty 标志合并（多写一次读只重算一次）',
      '实例上没有 refreshAutoCollections 方法（实现换了名字），请人工确认合并语义'
    )
  } else {
    let recomputes = 0
    target['refreshAutoCollections'] = function patched(this: unknown, ...args: unknown[]): void {
      recomputes += 1
      original.apply(this, args)
    }

    const dirtyAuto = stub.createCollection('脏标志自动合集', [], COMIC_RULE, null)
    const dirtyId = dirtyAuto?.id ?? ''

    const baseline = recomputes
    // 三次写：入库 + 改判 + 改元数据 —— 只应该置标志
    const d3 = bookIdFor(stubSource, 'd3.cbz')
    stub.upsertBooks([makeBook({ id: d3, sourceId: stubSource, relPath: 'd3.cbz' })])
    stub.setKind(d2, 'unsupported')
    stub.updateMeta(d1, { author: '作者甲' })
    const afterWrites = recomputes

    const firstRead = stub.listCollections().find((item) => item.id === dirtyId)?.bookIds ?? []
    const afterFirstRead = recomputes
    const secondRead = stub.listCollections().find((item) => item.id === dirtyId)?.bookIds ?? []
    const afterSecondRead = recomputes

    // 注意：下面三条都必须带「成员真的算对了」这个前置。
    // 否则在「重算入口零调用点」的现状下它们会**假通过**
    // （0 次重算 == 0 次重算，空集合 == 空集合），是纯粹的假绿。
    const readRecomputed = afterFirstRead - afterWrites === 1
    // 期望值必须从**本块的 stub 实例**取（不是模块级的 store）
    const expectedStub = expectedMembers(COMIC_RULE, stub)
    const readCorrect = sameIds(firstRead, expectedStub)

    check(
      'V6-A-8a 【M1.2】写操作只置 dirty 标志，写的时候不算（3 次写 = 0 次重算）',
      afterWrites - baseline === 0 && readRecomputed && readCorrect,
      `写后重算=${afterWrites - baseline} 读后重算=+${afterFirstRead - afterWrites} 成员=${ids(firstRead)} 期望=${ids(expectedStub)}`
    )
    check(
      'V6-A-8b 【M1.2】一次读边界只重算一次（多次写被合并成 1 次）且成员与全库匹配结果全等',
      readRecomputed && readCorrect,
      `读一次后重算=+${afterFirstRead - afterWrites} 成员=${ids(firstRead)} 期望=${ids(expectedStub)}`
    )
    check(
      'V6-A-8c 【M1.2】连续第二次读不重算，且成员不变（非空集合才算数）',
      firstRead.length > 0 && afterSecondRead === afterFirstRead && sameIds(secondRead, firstRead),
      `第二次读增=${afterSecondRead - afterFirstRead} 成员=${ids(secondRead)}`
    )
  }
}

// ═══════════════════════════════════════════════════════════════════════
// B · settings.json v2 白名单（M1.4 / PRD §7.2）
// ═══════════════════════════════════════════════════════════════════════
//
// `sanitizeSettings` 是「白名单取值 + 未知字段忽略」的清洗器，
// 所以加字段即自动向后兼容（旧文件缺字段 → 退回默认），**不需要迁移函数**。
// 本组就把这条承诺钉成断言。

section('B · settings.json v2 白名单（M1.4 / PRD §7.2）')

/** v2 新字段的定稿默认值（架构 §5.3）。 */
const V2_DEFAULTS: Record<string, unknown> = {
  locale: 'zh-Hans',
  directoryLayout: 'grid',
  readerZoom: 1,
  comicDirection: 'ttb',
  novelDirection: 'ltr',
  novelFontSize: 19,
  novelTheme: 'light',
}

/** locale 的合法值域（REQ-08.5：非法值回退 zh-Hans）。 */
const LOCALE_DOMAIN = ['en', 'zh-Hans', 'zh-Hant', 'ja']

type Plain = Record<string, unknown>
const asPlain = (value: unknown): Plain => value as Plain

/** 写 v1 老文件（只有 5 个旧字段）再读回。 */
{
  const dir = path.join(TEMP, 'b-legacy')
  fs.mkdirSync(dir, { recursive: true })
  const legacyV1 = {
    version: 1,
    cacheDir: null,
    viewMode: 'tags',
    sortKey: 'title',
    sortDir: 'asc',
    sidebarCollapsed: true,
  }
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(legacyV1, null, 2), 'utf8')
  const loaded = asPlain(openSettings(dir).get())

  // locale 单独处理：REQ-08.6 要求**首次启动按系统语言自动检测**，
  // 所以这里只断言「落在四个合法值内」，不硬钉 zh-Hans ——
  // 否则在英文系统上跑就会误报红（那是 REQ-08.6 的正确行为，不是缺陷）。
  const localeOk = typeof loaded['locale'] === 'string' && LOCALE_DOMAIN.includes(loaded['locale'] as string)
  const nonLocaleDefaults = Object.entries(V2_DEFAULTS).filter(([key]) => key !== 'locale')
  const wrong = nonLocaleDefaults.filter(([key, value]) => loaded[key] !== value)
  check(
    'V6-B-1 【M1.4】旧 v1 文件可读：v2 新字段全部回退默认值（无需迁移函数）',
    localeOk && wrong.length === 0,
    `locale=${String(loaded['locale'])}${
      wrong.length === 0
        ? ''
        : ` 不符合=${wrong.map(([key]) => `${key}=${String(loaded[key])}`).join(', ')}`
    }`
  )
  check(
    'V6-B-1b 旧字段原样保留（加字段没把老值冲掉）',
    loaded['viewMode'] === 'tags' &&
      loaded['sortKey'] === 'title' &&
      loaded['sortDir'] === 'asc' &&
      loaded['sidebarCollapsed'] === true,
    `viewMode=${String(loaded['viewMode'])} sortKey=${String(loaded['sortKey'])}`
  )
}

/** 非法枚举值必须退回默认，不能把脏值喂给渲染层。 */
{
  const fallbacks = asPlain(
    sanitizeSettings({
      ...legacyShape(),
      locale: 'xx',
      directoryLayout: 'masonry',
      comicDirection: 'bogus',
      novelDirection: 'up',
      novelTheme: 'neon',
    })
  )
  const wrong = Object.entries({
    locale: V2_DEFAULTS['locale'],
    directoryLayout: V2_DEFAULTS['directoryLayout'],
    comicDirection: V2_DEFAULTS['comicDirection'],
    novelDirection: V2_DEFAULTS['novelDirection'],
    novelTheme: V2_DEFAULTS['novelTheme'],
  }).filter(([key, value]) => fallbacks[key] !== value)
  check(
    'V6-B-2 【M1.4】白名单：非法枚举值（locale/directoryLayout/comicDirection/novelDirection/novelTheme）退回默认',
    wrong.length === 0,
    wrong.length === 0
      ? `locale=${String(fallbacks['locale'])} comicDirection=${String(fallbacks['comicDirection'])}`
      : `未退回=${JSON.stringify(wrong.map(([key]) => key))}`
  )
}

/** readerZoom 是设备级偏好，越界值必须被收进 0.5 ~ 4.0（夹紧或退回默认都接受）。 */
{
  const inRange = (value: unknown): boolean =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0.5 && value <= 4
  const low = asPlain(sanitizeSettings({ ...legacyShape(), readerZoom: 0.1 }))['readerZoom']
  const high = asPlain(sanitizeSettings({ ...legacyShape(), readerZoom: 9 }))['readerZoom']
  const junk = asPlain(sanitizeSettings({ ...legacyShape(), readerZoom: 'big' }))['readerZoom']
  check(
    'V6-B-3 【M1.4】readerZoom 越界/脏值不产生越界值（0.1 / 9 / "big" 都收进 0.5~4.0）',
    inRange(low) && inRange(high) && inRange(junk),
    `0.1→${String(low)} 9→${String(high)} "big"→${String(junk)}`
  )
}

/** 两套方向设置互不影响（PRD REQ-06.10「漫画/小说是两套独立设置」）。 */
{
  const dir = path.join(TEMP, 'b-direction')
  const settings = openSettings(dir)
  const patchRaw = (patch: Plain): Plain =>
    asPlain(settings.patch(patch as unknown as Parameters<SettingsStore['patch']>[0]))

  const afterComic = patchRaw({ comicDirection: 'rtl' })
  const comicKeptNovel =
    afterComic['comicDirection'] === 'rtl' && afterComic['novelDirection'] === V2_DEFAULTS['novelDirection']

  const afterNovel = patchRaw({ novelDirection: 'vertical' })
  const novelKeptComic =
    afterNovel['novelDirection'] === 'vertical' && afterNovel['comicDirection'] === 'rtl'

  check(
    'V6-B-4 【M1.4】comicDirection 与 novelDirection 互相独立（改一个另一个不变）',
    comicKeptNovel && novelKeptComic,
    `comic→rtl 后 novel=${String(afterComic['novelDirection'])}；novel→vertical 后 comic=${String(afterNovel['comicDirection'])}`
  )
}

/** 落盘版本号必须是 2：v1 的文件升级后应被改写成 v2。 */
{
  const dir = path.join(TEMP, 'b-version')
  const settings = openSettings(dir)
  asPlain(settings.patch({ locale: 'ja' } as unknown as Parameters<SettingsStore['patch']>[0]))
  settings.flush()
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Plain
  check(
    'V6-B-5 【M1.4】settings.json 落盘 SETTINGS_VERSION = 2',
    onDisk['version'] === 2,
    `version=${String(onDisk['version'])}`
  )
  check(
    'V6-B-6 【M1.4】新字段真的写进文件（locale=ja 落盘可见）',
    onDisk['locale'] === 'ja',
    `locale=${String(onDisk['locale'])}`
  )
}

/** v1 五字段的基线形状，供 sanitizeSettings 直调用。 */
function legacyShape(): Plain {
  const base = asPlain(defaultSettings())
  return {
    ...base,
    cacheDir: null,
    viewMode: 'directory',
    sortKey: 'recent',
    sortDir: 'desc',
    sidebarCollapsed: false,
  }
}

// ═══════════════════════════════════════════════════════════════════════
// C · 方向 / 布局类型契约（M1.5）
// ═══════════════════════════════════════════════════════════════════════
//
// `ReaderDirection` / `NovelDirection` / `DirectoryLayout` 是**类型**，
// 编译后不存在 → 运行时无法 `typeof`。
// 这里用「源码契约检查」：从 `packages/core/src/types.ts` 读出类型别名的
// 字面量并集，与设计定稿值域做全等比较。
// 好处：不依赖工程师是否额外导出运行时白名单常量，也不怕实现细节变化。
// 坏处：是文本检查 —— 但类型契约本来就只有文本可查（esbuild 不做类型检查）。

section('C · 方向 / 布局类型契约（M1.5）')

const CORE_TYPES_FILE = path.join(ROOT, 'packages/core/src/types.ts')
const CORE_INDEX_FILE = path.join(ROOT, 'packages/core/src/index.ts')

/** 从源码里解析 `export type Name = 'a' | 'b'` 的字面量并集。 */
function declaredUnion(source: string, typeName: string): string[] | null {
  const marker = new RegExp(`export\\s+type\\s+${typeName}\\s*=`)
  const match = marker.exec(source)
  if (match === null) return null
  let body = source.slice(match.index + match[0].length)
  const stop = body.search(/\n\s*\n|\nexport\s/)
  if (stop >= 0) body = body.slice(0, stop)
  body = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  const literals = [...body.matchAll(/'([^']*)'/g)].map((item) => item[1] as string)
  return literals.length === 0 ? null : [...new Set(literals)].sort()
}

{
  const coreTypes = fs.existsSync(CORE_TYPES_FILE) ? fs.readFileSync(CORE_TYPES_FILE, 'utf8') : ''
  const coreIndex = fs.existsSync(CORE_INDEX_FILE) ? fs.readFileSync(CORE_INDEX_FILE, 'utf8') : ''

  const contracts: Array<{ type: string; domain: string[] }> = [
    { type: 'ReaderDirection', domain: ['ltr', 'rtl', 'ttb'] },
    { type: 'NovelDirection', domain: ['ltr', 'rtl', 'vertical', 'vrtl'] },
    { type: 'DirectoryLayout', domain: ['grid', 'list', 'coverflow', 'spine'] },
  ]

  contracts.forEach((contract, index) => {
    const declared = declaredUnion(coreTypes, contract.type)
    check(
      `V6-C-${index + 1} 【M1.5】@reader/core 声明 ${contract.type} 且值域 = ${contract.domain.join(' | ')}`,
      declared !== null && sameIds(declared, contract.domain),
      declared === null ? '未声明该类型' : `实际=${declared.join(' | ')}`
    )
  })

  check(
    'V6-C-4 @reader/core 公共出口 re-export types（三端只从 core 取类型）',
    /export\s+\*\s+from\s+['"]\.\/types['"]/.test(coreIndex),
    coreIndex.includes('./types') ? './types 已导出' : 'index.ts 里找不到 ./types 导出'
  )
}

// ═══════════════════════════════════════════════════════════════════════
// D · 远程递归删除（M1.1）—— 只做契约级
// ═══════════════════════════════════════════════════════════════════════
//
// 深度断言（目录树 / 护栏 / 三协议一致）由工程师在 `tools/verify-v5.ts` 里写，
// 本脚本**不重复**，只钉两条契约：能从 core 导入、且是函数。

section('D · 远程递归删除契约级（M1.1）')

{
  let deleteRecursive: unknown
  try {
    const core = (await import('@reader/core')) as unknown as Record<string, unknown>
    deleteRecursive = core['deleteRecursive']
  } catch {
    deleteRecursive = undefined
  }
  check(
    'V6-D-1 【M1.1】@reader/core 可导入 deleteRecursive 且是函数（深度断言见 verify-v5.ts）',
    typeof deleteRecursive === 'function',
    `typeof deleteRecursive = ${typeof deleteRecursive}`
  )
}

// ═══════════════════════════════════════════════════════════════════════
// E · 标签筛选跨视图残留（M1.3 / 架构 §4.9）
// ═══════════════════════════════════════════════════════════════════════
//
// 缺陷：`activeTag` 是「标签视图内的筛选」状态，但它跨视图存活 ——
// 切到合集视图后旧的标签筛选还在，合集成员被悄悄筛掉、分组标题计数全错。
// 用户感受到的是「标签和合集多次点击互相串」。
//
// 修复落在 store 层（`setShelfView` 切视图时同一次 set 里清 activeTag），
// 所以这里**不开 Electron** 就能验：zustand 的 store 能在纯 node 驱动。
//
// 两个必须踩准的点（否则要么炸要么假绿）：
//  1) `window` 桩必须在**动态 import 之前**建好 —— `setShelfView` 内部会调
//     `window.reader.settings.set(...)`；静态 import 会被提升到桩前面，直接 ReferenceError。
//  2) 每条断言都带**前置**（先设 activeTag 并断言设成功、断言视图真切换了），
//     否则「切换后是 null」在初始值就是 null 的情况下会假绿
//     —— 这正是 A-8 那次的教训：前置条件本身也要验。

section('E · 标签筛选跨视图残留（M1.3 / 架构 §4.9）')

{
  // ① 桩（先于 import）
  ;(globalThis as unknown as { window: unknown }).window = {
    reader: {
      settings: {
        set: async () => ({}),
        get: async () => ({}),
      },
    },
    localStorage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
  }

  // ② 桩之后再动态 import（静态 import 会被提升）
  const { useAppStore } = (await import(
    '../apps/desktop/src/renderer/src/store/appStore'
  )) as typeof import('../apps/desktop/src/renderer/src/store/appStore')

  // 注意：不要给返回值收窄类型，否则 action 方法（setShelfView / setActiveTag）会被抹掉
  const state = () => useAppStore.getState()

  // ── E-1 基线：能设置 activeTag（后面的前置全靠它）────────────────────
  state().setActiveTag('tag-hot')
  check(
    'V6-E-1 基线：setActiveTag 生效（能读到刚设的 id）',
    state().activeTag === 'tag-hot',
    `activeTag=${String(state().activeTag)}`
  )

  // ── E-2 切到 collections → 必须清空（本 bug 的根因）──────────────────
  {
    const before = state().activeTag
    state().setShelfView('collections')
    const after = state()
    check(
      'V6-E-2 【M1.3】切到 collections 后 activeTag 被清空（本 bug 根因）',
      before === 'tag-hot' && after.shelfView === 'collections' && after.activeTag === null,
      `切换前=${String(before)} 视图=${after.shelfView} 切换后=${String(after.activeTag)}`
    )
  }

  // ── E-3 切到 tags → 同样清空（不能因为「切回来源视图」就保留）────────
  {
    state().setActiveTag('tag-x')
    const before = state().activeTag
    state().setShelfView('tags')
    const after = state()
    check(
      'V6-E-3 【M1.3】切到 tags 后 activeTag 被清空（跨视图一律清，不按来源判断）',
      before === 'tag-x' && after.shelfView === 'tags' && after.activeTag === null,
      `切换前=${String(before)} 视图=${after.shelfView} 切换后=${String(after.activeTag)}`
    )
  }

  // ── E-4 切到 flat / directory → 同样清空 ─────────────────────────────
  {
    state().setActiveTag('tag-f')
    const beforeFlat = state().activeTag
    state().setShelfView('flat')
    const afterFlat = state()

    state().setActiveTag('tag-d')
    const beforeDir = state().activeTag
    state().setShelfView('directory')
    const afterDir = state()

    check(
      'V6-E-4 【M1.3】切到 flat / directory 后 activeTag 均被清空',
      beforeFlat === 'tag-f' &&
        afterFlat.activeTag === null &&
        afterFlat.shelfView === 'flat' &&
        beforeDir === 'tag-d' &&
        afterDir.activeTag === null &&
        afterDir.shelfView === 'directory',
      `flat: ${String(beforeFlat)}→${String(afterFlat.activeTag)}; directory: ${String(beforeDir)}→${String(afterDir.activeTag)}`
    )
  }

  // ── E-5 同一视图内重复 setShelfView **不得**清空 ─────────────────────
  //
  // 这是反方向的护栏：用户点完标签筛选、又点一下「标签」视图按钮（已经是该视图），
  // 若实现写成「一刀切清空」，筛选会被无端清掉 —— 比原 bug 更烦人。
  {
    state().setShelfView('tags') // 先停在 tags（此处 changed=true，会清）
    state().setActiveTag('tag-y')
    const before = state().activeTag
    const viewBefore = state().shelfView
    state().setShelfView('tags') // 同一视图：不得清
    const after = state()
    check(
      'V6-E-5 【M1.3】同一视图内重复 setShelfView 不清空 activeTag（防一刀切误伤）',
      before === 'tag-y' &&
        viewBefore === 'tags' &&
        after.shelfView === 'tags' &&
        after.activeTag === 'tag-y',
      `重复前=${String(before)} 重复后=${String(after.activeTag)}`
    )
  }
}

// ═══════════════════════════════════════════════════════════════════════
// F · 目录统计纯函数（M2 / REQ-03.3 ~ 03.5、REQ-02）
// ═══════════════════════════════════════════════════════════════════════
//
// 为什么这一组放 node 而不是 UI harness：
//   `lib/directoryStats.ts` 是纯函数（零 React / 零 window / 零 store），
//   验「算得对不对」用 node 一秒跑完，也不会因为窗口没聚焦而抖动。
//   真正必须真渲染才看得见的是另一半问题：**`App.tsx` 喂给它的到底是
//   `sourceBooks` 还是 `visibleBooks`** —— 那部分在 tools/qa-harness6.cjs。
//   一句话：纯函数验「算得对」，harness 验「传进去的是同一个源」。
//
// 为什么不读 fixture / 不读 store：这一组验的是**算式**，用固定数字才能手算
// 复核。拿真实书库来比只能证明「两边一样」，错在同一位上时根本看不出来。

section('F · 目录统计纯函数（M2 / REQ-03）')

/**
 * 造一本只带被测字段的书。
 *
 * `buildDirectoryStats` / `buildRootBucketStat` 只读 `groupPath`、`sizeBytes`、
 * `kind` 三个字段，其余补不补都不影响结果；这里刻意不补全 —— 补全会掩盖
 * 「被测函数究竟依赖哪些字段」这件事（将来有人改成读 `book.series`，
 * 这组断言不会红，但上面那行类型会提醒他）。
 */
const statBook = (
  groupPath: string,
  sizeBytes: number,
  kind: BookItem['kind'] = 'comic'
): BookItem => ({ groupPath, sizeBytes, kind }) as unknown as BookItem

/** 把 map 里的一条统计格式化成可读串，断言 detail 里直接看数。 */
const statOf = (stats: Map<string, { count: number; bytes: number }>, key: string): string => {
  const entry = stats.get(key)
  return entry === undefined ? '(缺失)' : `${entry.count} 本/${entry.bytes} B`
}

/**
 * 一棵两层树 + 两本根目录书，所有期望值都能手算：
 *   ''     → 4 本 / 1000 B   （根下 2 本 + a 子树 2 本）
 *   'a'    → 2 本 /  300 B
 *   'a/b'  → 1 本 /  200 B
 */
const STAT_TREE: BookItem[] = [
  statBook('a', 100),
  statBook('a/b', 200),
  statBook('', 300, 'novel'),
  statBook('', 400, 'unsupported'),
]
const STAT_EXPECTED = new Map<string, { count: number; bytes: number }>([
  ['', { count: 4, bytes: 1000 }],
  ['a', { count: 2, bytes: 300 }],
  ['a/b', { count: 1, bytes: 200 }],
])
const treeStats = buildDirectoryStats(STAT_TREE)

// ── F-1 祖先路径：所有目录键的唯一约定 ─────────────────────────────────
// ⚠️ 这里必须用**顺序敏感**比较：`sameIds` 内部会排序，用它验「由浅到深」
// 等于什么都没验（变异测试 M-D 就是这么逃掉的，改完立刻转红）。
const ancestorList = ancestorPathsOf('a/b/c')
check(
  'F-1 ancestorPathsOf 展开为「根 + 逐级」，由浅到深（顺序敏感）',
  ancestorList.join('|') === ['', 'a', 'a/b', 'a/b/c'].join('|'),
  JSON.stringify(ancestorList)
)
check(
  'F-1b 根目录的书只贡献根键（不会凭空造出子目录）',
  sameIds(ancestorPathsOf(''), ['']),
  JSON.stringify(ancestorPathsOf(''))
)

// ── F-2 累加：键集合不多不少，逐键 count/bytes 都要对 ──────────────────
check(
  'F-2 buildDirectoryStats 的键集合 = 期望的 3 个目录键',
  sameIds([...treeStats.keys()].sort(), [...STAT_EXPECTED.keys()].sort()),
  `实际 ${JSON.stringify([...treeStats.keys()].sort())}`
)
for (const [key, expected] of STAT_EXPECTED) {
  const actual = treeStats.get(key)
  check(
    `F-2b 目录统计逐键正确：'${key === '' ? '(根)' : key}'`,
    actual !== undefined && actual.count === expected.count && actual.bytes === expected.bytes,
    `期望 ${expected.count} 本/${expected.bytes} B，实际 ${statOf(treeStats, key)}`
  )
}

// ── F-3 递归口径 ───────────────────────────────────────────────────────
// `a` 必须含 `a/b` 那 1 本。一旦有人「顺手优化」成只算直接子项，
// 卡片会写 1 本而点进去看到 2 本 —— 界面不报错，只是数字不对。
check(
  'F-3 目录统计是「递归含子树」口径（a = 2 本 / 300 B，不是 1 本 / 100 B）',
  statOf(treeStats, 'a') === '2 本/300 B',
  `'a' = ${statOf(treeStats, 'a')}；退化成直接口径会变成 1 本/100 B`
)

// ── F-4 未识别条目计入（PRD REQ-03.4「全部书数」，与架构文档旧口径相反）──
check(
  'F-4 口径常量 DIRECTORY_STATS_INCLUDE_UNSUPPORTED 为 true（按 PRD REQ-03.4）',
  DIRECTORY_STATS_INCLUDE_UNSUPPORTED === true,
  String(DIRECTORY_STATS_INCLUDE_UNSUPPORTED)
)
check(
  'F-4b unsupported 的书计入目录统计（根键 4 本含那本未识别）',
  statOf(treeStats, '') === '4 本/1000 B' && isCountedInDirectoryStats(statBook('', 0, 'unsupported')) === true,
  `根键 = ${statOf(treeStats, '')}`
)

// ── F-5 根目录桶：只算「直接放在根下」的书 ─────────────────────────────
const rootStat = buildRootBucketStat(STAT_TREE)
check(
  'F-5 根目录桶只含直接放在根下的书（2 本 / 700 B，不含 a/b 的 200）',
  rootStat.count === 2 && rootStat.bytes === 700,
  `${rootStat.count} 本/${rootStat.bytes} B`
)
const onlyDeep = buildRootBucketStat([statBook('a/b', 500)])
check(
  'F-5b 书全在子目录时根目录桶为空（写成裸 startsWith 会把全库算进来）',
  onlyDeep.count === 0 && onlyDeep.bytes === 0,
  `${onlyDeep.count} 本/${onlyDeep.bytes} B`
)

// ── F-6 第一层目录卡：只取直接子目录，根目录桶排最后，顺序真的走比较器 ──
const ascending = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)
const descending = (left: string, right: string): number => -ascending(left, right)
const emptyStat = { count: 0, bytes: 0 }
const level1 = firstLevelEntries(treeStats, rootStat, ascending)
check(
  'F-6 firstLevelEntries 只取直接子目录（不含 a/b）',
  sameIds(level1.map((entry) => entry.path), ['a', '']),
  JSON.stringify(level1.map((entry) => entry.path))
)
check(
  'F-6b 根目录桶恒定排在最后（即使名字排序会把它排前面）',
  level1.length > 0 && level1[level1.length - 1]?.path === '',
  JSON.stringify(level1.map((entry) => `${entry.path === '' ? '(根)' : entry.path}:${entry.count}本`))
)
// 只有 1 个一级目录时正逆序结果一样，验不出「有没有真的排序」；
// 所以另造两个同级目录的树。
const twoTop = buildDirectoryStats([statBook('a', 10), statBook('b', 20)])
const ascPaths = firstLevelEntries(twoTop, emptyStat, ascending).map((entry) => entry.path)
const descPaths = firstLevelEntries(twoTop, emptyStat, descending).map((entry) => entry.path)
check(
  'F-6c 目录卡顺序真的走传入的比较器（不是硬编码或忘记 sort）',
  ascPaths.join('|') === 'a|b' && descPaths.join('|') === 'b|a',
  `正序 ${JSON.stringify(ascPaths)} / 逆序 ${JSON.stringify(descPaths)}`
)

// ── F-7 浏览范围：三个边界，尤其 'ab' 与 'a' 的裸 startsWith 陷阱 ───────
check(
  'F-7 isInBrowsingDir(null) = 第一层，不过滤任何书',
  isInBrowsingDir('任意/路径', null) === true,
  ''
)
check(
  'F-7b 根目录桶只含 groupPath 为空串的书',
  isInBrowsingDir('a', '') === false && isInBrowsingDir('', '') === true,
  `('a','')=${String(isInBrowsingDir('a', ''))} ('','')=${String(isInBrowsingDir('', ''))}`
)
check('F-7c 子树匹配：a/b 属于 a', isInBrowsingDir('a/b', 'a') === true, '')
check(
  "F-7d 前缀相同但不是子目录不算（'ab' 不属于 'a'）",
  isInBrowsingDir('ab', 'a') === false,
  "'ab'.startsWith('a') 为 true —— 裸 startsWith 会误判，必须比 'a/' 前缀"
)
check(
  "F-7e 兄弟目录的子树也不算（'ab/c' 不属于 'a'）",
  isInBrowsingDir('ab/c', 'a') === false,
  ''
)

// ── F-8 第二层分组键：与 groupKeyOf 必须同源（改岔就会静默显示 0 本）────
check(
  'F-8 nextLevelKeyOf 取下一级（a/b/c 在 a 下 → a/b）',
  nextLevelKeyOf('a/b/c', 'a') === 'a/b',
  nextLevelKeyOf('a/b/c', 'a')
)
check(
  'F-8b 书直接放在当前目录时归「当前目录自己」，不出现「未分组」',
  nextLevelKeyOf('a', 'a') === 'a',
  nextLevelKeyOf('a', 'a')
)
check('F-8c 根目录桶下只有一组（键为空串）', nextLevelKeyOf('', '') === '', nextLevelKeyOf('', ''))
check(
  'F-8d 越界路径兜底回当前目录（防御分支，正常不该命中）',
  nextLevelKeyOf('x', 'a') === 'a',
  nextLevelKeyOf('x', 'a')
)

// ── F-9 两个「取一段」的 helper（目录卡展示名 / 顶层键）────────────────
check(
  'F-9 topLevelDirOf 取第一段（groupKeyOf 的唯一实现点）',
  topLevelDirOf('a/b/c') === 'a' && topLevelDirOf('') === '',
  `'${topLevelDirOf('a/b/c')}' / '${topLevelDirOf('')}'`
)
check(
  'F-9b lastSegmentOf 取最后一段（目录卡展示名）',
  lastSegmentOf('a/b/c') === 'c' && lastSegmentOf('') === '',
  `'${lastSegmentOf('a/b/c')}' / '${lastSegmentOf('')}'`
)

// ── F-10 脏数据兜底：sizeBytes 非有限值不能污染总字节 ──────────────────
const dirtyStats = buildDirectoryStats([
  statBook('a', Number.NaN),
  statBook('a', Number.POSITIVE_INFINITY),
  statBook('a', 100),
])
check(
  'F-10 sizeBytes 为 NaN / Infinity 时按 0 计（3 本 / 100 B）',
  statOf(dirtyStats, 'a') === '3 本/100 B',
  statOf(dirtyStats, 'a')
)

// ═══════════════════════════════════════════════════════════════════════
// G 组 · 分组折叠记忆（`settings.json` 的 `groupCollapse`）
// ═══════════════════════════════════════════════════════════════════════
//
// 为什么这组值得单独测：`sanitizeCollapseMap` 是从 settings.json 读脏数据的
// **唯一入口**，而它出错的方式全都**不报错**：
//   · 折叠状态多留一条  → settings.json 随用户每次展开无限增长，永远删不掉；
//   · 折叠状态少留一条  → 用户下次打开发现组自己展开了（无法归因）；
//   · 截断方向搞反      → 最近折叠的组全失效，最老的 500 个却还在。
// 三种都是「功能看着正常、只是行为不对」，靠肉眼验收抓不到。
//
// `GROUP_COLLAPSE_MAX_KEYS` 是导出常量而不是写字面量 500：上限将来调整时，
// 这组断言会跟着走，不会变成「实现改了、断言还在验旧值」的摆设。

section('G · 分组折叠记忆的清洗（M2 / 设置持久化）')

// ── G-1 只留「value === true 且键干净」的条目 ───────────────────────────
// 一次把所有脏形态都塞进去：非布尔、空键、纯空白键、超长键。
// `join('|')` 而不是 `sameIds`：这里同时要验「不多不少」，而顺序本身
// 也是插入序的一部分（下一组 G-3b 依赖它）。
const collapseDirty = sanitizeCollapseMap({
  真实键: true,
  关掉的组: false,
  数值: 1,
  字符串: 'true',
  空值: null,
  数组: [true],
  '': true,
  '   ': true,
  [ 'x'.repeat(600) ]: true,
})
check(
  'G-1 只保留 value === true 且键非空、非超长的条目（8 种脏数据全丢弃）',
  Object.keys(collapseDirty).join('|') === '真实键',
  `实际保留 ${JSON.stringify(Object.keys(collapseDirty))}`
)

// ── G-2 false 必须不落盘 ─────────────────────────────────────────────────
// 这是「map 无限增长」的根因：展开时若存一条 false，这个键就永远在文件里，
// 用户点一次多一条，谁也不会去清理。
const collapseFalse = sanitizeCollapseMap({ 'directory::漫画/单行本': false })
check(
  'G-2 false 不入 map（否则每次展开都往 settings.json 塞一条，永不回收）',
  Object.keys(collapseFalse).length === 0,
  JSON.stringify(collapseFalse)
)
check(
  'G-2b 非对象输入兜底成空 map（settings.json 被写成 null / 数组 / 字符串都不能崩）',
  [null, undefined, 42, 'x', [['a', true]], []].every(
    (raw) => Object.keys(sanitizeCollapseMap(raw)).length === 0
  ),
  '六种非对象输入全部返回空 map'
)

// ── G-3 超限截断：既要「截到上限」，也要「留的是后半段」 ─────────────────
// ⚠️ 这条必须拆成两个断言。只断言 `length === 500` 抓不到方向反了的实现
//    （`slice(0, 500)` 同样满足长度）—— 那正是「断言看着绿、行为是错的」。
//    这和 F-1 / M-D 是同一类陷阱：集合/长度比较会吞掉顺序。
const overLimit: Record<string, boolean> = {}
const OVER_LIMIT_EXTRA = 20
for (let index = 0; index < GROUP_COLLAPSE_MAX_KEYS + OVER_LIMIT_EXTRA; index += 1) {
  overLimit[`g${index}`] = true
}
const collapsedOver = sanitizeCollapseMap(overLimit)
const keptKeys = Object.keys(collapsedOver)
check(
  `G-3 超过 ${GROUP_COLLAPSE_MAX_KEYS} 键时截断到上限`,
  keptKeys.length === GROUP_COLLAPSE_MAX_KEYS,
  `${keptKeys.length} / ${GROUP_COLLAPSE_MAX_KEYS}`
)
check(
  'G-3b 截断保留**最后** N 条（用户最近关心的组），不是最老的',
  keptKeys[0] === `g${OVER_LIMIT_EXTRA}` &&
    keptKeys[keptKeys.length - 1] === `g${GROUP_COLLAPSE_MAX_KEYS + OVER_LIMIT_EXTRA - 1}`,
  `首 ${String(keptKeys[0])} / 末 ${String(keptKeys[keptKeys.length - 1])}` +
    `（反向截断会首 g0 末 g${GROUP_COLLAPSE_MAX_KEYS - 1}）`
)
const exactlyLimit: Record<string, boolean> = {}
for (let index = 0; index < GROUP_COLLAPSE_MAX_KEYS; index += 1) exactlyLimit[`e${index}`] = true
// 这条是**语义边界**断言，不是"抓变异"的断言 —— 说清楚免得后人误判：
// 把实现里的 `>` 改成 `>=` 是**等价变异**（恰好 500 条时
// `slice(500 - 500)` 与"不截断"结果完全相同），断言抓不到它才是对的。
// 它真正守的是"将来有人改写成显式分支（`if (n <= MAX) ... else 丢掉一条`）
// 时，恰好等于上限的那一档不能少留一条"。
check(
  'G-3c 恰好等于上限时不截断（语义边界；`>`→`>=` 是等价变异，抓不到属正常）',
  Object.keys(sanitizeCollapseMap(exactlyLimit)).length === GROUP_COLLAPSE_MAX_KEYS,
  `${Object.keys(sanitizeCollapseMap(exactlyLimit)).length} / ${GROUP_COLLAPSE_MAX_KEYS}`
)

// ═══════════════════════════════════════════════════════════════════════
// H 组 · 单组折叠判定与分批预算（REQ-04.1 / 04.6 / 04.9 + REQ-17.2）
// ═══════════════════════════════════════════════════════════════════════
//
// 这一组验的是 `lib/groupCollapse.ts` 的**算式**，不是渲染。判断依据：
//   · REQ-17.2 删掉了全局折叠三件套（全部显示 / 部分显示 / 全折叠 + 全部展开 / 全部收起），
//     随之消失的是：全局默认分支（expandMode）与「部分显示预铺」的单组配额；
//   · **单组折叠保留** —— 它不在用户列举的 5 个控件内；
//   · `⊞ 强制全开`（groupFull）**保留**，但语义变了：
//     它不再「突破每组 12 条配额」（那层没了），而是「临时强制展开一个被折叠记忆折叠的组」。
//     ⇒ `allowanceOfGroup` 恒为 Infinity，折叠判定 = `⊞ 全开 > 单组记忆`。
//   · 「折叠的组不占分批预算」埋在 JSX 里就没法断言，抽成纯函数才能手算复核。
// 渲染层是否真的按计划铺了卡，由 `tools/qa-harness6.cjs` 在大库上验。

section('H · 单组折叠判定与分批预算（M2 / REQ-04 + REQ-17.2）')

/** 造一个状态；默认「全展开、标签视图」 */
const viewState = (over: Partial<GroupViewState> = {}): GroupViewState => ({
  groupCollapse: {},
  groupFull: new Set<string>(),
  viewMode: 'tags',
  ...over,
})
/** 按 key 取渲染计划（避免到处写 `plans[0]!`） */
const takeOf = (plans: ReadonlyArray<{ key: string; take: number }>, key: string): number =>
  plans.find((plan) => plan.key === key)?.take ?? -1
const TAGS_A = collapseKeyOf('tags', 'A')
const TAGS_B = collapseKeyOf('tags', 'B')

// ── H-1 折叠组不消费预算（REQ-04.6 的核心口径）─────────────────────────
const twoBigGroups: SectionSize[] = [
  { key: 'A', size: 200 },
  { key: 'B', size: 200 },
]
// 前置：都不折叠时预算 120 被 A 吃满，B 拿 0 ——
// 没有这条，「折叠 A 后 B 拿满 120」可能只是「B 本来就拿满了」，两种实现都会过。
const noFold = planSections(viewState(), twoBigGroups, 120)
check(
  'H-1a 前置：未折叠时预算 120 被 A 吃满，B 只能拿 0',
  takeOf(noFold, 'A') === 120 && takeOf(noFold, 'B') === 0,
  `A=${takeOf(noFold, 'A')} B=${takeOf(noFold, 'B')}`
)
const aFolded = planSections(viewState({ groupCollapse: { [TAGS_A]: true } }), twoBigGroups, 120)
check(
  'H-1 折叠 A 后省下的预算全额流向 B（折叠组不占配额 / REQ-04.6）',
  takeOf(aFolded, 'A') === 0 && takeOf(aFolded, 'B') === 120 && aFolded[0]?.collapsed === true,
  `A=${takeOf(aFolded, 'A')}(collapsed=${String(aFolded[0]?.collapsed)}) B=${takeOf(aFolded, 'B')}`
)

// ── H-2 预算耗尽后只出组标题 ───────────────────────────────────────────
const zeroBudget = planSections(viewState(), twoBigGroups, 0)
check(
  'H-2 预算为 0 时所有展开组的 take 都是 0（只渲染组标题，不渲染条目）',
  takeOf(zeroBudget, 'A') === 0 && takeOf(zeroBudget, 'B') === 0 && zeroBudget.every((plan) => !plan.collapsed),
  `A=${takeOf(zeroBudget, 'A')} B=${takeOf(zeroBudget, 'B')}`
)

// ── H-3 REQ-17.2.11：单组折叠只留标题，不预铺任何条目 ───────────────────
// 「部分显示」语义已删除 ⇒ 折叠组的 take 恒为 0，
// 且**不再有「每组封顶 12 条」这回事**（展开的组要多少给多少，只受全局预算约束）。
const threeSmall = [
  { key: 'A', size: 100 },
  { key: 'B', size: 100 },
  { key: 'C', size: 100 },
]
const oneFolded = planSections(
  viewState({ groupCollapse: { [collapseKeyOf('tags', 'A')]: true } }),
  threeSmall,
  120
)
check(
  'H-3 折叠组 take === 0（只留标题，不预铺条目 / REQ-17.2.11）',
  takeOf(oneFolded, 'A') === 0,
  `A=${takeOf(oneFolded, 'A')}`
)
check(
  'H-3b 展开的组不再被「每组封顶」截断（100 本的组在 limit=120 下应给 100，REQ-17.2.11）',
  takeOf(oneFolded, 'B') === 100 && takeOf(oneFolded, 'C') === 20,
  `B=${takeOf(oneFolded, 'B')} C=${takeOf(oneFolded, 'C')}（C 只剩全局预算剩余 20）`
)

// ── H-3c REQ-04.9：单组再大也不突破全局预算（护栏仍在）────────────────
// 「⊞ 强制全开」按钮已删，但「不一次渲染上万张卡」这条护栏不能跟着没。
const hugeGroup = planSections(viewState(), [{ key: 'A', size: 5000 }, { key: 'B', size: 100 }], 120)
check(
  'H-3c 单组 5000 本在 limit=120 下只铺 120（REQ-04.9 的关键护栏）',
  takeOf(hugeGroup, 'A') === 120 && takeOf(hugeGroup, 'B') === 0,
  `A=${takeOf(hugeGroup, 'A')} B=${takeOf(hugeGroup, 'B')}`
)

// ── H-4 折叠判定：⊞ 强制全开 > 单组记忆 ─────────────────────────────
// REQ-17.2 删掉了「全局默认形态」这一层 ⇒ 没有记忆时默认展开。
check(
  'H-4a 有单组记忆 ⇒ 折叠',
  isGroupCollapsed(viewState({ groupCollapse: { [TAGS_A]: true } }), 'A') === true,
  ''
)
check(
  'H-4b 无记忆 ⇒ 展开（全局默认分支已删除，不再有「全局全折叠」这回事）',
  isGroupCollapsed(viewState(), 'A') === false,
  ''
)
check(
  'H-4c ⊞ 强制全开压过单组记忆（记忆说折叠，全开说展开 → 展开）',
  isGroupCollapsed(
    viewState({ groupCollapse: { [TAGS_A]: true }, groupFull: new Set([TAGS_A]) }),
    'A'
  ) === false,
  ''
)

// ── H-5 折叠记忆按视图命名空间隔离 ─────────────────────────────────────
// 键是 `${viewMode}::${groupKey}`：同一组在标签视图折叠，不该影响合集视图。
const tagsFoldedA = viewState({ groupCollapse: { [TAGS_A]: true } })
check(
  'H-5 在标签视图折叠 A 不影响合集视图的 A（键含视图命名空间）',
  isGroupCollapsed(tagsFoldedA, 'A') === true &&
    isGroupCollapsed({ ...tagsFoldedA, viewMode: 'collections' }, 'A') === false,
  `tags=${String(isGroupCollapsed(tagsFoldedA, 'A'))} collections=${String(
    isGroupCollapsed({ ...tagsFoldedA, viewMode: 'collections' }, 'A')
  )}`
)

// ── H-6 toggleCollapse：单组折叠 / 展开的记忆写入 ─────────────────────
// 全局默认分支已删除 ⇒ 「展开」就是**删键**（回到「无记忆 = 展开」），
// 不再有「全局折叠时必须写显式 false」的特例。
const plain = viewState()
const foldedA = toggleCollapse(plain, 'A')
const unfoldedA = toggleCollapse({ ...plain, groupCollapse: foldedA.groupCollapse }, 'A')
check(
  'H-6 普通情况：折叠写 true，再点则删键（回到默认展开）',
  foldedA.groupCollapse[TAGS_A] === true && unfoldedA.groupCollapse[TAGS_A] === undefined,
  `${String(foldedA.groupCollapse[TAGS_A])} → ${String(unfoldedA.groupCollapse[TAGS_A])}`
)
check(
  'H-6b 折叠后判定为折叠，展开后判定为展开（往返一致）',
  isGroupCollapsed({ ...plain, ...foldedA }, 'A') === true &&
    isGroupCollapsed({ ...plain, groupCollapse: unfoldedA.groupCollapse }, 'A') === false,
  ''
)

// ── H-7 ⊞ 强制全开：只动 groupFull，不碰折叠记忆 ──────────────────────
// REQ-17.2 之后 ⊞ 的语义变成「临时强制展开被折叠的组」，
// 所以它必须**只**动 groupFull —— 动了 groupCollapse 就是两个按钮抢同一件事。
const fullOn = toggleFull(plain, 'A')
check(
  'H-7 toggleFull 只动 groupFull，不碰 groupCollapse（关掉 ⊞ 不等于折叠）',
  fullOn.has(TAGS_A) === true &&
    Object.keys(plain.groupCollapse).length === 0 &&
    toggleFull({ ...plain, groupFull: fullOn }, 'A').has(TAGS_A) === false &&
    isGroupCollapsed({ ...plain, groupFull: fullOn }, 'A') === false,
  ''
)
// ⊞ 覆盖折叠记忆的组时，点组标题的折叠必须**同时**清掉 ⊞（只改一个会让按钮假死）
const fullAndRemembered = viewState({
  groupFull: new Set([TAGS_A]),
  groupCollapse: { [TAGS_A]: true }
})
const afterToggle = toggleCollapse(fullAndRemembered, 'A')
check(
  'H-7b 对 ⊞ 全开的组点折叠：取消全开 **并且** 写入折叠（只改一个会让按钮假死）',
  afterToggle.groupFull.has(TAGS_A) === false &&
    afterToggle.groupCollapse[TAGS_A] === true &&
    isGroupCollapsed({ ...fullAndRemembered, ...afterToggle }, 'A') === true,
  `full=${String(afterToggle.groupFull.has(TAGS_A))} collapse=${String(
    afterToggle.groupCollapse[TAGS_A]
  )}`
)
// 上面那条用上了 B 的键名常量，确保两个键确实不同（防复制粘贴写错）
check('H-7c 折叠键按 groupKey 区分（A 与 B 的键不是同一个）', TAGS_A !== TAGS_B, `${TAGS_A} / ${TAGS_B}`)

// ═══════════════════════════════════════════════════════════════════════
// I 组 · 可钻取目录集合（`group-drill` 的渲染条件）
// ═══════════════════════════════════════════════════════════════════════
//
// 这个集合决定分组标题旁边那个「进入此目录」按钮出不出现。
// 它算错的两种方式都很安静：多算 → 点进去是个空组；少算 → 第 3 级永远进不去
// （就是 #10 那个缺口的形态）。所以按「谁进集合、谁不进」逐条钉。

section('I · 可钻取目录集合（M2 / REQ-02.4）')

const drillMap = (paths: string[]): Map<string, { count: number; bytes: number }> =>
  new Map(paths.map((path) => [path, { count: 1, bytes: 10 }]))

check(
  'I-1 有子目录的节点进集合（A 下挂着 A/批次二 → A 可钻）',
  [...buildDrillableDirs(drillMap(['A', 'A/批次二']))].join('|') === 'A',
  JSON.stringify([...buildDrillableDirs(drillMap(['A', 'A/批次二']))])
)
check(
  'I-2 叶子目录不进集合（B 没有下级 → 不该有钻取按钮）',
  buildDrillableDirs(drillMap(['B'])).size === 0,
  JSON.stringify([...buildDrillableDirs(drillMap(['B']))])
)
// ⚠️ 这条是我第一版写错的：stats 里只给 `A/批次二` 时，集合里**仍然有 A** ——
// 因为 A 有一个下级节点，所以它确实可钻。集合的语义是「有没有后代」，
// 不是「这个键自己存不存在」。这正是「断言写错 vs 实现写错」的分界线：
// 先按语义推一遍再改期望，不能因为红了就改绿。
check(
  'I-2b 父节点即使自己不在统计键里，只要它有下级就进集合（语义是「有后代」而非「键存在」）',
  [...buildDrillableDirs(drillMap(['A/批次二']))].join('|') === 'A',
  JSON.stringify([...buildDrillableDirs(drillMap(['A/批次二']))])
)
check(
  'I-3 根目录（空串）永不进集合（根目录桶本来就没有下级）',
  buildDrillableDirs(drillMap(['', 'B'])) .has('') === false,
  JSON.stringify([...buildDrillableDirs(drillMap(['', 'B']))])
)
check(
  'I-4 深链 a/b/c 让 a 与 a/b 都可钻，且 a/b/c 自己不进集合（顺序敏感）',
  [...buildDrillableDirs(drillMap(['a/b/c']))].join('|') === 'a|a/b',
  JSON.stringify([...buildDrillableDirs(drillMap(['a/b/c']))])
)

// ═══════════════════════════════════════════════════════════════════════
// NOTE · 留痕（已知缺陷 / 覆盖缺口，既不算通过也不算失败）
// ═══════════════════════════════════════════════════════════════════════
//
// 这里放「查过、判断本期不处理」的问题。用 NOTE 而不是 FAIL/SKIP 的理由：
//  - 写成 FAIL → `npm run verify` 永久红，真问题会被淹掉；
//  - 写成 PASS → 后来的人会以为这块行为是对的。
// NOTE 既不计入通过也不计入失败，只留痕。

section('NOTE · 留痕（不修 / 未自动化）')

note(
  'removeBooks 不清 progress.json 孤儿条目（REQ-01.11 边缘）',
  '`libraryStore.removeBooks()` 只 scheduleSave()、不 scheduleProgressSave() → 删书后 progress.json 留下指向已删书的条目。' +
    'QA 实测确认**自愈**：下一次任意 saveProgress() 触发 saveProgressNow() 时按 state.books 重建 entries，孤儿即消失' +
    '（实测：删书 700ms 后 entries=[k1,k2]，再存一次进度后 entries=[k1]）。' +
    '结论：非持久不一致、对用户不可见 → v6 不修，v6.1 再议（届时若加断言，应断言「删书后立刻一致」）。'
)

// ── 已退役（2026-11-21）：M1.3 的「UI 可见性」不再是覆盖缺口 ─────────────
//
// 原留痕内容：「合集视图不渲染 tagChips」只能靠中文文案定位、无自动化断言。
// 现状：`Toolbar` 已加 `data-testid="tag-chips"`，`tools/qa-harness6.cjs` 已在
// 真实 Electron 里断言（5 条全绿）：
//   · 标签视图渲染 tagChips 且有胶囊
//   · 点胶囊后书架被筛成子集（**前置**，防「没点上」的假绿）
//   · 合集视图不渲染 tagChips
//   · 切到合集后残留标签筛选被清掉（书架回到全量）
//   · 切回标签视图 tagChips 重新出现（条件渲染，不是一次性销毁）
//
// 为什么搬去 harness 而不是留在这里：本脚本是纯 node（esbuild + node，不起
// Electron），渲染层的可见性它验不了。硬塞进来只能写源码正则 —— 那是
// 「改写法就红」的脆弱护栏，不如放到真正渲染的地方。

// ═══════════════════════════════════════════════════════════════════════
// 汇总
// ═══════════════════════════════════════════════════════════════════════

// 先 flush 再 close：close 内部会停掉防抖定时器，但显式 flush 让意图更清楚。
for (const writable of opened) writable.flush()
for (const writable of opened) writable.close()
fs.rmSync(TEMP, { recursive: true, force: true })

console.log(`\n═══ 汇总 ═══`)
console.log(`通过 ${passes} / 失败 ${failures} / 跳过 ${skips} / 留痕 ${notes}`)
if (failures > 0) {
  console.log(`\n${failures} 项未通过（含「先红」断言 —— 都是 M1.2 自动合集统一重算入口的，落地后转绿）`)
  process.exit(1)
}
console.log('\n全部通过')
