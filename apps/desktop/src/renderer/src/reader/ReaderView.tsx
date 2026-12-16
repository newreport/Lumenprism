import { useEffect } from 'react'
import { useAppStore } from '@/store/appStore'
import { useReadingSession } from '@/reader/shared/useReadingSession'
import { useVisualViewportInset } from '@/reader/shared/useTouchGestures'
import { NovelReader } from '@/reader/novel/NovelReader'
import { ReaderShell } from '@/features/reader-shell/ReaderShell'

// 阅读氛围 CSS（styles/reader-ambience.css）由 main.tsx 统一按顺序引入，
// 保证晚于 styles.css，且不在组件模块图里抢位置。

/** 阅读器装配：小说走自己的排版，漫画 / PDF 共用 ReaderShell。 */
export function ReaderView(): JSX.Element {
  const session = useAppStore((state) => state.session)
  const closeBook = useAppStore((state) => state.closeBook)
  const reduceMotion = useAppStore((state) => state.reduceMotion)
  useReadingSession(session?.book.id)
  // 软键盘 / 地址栏收缩 visual viewport 时，给固定抽屉写 --lp-vv-bottom。
  useVisualViewportInset()

  // 应用内「减弱动效」开关镜像到根属性，供 reader-ambience.css 兜底；
  // 只写 data 属性，不参与任何渲染与翻页逻辑。
  useEffect(() => {
    document.documentElement.dataset.lpMotionReduced = reduceMotion ? 'true' : 'false'
  }, [reduceMotion])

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
