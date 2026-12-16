import { useEffect, useState } from 'react'
import { diagEnabled, viewportSnapshot, type ViewportSnapshot } from '@/lib/viewportMetrics'

/**
 * 视口诊断浮层（第十五批）：只有 URL 带 `?diag=1` 时才渲染。
 *
 * 为什么要有它：vivo 自带浏览器顶部多一条空隙、夸克没有 —— 这种「只在某家内核出现」
 * 的问题，靠远程猜是猜不完的。把「浏览器自己报的视口 / 安全区」与「我们实际写进
 * CSS 变量的值」和「页头真实的 top / height」放在同一屏上，用户对着截一张图就能定位：
 *
 *  - `visual` 与 `inner` 差很多 → 地址栏 / 工具栏在占用视口；
 *  - `safeTop` 非 0 而 `trusted=0` → 浏览器在谎报安全区（我们已强制按 0 用）；
 *  - `header.top` ≠ `safeTop` → 有别的规则在吃安全区（第二份 padding）。
 *
 * 只在诊断模式下挂载，不进首屏、不参与布局（`position: fixed` + `pointer-events: none`）。
 */
export function ViewportDiag(): JSX.Element | null {
  const [enabled] = useState(() => diagEnabled())
  const [snap, setSnap] = useState<ViewportSnapshot | null>(null)
  const [header, setHeader] = useState<{ top: number; height: number } | null>(null)
  const [scrollTop, setScrollTop] = useState(0)

  useEffect(() => {
    if (!enabled) return undefined
    const read = (): void => {
      const next = viewportSnapshot()
      setSnap(next)
      const node =
        document.querySelector<HTMLElement>('[data-lp-mobile-header]') ??
        document.querySelector<HTMLElement>('[data-lp-reader-topbar]')
      if (node !== null) {
        const rect = node.getBoundingClientRect()
        setHeader({ top: Math.round(rect.top), height: Math.round(rect.height) })
      } else {
        setHeader(null)
      }
      setScrollTop(Math.round(document.scrollingElement?.scrollTop ?? 0))
    }
    read()
    const timer = window.setInterval(read, 500)
    window.addEventListener('lp:viewport', read)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('lp:viewport', read)
    }
  }, [enabled])

  if (!enabled || snap === null) return null

  const rows: Array<[string, string]> = [
    // 第十六批：四个数必须并排显示，用户截一张图就能定死「谁在说谎」。
    ['innerHeight', `${snap.innerHeight}`], // i18n:locked
    ['clientHeight', `${snap.clientHeight}（布局视口，root 高度基准）`], // i18n:locked
    ['visual', `${snap.visualHeight}（offsetTop ${snap.visualOffsetTop}）`],
    ['screen', `${snap.innerWidth}×${snap.screenHeight} 屏`], // i18n:locked
    // i18n:locked 诊断浮层（?diag=1），不面向普通用户，不进语言包
    ['--lp-vh', `${snap.vh}px（${snap.source}）`],
    ['kb-inset', `${snap.kbInset}px`], // i18n:locked
    ['safe-top 实测', `${snap.safeTop}px（trusted=${snap.trusted ? 1 : 0}）`], // i18n:locked
    ['safe-bottom 实测', `${snap.safeBottom}px`], // i18n:locked
    ['header top / h', header === null ? '—' : `${header.top} / ${header.height}`],
    ['scrollTop', `${scrollTop}`]
  ]

  return (
    <div
      data-testid="viewport-diag"
      style={{
        position: 'fixed',
        left: 4,
        top: 4,
        zIndex: 9999,
        maxWidth: 'calc(100vw - 8px)',
        padding: '6px 8px',
        borderRadius: 6,
        background: 'var(--lp-reader-scrim)',
        color: 'var(--lp-scrim-ink)',
        font: '11px/1.5 ui-monospace, monospace',
        pointerEvents: 'none',
        whiteSpace: 'pre'
      }}
    >
      {rows.map(([key, value]) => `${key}: ${value}`).join('\n')}
    </div>
  )
}