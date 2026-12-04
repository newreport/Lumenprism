import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { Icon, IconButton, ProgressRing, SearchField, Tooltip } from '@/ui'
import type { IconName } from '@/ui'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { CatalogDialog } from '@/components/CatalogDialog'

type CategoryKey = 'all' | 'favorites' | 'comics' | 'novels'

interface Category {
  key: CategoryKey
  label: string
  icon: IconName
}

/**
 * 主侧栏：240px，搜索 / 继续阅读 / 分类 / 标签合集 / 挂载源。
 * 折叠成 64px 图标条；窄窗由 CSS 宽度与壳层控制，不在这里猜窗口尺寸。
 */
export function AppSidebar(): JSX.Element {
  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const selectSource = useAppStore((state) => state.selectSource)
  const tags = useAppStore((state) => state.tags)
  const collapsed = useAppStore((state) => state.sidebarCollapsed)
  const setCollapsed = useAppStore((state) => state.setSidebarCollapsed)
  const setShelfView = useAppStore((state) => state.setShelfView)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const activeTag = useAppStore((state) => state.activeTag)
  const shelfView = useAppStore((state) => state.shelfView)
  const onlyFavorites = useAppStore((state) => state.onlyFavorites)
  const setOnlyFavorites = useAppStore((state) => state.setOnlyFavorites)
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const openBook = useAppStore((state) => state.openBook)
  const mountLocal = useAppStore((state) => state.mountLocal)

  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<CategoryKey>('all')
  const [remoteOpen, setRemoteOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const categories: Category[] = [
    { key: 'all', label: t('shell.all-books'), icon: 'book' },
    { key: 'favorites', label: t('shell.favorites'), icon: 'heart' },
    { key: 'comics', label: t('shell.comics'), icon: 'grid' },
    { key: 'novels', label: t('shell.novels'), icon: 'list' }
  ]

  /** 最近在读：按进度更新时间倒序，最多 5 本。 */
  const recent = useMemo(
    () =>
      books
        .filter((book) => book.progress !== null)
        .sort((a, b) => (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0))
        .slice(0, 5),
    [books]
  )

  const goLibrary = (): void => {
    if (route.name !== 'library') pushRoute({ name: 'library' })
  }

  const chooseCategory = (key: CategoryKey): void => {
    setActiveCategory(key)
    setShelfView('flat')
    setActiveTag(null)
    setOnlyFavorites(key === 'favorites')
    goLibrary()
    window.dispatchEvent(
      new CustomEvent('lp:shelf-filter', {
        detail: { kind: key === 'comics' ? 'comic' : key === 'novels' ? 'novel' : 'all', favorites: key === 'favorites' }
      })
    )
  }

  const changeQuery = (value: string): void => {
    setQuery(value)
    goLibrary()
    window.dispatchEvent(new CustomEvent('lp:shelf-search', { detail: value }))
  }

  useEffect(() => {
    const focus = (): void => {
      if (collapsed) setCollapsed(false)
      window.setTimeout(() => searchRef.current?.focus(), 0)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        focus()
      }
    }
    window.addEventListener('lp:focus-search', focus)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('lp:focus-search', focus)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [collapsed, setCollapsed])

  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const book of books) map.set(book.sourceId, (map.get(book.sourceId) ?? 0) + 1)
    return map
  }, [books])

  if (collapsed) {
    return (
      <aside className="flex w-sidebar-collapsed shrink-0 flex-col items-center gap-1 border-r border-separator bg-paper-50 py-2">
        <IconButton icon="chevron-right" label={t('shell.expand')} size="sm" onClick={() => setCollapsed(false)} />
        <div className="mt-2 flex flex-1 flex-col items-center gap-1 overflow-y-auto lp-hide-scrollbar">
          {categories.map((category) => (
            <Tooltip key={category.key} content={category.label} side="bottom">
              <IconButton
                icon={category.icon}
                label={category.label}
                size="sm"
                active={activeCategory === category.key && !onlyFavorites}
                onClick={() => chooseCategory(category.key)}
              />
            </Tooltip>
          ))}
          <span className="my-1 h-px w-6 bg-separator" />
          {sources.slice(0, 6).map((source) => (
            <Tooltip key={source.id} content={source.label} side="bottom">
              <IconButton
                icon={source.kind === 'smb' ? 'network' : source.kind === 'webdav' ? 'cloud' : 'server'}
                label={source.label}
                size="sm"
                active={source.id === currentSourceId}
                onClick={() => selectSource(source.id)}
              />
            </Tooltip>
          ))}
        </div>
        <IconButton
          icon="settings"
          label={t('shell.settings')}
          size="sm"
          onClick={() => pushRoute({ name: 'settings', section: 'reading' })}
        />
      </aside>
    )
  }

  return (
    <aside className="flex w-sidebar shrink-0 flex-col border-r border-separator bg-paper-50">
      <div className="flex h-toolbar-h items-center justify-between px-3">
        <span className="lp-type-caption text-ink-400">{t('shell.categories')}</span>
        <IconButton icon="chevron-left" label={t('shell.collapse')} size="sm" onClick={() => setCollapsed(true)} />
      </div>

      <div className="px-2.5">
        <SearchField
          ref={searchRef}
          value={query}
          onChange={changeQuery}
          label={t('shell.search-label')}
          clearLabel={t('shell.search-clear')}
          placeholder={t('shell.search-placeholder')}
          shortcut="Ctrl K"
        />
      </div>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-2.5 pb-4 lp-scroll">
        <section>
          <SectionTitle>{t('shell.continue')}</SectionTitle>
          {recent.length === 0 ? (
            <p className="px-2 py-1 text-footnote text-ink-400">{t('shell.continue-empty')}</p>
          ) : (
            <div className="mt-1 flex flex-col gap-0.5">
              {recent.map((book) => (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => void openBook(book)}
                  className="lp-pressable flex h-12 w-full items-center gap-2.5 rounded-control px-2 text-left transition-colors duration-hover hover:bg-fill"
                >
                  <span className="h-9 w-6 shrink-0 overflow-hidden rounded-card bg-paper-200">
                    {book.coverPath ? (
                      <img
                        src={coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)}
                        alt=""
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-callout text-ink-700">{book.title}</span>
                    <span className="block truncate text-caption text-ink-400">{book.author ?? ''}</span>
                  </span>
                  <ProgressRing value={(book.progress?.permille ?? 0) / 1000} label={book.title} size={20} strokeWidth={2} />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="mt-4">
          <SectionTitle>{t('shell.categories')}</SectionTitle>
          <div className="mt-1 flex flex-col gap-0.5">
            {categories.map((category) => (
              <Row
                key={category.key}
                icon={category.icon}
                label={category.label}
                active={activeCategory === category.key && !onlyFavorites}
                onClick={() => chooseCategory(category.key)}
              />
            ))}
            <Row
              icon="tag"
              label={t('shell.tags')}
              active={shelfView === 'tags' && activeTag === null}
              onClick={() => {
                setShelfView('tags')
                setActiveTag(null)
                goLibrary()
              }}
            />
            <Row
              icon="collection"
              label={t('shell.collections')}
              active={shelfView === 'collections'}
              onClick={() => {
                setShelfView('collections')
                setActiveTag(null)
                goLibrary()
              }}
            />
          </div>
        </section>

        {tags.length > 0 ? (
          <section className="mt-4">
            <SectionTitle>{t('shell.tags')}</SectionTitle>
            <div className="mt-1 flex flex-col gap-0.5">
              {tags.slice(0, 6).map((tag) => (
                <Row
                  key={tag.id}
                  icon="tag"
                  label={tag.name}
                  active={activeTag === `tag:${tag.id}`}
                  onClick={() => {
                    setShelfView('flat')
                    setActiveTag(`tag:${tag.id}`)
                    goLibrary()
                  }}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="mt-4">
          <div className="flex items-center justify-between px-2">
            <SectionTitle>{t('shell.sources')}</SectionTitle>
            <span className="text-caption text-ink-400">{sources.length}</span>
          </div>
          <div className="mt-1 flex flex-col gap-0.5">
            {sources.map((source) => (
              <Row
                key={source.id}
                icon={source.kind === 'smb' ? 'network' : source.kind === 'webdav' ? 'cloud' : 'folder'}
                label={source.label}
                meta={String(counts.get(source.id) ?? 0)}
                active={source.id === currentSourceId}
                onClick={() => {
                  selectSource(source.id)
                  goLibrary()
                }}
              />
            ))}
            <Row icon="plus" label={t('shell.add-folder')} onClick={() => void mountLocal()} />
            <Row icon="cloud" label={t('shell.add-remote')} onClick={() => setRemoteOpen(true)} />
            <Row icon="server" label={t('shell.catalogs')} onClick={() => setCatalogOpen(true)} />
          </div>
        </section>
      </div>

      <div className="border-t border-separator p-2">
        <Row icon="settings" label={t('shell.settings')} onClick={() => pushRoute({ name: 'settings', section: 'reading' })} />
      </div>

      {remoteOpen ? <RemoteMountDialog onClose={() => setRemoteOpen(false)} /> : null}
      {catalogOpen ? <CatalogDialog onClose={() => setCatalogOpen(false)} /> : null}
    </aside>
  )
}

function SectionTitle({ children }: { children: string }): JSX.Element {
  return <h2 className="px-2 pb-1 lp-type-caption text-ink-400">{children}</h2>
}

function Row({
  icon,
  label,
  meta,
  active = false,
  onClick
}: {
  icon: IconName
  label: string
  meta?: string
  active?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-control px-2 text-left text-callout transition-colors duration-hover',
        active ? 'bg-accent-soft text-accent-deep' : 'text-ink-700 hover:bg-fill'
      )}
    >
      <Icon name={icon} size={16} className={active ? 'text-accent' : 'text-ink-400'} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {meta ? <span className="lp-tnum text-caption text-ink-400">{meta}</span> : null}
    </button>
  )
}
