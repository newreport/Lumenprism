import { useAppStore } from '@/store/appStore'
import { useReadingSession } from '@/reader/shared/useReadingSession'
import { NovelReader } from '@/reader/novel/NovelReader'
import { ReaderShell } from '@/features/reader-shell/ReaderShell'

/** 阅读器装配：小说走自己的排版，漫画 / PDF 共用 ReaderShell。 */
export function ReaderView(): JSX.Element {
  const session = useAppStore((state) => state.session)
  const closeBook = useAppStore((state) => state.closeBook)
  useReadingSession(session?.book.id)

  if (!session) return <div className="h-full bg-reader-canvas" />

  if (session.book.kind === 'novel') {
    return (
      <NovelReader
        key={session.book.id}
        book={session.book}
        onExit={closeBook}
        preferLast={session.landing === 'last'}
      />
    )
  }

  return <ReaderShell key={session.book.id} session={session} onExit={closeBook} />
}
