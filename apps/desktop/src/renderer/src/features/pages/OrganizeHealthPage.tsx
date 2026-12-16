import { LibraryHealthDialog } from '@/components/LibraryHealthDialog'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'

/**
 * 整理 → 书库体检。
 *
 * 2026-12 用户口径：「书库体检放在整理里」。它本来就是「清理书库」的动作，
 * 与标签 / 合集同属整理，放在书库二级栏里反而像是筛选条件的一种。
 *
 * 页面本体仍复用 `LibraryHealthDialog` 的 page 变体：报告、勾选、二次确认删除
 * 都是同一份实现，这里只负责宿主（滚动容器、返回整理标签页、打开书）。
 */
export function OrganizeHealthPage(): JSX.Element {
  const pushRoute = useAppStore((state) => state.pushRoute)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)

  return (
    <div className="h-full overflow-y-auto bg-confetti lp-scroll" data-lp-scroll data-testid="organize-health-page">
      <div className="mx-auto w-full max-w-[1180px] px-page pb-10 pt-6">
        <LibraryHealthDialog
          variant="page"
          onClose={() => pushRoute({ name: 'organize', view: 'tags' })}
          onOpenBook={(bookId) => {
            void window.reader.library
              .get(bookId)
              .then((book) => {
                if (book === null) {
                  pushToast(t('health.book-missing'), 'error')
                  return
                }
                void openBook(book)
              })
              .catch((reason: unknown) => {
                pushToast(reason instanceof Error ? reason.message : String(reason), 'error')
              })
          }}
        />
      </div>
    </div>
  )
}
