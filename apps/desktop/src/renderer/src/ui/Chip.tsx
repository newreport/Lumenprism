import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { IconName } from './icons'

/**
 * 胶囊档位（第十五批）：
 * - `chip`（默认）：分类 / 页签文字按钮，36 高、13 号、12 横距；
 * - `secondary`：筛选 / 列表行动作，44 高、14 号、16 横距。
 * 手机树尺寸由 button-scale.css 的 --lp-btn-* 令牌给值；桌面树沿用
 * 组件自带的 h-9 / px-3 基线，不随档位变化。
 */
export type ChipSize = 'chip' | 'secondary'

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  children?: ReactNode
  active?: boolean
  icon?: IconName
  trailingIcon?: IconName
  size?: ChipSize
}

const SIZE_CLASSES: Record<ChipSize, string> = {
  chip: 'h-9 px-3 text-callout',
  secondary: 'h-11 px-4 text-body'
}

// Icon 原语只接受 16/20/24；secondary 档的 18px 由 button-scale.css 在手机树覆盖。
const ICON_SIZES: Record<ChipSize, 16 | 20 | 24> = {
  chip: 16,
  secondary: 20
}

/** 筛选胶囊：36 高、2px 描边、可带前后图标；选中用主题色填充。 */
export function Chip({
  children,
  active = false,
  icon,
  trailingIcon,
  size = 'chip',
  className,
  type = 'button',
  ...rest
}: ChipProps): JSX.Element {
  return (
    <button
      type={type}
      aria-pressed={active}
      data-lp-btn={size}
      className={cn(
        'lp-chip inline-flex shrink-0 items-center gap-1.5 rounded-pill border-2 border-ink-900 font-semibold transition-[background-color,box-shadow,transform] duration-hover',
        SIZE_CLASSES[size],
        active ? 'bg-accent text-accent-contrast' : 'bg-cream text-ink-900 hover:bg-surface',
        `lp-chip--${size}`,
        className
      )}
      {...rest}
    >
      {icon ? <Icon name={icon} size={ICON_SIZES[size]} /> : null}
      {children}
      {trailingIcon ? <Icon name={trailingIcon} size={ICON_SIZES[size]} /> : null}
    </button>
  )
}
