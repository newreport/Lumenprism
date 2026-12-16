import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  directionSemantics,
  dragTurnStep,
  doublePageFits,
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
  tapZoneAction,
  visibleSlots,
  type ComicLayout,
} from './readerDirection'

const layout: ComicLayout = { slotWidth: 100, sentinelPx: 10, pageCount: 3 }

test('directionSemantics 三方向的横向/反转/按键增量', () => {
  assert.deepEqual(directionSemantics('rtl'), {
    horizontal: true,
    reversed: true,
    rightStep: -1,
    leftStep: 1,
  })
  assert.deepEqual(directionSemantics('ltr'), {
    horizontal: true,
    reversed: false,
    rightStep: 1,
    leftStep: -1,
  })
  assert.deepEqual(directionSemantics('ttb'), {
    horizontal: false,
    reversed: false,
    rightStep: 1,
    leftStep: -1,
  })
})

test('pageOfSlot / slotOfPage 在 ltr 下互逆且夹取越界', () => {
  assert.equal(pageOfSlot(1, 5, 'ltr'), 0)
  assert.equal(pageOfSlot(5, 5, 'ltr'), 4)
  assert.equal(pageOfSlot(0, 5, 'ltr'), 0)
  assert.equal(pageOfSlot(99, 5, 'ltr'), 4)
  assert.equal(slotOfPage(0, 5, 'ltr'), 1)
  assert.equal(slotOfPage(4, 5, 'ltr'), 5)
  assert.equal(slotOfPage(-3, 5, 'ltr'), 1)
  assert.equal(slotOfPage(99, 5, 'ltr'), 5)
  for (let page = 0; page < 5; page += 1) {
    assert.equal(pageOfSlot(slotOfPage(page, 5, 'ltr'), 5, 'ltr'), page)
  }
})

test('rtl 下槽位与页号反向映射', () => {
  assert.equal(pageOfSlot(1, 5, 'rtl'), 4)
  assert.equal(pageOfSlot(5, 5, 'rtl'), 0)
  assert.equal(slotOfPage(0, 5, 'rtl'), 5)
  assert.equal(slotOfPage(4, 5, 'rtl'), 1)
  for (let page = 0; page < 5; page += 1) {
    assert.equal(pageOfSlot(slotOfPage(page, 5, 'rtl'), 5, 'rtl'), page)
  }
})

test('pageCount<=0 时槽位换算安全返回', () => {
  assert.equal(pageOfSlot(1, 0, 'ltr'), 0)
  assert.equal(slotOfPage(0, 0, 'ltr'), 1)
})

test('sentinelSlots 在 rtl 下两端语义对调', () => {
  assert.deepEqual(sentinelSlots(5, 'ltr'), { start: 0, end: 6 })
  assert.deepEqual(sentinelSlots(5, 'rtl'), { start: 6, end: 0 })
})

test('edgeState 判定首尾哨兵进入视口，rtl 交换', () => {
  const metrics = { scroll: 0, viewport: 100, content: 500 }
  assert.deepEqual(edgeState(metrics, 'ltr', 20), { atStart: true, atEnd: false })
  assert.deepEqual(edgeState({ ...metrics, scroll: 400 }, 'ltr', 20), {
    atStart: false,
    atEnd: true,
  })
  assert.deepEqual(edgeState(metrics, 'rtl', 20), { atStart: false, atEnd: true })
  assert.deepEqual(edgeState({ ...metrics, scroll: 400 }, 'rtl', 20), {
    atStart: true,
    atEnd: false,
  })
})

test('flipBeyond 只在首末页继续翻时给出跨书信号', () => {
  assert.equal(flipBeyond(4, 5, 1), 'next-book')
  assert.equal(flipBeyond(0, 5, -1), 'prev-book')
  assert.equal(flipBeyond(2, 5, 1), null)
  assert.equal(flipBeyond(2, 5, -1), null)
  assert.equal(flipBeyond(0, 0, 1), null)
})

test('tapZoneAction 左右 30% 为翻页、中间为切换工具条，rtl 反向', () => {
  assert.equal(tapZoneAction(0.1, 1), 'prev')
  assert.equal(tapZoneAction(0.9, 1), 'next')
  assert.equal(tapZoneAction(0.5, 1), 'toggle')
  assert.equal(tapZoneAction(0.1, -1), 'next')
  assert.equal(tapZoneAction(0.9, -1), 'prev')
})

test('dragTurnStep 位移不足/无速度时弹回，超过阈值才翻页', () => {
  assert.equal(dragTurnStep(10, 1000, 0, 1), 0)
  // 位移 400 >= 视口 30%（300），向左拖 => 物理向右 => 下一页
  assert.equal(dragTurnStep(-400, 1000, 0, 1), 1)
  assert.equal(dragTurnStep(400, 1000, 0, 1), -1)
  // 甩动：位移 30（>=24）且速度 0.5（>=0.45）
  assert.equal(dragTurnStep(30, 1000, 0.5, 1), -1)
  // rtl 下物理向右对应上一页
  assert.equal(dragTurnStep(-400, 1000, 0, -1), -1)
})

test('doublePageFits 以 768px 为界', () => {
  assert.equal(doublePageFits(767), false)
  assert.equal(doublePageFits(768), true)
})

test('槽位几何：起点、总宽、偏移反查', () => {
  assert.equal(slotStart(0, layout), 0)
  assert.equal(slotStart(1, layout), 10)
  assert.equal(slotStart(3, layout), 210)
  assert.equal(slotStart(4, layout), 310)
  assert.equal(slotExtent(layout), 320)
  assert.equal(slotAtOffset(5, layout), 0)
  assert.equal(slotAtOffset(10, layout), 1)
  assert.equal(slotAtOffset(150, layout), 2)
  assert.equal(slotAtOffset(309, layout), 3)
  assert.equal(slotAtOffset(310, layout), 4)
})

test('visibleSlots 含左右各一格预渲染余量', () => {
  const visible = visibleSlots(0, 100, layout)
  assert.equal(visible.first, 0)
  assert.equal(visible.last, 2)
})

test('pageAtScroll 以视口中点反算页号，rtl 反向', () => {
  // scroll=10，中点 60 => 偏移 70，落在第 1 槽（页 0）
  assert.equal(pageAtScroll(10, 100, layout, 'ltr'), 0)
  assert.equal(pageAtScroll(10, 100, layout, 'rtl'), 2)
  assert.equal(pageAtScroll(0, 100, { ...layout, pageCount: 0 }, 'ltr'), 0)
})

test('pagerAnchor 给出目标槽位、滚动位置与渲染窗口', () => {
  const anchor = pagerAnchor(2, 100, layout, 'ltr')
  assert.equal(anchor.slot, 3)
  assert.equal(anchor.left, 210)
  assert.ok(anchor.window.first <= 3 && anchor.window.last >= 3)
})

test('landedOnSlot 容差内或中点已在目标槽位即算落位', () => {
  assert.equal(landedOnSlot(210, 100, 3, layout), true)
  assert.equal(landedOnSlot(211.5, 100, 3, layout), true)
  assert.equal(landedOnSlot(10, 100, 3, layout), false)
})
