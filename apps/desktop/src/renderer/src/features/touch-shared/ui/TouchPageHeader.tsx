import { useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronLeftIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'
import { TouchButton } from './TouchButton'
import { TouchSheet } from './TouchSheet'

export interface TouchHeaderAction {
  key: string
  label: string
  icon: IconName
  onPress: () => void
  disabled?: boolean
  /** 破坏性操作（错误色）。 */
  danger?: boolean
}

export interface TouchPageHeaderProps {
  title: string
  count?: string | number
  subtitle?: string
  onBack?: () => void
  backLabel?: string
  /** 声明式动作：第一个作为页头图标按钮，其余收进「更多」溢出弹层。 */
  actions?: TouchHeaderAction[]
  /** 现成节点（优先级高于 actions；调用方已自行收敛数量）。 */
  actionNodes?: ReactNode[]
  /** 右侧额外槽位（如回到顶部）。 */
  trailing?: ReactNode
  children?: ReactNode
  testid?: string
  /** full：标题 + 计数 + 副标题；actions-only：只保留一行计数 / 说明 + 动作。 */
  headMode?: 'full' | 'actions-only'
  className?: string
  /** 透传到 <header> 的 data-* / aria-* 等属性。 */
  [key: string]: unknown
}

/**
 * 触控页头（DESIGN-TOUCH §3）：大标题左对齐；二级页返回箭头；右侧动作组，
 * 放不下的动作收进带文字的溢出菜单（不是新增导航项）。
 *
 * 树专属壳（MobilePageHeader / TabletPageHeader）负责补 data-lp-* 契约、
 * 窗口拖拽区与回到顶部；本组件只负责结构与视觉。
 */
export function TouchPageHeader({
  title,
  count,
  subtitle,
  onBack,
  backLabel,
  actions = [],
  actionNodes,
  trailing,
  children,
  testid,
  headMode = 'full',
  className,
  ...rest
}: TouchPageHeaderProps): JSX.Element {
  const compact = headMode === 'actions-only'
  const [overflowOpen, setOverflowOpen] = useState(false)

  const declaredPrimary = actions.slice(0, 1)
  const overflow = actions.slice(1)
  const nodeList = actionNodes ?? []

  return (
    <header
      data-testid={testid}
      data-lp-touch-header="true"
      data-lp-touch-head={compact ? 'actions-only' : 'full'}
      className={cn('lp-t-header', compact && 'lp-t-header--compact', className)}
      {...rest}
    >
      <div className="lp-t-header-row">
        {onBack !== undefined ? (
          <TouchButton
            variant="icon"
            aria-label={backLabel ?? t('common.back')}
            title={backLabel ?? t('common.back')}
            data-testid="mobile-back"
            onClick={onBack}
            className="lp-t-header-back lp-no-drag"
          >
            <ChevronLeftIcon size={20} />
          </TouchButton>
        ) : (
          <span aria-hidden="true" className="lp-t-header-back-gap" />
        )}

        <div className="lp-t-header-title">
          {!compact ? (
            <h1
              className="lp-t-header-title-text"
              data-testid="mobile-title"
              data-lp-header-title="true"
            >
              {title}
            </h1>
          ) : null}
          {count !== undefined && count !== '' ? (
            <span className="lp-t-header-count" data-testid="mobile-count">
              {count}
            </span>
          ) : null}
          {compact && subtitle !== undefined && subtitle !== '' ? (
            <span className="lp-t-header-compact-text" data-testid="mobile-subtitle">
              {subtitle}
            </span>
          ) : null}
        </div>

        <div className="lp-t-header-actions lp-no-drag" data-lp-header-actions>
          {nodeList.map((node, index) => (
            <span key={index} className="lp-t-header-action">
              {node}
            </span>
          ))}
          {declaredPrimary.map((action) => (
            <span key={action.key} className="lp-t-header-action">
              <TouchButton
                variant="icon"
                size="sm"
                icon={action.icon}
                aria-label={action.label}
                title={action.label}
                disabled={action.disabled}
                data-testid={`mobile-action-${action.key}`}
                onClick={action.onPress}
              />
            </span>
          ))}
          {overflow.length > 0 ? (
            <span className="lp-t-header-action">
              <TouchButton
                variant="icon"
                size="sm"
                icon="more"
                aria-label={t('reader.more')}
                title={t('reader.more')}
                aria-haspopup="dialog"
                aria-expanded={overflowOpen}
                data-testid="mobile-header-overflow"
                onClick={() => setOverflowOpen(true)}
              />
            </span>
          ) : null}
          {trailing}
        </div>
      </div>

      {!compact && subtitle !== undefined && subtitle !== '' ? (
        <p className="lp-t-header-sub">{subtitle}</p>
      ) : null}
      {children !== undefined && children !== null ? (
        <div className="lp-t-header-children">{children}</div>
      ) : null}

      <TouchSheet
        open={overflowOpen}
        onClose={() => setOverflowOpen(false)}
        title={t('reader.more')}
        testId="mobile-header-overflow-sheet"
        ariaLabel={t('reader.more')}
      >
        <div className="lp-t-overflow-list">
          {overflow.map((action) => (
            <button
              key={action.key}
              type="button"
              className={cn('lp-t-overflow-row', action.danger && 'lp-t-overflow-row--danger')}
              disabled={action.disabled}
              onClick={() => {
                setOverflowOpen(false)
                action.onPress()
              }}
            >
              <Icon name={action.icon} size={20} className="lp-t-overflow-icon" />
              <span className="lp-t-overflow-label">{action.label}</span>
            </button>
          ))}
        </div>
      </TouchSheet>
    </header>
  )
}
