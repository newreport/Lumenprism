import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { t, useT } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { isWebMode } from '@/lib/webMode'
import { IconButton } from '@/ui'
import type { IconName } from '@/ui'
import { TouchPageHeader } from '../../touch-shared/ui'

export interface MobileHeaderAction {
  key: string
  label: string
  icon: IconName
  onPress: () => void
  disabled?: boolean
}

export interface MobilePageHeaderProps {
  /** 小字标题：手机不放大标题，标题行要能同时放返回、计数与右侧操作。 */
  title: string
  /** 标题右侧计数 / 状态（如「447 本」「3 项」）。 */
  count?: string | number
  /** 第二行小字说明（一句话，超长省略）。 */
  subtitle?: string
  onBack?: () => void
  backLabel?: string
  /** 声明式主操作（最多一个；多余的请下沉成页面里的整宽行按钮）。 */
  actions?: MobileHeaderAction[]
  /** 现成节点主操作（PageScaffold 的 actions 走这里）。 */
  actionNodes?: ReactNode[]
  /** 页头下方整行内容（三合一的分段控件等）。 */
  children?: ReactNode
  testid?: string
  /**
   * `full`（默认）：返回 / 标题 / 计数 / 主操作 + 第二行说明。
   * `actions-only`：不画标题文字（标题由外层分段 + 子页胶囊承担），
   * 只保留一行「计数 / 说明 + 主操作」。
   */
  headMode?: 'full' | 'actions-only'
}

/**
 * 把声明式主操作转成节点（页面骨架 PageKit 复用）。
 * 只取第一个：右槽固定「1 个主操作 + 回到顶部」，多余的改成正文整宽行。
 */
export function headerActionNodes(actions: MobileHeaderAction[]): ReactNode[] {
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
 * 手机页头（v20 触控设计系统适配层）。
 *
 * 结构与旧契约完全一致：data-lp-mobile-header / data-lp-mobile-head /
 * mobile-back / mobile-title / mobile-count / mobile-subtitle /
 * mobile-back-to-top / data-lp-header-actions；视觉与交互由
 * TouchPageHeader（lp-t-header）+ v20-shell.css 提供。
 *
 * 历史决策保留：手机页头不渲染「更多」溢出（次操作下沉为正文整宽行）；
 * 「回到顶部」不可见时仍占等宽占位，避免标题左右跳。
 * 窗口拖拽 lp-drag 只在本地 Electron 宿主挂（Web 构建不挂）。
 */
export function MobilePageHeader({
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
}: MobilePageHeaderProps): JSX.Element {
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
      trailing={<MobileBackToTop />}
      className={cn(
        'lp-v17-header',
        compact && 'lp-v17-header--compact',
        !web && 'lp-drag'
      )}
      data-lp-mobile-header="true"
      data-lp-mobile-head={compact ? 'actions-only' : 'full'}
    >
      {children !== undefined && children !== null ? (
        <div className="lp-no-drag">{children}</div>
      ) : null}
    </TouchPageHeader>
  )
}

/**
 * 找到「这一屏真正在滚的那个元素」：从页头往上找第一个 overflow-y: auto|scroll
 * 的祖先，找不到就退到 document.scrollingElement。
 */
function findScrollParent(from: HTMLElement | null): HTMLElement | null {
  let node = from?.parentElement ?? null
  while (node !== null && node !== document.body) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY)) return node
    node = node.parentElement
  }
  const scrolling = document.scrollingElement
  return scrolling instanceof HTMLElement ? scrolling : null
}

/**
 * 「回到顶部」：只在可滚动且 scrollTop > 8 时可见；不可见时仍占 44×44，
 * 页头不跳。点击平滑滚到顶。
 */
export function MobileBackToTop(): JSX.Element {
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
    const target = findScrollParent(ref.current)
    target?.scrollTo({ top: 0, behavior: 'smooth' })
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

/** 让任何页面都能读到当前界面语言（避免 memo 组件把译文钉死在首帧语言上）。 */
export function useHeaderT(): (key: string, values?: Record<string, string | number>) => string {
  useT()
  return t
}
