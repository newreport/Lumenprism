import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { useCallback, useRef } from 'react'
import { cn } from '@/lib/cn'

interface MagicCardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode
  /** 光晕半径 */
  radius?: number
}

/**
 * 鼠标跟随光晕卡片。只写 CSS 变量，不改子节点结构，
 * 因此可以安全包裹任意卡片内容（封面、角标、菜单触发器）。
 */
export function MagicCard({
  children,
  className,
  radius = 260,
  onMouseMove,
  style,
  ...rest
}: MagicCardProps): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)

  const handleMove = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const node = ref.current
      if (node) {
        const rect = node.getBoundingClientRect()
        node.style.setProperty('--lp-mx', `${event.clientX - rect.left}px`)
        node.style.setProperty('--lp-my', `${event.clientY - rect.top}px`)
      }
      onMouseMove?.(event)
    },
    [onMouseMove]
  )

  const mergedStyle = { ...style, '--lp-radius': `${radius}px` } as CSSProperties

  return (
    <div
      ref={ref}
      className={cn('group relative', className)}
      style={mergedStyle}
      onMouseMove={handleMove}
      {...rest}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          borderRadius: 'inherit',
          background:
            'radial-gradient(var(--lp-radius) circle at var(--lp-mx, 50%) var(--lp-my, 0%), rgba(91,108,249,0.12), transparent 68%)'
        }}
      />
      {children}
    </div>
  )
}
