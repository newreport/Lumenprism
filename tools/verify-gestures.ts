/**
 * 阅读器手势与全屏的验收 —— node 直跑，不开 Electron。
 *
 * 覆盖：
 *   A  点击分区 30 / 40 / 30（含 rtl 镜像）
 *   B  跟手拖拽：位移门槛 / 甩动 / 停顿 / rtl 镜像 / 弹回
 *   C  窄窗口双页自动收成单页（< 768）
 *   D  全屏：IPC 五处同步（通道常量 / 主进程 handler / preload / 类型）+ Esc 逐层退出
 *   E  静态接线：ReaderView / ComicPagerReader 真的走了上面这些纯函数
 *   F  边缘判定：首次定位的落位过程不算「离开过边缘」（打开在末页不会自己跳书）
 *
 * 为什么这一层必须存在：手势错了界面照样「能动」，只是手感不对——
 * 左右反了、轻轻一碰就翻页、拖完松手多翻一页。这些靠截图都看不出来。
 *
 * 运行：npm run verify:gestures
 */

import {
  DOUBLE_PAGE_MIN_WIDTH,
  DRAG_COMMIT_RATIO,
  DRAG_FLICK_MIN_PX,
  DRAG_SLOP_PX,
  DRAG_VELOCITY_WINDOW_MS,
  EDGE_INTENT_WINDOW_MS,
  EDGE_SETTLE_MS,
  TAP_EDGE_RATIO,
  directionSemantics,
  doublePageFits,
  dragTurnStep,
  edgeAwayCounts,
  flickVelocity,
  tapZoneAction
} from '@reader/core'
import { IPC } from '../apps/desktop/src/shared/ipc'
import fs from 'node:fs'
import path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '..')
const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf8')

// ── 断言基础设施 ────────────────────────────────────────────────────────────

let failures = 0
let passes = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

const ltr = directionSemantics('ltr').rightStep
const rtl = directionSemantics('rtl').rightStep

// ── A 点击分区 ──────────────────────────────────────────────────────────────

section('A 点击分区')

check('A1 两侧各 30%、中间 40%', TAP_EDGE_RATIO === 0.3 && Math.abs(1 - TAP_EDGE_RATIO * 2 - 0.4) < 1e-9)
check('A2 ltr 左缘 = 上一页', tapZoneAction(0, ltr) === 'prev' && tapZoneAction(0.299, ltr) === 'prev')
check('A3 ltr 右缘 = 下一页', tapZoneAction(1, ltr) === 'next' && tapZoneAction(0.701, ltr) === 'next')
check('A4 ltr 中间 = 切换工具条', tapZoneAction(0.3, ltr) === 'toggle' && tapZoneAction(0.5, ltr) === 'toggle' && tapZoneAction(0.7, ltr) === 'toggle')
check('A5 边界归属：0.3 与 0.7 都算中间（不因浮点抖动误翻页）', tapZoneAction(TAP_EDGE_RATIO, ltr) === 'toggle' && tapZoneAction(1 - TAP_EDGE_RATIO, ltr) === 'toggle')
check('A6 rtl 左右镜像', tapZoneAction(0.1, rtl) === 'next' && tapZoneAction(0.9, rtl) === 'prev' && tapZoneAction(0.5, rtl) === 'toggle')
check('A7 比例越界 / NaN 不会当成 toggle 以外的东西', tapZoneAction(-1, ltr) === 'prev' && tapZoneAction(2, ltr) === 'next' && tapZoneAction(Number.NaN, ltr) === 'toggle')

// ── B 跟手拖拽 ──────────────────────────────────────────────────────────────

section('B 跟手拖拽')

const W = 1000
const threshold = W * DRAG_COMMIT_RATIO
check('B1 没过门槛、没甩动 → 弹回（0）', dragTurnStep(-DRAG_SLOP_PX, W, 0, ltr) === 0 && dragTurnStep(-(threshold - 1), W, 0, ltr) === 0)
check('B2 向左拖过门槛 → ltr 下一页 / rtl 上一页', dragTurnStep(-(threshold + 1), W, 0, ltr) === 1 && dragTurnStep(-(threshold + 1), W, 0, rtl) === -1)
check('B3 向右拖过门槛 → ltr 上一页 / rtl 下一页', dragTurnStep(threshold + 1, W, 0, ltr) === -1 && dragTurnStep(threshold + 1, W, 0, rtl) === 1)
check('B4 快速甩动：位移小但够快也算翻', dragTurnStep(-DRAG_FLICK_MIN_PX, W, -0.9, ltr) === 1 && dragTurnStep(DRAG_FLICK_MIN_PX, W, 0.9, ltr) === -1)
check('B5 甩动但位移太小 → 不算（手抖）', dragTurnStep(-DRAG_FLICK_MIN_PX + 1, W, -5, ltr) === 0)
check('B6 位移与速度反向（往回拉了一半）以位移为准', dragTurnStep(-(threshold + 1), W, 0.9, ltr) === 1)
check('B7 位移恰为 0 且速度为 0 → 0', dragTurnStep(0, W, 0, ltr) === 0)
check('B8 视口再窄门槛也不低于拖拽判定阈值（1px 视口）', dragTurnStep(-(DRAG_SLOP_PX + 1), 1, 0, ltr) === 1 && dragTurnStep(-(DRAG_SLOP_PX - 1), 1, 0, ltr) === 0)

/* ── 甩动速度按窗口取平均：采样抖动不会把轻拖放大成甩动 ───────────────────── */
// 一次 40px 的轻拖（每 16ms 走 5px），其中第 2、3 帧被挤进同一毫秒（触控合并采样 / 卡顿后补发）
const jittery: Array<[number, number]> = [[0, 0], [16, -5], [16, -10], [32, -15], [48, -20], [64, -25], [80, -30], [96, -35], [112, -40]]
check('B9 没有采样 → 0', flickVelocity([]) === 0 && flickVelocity([[5, 3]]) === 0)
check('B10 同一毫秒的两帧不会把速度放大（dt = 0 → 0）', flickVelocity([[10, 0], [10, -8]]) === 0)
check('B11 带挤帧的 40px 轻拖：按窗口平均后仍低于甩动门槛', Math.abs(flickVelocity(jittery)) < 0.45, flickVelocity(jittery).toFixed(3))
check('B11b 所以上面的轻拖不会翻页', dragTurnStep(-40, W, flickVelocity(jittery), ltr) === 0)
const flick: Array<[number, number]> = [[0, 0], [10, -20], [20, -40], [30, -55], [40, -62]]
check('B12 真甩动（40px / 40ms）仍是 1.55 px/ms', Math.abs(flickVelocity(flick) + 1.55) < 1e-9, flickVelocity(flick).toFixed(3))
// 拖了 300ms：前段每 10ms 走 15px（1.5 px/ms，够甩），后段每 10ms 只走 1px；只看松手前 60ms 的窗口
const long = Array.from({ length: 31 }, (_, i): [number, number] => [i * 10, i < 10 ? -i * 15 : -135 - (i - 10)])
// 窗口内最早一帧是 t = 240（x = -149），最新一帧 t = 300（x = -155）：(-155 + 149) / 60 = -0.1
check('B13 长拖只取松手前窗口内的平均速度（前段再快也不算）', Math.abs(flickVelocity(long) + 0.1) < 1e-9, flickVelocity(long).toFixed(3))
// 实测过的坑（qa:gestures B5 偶发）：两步 8ms 的移动被合成一帧，窗口里只有「按下那一帧 + 终点」
const coalesced: Array<[number, number]> = [[0, 640], [54, 540], [63, 540]]
check('B15 移动帧被合并成一时，起点落在按下那一帧：100px / 63ms 仍是甩动', Math.abs(flickVelocity(coalesced) + 100 / 63) < 1e-9 && dragTurnStep(-100, W, flickVelocity(coalesced), ltr) === 1, flickVelocity(coalesced).toFixed(3))
// 按住 300ms 再甩 30px：窗口开头的静止段要跳过，否则 30px 被摊成 0.3 px/ms 判成没甩
const held: Array<[number, number]> = [[0, 0], [50, 0], [100, 0], [150, 0], [200, 0], [250, 0], [300, 0], [310, -15], [320, -30]]
check('B16 按住不动再甩：跳过静止段，按最后 20ms 算出 1.5 px/ms', Math.abs(flickVelocity(held) + 1.5) < 1e-9 && dragTurnStep(-30, W, flickVelocity(held), ltr) === 1, flickVelocity(held).toFixed(3))
check('B17 窗口内完全没动 → 0', flickVelocity([[0, 100], [50, 100], [100, 100]]) === 0)
check('B9 视口宽为 0 / 负数不崩', dragTurnStep(-50, 0, 0, ltr) === 1 && dragTurnStep(-1, -10, 0, ltr) === 0)

// ── C 窄窗口单页 ────────────────────────────────────────────────────────────

section('C 窄窗口双页')

check('C1 768 起可以双页', doublePageFits(DOUBLE_PAGE_MIN_WIDTH) && doublePageFits(1280))
check('C2 767 一律单页', !doublePageFits(DOUBLE_PAGE_MIN_WIDTH - 1) && !doublePageFits(0) && !doublePageFits(360))
check('C3 尚未测到宽度（0）时按单页，避免首帧闪一下双页', !doublePageFits(0))

// ── D 全屏 IPC 五处同步 ─────────────────────────────────────────────────────

section('D 全屏 IPC')

const ipcSource = read('apps/desktop/src/shared/ipc.ts')
const mainWindow = read('apps/desktop/src/main/ipc/window.ts')
const preload = read('apps/desktop/src/preload/index.ts')
const mainIndex = read('apps/desktop/src/main/index.ts')

check('D1 通道常量存在', IPC.windowToggleFullScreen === 'window:toggle-fullscreen' && IPC.windowIsFullScreen === 'window:is-fullscreen')
check('D2 类型契约声明了 toggleFullScreen / isFullScreen', /toggleFullScreen\(\): Promise<boolean>/.test(ipcSource) && /isFullScreen\(\): Promise<boolean>/.test(ipcSource))
check('D3 主进程：toggle 翻转并返回新状态', /ipcMain\.handle\(IPC\.windowToggleFullScreen[^]*?setFullScreen\(!win\.isFullScreen\(\)\)[^]*?return win\.isFullScreen\(\)/.test(mainWindow))
check('D4 主进程：isFullScreen 查询', /ipcMain\.handle\(IPC\.windowIsFullScreen/.test(mainWindow))
check('D5 preload：两个 invoke 都走通道常量', /invoke\(IPC\.windowToggleFullScreen\)/.test(preload) && /invoke\(IPC\.windowIsFullScreen\)/.test(preload))
check('D6 主进程在全屏进/出时广播', /window\.on\('enter-full-screen', notifyFullScreen\)/.test(mainIndex) && /window\.on\('leave-full-screen', notifyFullScreen\)/.test(mainIndex))
check('D7 preload 与主进程用同一个私有通道', preload.includes("'lp:window-fullscreen'") && mainIndex.includes("'lp:window-fullscreen'"))

// ── E 静态接线 ──────────────────────────────────────────────────────────────

section('E 静态接线')

const readerView = [
  read('apps/desktop/src/renderer/src/reader/ReaderView.tsx'),
  read('apps/desktop/src/renderer/src/features/reader-shell/ReaderShell.tsx')
].join('\n')
const pager = read('apps/desktop/src/renderer/src/reader/comic/ComicPagerReader.tsx')

check('E1 点击分区走 tapZoneAction（不再写死 1/3）', /const action = tapZoneAction\(ratio, semantics\.rightStep\)/.test(readerView) && !/ratio < 1 \/ 3/.test(readerView) && !/ratio > 2 \/ 3/.test(readerView))
check('E2 双页传给翻页器的是 doubleActive（含窄窗口判定）', /doublePage=\{doubleActive\}/.test(readerView) && /const doubleActive = comicSpread === 'double' && doublePageFits\(contentWidth\)/.test(readerView))
check('E3 窄窗口时中缝 / 首页单排禁用并给出提示', /disabled=\{!doubleActive\}/.test(readerView) && readerView.includes("t('reader.comic.narrow-single')"))
check('E4 F 键切全屏，输入框里不触发', /event\.key === 'f' \|\| event\.key === 'F'/.test(readerView) && /if \(event\.target instanceof HTMLInputElement\) return[\s\S]*?event\.key === 'f'/.test(readerView))
check('E5 Esc 逐层退出：全屏时先退全屏再退阅读器', /if \(fullScreenRef\.current\) \{[\s\S]*?return\s*\}\s*exit\(\)/.test(readerView))
check('E6 全屏状态跟随主进程广播（F11 / 系统手势也能同步）', /api\.onFullScreenChange\(setFullScreen\)/.test(readerView))
check('E7 翻页器挂了 pointer down/move/up/cancel 四件套', /onPointerDown=\{onDragPointerDown\}/.test(pager) && /onPointerMove=\{onDragPointerMove\}/.test(pager) && /onPointerUp=\{\(event\) => endDrag\(event, false\)\}/.test(pager) && /onPointerCancel=\{\(event\) => endDrag\(event, true\)\}/.test(pager))
check('E8 松手后吞掉紧跟的 click（拖拽不当点击分区）', /onClickCapture=\{\(event\) => \{[\s\S]*?swallowClickRef\.current = false[\s\S]*?stopPropagation\(\)/.test(pager))
check(
  'E8b 吞点击的解除时机是下一次 pointerdown，不是定时器（真机输入下 click 与 setTimeout(0) 先后不保证）',
  /const onDragPointerDown = useCallback\(\(event: React\.PointerEvent<HTMLDivElement>\) => \{[\s\S]*?swallowClickRef\.current = false[\s\S]*?dragRef\.current = \{/.test(pager) &&
    !/setTimeout\(\(\) => \{\s*swallowClickRef\.current = false/.test(pager)
)
check('E8c 松手速度按窗口取平均（flickVelocity），不再按相邻两帧算', /flickVelocity\(drag\.samples\)/.test(pager) && !/drag\.velocity/.test(pager))
check('E9 拖拽期间不做边缘判定（压在哨兵带上不会误换书）', /if \(!draggingRef\.current\) evaluateEdges\(\)/.test(pager))
check('E10 松手按 dragTurnStep 判翻页，且以拖拽起点为基准页', /dragTurnStep\(event\.clientX - drag\.startX, node\.clientWidth, velocity,/.test(pager) && /turnFrom\(drag\.base, step\)/.test(pager))
check('E11 翻页器 touch-action: none（触控拖拽也走同一手势）', /touchAction: 'none'/.test(pager))
check('E12 拖动超过 slop 才算拖，小于它的仍按点击', /if \(Math\.abs\(dx\) < DRAG_SLOP_PX\) return/.test(pager))

// ── F 边缘判定：首次定位的落位过程不算「离开过边缘」 ─────────────────────────

section('F 边缘判定')

const t = 10_000
check('F1 刚落地（< 320ms）不算离开边缘', !edgeAwayCounts(false, t + 100, t, null) && !edgeAwayCounts(false, t + EDGE_SETTLE_MS - 1, t, null))
check('F2 静置满 320ms 才算离开边缘', edgeAwayCounts(false, t + EDGE_SETTLE_MS, t, null) && edgeAwayCounts(false, t + 5000, t, null))
check('F3 落位还在动（每 250ms 一步）永远不算 —— 正是「打开在末页被当成读完」的成因', !edgeAwayCounts(false, t + 250, t + 0, null) && !edgeAwayCounts(false, t + 500, t + 250, null) && !edgeAwayCounts(false, t + 750, t + 500, null))
check('F4 用户主动操作（滚轮 / 跳页）之后即使还在动也算', edgeAwayCounts(false, t + 50, t + 40, t + 40) && edgeAwayCounts(false, t + EDGE_INTENT_WINDOW_MS, t + 40, t))
check('F5 用户操作超过 1000ms 后失效，回到看静置（位置还在动就不算）', !edgeAwayCounts(false, t + EDGE_INTENT_WINDOW_MS + 1, t + EDGE_INTENT_WINDOW_MS - 10, t))
check('F6 在边缘上永远不算离开', !edgeAwayCounts(true, t + 5000, t - 5000, null) && !edgeAwayCounts(true, t + 1, t, t))
const scrollReader = read('apps/desktop/src/renderer/src/reader/comic/ComicScrollReader.tsx')
check('F7 纵向阅读器：armed 只在 away 时置位，且 scroll 事件与挂载评估都等 ready', /if \(away\) edge\.armedEnd = true/.test(scrollReader) && /if \(away\) edge\.armedStart = true/.test(scrollReader) && /if \(readyRef\.current\) evaluateEdges\(\)/.test(scrollReader) && /if \(!readyRef\.current\) return\s+evaluateEdges\(\)/.test(scrollReader))
check('F8 纵向阅读器：定位本身记为一次移动', /lastScrollAtRef\.current = performance\.now\(\)\s+virtualizer\.scrollToIndex\(targetPage \+ 1/.test(scrollReader))
check('F9 横向翻页器：同一套 armed 规则', /if \(away\) edge\.armedEnd = true/.test(pager) && /if \(away\) edge\.armedStart = true/.test(pager) && /lastScrollAtRef\.current = performance\.now\(\)\s+node\.scrollLeft = anchor\.left/.test(pager))
check('F10 滚轮 / 跳页 / 拖拽都算用户主动操作（noteIntent）', /event\.deltaY === 0\) return\s+noteIntent\(\)/.test(pager) && /noteIntent\(\)\s+\/\/ 真实页号/.test(scrollReader) && /setPointerCapture\(event\.pointerId\)\s+noteIntent\(\)/.test(pager))

// ── 收尾 ────────────────────────────────────────────────────────────────────

console.log(`\n═══ 结果：${passes} 通过 / ${failures} 失败 ═══`)
if (failures > 0) {
  console.log('\n有失败')
  process.exitCode = 1
} else {
  console.log('\n全部通过')
}
