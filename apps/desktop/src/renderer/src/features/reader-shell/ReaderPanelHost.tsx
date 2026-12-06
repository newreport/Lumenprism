import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { IconButton } from '@/ui'

export interface ReaderPanelTabItem<K extends string = string> {
  key: K
  label: string
  testId?: string
}

/**
 * 左右停靠面板（规格 4.11.1 / 4.11.5 / 4.11.6）。
 *
 * 面板是 **正常流里的 320px 列**，不浮在正文上：打开时正文宽度真的变窄，
 * 关闭时恢复；同一时刻只允许挂载一个，宿主由调用方保证。
 */
export function ReaderPanelHost<K extends string = string>({
  side,
  title,
  closeLabel,
  onClose,
  tabs,
  activeTab,
  onTabChange,
  pinned,
  pinLabel,
  onTogglePin,
  footer,
  children,
  testId,
  scroll = true
}: {
  side: 'left' | 'right'
  title: string
  closeLabel: string
  onClose(): void
  tabs?: ReadonlyArray<ReaderPanelTabItem<K>>
  activeTab?: K
  onTabChange?(key: K): void
  pinned?: boolean
  pinLabel?: string
  onTogglePin?(): void
  footer?: ReactNode
  children: ReactNode
  testId?: string
  /** 缩略图这类自带滚动容器的页签传 false，避免双滚动条。 */
  scroll?: boolean
}): JSX.Element {
  const hasTabs = tabs !== undefined && tabs.length > 0
  return (
    <aside
      data-lp-reader-panel={side}
      data-lp-reader-panel-pinned={pinned === true ? 'true' : 'false'}
      data-testid={testId}
      className={cn(
        'flex h-full w-[320px] shrink-0 flex-col bg-surface text-ink-900',
        side === 'left' ? 'border-r-2 border-ink-900' : 'border-l-2 border-ink-900'
      )}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b-2 border-ink-900 px-2">
        <p className="truncate px-1 text-caption font-bold uppercase tracking-[0.12em] text-ink-500">{title}</p>
        <span className="flex shrink-0 items-center gap-0.5">
          {onTogglePin !== undefined ? (
            <IconButton
              icon="pin"
              label={pinLabel ?? ''}
              title={pinLabel ?? ''}
              size="sm"
              variant={pinned === true ? 'solid' : 'quiet'}
              active={pinned === true}
              data-testid={side === 'right' ? 'reader-panel-pin' : 'reader-panel-pin-left'}
              onClick={onTogglePin}
            />
          ) : null}
          <IconButton
            icon="close"
            label={closeLabel}
            title={closeLabel}
            size="sm"
            variant="quiet"
            data-testid={side === 'left' ? 'reader-panel-close' : 'reader-panel-close-right'}
            onClick={onClose}
          />
        </span>
      </div>

      {hasTabs ? (
        <div
          role="tablist"
          aria-label={title}
          className="flex h-10 shrink-0 items-stretch gap-0.5 overflow-x-auto border-b-2 border-ink-900 px-1"
        >
          {tabs.map((tab) => {
            const selected = tab.key === activeTab
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={tab.testId}
                data-panel-tab={tab.key}
                onClick={() => onTabChange?.(tab.key)}
                className={cn(
                  'shrink-0 border-b-2 px-2 text-caption font-bold transition-colors',
                  selected
                    ? 'border-ink-900 bg-accent text-accent-contrast'
                    : 'border-transparent text-ink-500 hover:bg-cream hover:text-ink-900'
                )}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      ) : null}

      <div
        className={cn(
          'lp-hide-scrollbar min-h-0 flex-1',
          scroll ? 'overflow-y-auto p-3' : 'flex flex-col overflow-hidden p-2'
        )}
      >
        {children}
      </div>
      {footer !== undefined ? (
        <div className="shrink-0 border-t-2 border-ink-900/15 px-3 py-2 text-caption font-bold tabular-nums text-ink-500">
          {footer}
        </div>
      ) : null}
    </aside>
  )
}
