import { cn } from '@/lib/cn'

export interface ProgressRingProps {
  /** 0..1；超出范围会被夹紧。 */
  value: number
  label: string
  size?: number
  strokeWidth?: number
  showValue?: boolean
  className?: string
}

/** 进度环：role=progressbar + aria-valuenow；图像本身 aria-hidden。 */
export function ProgressRing({
  value,
  label,
  size = 36,
  strokeWidth = 3,
  showValue = false,
  className
}: ProgressRingProps): JSX.Element {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const offset = circumference * (1 - clamped)

  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      className={cn('relative inline-flex shrink-0 items-center justify-center text-accent', className)}
      style={{ width: size, height: size }}
    >
      <svg aria-hidden="true" width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-fill-strong"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-[stroke-dashoffset] duration-nav ease-ios"
        />
      </svg>
      {showValue ? (
        <span className="lp-tnum absolute text-caption text-ink-500">{Math.round(clamped * 100)}%</span>
      ) : null}
    </span>
  )
}
