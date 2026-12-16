import { useEffect, useState } from 'react'
import type { LibraryHealthReport } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import type { OrganizeView } from '@/store/slices/route'
import { Icon } from '@/ui'
import type { TouchHeaderComponent } from '../types'

export interface TouchOrganizeHomeCardTestIds {
  tags: string
  collections: string
  health: string
}

export interface TouchOrganizeHomeProps {
  onOpen: (view: OrganizeView) => void
  Header: TouchHeaderComponent
  /** 屏根 testid（两树一致：organize-landing-page）。 */
  rootTestId: string
  /** 页头 testid（两树历史上都沿用 mobile-organize-header）。 */
  headerTestId: string
  /** 三个入口卡片的 testid；mobile 带 card 中缀，tablet 为 tablet-organize-*。 */
  cardTestIds: TouchOrganizeHomeCardTestIds
  /**
   * 屏根 data-lp-screen 标记。tablet 传 organize-landing；
   * mobile 不传（undefined 时 React 不输出该属性，保持原 DOM）。
   */
  screenMarker?: string
}

/**
 * 整理根屏（mobile / tablet 共享视图骨架）：
 * 只保留标签 / 合集 / 书库体检三个整行入口。
 * 体检摘要在根屏按需请求一次；不挂载任何二级页或候选书列表。
 */
export function TouchOrganizeHome({
  onOpen,
  Header,
  rootTestId,
  headerTestId,
  cardTestIds,
  screenMarker
}: TouchOrganizeHomeProps): JSX.Element {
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
      testid: cardTestIds.tags,
      title: t('organize.sub.tags'),
      subtitle: t('mobile.organize.tag-count', { count: tags.length })
    },
    {
      key: 'collections',
      testid: cardTestIds.collections,
      title: t('organize.sub.collections'),
      subtitle: t('mobile.organize.collection-count', { count: collections.length })
    },
    {
      key: 'health',
      testid: cardTestIds.health,
      title: t('health.title'),
      subtitle: healthSubtitle
    }
  ]

  return (
    <div
      className="lp-m-org-screen"
      data-lp-screen={screenMarker}
      data-testid={rootTestId}
    >
      <Header
        title={t('organize.group')}
        count={t('shelf.count.total', { count: books.length })}
        testid={headerTestId}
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
