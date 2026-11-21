/**
 * 漫画翻页方向（REQ-06）的验收 —— node 直跑，不开 Electron。
 *
 * 验的是**纯逻辑层**：`packages/core/src/util/readerDirection.ts` 的方向语义、
 * 槽位几何与边缘判定，以及 `settings.json` 里 `comicDirection` 的契约。
 *
 * 为什么必须有这一层：
 *  - 「rtl 的第 0 页到底在屏幕哪一侧」错了，界面**照样能翻**，只是方向反了；
 *  - 「翻过末页」判错了，会出现「在最后一页按 → 什么都没发生」这种死手感；
 *  - 这两类问题肉眼看截图根本看不出来（页都在，只是不对位），
 *    只能靠「给定槽位 → 手算页号」这种确定性断言来钉死。
 *
 * 分组：
 *   A  方向语义（键鼠映射 / 是否横向 / 是否反转）   REQ-06.3 / 06.4 / 06.5
 *   B  槽位 ↔ 页号换算（rtl 页序在数据层反转）      REQ-06.13
 *   C  槽位几何（位置 / 总长 / 可见区间）           横向虚拟列表的算术
 *   D  边缘判定（提示带入视口）                     REQ-05.3 / 05.4
 *   E  越界翻页（翻过末页 → 下一本）                REQ-06.8
 *   F  设置契约（默认 ttb / 持久化 / 非法值回退）   REQ-06.3
 *   G  切方向不丢页码（页号往返一致）               REQ-06.7
 *   H  落位与落位校验（位置被夹短 ⇒ 页号会被改写小一页）REQ-06.7
 *
 * 运行：npm run verify:direction
 */

import {
  directionSemantics,
  edgeState,
  flipBeyond,
  landedOnSlot,
  pageAtScroll,
  pageOfSlot,
  pagerAnchor,
  sentinelSlots,
  slotAtOffset,
  slotExtent,
  slotOfPage,
  slotStart,
  visibleSlots,
  type ComicDirection,
  type ComicLayout
} from '@reader/core'
import {
  SettingsStore,
  defaultSettings,
  sanitizeSettings
} from '../apps/desktop/src/main/store/settingsStore'

// ── 断言基础设施 ────────────────────────────────────────────────────────────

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

const DIRECTIONS: ComicDirection[] = ['ttb', 'ltr', 'rtl']

// ── A 方向语义 ──────────────────────────────────────────────────────────────

section('A 方向语义')

{
  const ttb = directionSemantics('ttb')
  const ltr = directionSemantics('ltr')
  const rtl = directionSemantics('rtl')

  check(
    'A-1 ttb 走纵向路径，键鼠与左右一致',
    ttb.horizontal === false && ttb.reversed === false && ttb.rightStep === 1 && ttb.leftStep === -1,
    JSON.stringify(ttb)
  )
  check(
    'A-2 ltr 走横向路径但页序不反转，→ 是下一页',
    ltr.horizontal === true && ltr.reversed === false && ltr.rightStep === 1 && ltr.leftStep === -1,
    JSON.stringify(ltr)
  )
  check(
    'A-3 rtl 横向 + 页序反转，→ 变成上一页（语义整体反转）',
    rtl.horizontal === true && rtl.reversed === true && rtl.rightStep === -1 && rtl.leftStep === 1,
    JSON.stringify(rtl)
  )
  check(
    'A-4 三个方向里只有 ltr / rtl 是横向',
    DIRECTIONS.filter((d) => directionSemantics(d).horizontal).sort().join(',') === 'ltr,rtl'
  )
  check(
    'A-5 只有 rtl 反转页序',
    DIRECTIONS.filter((d) => directionSemantics(d).reversed).join(',') === 'rtl'
  )
}

// ── B 槽位 ↔ 页号 ──────────────────────────────────────────────────────────

section('B 槽位 ↔ 页号换算')

{
  const n = 7
  check('B-1 ltr：第 1 页落在槽位 1', slotOfPage(0, n, 'ltr') === 1)
  check('B-1b ltr：槽位 1 反查回第 1 页', pageOfSlot(1, n, 'ltr') === 0)
  check('B-1c ltr：最后一页落在槽位 n', slotOfPage(n - 1, n, 'ltr') === n)

  check(
    'B-2 rtl：第 1 页落在槽位 n（最右），页序在数据层反转',
    slotOfPage(0, n, 'rtl') === n,
    `slotOfPage(0)=${slotOfPage(0, n, 'rtl')}`
  )
  check('B-2b rtl：槽位 n 反查回第 1 页', pageOfSlot(n, n, 'rtl') === 0)
  check(
    'B-3 rtl：最后一页落在槽位 1（最左）',
    slotOfPage(n - 1, n, 'rtl') === 1 && pageOfSlot(1, n, 'rtl') === n - 1
  )

  // 往返一致：任何方向、任何页，换算再换回来必须还是同一页。
  let roundTripOk = true
  for (const dir of DIRECTIONS) {
    for (let page = 0; page < n; page += 1) {
      if (pageOfSlot(slotOfPage(page, n, dir), n, dir) !== page) {
        roundTripOk = false
      }
    }
  }
  check('B-4 三个方向上 slot↔page 往返一致', roundTripOk)

  check(
    'B-5 越界页号被夹紧到有效范围',
    slotOfPage(-5, n, 'ltr') === 1 && slotOfPage(99, n, 'ltr') === n &&
      slotOfPage(-5, n, 'rtl') === n && slotOfPage(99, n, 'rtl') === 1
  )
  check(
    'B-6 哨兵槽位反查回有效页（不会算出 -1 或 n）',
    pageOfSlot(0, n, 'ltr') === 0 && pageOfSlot(n + 1, n, 'ltr') === n - 1 &&
      pageOfSlot(0, n, 'rtl') === n - 1 && pageOfSlot(n + 1, n, 'rtl') === 0
  )
  check(
    'B-7 空书（0 页）不炸',
    slotOfPage(0, 0, 'rtl') === 1 && pageOfSlot(1, 0, 'rtl') === 0
  )

  const ltrSlots = sentinelSlots(n, 'ltr')
  const rtlSlots = sentinelSlots(n, 'rtl')
  check(
    'B-8 哨兵语义：ltr 开头在物理首端、rtl 开头在物理末端',
    ltrSlots.start === 0 && ltrSlots.end === n + 1 &&
      rtlSlots.start === n + 1 && rtlSlots.end === 0,
    `ltr=${JSON.stringify(ltrSlots)} rtl=${JSON.stringify(rtlSlots)}`
  )
}

// ── C 槽位几何 ──────────────────────────────────────────────────────────────

section('C 槽位几何')

{
  const layout: ComicLayout = { slotWidth: 800, sentinelPx: 200, pageCount: 5 }
  check(
    'C-1 槽位起点：首端哨兵 0、第一页 200、末页 4*800+200、末端哨兵 200+5*800',
    slotStart(0, layout) === 0 &&
      slotStart(1, layout) === 200 &&
      slotStart(5, layout) === 200 + 4 * 800 &&
      slotStart(6, layout) === 200 + 5 * 800
  )
  check('C-2 内容总长 = 两端提示带 + 页数 × 槽宽', slotExtent(layout) === 200 * 2 + 5 * 800)

  // slotAtOffset 必须落在正确的槽位上
  let offsetOk = true
  for (let slot = 0; slot <= layout.pageCount + 1; slot += 1) {
    const start = slotStart(slot, layout)
    const end = start + (slot === 0 || slot === layout.pageCount + 1 ? 200 : 800)
    for (const probe of [start, Math.floor((start + end) / 2), end - 1]) {
      if (slotAtOffset(probe, layout) !== slot) offsetOk = false
    }
  }
  check('C-3 任意偏移都能定位到正确的槽位', offsetOk)

  // 可见区间必须覆盖整个视口
  const viewport = 800
  let coverOk = true
  for (const scroll of [0, 100, 200, 1000, 4200, slotExtent(layout) - viewport]) {
    const { first, last } = visibleSlots(scroll, viewport, layout)
    for (let slot = 0; slot <= layout.pageCount + 1; slot += 1) {
      const start = slotStart(slot, layout)
      const size = slot === 0 || slot === layout.pageCount + 1 ? 200 : 800
      const intersects = start < scroll + viewport && start + size > scroll
      if (intersects && (slot < first || slot > last)) coverOk = false
    }
  }
  check('C-4 可见区间始终覆盖视口内全部槽位', coverOk)

  const mid = visibleSlots(2200, viewport, layout)
  check(
    'C-5 虚拟化生效：一次只渲染少数几个槽位',
    mid.last - mid.first + 1 <= 4,
    `first=${mid.first} last=${mid.last}`
  )
}

// ── D 边缘判定 ──────────────────────────────────────────────────────────────

section('D 边缘判定')

{
  const layout: ComicLayout = { slotWidth: 800, sentinelPx: 200, pageCount: 5 }
  const content = slotExtent(layout)
  const viewport = 800

  const ltrStart = edgeState({ scroll: 0, viewport, content }, 'ltr', 200)
  const ltrEnd = edgeState({ scroll: content - viewport, viewport, content }, 'ltr', 200)
  check(
    'D-1 ltr：物理首端是开头提示带，物理末端是末尾提示带',
    ltrStart.atStart === true && ltrStart.atEnd === false &&
      ltrEnd.atEnd === true && ltrEnd.atStart === false,
    JSON.stringify({ ltrStart, ltrEnd })
  )

  const rtlStart = edgeState({ scroll: 0, viewport, content }, 'rtl', 200)
  const rtlEnd = edgeState({ scroll: content - viewport, viewport, content }, 'rtl', 200)
  check(
    'D-2 rtl：两端语义对调（页序反了，边界也跟着反）',
    rtlStart.atEnd === true && rtlStart.atStart === false &&
      rtlEnd.atStart === true && rtlEnd.atEnd === false,
    JSON.stringify({ rtlStart, rtlEnd })
  )

  // rtl 的「第一页」位置：槽位 n 的左边缘
  const rtlFirstPageScroll = slotStart(slotOfPage(0, layout.pageCount, 'rtl'), layout)
  const rtlFirst = edgeState(
    { scroll: rtlFirstPageScroll, viewport, content },
    'rtl',
    200
  )
  check(
    'D-3 rtl 打开在第一页时不会误判为「已到开头」（提示带还没进视口）',
    rtlFirst.atStart === false,
    `scroll=${rtlFirstPageScroll} ${JSON.stringify(rtlFirst)}`
  )

  const ltrFirstPageScroll = slotStart(slotOfPage(0, layout.pageCount, 'ltr'), layout)
  const ltrFirst = edgeState(
    { scroll: ltrFirstPageScroll, viewport, content },
    'ltr',
    200
  )
  check(
    'D-4 ltr 打开在第一页时同样不会误判为「已到开头」',
    ltrFirst.atStart === false,
    `scroll=${ltrFirstPageScroll} ${JSON.stringify(ltrFirst)}`
  )

  check(
    'D-5 纵向口径与横向口径一致（ttb 的提示带在上下两端）',
    edgeState({ scroll: 0, viewport: 600, content: 4000 }, 'ttb', 200).atStart === true &&
      edgeState({ scroll: 3400, viewport: 600, content: 4000 }, 'ttb', 200).atEnd === true
  )
}

// ── E 越界翻页 ──────────────────────────────────────────────────────────────

section('E 越界翻页（REQ-06.8）')

{
  check('E-1 末页再按「下一页」= 翻过末页', flipBeyond(4, 5, 1) === 'next-book')
  check('E-2 非末页按「下一页」= 正常翻页', flipBeyond(3, 5, 1) === null)
  check('E-3 首页再按「上一页」= 翻过头', flipBeyond(0, 5, -1) === 'prev-book')
  check('E-4 非首页按「上一页」= 正常翻页', flipBeyond(1, 5, -1) === null)
  check('E-5 空书不触发越界', flipBeyond(0, 0, 1) === null && flipBeyond(0, 0, -1) === null)
  check(
    'E-6 单页书：左右都是越界',
    flipBeyond(0, 1, 1) === 'next-book' && flipBeyond(0, 1, -1) === 'prev-book'
  )
}

// ── F 设置契约 ──────────────────────────────────────────────────────────────

section('F 设置契约')

{
  check('F-1 默认方向是 ttb（上下翻页）', defaultSettings().comicDirection === 'ttb')

  const sanitized = sanitizeSettings({ comicDirection: 'rtl' } as never)
  check('F-2 合法值 rtl 被保留', sanitized.comicDirection === 'rtl')

  const fallback = sanitizeSettings({ comicDirection: 'diagonal' } as never)
  check('F-3 非法值回退到默认 ttb', fallback.comicDirection === 'ttb')
}

// ── G 切方向不丢页码 ────────────────────────────────────────────────────────

section('G 切方向不丢页码（REQ-06.7）')

{
  const n = 9
  // 切方向的本质是「同一个页号换一套槽位」，页号本身不能变。
  let ok = true
  for (let page = 0; page < n; page += 1) {
    for (const from of DIRECTIONS) {
      for (const to of DIRECTIONS) {
        // 在 from 方向下找到该页所在槽位，再按 to 方向反查页号
        const slot = slotOfPage(page, n, from)
        const back = pageOfSlot(slot, n, to)
        if (from === to && back !== page) ok = false
        // 跨方向时页号仍由 page 直接决定（槽位只是摆放位置）
        if (pageOfSlot(slotOfPage(page, n, to), n, to) !== page) ok = false
      }
    }
  }
  check('G-1 切换方向后页号仍然指向同一页', ok)

  check(
    'G-2 rtl 与 ltr 的槽位恰好互为镜像（首尾对调）',
    slotOfPage(0, n, 'ltr') + slotOfPage(0, n, 'rtl') === n + 1 &&
      slotOfPage(n - 1, n, 'ltr') + slotOfPage(n - 1, n, 'rtl') === n + 1
  )
}

// ── H 落位（切方向后「真的停在目标页」） ────────────────────────────────────

section('H 落位与落位校验（REQ-06.7）')

{
  // 与 QA 实测同尺寸：视口 1280、提示带 200、4 页（总长 200*2 + 4*1280 = 5520）
  const layout: ComicLayout = { slotWidth: 1280, sentinelPx: 200, pageCount: 4 }
  const viewport = 1280
  const extent = slotExtent(layout)

  /** 浏览器对 scrollLeft 的夹短：内容不够宽时写不进去 */
  const clampScroll = (left: number, content: number): number =>
    Math.min(Math.max(left, 0), Math.max(0, content - viewport))

  /*
   * 挂载瞬间的真实状态：`visible` 只有首端哨兵、内容宽度还只是布局中间值
   * （此处取 720 兜底槽宽的 3280）。目标页 2 在槽位 3、位置 2760。
   */
  const mountContent = 200 * 2 + 4 * 720
  const anchor = pagerAnchor(2, viewport, layout, 'ltr')

  check(
    'H-1 目标页（第 3 页）在槽位 3、落位位置 2760，锚点窗口必须包含该槽位',
    anchor.slot === 3 &&
      anchor.left === 2760 &&
      anchor.window.first <= anchor.slot &&
      anchor.slot <= anchor.window.last,
    `slot=${anchor.slot} left=${anchor.left} window=${JSON.stringify(anchor.window)}`
  )

  check(
    'H-2 不先铺窗口就写：位置被夹短到 2000，且反算出的页号小一页（丢页成因）',
    clampScroll(anchor.left, mountContent) === 2000 &&
      pageAtScroll(clampScroll(anchor.left, mountContent), viewport, layout, 'ltr') === 1 &&
      landedOnSlot(clampScroll(anchor.left, mountContent), viewport, anchor.slot, layout) === false,
    `clamped=${clampScroll(anchor.left, mountContent)} ` +
      `page=${pageAtScroll(clampScroll(anchor.left, mountContent), viewport, layout, 'ltr')}`
  )

  check(
    'H-3 内容铺够之后同一个位置就能落位，页号回到目标页',
    clampScroll(anchor.left, extent) === anchor.left &&
      landedOnSlot(clampScroll(anchor.left, extent), viewport, anchor.slot, layout) === true &&
      pageAtScroll(clampScroll(anchor.left, extent), viewport, layout, 'ltr') === 2,
    `scroll=${clampScroll(anchor.left, extent)} page=${pageAtScroll(anchor.left, viewport, layout, 'ltr')}`
  )

  // 三个方向 × 每一页：锚点写下去之后必须「落位」并且反算回同一页。
  let roundTripOk = true
  let coverOk = true
  const bad: string[] = []
  for (const dir of DIRECTIONS) {
    for (let page = 0; page < layout.pageCount; page += 1) {
      const each = pagerAnchor(page, viewport, layout, dir)
      const landed = landedOnSlot(each.left, viewport, each.slot, layout)
      const back = pageAtScroll(each.left, viewport, layout, dir)
      if (!landed || back !== page) {
        roundTripOk = false
        bad.push(`${dir}/${page}: left=${each.left} back=${back} landed=${String(landed)}`)
      }
      if (each.window.first > each.slot || each.window.last < each.slot) coverOk = false
    }
  }
  check('H-4 三个方向上「锚点 → 落位 → 反算页号」往返一致', roundTripOk, bad.join('; '))
  check('H-5 每个方向的锚点窗口都盖住目标槽位', coverOk)

  check(
    'H-6 视口比内容还宽（位置物理不可达）时如实报「未落位」，不假装成功',
    landedOnSlot(0, 4000, slotOfPage(1, 2, 'ltr'), { slotWidth: 800, sentinelPx: 200, pageCount: 2 }) ===
      false
  )
}

// ── 收尾 ────────────────────────────────────────────────────────────────────

console.log(`\n═══ 汇总（漫画翻页方向）═══`)
console.log(`通过 ${passes} / 失败 ${failures} / 跳过 ${skips}`)
if (failures > 0) {
  console.log('\n有失败')
  process.exitCode = 1
} else {
  console.log('\n全部通过')
}
