import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'

export interface TouchSearchBarProps {
  /** 外部已提交值（如 store.shelfQuery）。 */
  value: string
  /** 非组词状态下的防抖提交；Enter / 失焦 / 组词结束立即提交。 */
  onCommit: (next: string) => void
  placeholder?: string
  testId?: string
  /** 初始是否展开（默认收起为一枚搜索按钮）。 */
  defaultOpen?: boolean
  /** 收起态按钮的无障碍标签。 */
  openLabel?: string
  clearLabel?: string
  className?: string
}

/**
 * 展开式搜索条（DESIGN-TOUCH §3 / WP-G）。
 *
 * - 收起：一枚占满宽度的浅色搜索胶囊（不是小图标）；
 * - 展开：输入框 + 清除；IME 组词期间不触发过滤（composition 守门），
 *   组词结束 / Enter / 失焦立即提交，普通输入走 180ms 防抖并带取消代次；
 * - 只动画 width/opacity，不做大面积 filter / 阴影动画。
 */
export function TouchSearchBar({
  value,
  onCommit,
  placeholder,
  testId,
  defaultOpen = false,
  openLabel,
  clearLabel,
  className
}: TouchSearchBarProps): JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  const [draft, setDraft] = useState(value)
  const composing = useRef(false)
  const timer = useRef<number | null>(null)
  const generation = useRef(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  // 外部清空（如「清除全部筛选」）时同步草稿。
  useEffect(() => {
    if (value === '' && draft !== '') setDraft('')
  }, [value, draft])

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 120)
      return () => window.clearTimeout(id)
    }
    return undefined
  }, [open])

  useEffect(() => {
    return () => {
      generation.current += 1
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  const commit = (next: string): void => {
    generation.current += 1
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    onCommit(next)
  }

  const scheduleCommit = (next: string): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    const gen = generation.current
    timer.current = window.setTimeout(() => {
      if (gen !== generation.current) return
      onCommit(next)
    }, 180)
  }

  if (!open) {
    return (
      <button
        type="button"
        className={cn('lp-t-search-collapsed', className)}
        data-testid={testId ? `${testId}-open` : undefined}
        aria-label={openLabel ?? placeholder}
        onClick={() => setOpen(true)}
      >
        <Icon name="search" size={16} className="lp-t-search-icon" />
        <span className="lp-t-search-placeholder">{placeholder}</span>
      </button>
    )
  }

  return (
    <div className={cn('lp-t-search', className)} data-testid={testId}>
      <Icon name="search" size={16} className="lp-t-search-icon" />
      <input
        ref={inputRef}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        value={draft}
        placeholder={placeholder}
        aria-label={placeholder}
        data-testid={testId ? `${testId}-input` : undefined}
        onChange={(event) => {
          const next = event.target.value
          setDraft(next)
          // 组词（中文 / 日文输入法）进行中：只更新本地草稿，不触发过滤。
          if (composing.current) return
          scheduleCommit(next)
        }}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={(event) => {
          composing.current = false
          commit((event.target as HTMLInputElement).value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit(draft)
            inputRef.current?.blur()
          } else if (event.key === 'Escape') {
            setDraft(value)
            setOpen(false)
          }
        }}
        onBlur={() => {
          if (!composing.current) commit(draft)
        }}
      />
      {draft !== '' ? (
        <button
          type="button"
          className="lp-t-search-clear"
          aria-label={clearLabel}
          data-testid={testId ? `${testId}-clear` : undefined}
          onClick={() => {
            setDraft('')
            commit('')
            inputRef.current?.focus()
          }}
        >
          <Icon name="close" size={16} />
        </button>
      ) : null}
    </div>
  )
}
