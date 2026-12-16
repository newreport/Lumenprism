import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { t, useT } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { isWebMode } from '@/lib/webMode'
import { IconButton } from '@/ui'
import type { IconName } from '@/ui'
import { TouchPageHeader } from '../../touch-shared/ui'

export interface TabletHeaderAction {
  key: string
  label: string
  icon: IconName
  onPress: () => void
  disabled?: boolean
}

export interface TabletPageHeaderProps {
  title: string
  count?: string | number
  subtitle?: string
  onBack?: () => void
  backLabel?: string
  actions?: TabletHeaderAction[]
  actionNodes?: ReactNode[]
  children?: ReactNode
  testid?: string
  headMode?: 'full' | 'actions-only'
}

/** 声明式主操作转节点（只取第一个；PageKit 复用）。 */
export function headerActionNodes(actions: TabletHeaderAction[]): ReactNode[] {
  return actions.slice(0, 1).map((action) => (
    <IconButton
      key={action.key}
      icon={action.icon}
      label={action.label}
      size="md"
      disabled={action.disabled === true}
      data-testid={`mobile-action-${action.key}`}
      onClick={action.onPress}
      className="lp-tap"
    />
  ))
}

/**
 * 平板页头（v20 触控设计系统适配层）。
 * 保留 data-lp-mobile-header / data-lp-tablet-header、mobile-* testid、
 * 回到顶部占位与 Electron 拖拽区；视觉由 TouchPageHeader 提供。
 */
export function TabletPageHeader({
  title,
  count,
  subtitle,
  onBack,
  backLabel,
  actions = [],
  actionNodes,
  children,
  testid,
  headMode = 'full'
}: TabletPageHeaderProps): JSX.Element {
  const compact = headMode === 'actions-only'
  const web = isWebMode()
  const descriptorNodes = headerActionNodes(actions)
  const nodeList = actionNodes ?? descriptorNodes

  return (
    <TouchPageHeader
      title={title}
      count={count}
      subtitle={subtitle}
      onBack={onBack}
      backLabel={backLabel}
      actionNodes={nodeList}
      headMode={headMode}
      testid={testid}
      trailing={<TabletBackToTop />}
      className={cn(
        'lp-v17-header',
        'lp-t-header--tablet',
        compact && 'lp-v17-header--compact',
        !web && 'lp-drag'
      )}
      data-lp-mobile-header="true"
      data-lp-tablet-header="true"
      data-lp-mobile-head={compact ? 'actions-only' : 'full'}
    >
      {children !== undefined && children !== null ? (
        <div className="lp-no-drag">{children}</div>
      ) : null}
    </TouchPageHeader>
  )
}

function findScrollParent(from: HTMLElement | null): HTMLElement | null {
  let node = from?.parentElement ?? null
  while (node !== null && node !== document.body) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY)) return node
    node = node.parentElement
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null
}

export function TabletBackToTop(): JSX.Element {
  const ref = useRef<HTMLButtonElement | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const button = ref.current
    if (button === null) return undefined
    let target = findScrollParent(button)
    const update = (): void => {
      if (target === null) return
      setVisible(target.scrollTop > 8)
    }
    const onScroll = (): void => update()
    update()
    target?.addEventListener('scroll', onScroll, { passive: true })
    const timer = window.setTimeout(() => {
      const found = findScrollParent(button)
      if (found !== null && found !== target) {
        target?.removeEventListener('scroll', onScroll)
        target = found
        target.addEventListener('scroll', onScroll, { passive: true })
      }
      update()
    }, 400)
    return () => {
      window.clearTimeout(timer)
      target?.removeEventListener('scroll', onScroll)
    }
  }, [])

  const onPress = useCallback(() => {
    findScrollParent(ref.current)?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  return (
    <span className="lp-v17-header-action lp-v17-header-top-slot">
      <button
        ref={ref}
        type="button"
        onClick={onPress}
        aria-label={t('mobile.back-to-top')}
        title={t('mobile.back-to-top')}
        data-testid="mobile-back-to-top"
        data-lp-visible={visible ? 'true' : 'false'}
        className={cn('lp-v17-header-top lp-tap', !visible && 'is-hidden')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 19V6M6.5 11.5 12 6l5.5 5.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </span>
  )
}

export function useHeaderT(): (key: string, values?: Record<string, string | number>) => string {
  useT()
  return t
}
