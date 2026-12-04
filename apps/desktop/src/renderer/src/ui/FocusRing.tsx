import { cn } from '@/lib/cn'

export interface FocusRingProps {
  visible: boolean
  inset?: boolean
  className?: string
}

/**
 * 焦点环的可视化层。真正可访问的焦点仍由原生 :focus-visible 提供；
 * 这个组件只给自绘卡片 / 封面这类「元素本身不能加 outline」的场景补一圈
 * 3px / 35% accent 的环，位置在父元素的相对定位容器里。
 */
export function FocusRing({ visible, inset = false, className }: FocusRingProps): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-visible={visible}
      className={cn(
        'lp-focus-ring pointer-events-none absolute ring-[3px] ring-accent/35 transition-opacity duration-hover',
        inset ? 'inset-0' : '-inset-0.5',
        visible ? 'opacity-100' : 'opacity-0',
        className
      )}
    />
  )
}
