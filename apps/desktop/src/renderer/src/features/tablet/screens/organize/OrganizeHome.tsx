import { useEffect, useState } from 'react'
import type { LibraryHealthReport } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import type { OrganizeView } from '@/store/slices/route'
import { TabletPageHeader } from '../../shell/TabletPageHeader'
import { Icon } from '@/ui'

interface OrganizeHomeProps {
  onOpen: (view: OrganizeView) => void
}

/**
 * 整理根屏：只保留标签 / 合集 / 书库体检三个整行入口。
 * 体检摘要在根屏按需请求一次；不挂载任何二级页或候选书列表。
 */
export function OrganizeHome({ onOpen }: OrganizeHomeProps): JSX.Element {
  const t = useT()
  const books = useAppStore((state) => state.books)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const [health, setHealth] = useState<LibraryHealthReport | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.reader.library
      .health()
      .then((report) => {
        if (!cancelled) setHealth(report)
      })
      .catch(() => {
        // 根屏摘要失败时保留加载态，不阻塞标签 / 合集入口。
      })
    return () => {
      cancelled = true
    }
  }, [])

  const healthSubtitle =
    health?.summary === undefined
      ? t('common.loading')
      : t('mobile.organize.health-summary', {
          duplicates: health.summary.duplicateGroups,
          covers: health.summary.missingCover,
          authors: health.summary.missingAuthor
        })

  const rows: ReadonlyArray<{
    key: OrganizeView
    testid: string
    title: string
    subtitle: string
  }> = [
    {
      key: 'tags',
      testid: 'tablet-organize-tags',
      title: t('organize.sub.tags'),
      subtitle: t('mobile.organize.tag-count', { count: tags.length })
    },
    {
      key: 'collections',
      testid: 'tablet-organize-collections',
      title: t('organize.sub.collections'),
      subtitle: t('mobile.organize.collection-count', { count: collections.length })
    },
    {
      key: 'health',
      testid: 'tablet-organize-health',
      title: t('health.title'),
      subtitle: healthSubtitle
    }
  ]

  return (
    <div className="lp-m-org-screen" data-lp-screen="organize-landing" data-testid="organize-landing-page">
      <TabletPageHeader
        title={t('organize.group')}
        count={t('shelf.count.total', { count: books.length })}
        testid="mobile-organize-header"
      />
      <div className="lp-m-org-content">
        <div className="lp-m-org-home-list" data-testid="mobile-organize-landing-list">
          {rows.map((row) => (
            <button
              key={row.key}
              type="button"
              data-testid={row.testid}
              data-organize-group={row.key}
              data-lp-mobile-list-row="organize"
              className="lp-m-org-home-row"
              onClick={() => onOpen(row.key)}
            >
              <span className="lp-m-org-home-text">
                <span className="lp-m-org-home-title">{row.title}</span>
                <span className="lp-m-org-home-subtitle">{row.subtitle}</span>
              </span>
              <Icon name="chevron-right" size={20} className="lp-m-org-home-chevron" />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
