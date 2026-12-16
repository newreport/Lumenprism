import { cn } from '@/lib/cn'
import { Icon, type IconName } from '@/ui'

export interface ReaderMoreItem {
  key: string
  label: string
  icon?: IconName
  checked?: boolean
  disabled?: boolean
  testId?: string
  onSelect(): void
}

/**
 * 「更多」菜单条目（规格 4.11.3）。
 *
 * 宽度 240 由 ReaderTopBar 负责；这里只管一条一条的按钮，
 * 保证图标、选中态和禁用态在三种格式里长得一样。
 */
export function ReaderMoreMenu({ items }: { items: ReaderMoreItem[] }): JSX.Element {
  return (
    <>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          data-testid={item.testId}
          data-lp-reader-menu-item="true"
          data-checked={item.checked === true ? 'true' : undefined}
          disabled={item.disabled}
          onClick={item.onSelect}
          className={cn(
            'flex h-9 w-full items-center gap-2 rounded-pill px-2.5 text-left text-callout font-semibold transition-colors',
            item.checked === true
              ? 'bg-accent text-accent-contrast'
              : 'text-ink-700 hover:bg-cream hover:text-ink-900',
            'disabled:pointer-events-none disabled:opacity-40'
          )}
        >
          {item.icon !== undefined ? <Icon name={item.icon} size={16} className="shrink-0" /> : null}
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.checked === true ? (
            <>
              {/* 桌面保留文本对勾；手机树由 mobile-reader.css 换成真实 SVG，避免缺字形方框。 */}
              <span aria-hidden className="lp-menu-check-text shrink-0 text-caption">
                ✓
              </span>
              <Icon
                name="check"
                size={16}
                aria-hidden
                className="lp-menu-check-icon hidden shrink-0"
              />
            </>
          ) : null}
        </button>
      ))}
    </>
  )
}
