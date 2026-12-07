/**
 * 跨书连续阅读（REQ-05）的验收 —— node 直跑，不开 Electron。
 *
 * 验的是**纯逻辑层**：`packages/core/src/util/readingOrder.ts` 的序列运算，
 * 以及 `settings.json` 里 `continuousScope` 的契约。
 *
 * 为什么必须有这一层：跨书切换的判断是「下一本是谁」「到边界了没有」，
 * 这类逻辑错了**肉眼看不出来** —— 界面照样能切，只是切错了一本。
 * 起 Electron 数 DOM 反而更慢更脆；能在 node 里用固定数据手算的，就不要上 UI。
 *
 * 分组：
 *   A  序列运算（下一本 / 上一本）      REQ-05.3 / 05.4 / 05.7
 *   B  边界状态（队列边界 / 分组边界）   REQ-05.5 / 05.8
 *   C  队列口径 = 书架排序结果          REQ-05.2 / 05.11
 *   D  continuousScope 的设置契约       REQ-05.8
 *   E  排序结果的分组连续性（前提）     readingOrder 依赖的性质
 *
 * 运行：npm run verify:reading
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { BookItem, ContinuousScope } from '@reader/core'
import {
  capReadingQueue,
  indexInReadingOrder,
  nextInReadingOrder,
  prevInReadingOrder,
  readingBoundary,
  sortBooks
} from '@reader/core'
import {
  SettingsStore,
  defaultSettings,
  sanitizeSettings
} from '../apps/desktop/src/main/store/settingsStore'

// ── 断言基础设施（照 verify-v6.ts 的风格）─────────────────────────────────

let failures = 0
let passes = 0
let skips = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function skip(name: string, reason: string): void {
  skips += 1
  console.log(`SKIP ${name} :: ${reason}`)
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

/** 造一本最小的 BookItem。 */
function makeBook(id: string, group = '', extra?: Partial<BookItem>): BookItem {
  const base: BookItem = {
    id,
    sourceId: 'qa-src',
    uri: `lp://local/${id}`,
    relPath: `${id}.cbz`,
    title: id,
    format: 'cbz',
    kind: 'comic',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    sizeBytes: 100,
    mtime: 0,
    groupPath: group,
    tags: [],
    tagIds: [],
    author: null,
    series: null,
    seriesIndex: null,
    pageCount: null,
    coverPath: null,
    addedAt: 0,
    progress: null
  }
  // extra 只用来覆盖个别字段；base 已覆盖 BookItem 的全部必填项。
  return { ...base, ...extra } as BookItem
}

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-reading-'))
const opened: Array<{ flush: () => void }> = []

// ─────────────────────────────────────────────────────────────────────────
// A · 序列运算（下一本 / 上一本）
// ─────────────────────────────────────────────────────────────────────────

section('A · 序列运算（下一本 / 上一本）')

/**
 * 序列布局（**分组连续**，这是 sortBooks 的性质，readingOrder 依赖它）：
 *
 *   A1  A2 | B1  B2  B3 | C1
 *   ↑组A   ↑组B          ↑组C
 */
const A1 = makeBook('a1', '组A')
const A2 = makeBook('a2', '组A')
const B1 = makeBook('b1', '组B')
const B2 = makeBook('b2', '组B')
const B3 = makeBook('b3', '组B')
const C1 = makeBook('c1', '组C')
const SEQ: BookItem[] = [A1, A2, B1, B2, B3, C1]
const groupKeyOf = (book: BookItem): string => book.groupPath
const queueOpts = { groupKeyOf, scope: 'queue' as ContinuousScope }
const groupOpts = { groupKeyOf, scope: 'group' as ContinuousScope }

check(
  'A-1 queue 范围：下一本 = 序列中的下一项',
  nextInReadingOrder(SEQ, 'a1', queueOpts)?.id === 'a2' &&
    nextInReadingOrder(SEQ, 'b1', queueOpts)?.id === 'b2',
  `a1 → ${nextInReadingOrder(SEQ, 'a1', queueOpts)?.id} / b1 → ${nextInReadingOrder(SEQ, 'b1', queueOpts)?.id}`
)

check(
  'A-2 queue 范围：上一本 = 序列中的上一项',
  prevInReadingOrder(SEQ, 'b2', queueOpts)?.id === 'b1' &&
    prevInReadingOrder(SEQ, 'a2', queueOpts)?.id === 'a1'
)

check(
  'A-3 group 范围：同组内下一本 = 同组下一项',
  nextInReadingOrder(SEQ, 'a1', groupOpts)?.id === 'a2' &&
    nextInReadingOrder(SEQ, 'b1', groupOpts)?.id === 'b2'
)

check(
  'A-4 group 范围：到本组末尾返回 null（**不跨组**）',
  nextInReadingOrder(SEQ, 'a2', groupOpts) === null &&
    nextInReadingOrder(SEQ, 'b3', groupOpts) === null,
  `a2 → ${String(nextInReadingOrder(SEQ, 'a2', groupOpts))} / b3 → ${String(nextInReadingOrder(SEQ, 'b3', groupOpts))}`
)

check(
  'A-5 group 范围：到本组开头返回 null（**不跨组**）',
  prevInReadingOrder(SEQ, 'a1', groupOpts) === null &&
    prevInReadingOrder(SEQ, 'b1', groupOpts) === null
)

check(
  'A-6 queue 范围：队列首无上一本、队列末无下一本',
  prevInReadingOrder(SEQ, 'a1', queueOpts) === null &&
    nextInReadingOrder(SEQ, 'c1', queueOpts) === null
)

check(
  'A-7 当前书不在序列里 → 两个方向都返回 null（不是抛错）',
  nextInReadingOrder(SEQ, '不存在', queueOpts) === null &&
    prevInReadingOrder(SEQ, '不存在', queueOpts) === null &&
    indexInReadingOrder(SEQ, '不存在') === -1
)

check(
  'A-8 单本队列：两个方向都不切书（REQ-05.7）',
  nextInReadingOrder([A1], 'a1', queueOpts) === null &&
    prevInReadingOrder([A1], 'a1', queueOpts) === null &&
    nextInReadingOrder([A1], 'a1', groupOpts) === null &&
    prevInReadingOrder([A1], 'a1', groupOpts) === null
)

check(
  'A-9 空队列：两个方向都不切书，也不抛错（REQ-05.7）',
  nextInReadingOrder([], 'a1', queueOpts) === null &&
    prevInReadingOrder([], 'a1', queueOpts) === null
)

check(
  'A-10 indexInReadingOrder 返回真实下标',
  indexInReadingOrder(SEQ, 'b2') === 3 && indexInReadingOrder(SEQ, 'a1') === 0
)

// ─────────────────────────────────────────────────────────────────────────
// B · 边界状态（队列边界 / 分组边界）
// ─────────────────────────────────────────────────────────────────────────

section('B · 边界状态（队列边界 / 分组边界）')

const bB2 = readingBoundary(SEQ, 'b2', queueOpts)
check(
  'B-1 队列中段：既不到队列头也不到队列尾',
  bB2.index === 3 && !bB2.atQueueEnd && !bB2.atQueueStart,
  JSON.stringify(bB2)
)

const bB3 = readingBoundary(SEQ, 'b3', groupOpts)
check(
  'B-2 group 范围下 b3 是本组最后一本：atGroupEnd=true 且队列里还有（groupEndButQueueContinues=true）',
  bB3.atGroupEnd && bB3.groupEndButQueueContinues && !bB3.atQueueEnd,
  JSON.stringify(bB3)
)

const bC1 = readingBoundary(SEQ, 'c1', queueOpts)
check(
  'B-3 队列最后一本：atQueueEnd=true，且**不**是「本组读完但队列还有」',
  bC1.atQueueEnd && !bC1.groupEndButQueueContinues,
  JSON.stringify(bC1)
)

const bA1 = readingBoundary(SEQ, 'a1', groupOpts)
check(
  'B-4 group 范围下 a1 是本组第一本：atGroupStart=true，且队列里前面没有书',
  bA1.atGroupStart && bA1.atQueueStart,
  JSON.stringify(bA1)
)

const bB1 = readingBoundary(SEQ, 'b1', groupOpts)
check(
  'B-5 group 范围下 b1 是本组第一本，但队列里前面还有 a 组 → groupStart 但不是 queueStart',
  bB1.atGroupStart && !bB1.atQueueStart,
  JSON.stringify(bB1)
)

const bMissing = readingBoundary(SEQ, '不存在', groupOpts)
check(
  'B-6 当前书不在序列里 → 视为两端都到（不切书）',
  bMissing.index === -1 && bMissing.atQueueEnd && bMissing.atQueueStart
)

// ─────────────────────────────────────────────────────────────────────────
// C · 队列口径 = 书架排序结果（REQ-05.2 / 05.11）
// ─────────────────────────────────────────────────────────────────────────

section('C · 队列口径 = 书架排序结果')

/**
 * 一组「同分组、同排序口径」的书：按名称排序后的顺序，
 * 就是跨书连续阅读的顺序。切排序方向 → 顺序自动跟随。
 */
const S1 = makeBook('s1', '组X', { title: '第一卷' })
const S2 = makeBook('s2', '组X', { title: '第二卷' })
const S3 = makeBook('s3', '组X', { title: '第三卷' })
const UNSORTED = [S3, S1, S2]

const sortedAsc = sortBooks(UNSORTED, 'title', 'asc', groupKeyOf)
check(
  'C-1 按名称升序排出来的序列，跨书连续就按这个顺序走（REQ-05.2 / 05.11）',
  sortedAsc.map((b) => b.id).join(',') === 's1,s2,s3' &&
    nextInReadingOrder(sortedAsc, 's1', groupOpts)?.id === 's2' &&
    nextInReadingOrder(sortedAsc, 's2', groupOpts)?.id === 's3',
  sortedAsc.map((b) => b.id).join(',')
)

const sortedDesc = sortBooks(UNSORTED, 'title', 'desc', groupKeyOf)
check(
  'C-2 切排序方向后，连续阅读顺序**自动跟随**（无需额外配置）',
  sortedDesc.map((b) => b.id).join(',') === 's3,s2,s1' &&
    nextInReadingOrder(sortedDesc, 's3', groupOpts)?.id === 's2',
  sortedDesc.map((b) => b.id).join(',')
)

const SIZES: Array<number> = [30, 10, 20]
const sortedBySize = sortBooks(
  [S1, S2, S3].map((b, i) => ({ ...b, sizeBytes: SIZES[i] ?? 0 })),
  'size',
  'asc',
  groupKeyOf
)
check(
  'C-3 换排序口径（大小）后顺序也跟着换',
  sortedBySize.map((b) => b.id).join(',') === 's2,s3,s1',
  sortedBySize.map((b) => b.id).join(',')
)

// ─────────────────────────────────────────────────────────────────────────
// D · continuousScope 的设置契约（REQ-05.8）
// ─────────────────────────────────────────────────────────────────────────

section('D · continuousScope 的设置契约')

check(
  'D-1 默认值是 group（仅同分组）',
  defaultSettings().continuousScope === 'group' &&
    sanitizeSettings({}).continuousScope === 'group'
)

check(
  'D-2 合法值 queue 被保留',
  sanitizeSettings({ continuousScope: 'queue' }).continuousScope === 'queue'
)

check(
  'D-3 非法值退回 group（不猜、不抛错）',
  sanitizeSettings({ continuousScope: 'nonsense' }).continuousScope === 'group' &&
    sanitizeSettings({ continuousScope: 123 }).continuousScope === 'group' &&
    sanitizeSettings({ continuousScope: null }).continuousScope === 'group'
)

const scopeDir = path.join(TEMP, 'scope')
fs.mkdirSync(scopeDir, { recursive: true })
const scopeStore = new SettingsStore(scopeDir)
opened.push(scopeStore)
check(
  'D-4 落盘后能读回来（settings.json ↔ 内存一致）',
  scopeStore.get().continuousScope === 'group'
)
scopeStore.patch({ continuousScope: 'queue' })
scopeStore.flush()
const scopeStore2 = new SettingsStore(scopeDir)
opened.push(scopeStore2)
check(
  'D-5 重新打开设置文件后仍是 queue（真的落盘了）',
  scopeStore2.get().continuousScope === 'queue',
  JSON.stringify(scopeStore2.get().continuousScope)
)

// ─────────────────────────────────────────────────────────────────────────
// E · 排序结果的分组连续性（readingOrder 依赖的前提）
// ─────────────────────────────────────────────────────────────────────────

section('E · 排序结果的分组连续性（前提性质）')

/**
 * `readingOrder` 的 group 范围依赖「同一分组的书在序列里连续」。
 * 这不是 readingOrder 自己保证的，是 `sortBooks` 的性质 ——
 * 所以必须单独断言，否则哪天改了比较器，这里会静默失效。
 */
const MIXED = [
  makeBook('m1', '组B'),
  makeBook('m2', '组A'),
  makeBook('m3', '组B'),
  makeBook('m4', '组A'),
  makeBook('m5', '组C')
]
const mixedSorted = sortBooks(MIXED, 'title', 'asc', groupKeyOf)
const groups = mixedSorted.map((b) => b.groupPath)
let contiguous = true
for (let i = 1; i < groups.length; i += 1) {
  if (groups[i] === groups[i - 1]) continue
  if (groups.slice(i).includes(groups[i - 1]!)) contiguous = false
}
check(
  'E-1 sortBooks 的输出里，同一分组的书是连续的一段',
  contiguous,
  groups.join(' → ')
)

check(
  'E-2 在这个序列上，group 范围的「下一本」不会跨组',
  nextInReadingOrder(mixedSorted, 'm2', groupOpts)?.id !== 'm1' &&
    nextInReadingOrder(mixedSorted, 'm1', groupOpts)?.id === 'm3',
  mixedSorted.map((b) => `${b.id}(${b.groupPath})`).join(' ')
)

// F · 会话队列裁剪（当前书为中心，保住邻居）
// ─────────────────────────────────────────────────────────────────────────

section('F · 会话队列裁剪')

const LONG_QUEUE = Array.from({ length: 1000 }, (_, i) => `q${i}`)

const tail = capReadingQueue(LONG_QUEUE, 'q900', 200)
check(
  'F-1 队列超上限时只保留 200 条，且当前书仍在队列里',
  tail.queue.length === 200 && tail.queue[tail.index] === 'q900',
  `长度 ${tail.queue.length}，下标 ${tail.index}`
)
check(
  'F-2 裁剪保留当前书两边的邻居（上一本 / 下一本仍可达）',
  tail.queue[tail.index - 1] === 'q899' && tail.queue[tail.index + 1] === 'q901'
)
const head = capReadingQueue(LONG_QUEUE, 'q0', 200)
check(
  'F-3 当前书在队首时从 0 开始截，不丢当前书',
  head.index === 0 && head.queue[0] === 'q0' && head.queue.length === 200
)
const short = capReadingQueue(['a', 'b', 'c'], 'b', 200)
check(
  'F-4 未超上限时原样返回，下标不变',
  short.queue.join(',') === 'a,b,c' && short.index === 1
)
const missing = capReadingQueue(LONG_QUEUE, 'nope', 200)
check(
  'F-5 当前书不在队列时退回开头，不抛错',
  missing.index === 0 && missing.queue.length === 200
)

// ── 收尾 ──────────────────────────────────────────────────────────────────

for (const store of opened) {
  try {
    store.flush()
  } catch {
    // 收尾失败不影响断言结论
  }
}
try {
  fs.rmSync(TEMP, { recursive: true, force: true })
} catch {
  // 临时目录删不掉不算失败
}

console.log(`\n═══ 汇总（跨书连续阅读）═══`)
console.log(`通过 ${passes} / 失败 ${failures} / 跳过 ${skips}`)
if (failures > 0) {
  console.log('\n有失败')
  process.exitCode = 1
} else {
  console.log('\n全部通过')
}
