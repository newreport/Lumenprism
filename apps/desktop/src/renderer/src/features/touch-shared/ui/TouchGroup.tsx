import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'
import { TouchSheet } from './TouchSheet'

/* ---------------------------------- 分组容器 ---------------------------------- */

export interface TouchRowGroupProps {
  title?: ReactNode
  footer?: ReactNode
  children: ReactNode
  className?: string
  testId?: string
  /** 平板设置双栏 / 手机二级页的组标识（旧契约 data-settings-group-id）。 */
  groupId?: string
  /** 组标题右侧操作（如「管理」）。 */
  headerAction?: ReactNode
}

/**
 * 设置 / 整理页的分组卡片（DESIGN-TOUCH §5）：
 * 一张圆角表面，组内行间细分隔线（首行无上线、末行无下线），
 * 标题在卡片外上方，footer 在卡片外下方。
 */
export function TouchRowGroup({
  title,
  footer,
  children,
  className,
  testId,
  groupId,
  headerAction
}: TouchRowGroupProps): JSX.Element {
  return (
    <section
      className={cn('lp-t-group', className)}
      data-testid={testId}
      data-settings-group-id={groupId}
      data-lp-row-group={groupId}
    >
      {title !== undefined || headerAction !== undefined ? (
        <div className="lp-t-group-head">
          <h2 className="lp-t-group-title">{title}</h2>
          {headerAction !== undefined ? (
            <div className="lp-t-group-head-action">{headerAction}</div>
          ) : null}
        </div>
      ) : null}
      <div className="lp-t-group-card" role="group" aria-label={typeof title === 'string' ? title : undefined}>
        {children}
      </div>
      {footer !== undefined ? <p className="lp-t-group-footer">{footer}</p> : null}
    </section>
  )
}

/* ----------------------------------- 普通行 ----------------------------------- */

export interface TouchRowProps {
  icon?: IconName
  title: ReactNode
  subtitle?: ReactNode
  /** 右侧值 / 状态文字（与 accessory 二选一）。 */
  value?: ReactNode
  /** 右侧自定义节点（开关 / 滑块等）。 */
  accessory?: ReactNode
  onClick?: () => void
  testId?: string
  danger?: boolean
  disabled?: boolean
  chevron?: boolean
  className?: string
  /** 透传 data-*（如 data-dock-key）。 */
  [key: string]: unknown
}

export function TouchRow({
  icon,
  title,
  subtitle,
  value,
  accessory,
  onClick,
  testId,
  danger = false,
  disabled = false,
  chevron = false,
  className,
  ...rest
}: TouchRowProps): JSX.Element {
  const content = (
    <>
      {icon !== undefined ? (
        <span className={cn('lp-t-row-icon', danger && 'lp-t-row-icon--danger')} aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      ) : null}
      <span className="lp-t-row-text">
        <span className={cn('lp-t-row-title', danger && 'lp-t-row-title--danger')}>{title}</span>
        {subtitle !== undefined ? <span className="lp-t-row-subtitle">{subtitle}</span> : null}
      </span>
      {value !== undefined ? <span className="lp-t-row-value">{value}</span> : null}
      {accessory !== undefined ? <span className="lp-t-row-accessory">{accessory}</span> : null}
      {chevron ? (
        <Icon name="chevron-right" size={20} className="lp-t-row-chevron" aria-hidden="true" />
      ) : null}
    </>
  )

  if (onClick !== undefined) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        data-testid={testId}
        className={cn('lp-t-row lp-t-row--button', danger && 'lp-t-row--danger', className)}
        {...rest}
      >
        {content}
      </button>
    )
  }

  return (
    <div
      data-testid={testId}
      className={cn('lp-t-row', danger && 'lp-t-row--danger', className)}
      {...rest}
    >
      {content}
    </div>
  )
}

/* ---------------------------------- 开关行 ---------------------------------- */

export interface TouchSwitchRowProps {
  icon?: IconName
  title: ReactNode
  subtitle?: ReactNode
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  testId?: string
  className?: string
}

export function TouchSwitchRow({
  icon,
  title,
  subtitle,
  checked,
  onChange,
  disabled,
  testId,
  className
}: TouchSwitchRowProps): JSX.Element {
  return (
    <div className={cn('lp-t-row lp-t-row--switch', className)} data-testid={testId}>
      {icon !== undefined ? (
        <span className="lp-t-row-icon" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      ) : null}
      <span className="lp-t-row-text">
        <span className="lp-t-row-title">{title}</span>
        {subtitle !== undefined ? <span className="lp-t-row-subtitle">{subtitle}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof title === 'string' ? title : undefined}
        disabled={disabled}
        data-testid={testId ? `${testId}-switch` : undefined}
        onClick={() => onChange(!checked)}
        className={cn('lp-t-switch', checked && 'lp-t-switch--on')}
      >
        <span className="lp-t-switch-thumb" />
      </button>
    </div>
  )
}

/* ---------------------------------- 选择行 ---------------------------------- */

export interface TouchChoiceOption<T extends string> {
  value: T
  label: string
  description?: string
}

export interface TouchChoiceRowProps<T extends string> {
  icon?: IconName
  title: ReactNode
  subtitle?: ReactNode
  value: T
  options: ReadonlyArray<TouchChoiceOption<T>>
  onChange: (value: T) => void
  testId?: string
  className?: string
  /** 弹层标题（默认用 title）。 */
  sheetTitle?: string
}

export function TouchChoiceRow<T extends string>({
  icon,
  title,
  subtitle,
  value,
  options,
  onChange,
  testId,
  className,
  sheetTitle
}: TouchChoiceRowProps<T>): JSX.Element {
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const current = options.find((option) => option.value === value)
  const label = current?.label ?? ''

  return (
    <>
      <TouchRow
        icon={icon}
        title={title}
        subtitle={subtitle}
        value={label}
        chevron
        testId={testId}
        onClick={() => setOpen(true)}
        className={className}
      />
      <TouchSheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle ?? title}
        testId={testId ? `${testId}-sheet` : undefined}
        ariaLabel={typeof title === 'string' ? title : undefined}
      >
        <div className="lp-t-choice-list" role="radiogroup" aria-labelledby={titleId}>
          {options.map((option) => {
            const selected = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                data-active={selected ? 'true' : undefined}
                className={cn('lp-t-choice', selected && 'lp-t-choice--active')}
                onClick={() => {
                  onChange(option.value)
                  setOpen(false)
                }}
              >
                <span className="lp-t-choice-text">
                  <span className="lp-t-choice-label">{option.label}</span>
                  {option.description !== undefined ? (
                    <span className="lp-t-choice-desc">{option.description}</span>
                  ) : null}
                </span>
                {selected ? <Icon name="check" size={20} className="lp-t-choice-check" /> : null}
              </button>
            )
          })}
        </div>
      </TouchSheet>
    </>
  )
}

/* ---------------------------------- 滑杆行 ---------------------------------- */

export interface TouchSliderRowProps {
  icon?: IconName
  title: ReactNode
  subtitle?: ReactNode
  value: number
  min: number
  max: number
  step?: number
  /** 数值格式化（如秒 / 百分比）。 */
  format?: (value: number) => string
  /** 拖动过程中实时回调（可选；默认与 commit 相同）。 */
  onInput?: (value: number) => void
  /** 松手 / 键盘提交（持久化走这里）。 */
  onCommit: (value: number) => void
  testId?: string
  className?: string
  disabled?: boolean
}

export function TouchSliderRow({
  icon,
  title,
  subtitle,
  value,
  min,
  max,
  step = 1,
  format,
  onInput,
  onCommit,
  testId,
  className,
  disabled
}: TouchSliderRowProps): JSX.Element {
  const [draft, setDraft] = useState<number | null>(null)
  const shown = draft ?? value
  return (
    <div className={cn('lp-t-row lp-t-row--slider', className)} data-testid={testId}>
      {icon !== undefined ? (
        <span className="lp-t-row-icon" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      ) : null}
      <span className="lp-t-row-text">
        <span className="lp-t-row-title">{title}</span>
        {subtitle !== undefined ? <span className="lp-t-row-subtitle">{subtitle}</span> : null}
      </span>
      <span className="lp-t-slider-value" data-testid={testId ? `${testId}-value` : undefined}>
        {format ? format(shown) : shown}
      </span>
      <input
        type="range"
        className="lp-t-slider"
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled}
        aria-label={typeof title === 'string' ? title : undefined}
        data-testid={testId ? `${testId}-range` : undefined}
        onChange={(event) => {
          const next = Number(event.target.value)
          setDraft(next)
          onInput?.(next)
        }}
        onPointerUp={() => {
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
        onKeyUp={() => {
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
        onBlur={() => {
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
      />
    </div>
  )
}
