import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'

/* ------------------------------ 懒加载封面 ------------------------------ */

function LazyCoverImage({
  src,
  alt,
  kind
}: {
  src?: string
  alt: string
  kind?: 'comic' | 'novel' | 'default'
}): JSX.Element {
  const ref = useRef<HTMLImageElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (node === null) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px 0px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  if (!src || failed) {
    return (
      <span className="lp-t-cover-fallback" aria-hidden="true">
        <Icon name={kind === 'novel' ? 'book' : 'image'} size={24} />
      </span>
    )
  }

  return (
    <img
      ref={ref}
      src={visible ? src : undefined}
      alt={alt}
      loading="lazy"
      decoding="async"
      className="lp-t-cover-img"
      onError={() => setFailed(true)}
    />
  )
}

/* -------------------------------- 封面网格卡 -------------------------------- */

export interface TouchCoverTileProps {
  title: string
  meta?: string
  src?: string
  kind?: 'comic' | 'novel' | 'default'
  selected?: boolean
  selectable?: boolean
  badge?: ReactNode
  onClick?: () => void
  onLongPress?: () => void
  testId?: string
  className?: string
  /** 网格列宽由 CSS 网格决定；这里只给比例。 */
  aspect?: '3/4' | '1/1'
}

export function TouchCoverTile({
  title,
  meta,
  src,
  kind = 'default',
  selected = false,
  selectable = false,
  badge,
  onClick,
  onLongPress,
  testId,
  className,
  aspect = '3/4'
}: TouchCoverTileProps): JSX.Element {
  const pressTimer = useRef<number | null>(null)
  const longFired = useRef(false)

  const clearTimer = (): void => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  return (
    <button
      type="button"
      data-testid={testId}
      data-selected={selected ? 'true' : undefined}
      data-lp-cover-tile="true"
      className={cn(
        'lp-t-cover',
        aspect === '1/1' && 'lp-t-cover--square',
        selected && 'lp-t-cover--selected',
        className
      )}
      onClick={() => {
        if (longFired.current) {
          longFired.current = false
          return
        }
        onClick?.()
      }}
      onPointerDown={() => {
        if (onLongPress === undefined) return
        longFired.current = false
        pressTimer.current = window.setTimeout(() => {
          longFired.current = true
          onLongPress()
        }, 480)
      }}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onContextMenu={(event) => {
        if (onLongPress !== undefined) {
          event.preventDefault()
          onLongPress()
        }
      }}
    >
      <span className="lp-t-cover-art">
        <LazyCoverImage src={src} alt={title} kind={kind} />
        {badge !== undefined ? <span className="lp-t-cover-badge">{badge}</span> : null}
        {selectable ? (
          <span className={cn('lp-t-cover-check', selected && 'lp-t-cover-check--on')} aria-hidden="true">
            {selected ? <Icon name="check" size={16} /> : null}
          </span>
        ) : null}
      </span>
      <span className="lp-t-cover-title" title={title}>
        {title}
      </span>
      {meta !== undefined ? <span className="lp-t-cover-meta">{meta}</span> : null}
    </button>
  )
}

/* -------------------------------- 列表行卡 -------------------------------- */

export interface TouchListRowProps {
  title: ReactNode
  subtitle?: ReactNode
  thumb?: string
  thumbKind?: 'comic' | 'novel' | 'default'
  right?: ReactNode
  onClick?: () => void
  selected?: boolean
  testId?: string
  className?: string
  icon?: IconName
}

export function TouchListRow({
  title,
  subtitle,
  thumb,
  thumbKind = 'default',
  right,
  onClick,
  selected = false,
  testId,
  className,
  icon
}: TouchListRowProps): JSX.Element {
  const body = (
    <>
      {thumb !== undefined || icon !== undefined ? (
        <span className="lp-t-list-thumb">
          {thumb !== undefined ? (
            <LazyCoverImage src={thumb} alt="" kind={thumbKind} />
          ) : (
            <Icon name={icon ?? 'book'} size={20} />
          )}
        </span>
      ) : null}
      <span className="lp-t-list-text">
        <span className="lp-t-list-title">{title}</span>
        {subtitle !== undefined ? <span className="lp-t-list-subtitle">{subtitle}</span> : null}
      </span>
      {right !== undefined ? <span className="lp-t-list-right">{right}</span> : null}
    </>
  )

  if (onClick !== undefined) {
    return (
      <button
        type="button"
        data-testid={testId}
        data-selected={selected ? 'true' : undefined}
        className={cn('lp-t-listrow', selected && 'lp-t-listrow--selected', className)}
        onClick={onClick}
      >
        {body}
      </button>
    )
  }
  return (
    <div
      data-testid={testId}
      data-selected={selected ? 'true' : undefined}
      className={cn('lp-t-listrow', selected && 'lp-t-listrow--selected', className)}
    >
      {body}
    </div>
  )
}
