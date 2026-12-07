/**
 * NovelReader 的纯展示组件与小工具。
 *
 * 从 3000+ 行的 NovelReader.tsx 里拆出来，行为不变：这里只放不碰会话状态、
 * 不订阅 store 的东西，主组件仍然独占章节缓存、滚动与 TTS 的时序。
 */

import type { NovelChapterResult } from '../../../../shared/ipc'
import { ChevronLeftIcon, InfoIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import type { VerticalFlowItem } from './novelTheme'
import type { NovelTokens } from './novelTheme'

export const BLOCK_SOFT_LIMIT = 800
export const BLOCK_PAGE = 400

/** 已渲染的一章：result + 当前展开到的段数（软限制用）。 */
export interface LoadedChapter {
  result: NovelChapterResult
  visibleBlocks: number
}

/** 搜索跳转后给目标段落一次短促闪烁，避免用户「跳过去了但找不到在哪」。 */
export function flashSearchTarget(element: HTMLElement): void {
  element.setAttribute('data-search-flash', 'true')
  window.setTimeout(() => {
    element.removeAttribute('data-search-flash')
  }, 1400)
}

export function makeLoaded(result: NovelChapterResult): LoadedChapter {
  return {
    result,
    visibleBlocks:
      result.blocks.length > BLOCK_SOFT_LIMIT
        ? Math.min(BLOCK_PAGE, result.blocks.length)
        : result.blocks.length
  }
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * 竖排分页的实测输入：行流里每个块级元素的位置。
 *
 * 只取「正文根节点的一级子元素」+ 章节标题：它们就是 vertical-rl 行流里的块，
 * 每个块自带若干整列、向左依次排开。`start` = 块的起始边（右侧）到容器右缘的距离。
 * 宽度为 0 的（渲染为 null / display:none）直接跳过。
 */
export function measureVerticalFlowItems(container: HTMLElement): VerticalFlowItem[] {
  const box = container.getBoundingClientRect()
  const items: VerticalFlowItem[] = []
  const push = (el: Element): void => {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0.5) return
    items.push({ start: box.right - rect.right, width: rect.width })
  }
  for (const chapter of Array.from(container.children)) {
    for (const child of Array.from(chapter.children)) {
      if (child.getAttribute('data-novel-direction') !== null) {
        for (const block of Array.from(child.children)) push(block)
      } else {
        push(child)
      }
    }
  }
  return items
}

/** 居中的说明 / 错误面板：打开失败、目录为空、章节失败共用。 */
export function ReaderNotice({
  tokens,
  title,
  detail,
  onRetry,
  onBack
}: {
  tokens: NovelTokens
  title: string
  detail: string
  onRetry?: () => void
  onBack(): void
}): JSX.Element {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16">
      <div
        className="w-full max-w-[380px] rounded-card border p-6 text-center shadow-hard"
        style={{ background: tokens.raised, borderColor: tokens.line }}
      >
        <div
          className="mx-auto flex h-12 w-12 items-center justify-center rounded-card"
          style={{ background: tokens.control, color: tokens.sub }}
        >
          <InfoIcon size={22} />
        </div>
        <h2 className="mt-3 text-title-3 font-semibold" style={{ color: tokens.text }}>
          {title}
        </h2>
        <p className="mt-1.5 text-callout leading-relaxed" style={{ color: tokens.sub }}>
          {detail}
        </p>
        <div className="mt-4 flex items-center justify-center gap-2">
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-9 items-center rounded-full px-4 text-callout font-medium"
              style={{ background: '#101014', color: '#fff' }}
            >
              {t('common.retry')}</button>
          ) : null}
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-9 items-center gap-1 rounded-full px-4 text-callout font-medium transition-opacity hover:opacity-70"
            style={{
              border: `1px solid ${tokens.line}`,
              color: onRetry ? tokens.sub : tokens.text
            }}
          >
            <ChevronLeftIcon size={14} />
            {t('reader.back-to-shelf')}</button>
        </div>
      </div>
    </div>
  )
}

export function ChapterSkeleton({ tokens }: { tokens: NovelTokens }): JSX.Element {
  return (
    <div className="animate-pulse space-y-3" aria-hidden>
      <div className="h-6 w-2/5 rounded-full" style={{ background: tokens.control }} />
      {Array.from({ length: 8 }, (_, index) => (
        <div
          key={index}
          className="h-3.5 rounded-full"
          style={{ background: tokens.control, width: index % 3 === 2 ? '62%' : '100%' }}
        />
      ))}
    </div>
  )
}
