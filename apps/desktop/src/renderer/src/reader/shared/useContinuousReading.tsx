import { useCallback, useEffect, useRef, useState } from 'react'
import { readingBoundary } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'

/**
 * 跨书连续阅读的边界提示（REQ-05.5 / 05.8）。
 *
 * - `queue-end`   整个队列读完了 → 「已是最后一本」
 * - `group-end`   本分组读完了，但队列里还有 → 「本目录已读完」+「切换到整个队列继续」
 * - `queue-start` 队列的第一本 → 「已是第一本」
 * - `group-start` 本分组的第一本，但队列里前面还有
 */
export type EdgeHint = 'queue-end' | 'group-end' | 'queue-start' | 'group-start'

/** 提示自动消失的时间 */
const EDGE_HINT_MS = 4200

export interface ContinuousReading {
  /**
   * 会话**冻结**的队列（书 id 序列，顺序在「打开那一刻」定下）。
   *
   * 自动阅读的「下一本」必须取自这里，而不是实时书架顺序：
   * 用实时顺序的话，「最近阅读」排序下读完一本会让它跳到队首，
   * 于是「下一本」变成刚读完的这本 —— 形成回环。
   */
  queue: string[]
  /** 当前该显示的边界提示；null = 不显示 */
  edgeHint: EdgeHint | null
  /** 「到达末尾」：切到下一本 */
  handleReachEnd(): void
  /** 「到达开头」：切到上一本 */
  handleReachStart(): void
  /** 「切换到整个队列继续」：把范围改成 queue 并立刻继续 */
  continueWholeQueue(direction: 'next' | 'prev'): void
}

/** 空队列常量：selector 里不能每次返回新的 `[]`（会因为引用变化反复重渲染） */
const EMPTY_QUEUE: string[] = []

/**
 * 跨书连续阅读的公共逻辑（REQ-05）。
 *
 * 漫画（ReaderShell）和小说（NovelReader）共用这一份，因为「切书」的
 * 语义完全一样：先落盘旧书进度 → 找到目标书 → 打开 → 切换会话。
 * 两边各写一份必然会出现「漫画能跳、小书跳不动」这种不对称。
 *
 * @param bookId 当前书 id（切书后组件会重挂载，所以它始终是「当前这本」）
 * @param beforeSwitch 切书前的收尾动作（通常是「把当前进度写盘」）
 */
export function useContinuousReading(
  bookId: string,
  beforeSwitch: () => Promise<void> | void
): ContinuousReading {
  const openNeighbor = useAppStore((state) => state.openNeighbor)
  const updateSettings = useAppStore((state) => state.updateSettings)
  // 会话队列（冻结顺序）。`?? EMPTY_QUEUE` 用的是模块级常量，
  // 不会每次 selector 都造一个新数组。
  const queue = useAppStore((state) => state.session?.queue) ?? EMPTY_QUEUE

  const [edgeHint, setEdgeHint] = useState<EdgeHint | null>(null)
  const hintTimer = useRef<number | null>(null)
  /** 切书中：防止「末尾哨兵」和「开头哨兵」同时触发造成连跳 */
  const switching = useRef(false)

  // 收尾动作每次渲染都会变（它是 useCallback），用 ref 存住最新的一份，
  // 免得下面几个 useCallback 每次都跟着重建。
  const beforeSwitchRef = useRef(beforeSwitch)
  beforeSwitchRef.current = beforeSwitch

  const showHint = useCallback((hint: EdgeHint) => {
    setEdgeHint(hint)
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => {
      hintTimer.current = null
      setEdgeHint(null)
    }, EDGE_HINT_MS)
  }, [])

  useEffect(() => {
    return () => {
      if (hintTimer.current !== null) window.clearTimeout(hintTimer.current)
    }
  }, [])

  /** 算出到边界时该显示哪一种提示 */
  const boundaryHint = useCallback((direction: 'next' | 'prev'): EdgeHint => {
    const state = useAppStore.getState()
    const groupKeyOf = state.readingGroupKeyOf
    if (groupKeyOf === null) {
      return direction === 'next' ? 'queue-end' : 'queue-start'
    }
    // 用**冻结顺序**的队列算边界：顺序若跟着实时排序变，
    // 「读完一本」时边界会跟着漂移，提示就会闪烁。
    const boundary = readingBoundary(state.orderedQueue(), bookId, {
      groupKeyOf,
      scope: state.continuousScope
    })
    if (direction === 'next') return boundary.atQueueEnd ? 'queue-end' : 'group-end'
    return boundary.atQueueStart ? 'queue-start' : 'group-start'
  }, [bookId])

  const switchTo = useCallback(
    async (direction: 'next' | 'prev'): Promise<void> => {
      if (switching.current) return
      switching.current = true
      try {
        // REQ-05.6：切书前旧书进度必须已经写出去 —— 不等这一步，
        // 「上一本读到了第几页」会在切书瞬间丢掉。
        await beforeSwitchRef.current()
        const switched = await openNeighbor(direction)
        if (switched) {
          setEdgeHint(null)
          return
        }
        showHint(boundaryHint(direction))
      } finally {
        switching.current = false
      }
    },
    [boundaryHint, openNeighbor, showHint]
  )

  const handleReachEnd = useCallback(() => {
    void switchTo('next')
  }, [switchTo])

  const handleReachStart = useCallback(() => {
    void switchTo('prev')
  }, [switchTo])

  /**
   * 「切换到整个队列继续」。
   *
   * 提示本身**不**动用户的设置 —— 只有点了这个按钮才把范围改成 `queue`。
   * 改完之后范围变成全局生效，后续的分组边界也就不会再拦着用户了。
   */
  const continueWholeQueue = useCallback(
    (direction: 'next' | 'prev') => {
      updateSettings({ continuousScope: 'queue' })
      void switchTo(direction)
    },
    [switchTo, updateSettings]
  )

  return { queue, edgeHint, handleReachEnd, handleReachStart, continueWholeQueue }
}

export interface EdgeHintBarProps {
  hint: EdgeHint | null
  onContinue(direction: 'next' | 'prev'): void
}

/** 边界提示条。漫画与小说共用（小说那边用浅色底，因为正文是浅色）。 */
export function EdgeHintBar({ hint, onContinue }: EdgeHintBarProps): JSX.Element | null {
  if (hint === null) return null
  const text =
    hint === 'queue-end'
      ? t('continuous.last-book')
      : hint === 'group-end'
        ? t('continuous.dir-finished')
        : hint === 'queue-start'
          ? t('continuous.first-book')
          : t('continuous.dir-first')
  const direction = hint === 'group-end' || hint === 'queue-end' ? 'next' : 'prev'
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[124px] z-20 flex justify-center px-6">
      <div
        data-testid="reader-edge-hint"
        data-edge={hint}
        className="pointer-events-auto flex items-center gap-3 rounded-full bg-black/72 px-4 py-2 text-footnote text-white/85 backdrop-blur-md"
      >
        <span>{text}</span>
        {hint === 'group-end' || hint === 'group-start' ? (
          <button
            type="button"
            data-testid="reader-edge-continue"
            onClick={() => onContinue(direction)}
            className="rounded-full bg-white/15 px-2.5 py-0.5 text-caption text-white/90 transition-colors hover:bg-white/25"
          >
            {t('continuous.switch-to-queue')}</button>
        ) : null}
      </div>
    </div>
  )
}
