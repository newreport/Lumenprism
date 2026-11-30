/**
 * 左右翻页动画设置。
 *
 * 只在 ltr/rtl 横向翻页时生效；ttb 是连续滚动，没有「翻页」这个动作。
 * 四个档位：
 *  - none：瞬时切换（最低开销）；
 *  - slide：整页横向滑动，方向由 `pageTurnAnimation` 的调用方按翻页方向决定；
 *  - fade：淡出旧页、淡入新页；
 *  - simulate：滑动叠 3D 透视与明暗过渡，模拟纸页翻起。
 *
 * 放成一个独立组件，是为了漫画阅读器的设置面板、小说阅读器的设置浮层、
 * 以及设置页的「阅读」栏共用同一份行为与同一套 DOM 钩子。
 */
import { useAppStore } from '@/store/appStore'
import { PAGE_TURN_ANIMATIONS, type PageTurnAnimation } from '@reader/core'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'

const LABELS: Record<PageTurnAnimation, string> = {
  get none() { return t('reader.animation.none') },
  get slide() { return t('reader.animation.slide') },
  get fade() { return t('reader.animation.fade') },
  get simulate() { return t('reader.animation.curl') }
}

const HINTS: Record<PageTurnAnimation, string> = {
  get none() { return t('reader.animation.none-hint') },
  get slide() { return t('reader.animation.slide-hint') },
  get fade() { return t('reader.animation.fade-hint') },
  get simulate() { return t('reader.animation.curl-hint') }
}

interface PageTurnAnimationControlProps {
  /** 紧凑模式：阅读器顶栏菜单里用，文案更短 */
  compact?: boolean
  /** 当前是否横向翻页；false 时显示「上下滚动不使用动画」的说明 */
  horizontal?: boolean
  /** 小说阅读器的设置浮层是深色/自定义底色，用 dark 保持文字对比度 */
  tone?: 'light' | 'dark'
  /** 外部受控值；设置页给漫画和小说各用一个实例时用 */
  mode?: PageTurnAnimation
  onChange?: (mode: PageTurnAnimation) => void
  /** DOM 钩子前缀：两个实例同页出现时必须区分，默认沿用旧契约 */
  scope?: string
}

export function PageTurnAnimationControl({
  compact = false,
  horizontal = true,
  tone = 'light',
  mode: modeProp,
  onChange,
  scope
}: PageTurnAnimationControlProps): JSX.Element {
  const storeMode = useAppStore((state) => state.pageTurnAnimation)
  const setStoreMode = useAppStore((state) => state.setPageTurnAnimation)
  const mode = modeProp ?? storeMode
  const setMode = (next: PageTurnAnimation): void => {
    if (onChange !== undefined) onChange(next)
    else setStoreMode(next)
  }
  const dark = tone === 'dark'

  return (
    <section data-testid={scope ?? 'page-turn-animation'} data-page-turn-animation={mode}>
      <div className="flex items-center justify-between gap-2">
        <p
          className={cn('font-semibold', compact ? 'text-[12.5px]' : 'text-[13.5px]')}
          style={dark ? { color: '#f2f2f4' } : undefined}
        >
          {t('reader.animation.title')}</p>
        <span
          className="text-[10.5px]"
          style={dark ? { color: 'rgba(255,255,255,0.45)' } : undefined}
        >
          {horizontal ? t('reader.animation.horizontal-only') : t('reader.animation.ttb-none')}
        </span>
      </div>
      {!compact ? (
        <p
          className="mt-1 text-[11.5px] leading-relaxed"
          style={dark ? { color: 'rgba(255,255,255,0.55)' } : undefined}
        >
          {t('reader.animation.desc')}</p>
      ) : null}
      <div
        role="radiogroup"
        aria-label={t('reader.animation.title')}
        className="mt-3 flex flex-wrap gap-2"
      >
        {PAGE_TURN_ANIMATIONS.map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={mode === item}
            data-testid={scope === undefined ? `page-turn-${item}` : `${scope}-${item}`}
            title={HINTS[item]}
            onClick={() => setMode(item)}
            className={cn(
              'rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors',
              !dark &&
                (mode === item
                  ? 'border-ink-900 bg-ink-900 text-paper-100'
                  : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700')
            )}
            style={
              dark
                ? {
                    background: mode === item ? '#5b6cf9' : 'rgba(255,255,255,0.08)',
                    borderColor: mode === item ? '#5b6cf9' : 'rgba(255,255,255,0.16)',
                    color: mode === item ? '#fff' : 'rgba(255,255,255,0.72)'
                  }
                : undefined
            }
          >
            {LABELS[item]}
          </button>
        ))}
      </div>
    </section>
  )
}
