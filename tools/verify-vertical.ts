/**
 * verify:vertical —— 小说「真·竖排」（vrtl）的断言，纯 node，不开 Electron。
 *
 * 竖排与横排的根本差别（在 Electron 39 的 Chromium 里实测过，见 tools 探针）：
 * `writing-mode: vertical-rl` **不做横向分栏** —— 块级元素沿块轴向左依次排开，
 * 每段自带若干整列，列宽随行数变化（1 行 ≈ 32px，3 行 ≈ 97px）。
 * 所以「步长 = 视口宽」的等距切页在竖排下必然把段落劈开，页界必须按段落对齐。
 *
 * 分组：
 *   A  页界算法 verticalPageOffsets：整段不劈、超宽块连续硬切、不丢不重（含随机性质测试）
 *   B  方向语义：镜像（点击分区 / 方向键）与拖拽无关、竖排强制翻页
 *   C  设置五处同步：core 类型域 → settingsStore 清洗 → 按书排版偏好 → 渲染层选项
 *   D  渲染层接线：横排零改动、竖排容器不设 column-*、所有 translate3d 走同一个函数
 *
 * 运行：npm run verify:vertical
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  isVerticalWriting,
  NOVEL_DIRECTION_OPTIONS,
  novelDirectionStyle,
  pagedMirrorX,
  verticalPageOffsets,
  type VerticalFlowItem
} from '../apps/desktop/src/renderer/src/reader/novel/novelTheme'
import { SettingsStore, defaultSettings, sanitizeSettings } from '../apps/desktop/src/main/store/settingsStore'
import { loadNovelLayout, DEFAULT_NOVEL_LAYOUT } from '../apps/desktop/src/renderer/src/reader/shared/preferences'

const REPO = process.cwd()
const read = (rel: string): string => fs.readFileSync(path.join(REPO, 'apps/desktop/src', rel), 'utf8')
// NOVEL_DIRECTIONS 是模块私有常量：域的真相在 core 的类型里，这里只读源文本确认主进程那份与之一致
const NOVEL_DIRECTIONS = /\bconst NOVEL_DIRECTIONS:[^=]*=\s*\[([^\]]*)\]/.exec(
  fs.readFileSync(path.join(REPO, 'apps/desktop/src/main/store/settingsStore.ts'), 'utf8')
)?.[1]?.match(/'([a-z]+)'/g)?.map((m) => m.slice(1, -1)) ?? []

let passes = 0
let failures = 0
function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}` + (detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''))
    return
  }
  failures += 1
  console.log(`FAIL ${name}` + (detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''))
}

const item = (start: number, width: number): VerticalFlowItem => ({ start, width })
const same = (a: number[], b: number[]): boolean => JSON.stringify(a) === JSON.stringify(b)

// ═════════════════ A. 页界算法 ═════════════════
const W = 936
check('A1 空章节只有一页', same(verticalPageOffsets([], W), [0]))
check('A2 一页装得下：不分页', same(verticalPageOffsets([item(0, 300), item(320, 300), item(640, 290)], W), [0]))
check('A3 装不下的那一段从新页开始（页界落在段落起始边，不劈段）', same(verticalPageOffsets([item(0, 300), item(320, 300), item(680, 300)], W), [0, 680]))
check('A4 短段落靠左留白，后续段落照常接上', same(verticalPageOffsets([item(0, 900), item(920, 100), item(1020, 100), item(1120, 100)], W), [0, 920]))
check('A5 超出一页宽的块从页首起：按整窗连续硬切', same(verticalPageOffsets([item(0, 2000), item(2000, 100)], W), [0, W, W * 2]))
check('A6 超宽块不在页首：先另起一页，再按紧挨着的整窗硬切（窗口之间不留缝）', same(verticalPageOffsets([item(0, 100), item(100, 2000)], W), [0, 100, 100 + W, 100 + W * 2]))
check('A7 页宽为 0 时按 1px 兜底（不抛不挂）', verticalPageOffsets([item(0, 3000)], 0).length === 3000)
check('A7b 页宽为 NaN 时只给一页（比较恒为假，不进循环）', same(verticalPageOffsets([item(0, 300)], Number.NaN), [0]))
check('A8 负宽度当 0 处理', same(verticalPageOffsets([item(0, -50), item(40, 100)], W), [0]))

/** 每一段必须完整落在某一页里，除非它自己就比一页还宽；超宽块的每一片也不超过一页。 */
function wellFormed(items: VerticalFlowItem[], span: number): boolean {
  const offsets = verticalPageOffsets(items, span)
  for (let i = 1; i < offsets.length; i += 1) {
    if (!((offsets[i] ?? 0) > (offsets[i - 1] ?? 0))) return false
    // 页界必须单调且「连续推进」：相邻页界之差不超过一页宽（否则中间有内容丢失）
    if ((offsets[i] ?? 0) - (offsets[i - 1] ?? 0) > span + 0.5) {
      // 例外：上一页窗口之后到新页起点之间必须没有任何内容
      const gapStart = (offsets[i - 1] ?? 0) + span
      if (items.some((it) => it.start + Math.max(0, it.width) > gapStart + 0.5 && it.start < (offsets[i] ?? 0) - 0.5)) return false
    }
  }
  for (const it of items) {
    const end = it.start + Math.max(0, it.width)
    if (it.width <= span) {
      if (!offsets.some((o) => o <= it.start + 0.5 && end <= o + span + 0.5)) return false
    } else {
      // 超宽块：它上一位超宽块的续页窗口里起笔时并不贴页界（相差 1px 量级），
      // 所以只要求「被页界切出的每一段都不超过一页宽」—— 首段天然 ≤ span
      const cuts = offsets.filter((o) => o > it.start + 0.5 && o < end - 0.5)
      const edges = [it.start, ...cuts, end]
      for (let k = 1; k < edges.length; k += 1) {
        if ((edges[k] ?? 0) - (edges[k - 1] ?? 0) > span + 0.5) return false
      }
    }
  }
  return true
}

// 确定性随机：同一颗种子每次跑同一批数据
let seed = 20261129
const rand = (): number => Math.floor(((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 1000)
let fuzzOk = true
let fuzzCases = 0
for (let round = 0; round < 400; round += 1) {
  const span = 200 + (rand() % 1400)
  const items: VerticalFlowItem[] = []
  let cursor = 0
  const count = 1 + (rand() % 40)
  for (let i = 0; i < count; i += 1) {
    const gap = rand() % 3 === 0 ? 16 : 0
    const width = 20 + (rand() % (span * 2))
    items.push(item(cursor + gap, width))
    cursor = cursor + gap + width
  }
  if (cursor > 0) {
    fuzzCases += 1
    if (!wellFormed(items, span)) {
      fuzzOk = false
      console.log('   随机样例失败：', JSON.stringify({ span, items, offsets: verticalPageOffsets(items, span) }))
      break
    }
  }
}
check(`A9 随机性质测试：整段不劈 / 不丢不重（${fuzzCases} 例）`, fuzzOk)

// ═════════════════ B. 方向语义 ═════════════════
check('B1 只有 vrtl 是竖排', isVerticalWriting('vrtl') && !isVerticalWriting('ltr') && !isVerticalWriting('vertical') && !isVerticalWriting('rtl'))
check('B2 rtl 与竖排的点击 / 方向键左右镜像', pagedMirrorX('rtl') && pagedMirrorX('vrtl'))
check('B3 ltr / vertical 不镜像', !pagedMirrorX('ltr') && !pagedMirrorX('vertical'))
check('B4 vrtl 样式 = writing-mode: vertical-rl', JSON.stringify(novelDirectionStyle('vrtl')) === JSON.stringify({ writingMode: 'vertical-rl' }))
check('B5 横排零改动：ltr / vertical 不注入任何样式', novelDirectionStyle('ltr') === undefined && novelDirectionStyle('vertical') === undefined)
check('B6 rtl 样式不变', JSON.stringify(novelDirectionStyle('rtl')) === JSON.stringify({ direction: 'rtl' }))

// ═════════════════ C. 设置五处同步 ═════════════════
check('C1 主进程方向域含 vrtl', (NOVEL_DIRECTIONS as readonly string[]).includes('vrtl'), NOVEL_DIRECTIONS)
check('C2 默认方向仍是 ltr（不动存量）', defaultSettings().novelDirection === 'ltr')
const dirty = sanitizeSettings({ ...defaultSettings, novelDirection: 'vrtl' })
check('C3 清洗保留 vrtl', dirty.novelDirection === 'vrtl')
const bad = sanitizeSettings({ ...defaultSettings, novelDirection: 'sideways' })
check('C4 非法方向退回默认', bad.novelDirection === 'ltr')
check('C5 渲染层方向选项含「竖排」且覆盖 core 类型域', NOVEL_DIRECTION_OPTIONS.some((o) => o.key === 'vrtl' && o.label === '竖排') && NOVEL_DIRECTION_OPTIONS.length === NOVEL_DIRECTIONS.length && NOVEL_DIRECTION_OPTIONS.every((o) => (NOVEL_DIRECTIONS as readonly string[]).includes(o.key)))

// 按书排版偏好：竖排按书记忆
// localStorage 桩：preferences.ts 只在调用时才碰 window.localStorage
const mem = new Map<string, string>()
;(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => void mem.set(key, value),
    removeItem: (key: string) => void mem.delete(key)
  }
}
mem.set('lumenprism.novel.layout.b1', JSON.stringify({ ...DEFAULT_NOVEL_LAYOUT, direction: 'vrtl' }))
check('C6 按书偏好读回 vrtl', loadNovelLayout('b1').direction === 'vrtl')
mem.set('lumenprism.novel.layout.b2', JSON.stringify({ ...DEFAULT_NOVEL_LAYOUT, direction: 'sideways' }))
check('C7 按书偏好非法方向退未设置（沿用全局默认）', loadNovelLayout('b2').direction === null)
const dir = fs.mkdtempSync(path.join(process.env['TEMP'] ?? '/tmp', 'lp-vertical-'))
const sqlite = new SettingsStore(dir)
sqlite.patch({ novelDirection: 'vrtl' })
sqlite.close()
const reopened = new SettingsStore(dir)
check('C8 vrtl 落盘再读回', reopened.get().novelDirection === 'vrtl')
reopened.close()
fs.rmSync(dir, { recursive: true, force: true })

// ═════════════════ D. 渲染层接线 ═════════════════
const reader = read('renderer/src/reader/novel/NovelReader.tsx')
const chapter = read('renderer/src/reader/novel/NovelChapter.tsx')
const chrome = read('renderer/src/reader/novel/NovelReaderChrome.tsx')
check('D1 竖排强制翻页内核', reader.includes("verticalWriting ? 'paged' : flowSetting"))
check('D2 竖排不做双页', reader.includes("!verticalWriting && pagedWidth >= 768"))
check('D3 竖排时阅读方式切换被拒', reader.includes('if (isVerticalWriting(pagedDirRef.current)) return'))
check('D4 顶栏锁定阅读方式', reader.includes('flowLocked={verticalWriting}') && chrome.includes('disabled={flowLocked}'))
check('D5 页界走 verticalPageOffsets 实测', reader.includes('verticalPageOffsets(') && reader.includes('pagedOffsetsRef.current = verticalPageOffsets('))
check('D6 舞台横移只有一个出口 pagedXOf', !/translate3d\(\$\{-/.test(reader) && (reader.match(/translate3d\(\$\{pagedXOf/g) ?? []).length >= 8)
check('D7 点击 / 方向键镜像走 pagedMirrorX', reader.includes('pagedMirrorX(novelDirection)'))
check('D8 竖排容器：writing-mode 在页边层、行流容器不设 column-*', (() => {
  const block = /key="vertical-flow"[\s\S]*?\{body\}/.exec(reader)
  return block !== null && /writingMode: 'vertical-rl'/.test(reader) && !/column/.test(block[0])
})())
check('D9 竖排根节点可被端到端识别', reader.includes('data-lp-novel-writing=') && reader.includes('data-writing-mode="vertical-rl"'))
check('D10 横排三层结构原样保留', reader.includes("padding: `32px ${margin.pad}px`") && reader.includes("key={doubleActive ? 'spread-double' : 'spread-single'}"))
check('D11 正文块级间距全部走逻辑属性（竖排下段距落在左侧）', !/\b(marginBottom|marginTop|paddingLeft|paddingRight)\b/.test(chapter) && !/margin:\s*'0 0/.test(chapter) && !/margin:\s*'0 0 "/.test(chapter))
check('D12 代码块永远横排（竖排不翻转运算符）', chapter.includes("writingMode: 'horizontal-tb'"))
check('D13 横排方向切换仍按逻辑页保位', reader.includes('pagedPreserveRef.current = pagedPageRef.current'))
check('D14 横排 ↔ 竖排按比例重落位', reader.includes('pagedRestoreRatioRef.current = ratio') && reader.includes("pendingTargetRef.current = { index: currentIndexRef.current, ratio }"))
check('D15 仿真翻页的物理位移按实际行程计算', reader.includes('const travel = pagedXOf(targetPage) - pagedXOf(from)') && reader.includes('{ x: -pagedXOf(from) }'))

console.log(`\n═══ 结果：${passes} 通过 / ${failures} 失败 ═══`)
if (failures > 0) process.exit(1)
console.log('全部通过')
