import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { IconButton } from '@/ui'

/**
 * 左右停靠面板（规格 4.11.1 / 4.11.5 / 4.11.6）。
 *
 * 面板是 **正常流里的 320px 列**，不浮在正文上：打开时正文宽度真的变窄，
 * 关闭时恢复；同一时刻只允许挂载一个，宿主由调用方保证。
 */
export function ReaderPanelHost({
  side,
  title,
  closeLabel,
  onClose,
  children,
  testId
}: {
  side: 'left' | 'right'
  title: string
  closeLabel: string
  onClose(): void
  children: ReactNode
  testId?: string
}): JSX.Element {
  return (
    <aside
      data-lp-reader-panel={side}
      data-testid={testId}
      className={cn(
        'flex h-full w-[320px] shrink-0 flex-col bg-surface text-ink-900',
        side === 'left' ? 'border-r-2 border-ink-900' : 'border-l-2 border-ink-900'
      )}
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b-2 border-ink-900 px-3">
        <p className="truncate text-caption font-bold uppercase tracking-[0.12em] text-ink-500">{title}</p>
        <IconButton icon="close" label={closeLabel} title={closeLabel} size="sm" variant="quiet" onClick={onClose} />
      </div>
      <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
    </aside>
  )
}
