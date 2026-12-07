import { useCallback } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { StarIcon } from './icons'
import { t } from '@/lib/i18n'

interface FavoriteButtonProps {
  bookId: string
  /**
   * `light`：画在深色 / 漫画渐变底上（白线）；`dark`：画在浅色面板上（墨色线）。
   * 与「收藏态」无关 —— 收藏态只用琥珀色实心星表达。
   */
  tone?: 'light' | 'dark'
  size?: 'sm' | 'md'
  /** 额外的 data-testid（验收钩子） */
  testId?: string
  className?: string
}

/**
 * 收藏开关（书架菜单、漫画顶栏、小说顶栏共用）。
 *
 * 直接订阅 store 里这本书的 `favorite`：三处入口谁改了，其它两处同帧更新，
 * 不需要每个宿主各自把 `book.favorite` 一路透传下来（小说阅读器的 `book`
 * 是打开时的快照，透传必然过期）。
 */
export function FavoriteButton({
  bookId,
  tone = 'dark',
  size = 'md',
  testId,
  className
}: FavoriteButtonProps): JSX.Element {
  const favorite = useAppStore((state) => state.books.find((book) => book.id === bookId)?.favorite === true)
  const setFavorite = useAppStore((state) => state.setFavorite)

  const toggle = useCallback(() => {
    void setFavorite(bookId, !favorite)
  }, [bookId, favorite, setFavorite])

  const iconSize = size === 'sm' ? 14 : 16

  return (
    <button
      type="button"
      data-testid={testId}
      data-favorite={favorite ? 'true' : 'false'}
      aria-pressed={favorite}
      aria-label={favorite ? t('book.unfavorite') : t('book.favorite')}
      title={favorite ? t('book.unfavorite') : t('book.favorite')}
      onClick={toggle}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full transition-all duration-200 active:scale-90',
        size === 'sm' ? 'h-7 w-7' : 'h-9 w-9',
        // light：压在漫画阅读器永远的深色渐变顶栏上，所以是真白，不随主题走
        tone === 'light' ? 'bg-accent-contrast/10 text-accent-contrast/85 hover:bg-accent-contrast/20' : 'text-ink-500 hover:bg-ink-900/[0.05] hover:text-ink-900',
        // 收藏态统一琥珀色实心星（iOS system orange），两种底色下都读得清
        favorite && 'text-amber-DEFAULT hover:text-amber-DEFAULT',
        className
      )}
    >
      <StarIcon size={iconSize} filled={favorite} />
    </button>
  )
}
