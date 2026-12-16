import { useEffect, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { formatAutoReadSeconds } from '@reader/core'

export interface TouchReaderIntervalSliderProps {
  /** 当前间隔（秒，可能是 0.1 精度）。 */
  seconds: number
  minSeconds: number
  maxSeconds: number
  /** 松手 / 键盘提交：把相对当前值的增量（秒）交给 ReaderShell 的步进函数。 */
  onCommitDelta: (deltaSeconds: number) => void
  testId?: string
}

/**
 * 自动阅读间隔滑块（WP-D）。
 *
 * 取代旧的 −/+ 步进器：拖动中只更新本地草稿与数值气泡，松手（或键盘 / 失焦）
 * 才把增量提交给 `onIntervalStep`，避免拖动过程中反复触发自动阅读计时重置。
 */
export function TouchReaderIntervalSlider({
  seconds,
  minSeconds,
  maxSeconds,
  onCommitDelta,
  testId = 'auto-read-interval'
}: TouchReaderIntervalSliderProps): JSX.Element {
  const [draft, setDraft] = useState<number | null>(null)
  const committedRef = useRef<number>(seconds)
  const shown = draft ?? seconds

  useEffect(() => {
    if (draft === null) committedRef.current = seconds
  }, [seconds, draft])

  const commit = (): void => {
    if (draft === null) return
    const delta = Math.round((draft - committedRef.current) * 10) / 10
    if (Math.abs(delta) >= 0.05) onCommitDelta(delta)
    committedRef.current = draft
    setDraft(null)
  }

  return (
    <div
      className="lp-t-reader-interval"
      data-testid={testId}
      data-lp-auto-read-interval="true"
      data-interval-seconds={seconds}
    >
      <input
        type="range"
        className="lp-t-reader-range"
        min={minSeconds}
        max={maxSeconds}
        step={0.5}
        value={shown}
        aria-label={t('auto-read.interval')}
        aria-valuemin={minSeconds}
        aria-valuemax={maxSeconds}
        aria-valuenow={shown}
        aria-valuetext={formatAutoReadSeconds(shown * 1000)}
        data-testid={`${testId}-range`}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span
        className="lp-t-reader-interval-value"
        data-testid="auto-read-interval-value"
        data-interval-seconds={seconds}
      >
        {formatAutoReadSeconds(shown * 1000)}
      </span>
    </div>
  )
}
