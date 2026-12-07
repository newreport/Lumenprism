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
 *
 * 卡片边界在指针进入时量一次，移动过程中不再反复 getBoundingClientRect；
 * 否则一帧内多次 mousemove 会把「读布局 → 写样式」串成强制同步重排。
 */
export function MagicCard({
  children,
  className,
  radius = 260,
  onMouseMove,
  onMouseEnter,
  onMouseLeave,
  style,
  ...rest
}: MagicCardProps): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  const rectRef = useRef<DOMRect | null>(null)

  const handleEnter = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      rectRef.current = ref.current?.getBoundingClientRect() ?? null
      onMouseEnter?.(event)
    },
    [onMouseEnter]
  )

  const handleLeave = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      rectRef.current = null
      onMouseLeave?.(event)
    },
    [onMouseLeave]
  )

  const handleMove = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const node = ref.current
      if (node) {
        const rect = rectRef.current ?? node.getBoundingClientRect()
        rectRef.current = rect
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
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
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
