/**
 * 视口实测（第十五批）。
 *
 * 为什么要它：手机浏览器的「100vh」不是一回事。
 *
 * - Android Chrome / 夸克：`100vh` = 布局视口（含地址栏），工具栏还在时页面比可视区高，
 *   底部内容被挡住；`visualViewport.height` 才是真正看得见的那块。
 * - vivo 自带浏览器：它会把 `env(safe-area-inset-top)` 报成非 0（明明没有刘海），
 *   于是 `padding-top: var(--lp-safe-top)` 在页头顶出一条空隙；同时它对固定定位的
 *   壳层会额外插自己的工具栏偏移。
 *
 * 所以手机树与 Web 宿主**一条 vh/dvh 都不许用**（`verify:responsive` 守），高度统一走：
 *
 *   html/body 高度 = `--lp-vh`（本文件实测写入，px）
 *     → `#root` 100% → `.lp-m-shell` 100%
 *
 * 安全区同理：本文件把 `env(safe-area-inset-*)` 读成实测值写进 `--lp-safe-*`，
 * 但**只在能自证的情况下采信**（独立窗口 / 可视视口有偏移）；浏览器标签页里一律 0。
 * 理由：标签页里浏览器自己会画地址栏与状态栏，页面的安全区本来就该是 0；
 * 采信一个 47px 的假值只会换来一条 47px 的空白。
 *
 * 这是**唯一**写 `--lp-vh` / `--lp-safe-*` 的地方；样式里只读，不许自己算 vh。
 */

/** 探针实测的 `env(safe-area-inset-*)`（px）；不依赖任何第三方 API。 */
function probeEnvInset(side: 'top' | 'bottom' | 'left' | 'right'): number {
  const probe = document.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    'width:0',
    'height:0',
    'visibility:hidden',
    'pointer-events:none',
    `padding-${side}:env(safe-area-inset-${side}, 0px)`
  ].join(';')
  document.body.appendChild(probe)
  const computed = Number.parseFloat(getComputedStyle(probe).getPropertyValue(`padding-${side}`))
  probe.remove()
  return Number.isFinite(computed) && computed > 0 ? computed : 0
}

/** 独立窗口（PWA / 全屏）才认安全区；浏览器标签页里浏览器自己已经让过了。 */
function trustSafeArea(): boolean {
  if (window.matchMedia?.('(display-mode: standalone)').matches === true) return true
  if (window.matchMedia?.('(display-mode: fullscreen)').matches === true) return true
  // iOS Safari 的「添加到主屏幕」老接口
  if ((window.navigator as Navigator & { standalone?: boolean }).standalone === true) return true
  // 可视视口被浏览器 UI 顶下来 = 这条页确实在为系统栏让位
  const offset = window.visualViewport?.offsetTop ?? 0
  return offset > 0
}

export interface ViewportSnapshot {
  innerWidth: number
  innerHeight: number
  visualHeight: number
  visualOffsetTop: number
  clientHeight: number
  clientWidth: number
  screenHeight: number
  safeTop: number
  safeBottom: number
  vh: number
  kbInset: number
  source: 'clientHeight' | 'innerHeight'
  trusted: boolean
}

let snapshot: ViewportSnapshot | null = null
let installed = false

/**
 * 量一次并写进 `documentElement` 的 CSS 变量。返回本次快照（诊断浮层 / QA 探针用）。
 *
 * 第十六批改口径：`--lp-vh` = **布局视口**高度（`documentElement.clientHeight`），
 * 不再是 `visualViewport.height`。理由（用户 vivo 真机快照，7 份全部一致）：
 *
 *   `--lp-vh: 606px` · `data-lp-vh-source="visualViewport"` · 屏是 390×844
 *
 * 也就是浏览器把「可视高度」报成 606，而根高度当时就锁在这个 606 上 →
 * 整个外壳比屏幕短 238px。可视视口只用来估算**软键盘遮挡**（`--lp-kb-inset`），
 * 而且只有差值大到不像地址栏时才认（地址栏收起/展开的差值一般在 100 上下）。
 */
export function measureViewport(): ViewportSnapshot {
  const root = document.documentElement
  const visual = window.visualViewport
  const visualHeight = visual?.height ?? 0
  const visualOffsetTop = Math.round(visual?.offsetTop ?? 0)
  const clientHeight = root.clientHeight || 0
  const layoutHeight = clientHeight > 0 ? clientHeight : Math.round(window.innerHeight)
  const vh = layoutHeight

  // 软键盘 inset：布局视口比「可视视口 + 它的偏移」明显更矮时才算键盘。
  // 阈值 140 是实测取的经验值（地址栏展开/收起的差值 56–110，软键盘 250+）。
  const covered = layoutHeight - (Math.round(visualHeight) + visualOffsetTop)
  const kbInset = Number.isFinite(covered) && covered > 140 ? Math.round(covered) : 0

  const trusted = trustSafeArea()
  const safeTop = trusted ? Math.round(probeEnvInset('top')) : 0
  const safeBottom = trusted ? Math.round(probeEnvInset('bottom')) : 0

  root.style.setProperty('--lp-vh', `${vh}px`)
  root.style.setProperty('--lp-kb-inset', `${kbInset}px`)
  root.style.setProperty('--lp-safe-top', `${safeTop}px`)
  root.style.setProperty('--lp-safe-bottom', `${safeBottom}px`)
  // 诊断 / 断言用：一眼看出「这个数字是从哪来的、有没有采信安全区」
  root.dataset.lpVhSource = clientHeight > 0 ? 'clientHeight' : 'innerHeight'
  root.dataset.lpSafeTrusted = trusted ? '1' : '0'

  snapshot = {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    visualHeight: Math.round(visualHeight),
    visualOffsetTop,
    clientHeight,
    clientWidth: root.clientWidth,
    screenHeight: window.screen?.height ?? 0,
    safeTop,
    safeBottom,
    vh,
    kbInset,
    source: clientHeight > 0 ? 'clientHeight' : 'innerHeight',
    trusted
  }
  return snapshot
}

/** 最近一次快照（诊断浮层每帧读这个，避免自己再量一遍探针）。 */
export function viewportSnapshot(): ViewportSnapshot {
  return snapshot ?? measureViewport()
}

/**
 * 装监听：窗口缩放 / 可视视口缩放 / 转屏都重量一次。
 *
 * 用 rAF 合并 —— 拖地址栏时 `resize` 会连续触发几十次，每次插探针 div 会顶掉布局。
 */
export function installViewportMetrics(): void {
  if (installed) return
  installed = true
  measureViewport()

  let queued = false
  const schedule = (): void => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      measureViewport()
      window.dispatchEvent(new Event('lp:viewport'))
    })
  }

  window.addEventListener('resize', schedule, { passive: true })
  window.addEventListener('orientationchange', schedule, { passive: true })
  window.visualViewport?.addEventListener('resize', schedule, { passive: true })
  window.visualViewport?.addEventListener('scroll', schedule, { passive: true })
}

/** 诊断浮层用：`?diag=1` 才渲染。 */
export function diagEnabled(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('diag') === '1'
  } catch {
    return false
  }
}