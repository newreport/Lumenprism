import { t } from '@/lib/i18n'

/**
 * P0 临时页：续读 / 笔记的完整页面在 P1 落地。
 * 这里只保证一级栏、二级栏、路由与面包屑可用，不做任何假数据。
 */
export function PlaceholderScreen({ title }: { title: string }): JSX.Element {
  return (
    <div className="h-full overflow-y-auto bg-confetti lp-scroll">
      <div className="mx-auto w-full max-w-[1000px] px-page py-6">
        <header className="border-b-2 border-ink-900 pb-4">
          <h1 className="text-title-1 font-extrabold text-ink-900">{title}</h1>
          <p className="mt-1 text-callout text-ink-500">{t('shell.placeholder.note')}</p>
        </header>
        <div className="mt-6 rounded-card border-2 border-dashed border-dash bg-surface p-card">
          <p className="text-body font-bold text-ink-900">{t('shell.placeholder.title')}</p>
          <p className="mt-1 text-callout text-ink-500">{t('shell.placeholder.body')}</p>
          <p className="mt-3 inline-flex rounded-pill border-2 border-ink-900 bg-c2 px-3 py-1 text-footnote font-bold text-ink-900">
            {t('shell.placeholder.badge')}
          </p>
        </div>
      </div>
    </div>
  )
}
