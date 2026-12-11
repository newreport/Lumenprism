import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { IconName } from '@/ui'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import type { LibraryScope, ShelfCategory } from '@/store/slices/scope'
import { Icon } from '@/ui'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'

// 标签必须是 getter：模块加载时求值会把当时的界面语言永久冻结，
// 用户之后在设置里切换语言，这条二级栏也不会变。
const CATEGORIES: ReadonlyArray<{ key: ShelfCategory; label: string }> = [
  { key: 'all', get label() { return t('shell.all-books') } },
  { key: 'novel', get label() { return t('shell.novels') } },
  { key: 'comic', get label() { return t('shell.comics') } },
  { key: 'favorites', get label() { return t('shell.favorites') } },
  { key: 'archived', get label() { return t('shelf.scope.archived') } }
]

/**
 * 书库二级栏（v2.2）：按书源分层的折叠树。
 *
 * 结构固定两层：书源 → 分类五档。没有跨书源浏览组，也没有标签 / 合集树：
 * 标签与合集只在筛选条里出现。点书源行 = 进入它的「全部书籍」并展开；
 * 点左侧箭头只折叠 / 展开，不改变当前范围。
 */
export function LibrarySub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const books = useAppStore((state) => state.books)
  const sources = useAppStore((state) => state.sources)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const sourceTreeOpen = useAppStore((state) => state.sourceTreeOpen)
  const setSourceTreeOpen = useAppStore((state) => state.setSourceTreeOpen)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const scanBySource = useAppStore((state) => state.scanBySource)
  const pausedSources = useAppStore((state) => state.pausedSources)

  const [remoteOpen, setRemoteOpen] = useState(false)
  const [sourceQuery, setSourceQuery] = useState('')

  const scope = route.name === 'library' ? route.scope : null
  const activeSourceId =
    scope?.kind === 'books' ? scope.sourceId : currentSourceId ?? sources[0]?.id ?? ''
  const activeCategory: ShelfCategory | null = scope?.kind === 'books' ? scope.category : null

  const stats = useMemo(() => {
    const map = new Map<
      string,
      { total: number; all: number; novel: number; comic: number; favorites: number; archived: number }
    >()
    for (const source of sources) {
      map.set(source.id, { total: 0, all: 0, novel: 0, comic: 0, favorites: 0, archived: 0 })
    }
    for (const book of books) {
      const entry = map.get(book.sourceId)
      if (entry === undefined) continue
      entry.total += 1
      if (book.archived === true) {
        entry.archived += 1
        continue
      }
      entry.all += 1
      if (book.kind === 'novel') entry.novel += 1
      else if (book.kind === 'comic') entry.comic += 1
      if (book.favorite === true) entry.favorites += 1
    }
    return map
  }, [books, sources])

  // 当前分类所在的书源必须展开：首次挂载 / 从整理页跳来 / 重启恢复都走这里。
  // 用户随后手动折叠不再触发（依赖只有 activeSourceId）。
  const lastActiveSource = useRef<string | null>(null)
  useEffect(() => {
    if (activeSourceId === '') return
    if (lastActiveSource.current !== activeSourceId) {
      lastActiveSource.current = activeSourceId
      setSourceTreeOpen(activeSourceId, true)
    }
  }, [activeSourceId, setSourceTreeOpen])

  const choose = (sourceId: string, category: ShelfCategory): void => {
    const next: LibraryScope = { kind: 'books', sourceId, category }
    setLibraryScope(next)
  }

  const filteredSources = useMemo(() => {
    const keyword = sourceQuery.trim().toLowerCase()
    return keyword === '' ? sources : sources.filter((source) => source.label.toLowerCase().includes(keyword))
  }, [sourceQuery, sources])

  return (
    <aside className="flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface">
      <div className="flex h-12 shrink-0 items-center justify-between border-b-2 border-ink-900 px-3">
        <span className="text-callout font-semibold text-ink-900">{t('shell.library')}</span>
        <span className="rounded-pill border-2 border-ink-900 bg-cream px-2 text-caption font-semibold text-ink-700">
          {books.length}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll" data-testid="library-source-tree" role="tree">
        <div className="mt-3 flex items-center justify-between px-2 pb-1">
          <h2 className="text-caption font-semibold tracking-caption text-ink-400">{t('filter.source')}</h2>
          <span className="lp-tnum text-caption font-semibold text-ink-400">{sources.length}</span>
        </div>

        {sources.length === 0 ? (
          <div
            data-testid="source-tree-empty"
            className="mx-1 rounded-source border-2 border-ink-900 bg-cream p-3 shadow-hard-sm"
          >
            <p className="text-callout font-semibold text-ink-900">{t('p1.sources.empty')}</p>
            <p className="mt-1 text-footnote leading-relaxed text-ink-500">{t('p1.sources.empty-body')}</p>
            <div className="mt-3 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void mountLocal()}
                className="flex h-8 items-center justify-center gap-1.5 rounded-pill border-2 border-ink-900 bg-accent px-3 text-caption font-semibold text-accent-contrast shadow-hard-sm"
              >
                <Icon name="folder" size={16} />
                {t('shell.add-folder')}
              </button>
              <button
                type="button"
                data-testid="sidebar-mount-remote"
                onClick={() => setRemoteOpen(true)}
                className="flex h-8 items-center justify-center gap-1.5 rounded-pill border-2 border-ink-900 bg-surface px-3 text-caption font-semibold text-ink-900"
              >
                <Icon name="cloud" size={16} />
                {t('shell.add-remote')}
              </button>
            </div>
          </div>
        ) : null}

        {sources.length > 8 ? (
          <label className="mx-1 mb-1 flex h-8 items-center gap-1.5 rounded-pill border-2 border-ink-900 bg-surface px-2">
            <Icon name="search" size={16} className="text-ink-400" />
            <input
              data-testid="source-tree-search"
              value={sourceQuery}
              onChange={(event) => setSourceQuery(event.target.value)}
              placeholder={t('shell.sub.source-search')}
              aria-label={t('shell.sub.source-search')}
              className="min-w-0 flex-1 bg-transparent text-caption text-ink-900 outline-none placeholder:text-ink-400"
            />
          </label>
        ) : null}

        {filteredSources.map((source, index) => {
          const count = stats.get(source.id) ?? {
            total: 0,
            all: 0,
            novel: 0,
            comic: 0,
            favorites: 0,
            archived: 0
          }
          const current = source.id === activeSourceId
          const open =
            sourceTreeOpen[source.id] ?? (source.id === activeSourceId || index === 0)
          const collapsedCurrent = current && !open
          const progress = scanBySource[source.id]
          const paused = pausedSources.includes(source.id)
          const failed = progress?.phase === 'failed'
          const scanning =
            progress !== undefined && progress.phase !== 'done' && progress.phase !== 'failed' && !paused
          const status = failed ? 'failed' : scanning ? 'scanning' : 'online'
          return (
            <div key={source.id} data-testid="source-tree-node">
              <div
                role="treeitem"
                tabIndex={0}
                data-sub-source={source.id}
                data-testid="source-tree-row"
                data-active={collapsedCurrent ? 'true' : undefined}
                aria-expanded={open}
                aria-current={collapsedCurrent ? 'page' : undefined}
                aria-label={`${source.label} · ${count.total}`}
                onClick={() => choose(source.id, 'all')}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    choose(source.id, 'all')
                  }
                }}
                className={cn(
                  'flex h-12 cursor-pointer items-center gap-2 rounded-source border-2 px-1.5 text-left transition-colors duration-hover',
                  collapsedCurrent
                    ? 'border-ink-900 bg-accent text-accent-contrast shadow-hard-sm'
                    : current
                      ? 'border-ink-900 bg-surface shadow-hard-sm'
                      : 'border-transparent text-ink-900 hover:bg-cream'
                )}
              >
                <button
                  type="button"
                  data-testid="source-tree-toggle"
                  aria-label={open ? t('shell.sub.collapse-source') : t('shell.sub.expand-source')}
                  aria-expanded={open}
                  onClick={(event) => {
                    event.stopPropagation()
                    setSourceTreeOpen(source.id, !open)
                  }}
                  className={cn(
                    'grid h-6 w-6 shrink-0 place-items-center rounded-sourceArrow transition-transform duration-[160ms]',
                    collapsedCurrent ? 'text-accent-contrast' : 'text-ink-500 hover:text-ink-900',
                    open ? 'rotate-0' : '-rotate-90'
                  )}
                >
                  <Icon name="chevron-down" size={16} />
                </button>

                <span
                  className={cn(
                    'relative grid h-[30px] w-[30px] shrink-0 place-items-center rounded-sourceIcon border-2 border-ink-900 shadow-hard-sm',
                    sourceTint(source.kind)
                  )}
                >
                  <Icon name={sourceIcon(source.kind)} size={16} />
                  <span
                    data-status={status}
                    className={cn(
                      'absolute -bottom-1.5 -right-1.5 h-[11px] w-[11px] rounded-full border-2 border-ink-900',
                      status === 'failed' ? 'bg-c1' : status === 'scanning' ? 'bg-c2' : 'bg-c3'
                    )}
                  />
                </span>

                <span className="min-w-0 flex-1 truncate font-semibold">{source.label}</span>
                <span
                  className={cn(
                    'lp-tnum shrink-0 text-caption font-semibold',
                    collapsedCurrent ? 'text-accent-contrast' : 'text-ink-400'
                  )}
                >
                  {count.total}
                </span>
              </div>

              {open ? (
                <div
                  role="group"
                  data-testid="source-tree-group"
                  className="mb-2.5 ml-[34px] mt-1 rounded-source border-2 border-ink-900 bg-cream p-[5px] shadow-hard-sm"
                >
                  {CATEGORIES.map((category) => {
                    const selected = current && activeCategory === category.key
                    return (
                      <button
                        key={category.key}
                        type="button"
                        data-sub-item={`${source.id}:${category.key}`}
                        data-active={selected ? 'true' : undefined}
                        aria-current={selected ? 'page' : undefined}
                        onClick={() => choose(source.id, category.key)}
                        className={cn(
                          'flex h-8 w-full items-center gap-2 rounded-control border-2 px-2.5 text-left text-callout font-semibold transition-colors duration-hover',
                          selected
                            ? 'border-ink-900 bg-accent text-accent-contrast shadow-hard-sm'
                            : 'border-transparent text-ink-700 hover:border-ink-900 hover:bg-surface'
                        )}
                      >
                        <span
                          className={cn(
                            'h-1.5 w-1.5 shrink-0 rounded-full',
                            selected ? 'bg-accent-contrast' : 'bg-current opacity-40'
                          )}
                        />
                        <span className="min-w-0 flex-1 truncate">{category.label}</span>
                        <span className="lp-tnum text-caption font-semibold opacity-70">
                          {count[category.key]}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>
          )
        })}

        <Group title={t('shell.sub.more')}>
          <Row
            itemKey="sources"
            icon="settings"
            label={t('p1.sources.manage')}
            active={scope?.kind === 'sources'}
            onClick={() => setLibraryScope({ kind: 'sources' })}
          />
          <Row
            itemKey="netcat"
            icon="server"
            label={t('catalog.title')}
            active={scope?.kind === 'network'}
            onClick={() => setLibraryScope({ kind: 'network' })}
          />
          <Row
            itemKey="health"
            icon="warning"
            label={t('shell.menu.health')}
            active={scope?.kind === 'health'}
            onClick={() => setLibraryScope({ kind: 'health' })}
          />
        </Group>
      </div>

      {remoteOpen ? <RemoteMountDialog onClose={() => setRemoteOpen(false)} /> : null}
    </aside>
  )
}

function sourceIcon(kind: string): IconName {
  if (kind === 'smb') return 'network'
  if (kind === 'webdav') return 'cloud'
  if (kind === 'ftp') return 'server'
  return 'folder'
}

function sourceTint(kind: string): string {
  if (kind === 'smb') return 'bg-c3'
  if (kind === 'webdav') return 'bg-c5'
  if (kind === 'ftp') return 'bg-c2'
  return 'bg-c4'
}

function Group({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="mt-3 first:mt-2">
      <h2 className="flex items-center justify-between px-2 pb-1 text-caption font-semibold tracking-caption text-ink-400">
        {title}
      </h2>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  )
}

function Row({
  icon,
  label,
  itemKey,
  active = false,
  onClick
}: {
  icon: IconName
  label: string
  itemKey: string
  active?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      data-sub-item={itemKey}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-9 w-full items-center gap-2 rounded-sub border-2 px-2 text-left text-callout transition-[background-color,border-color] duration-hover',
        active
          ? 'border-ink-900 bg-accent font-semibold text-accent-contrast shadow-hard-sm'
          : 'border-transparent text-ink-700 hover:border-ink-900 hover:bg-cream'
      )}
    >
      <Icon name={icon} size={16} className={active ? 'text-accent-contrast' : 'text-ink-400'} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  )
}

