import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { TagNode } from '@reader/core'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import type { LibraryScope } from '@/store/slices/scope'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { CatalogDialog } from '@/components/CatalogDialog'

/** 书库二级栏：浏览 / 整理 / 来源 / 维护，四组各只出现一次。 */
export function LibrarySub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const books = useAppStore((state) => state.books)
  const sources = useAppStore((state) => state.sources)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)
  const shelfView = useAppStore((state) => state.shelfView)
  const setShelfView = useAppStore((state) => state.setShelfView)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const setPanel = useAppStore((state) => state.setPanel)

  const [remoteOpen, setRemoteOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)

  const scope = route.name === 'library' ? route.scope : null
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const book of books) map.set(book.sourceId, (map.get(book.sourceId) ?? 0) + 1)
    return map
  }, [books])

  const choose = (next: LibraryScope): void => setLibraryScope(next)

  const selectedTag = scope?.kind === 'tag' ? scope.id : null
  const selectedCollection = scope?.kind === 'collection' ? scope.id : null
  const selectedSource = scope?.kind === 'source' ? scope.id : null

  return (
    <aside className="flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface">
      <div className="flex h-12 shrink-0 items-center justify-between border-b-2 border-ink-900 px-3">
        <span className="text-callout font-extrabold text-ink-900">{t('shell.library')}</span>
        <span className="rounded-pill border-2 border-ink-900 bg-cream px-2 text-caption font-bold text-ink-700">
          {books.length}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll">
        <Group title={t('shell.sub.browse')}>
          <Row
            icon="grid"
            label={t('shelf.view.flat')}
            mode={t('shelf.format.grid')}
            active={shelfView === 'flat'}
            onClick={() => {
              choose({ kind: 'all' })
              setShelfView('flat')
            }}
          />
          <Row
            icon="folder"
            label={t('shell.sub.directory')}
            mode={t('shell.sub.directory')}
            active={shelfView === 'directory'}
            onClick={() => {
              choose({ kind: 'all' })
              setShelfView('directory')
            }}
          />
          <Row icon="book" label={t('shell.all-books')} active={scope?.kind === 'all'} onClick={() => choose({ kind: 'all' })} />
          <Row icon="grid" label={t('shell.comics')} active={scope?.kind === 'comic'} onClick={() => choose({ kind: 'comic' })} />
          <Row icon="list" label={t('shell.novels')} active={scope?.kind === 'novel'} onClick={() => choose({ kind: 'novel' })} />
          <Row
            icon="heart"
            label={t('shell.favorites')}
            active={scope?.kind === 'favorites'}
            onClick={() => choose({ kind: 'favorites' })}
          />
          <Row
            icon="folder"
            label={t('shelf.scope.archived')}
            active={scope?.kind === 'archived'}
            onClick={() => choose({ kind: 'archived' })}
          />
        </Group>

        <Group title={t('shell.sub.organize')}>
          <Row
            icon="tag"
            label={t('shelf.view.tags')}
            mode={t('shelf.view.tags')}
            active={shelfView === 'tags'}
            onClick={() => setShelfView('tags')}
          />
          <Row
            icon="tag"
            label={t('tags.manage')}
            testid="open-tag-panel"
            onClick={() => setPanel('tags')}
          />
          <Row
            icon="collection"
            label={t('shelf.view.collections')}
            mode={t('shell.collections')}
            active={shelfView === 'collections'}
            onClick={() => setShelfView('collections')}
          />
          <div className="flex flex-col gap-0.5">
            <Tree nodes={tags.filter((node) => !node.parentId)} all={tags} depth={0} selected={selectedTag} onPick={(id) => choose({ kind: 'tag', id })} />
            {tags.length === 0 ? <Hint>{t('shell.tags-empty')}</Hint> : null}
          </div>
          <div className="mt-2 border-t-2 border-dashed border-dash pt-2">
            {collections.length === 0 ? <Hint>{t('shell.collections-empty')}</Hint> : null}
            {collections.slice(0, 12).map((collection) => (
              <Row
                key={collection.id}
                icon="collection"
                label={collection.name}
                meta={String(collection.bookIds.length)}
                active={selectedCollection === collection.id}
                onClick={() => choose({ kind: 'collection', id: collection.id })}
              />
            ))}
          </div>
        </Group>

        <Group title={t('shell.sub.sources')} aside={String(sources.length)}>
          {sources.map((source) => (
            <Row
              key={source.id}
              icon={source.kind === 'smb' ? 'network' : source.kind === 'webdav' ? 'cloud' : 'folder'}
              label={source.label}
              meta={String(counts.get(source.id) ?? 0)}
              active={selectedSource === source.id}
              onClick={() => choose({ kind: 'source', id: source.id })}
            />
          ))}
          <Row icon="plus" label={t('shell.add-folder')} muted onClick={() => void mountLocal()} />
          <Row
            icon="cloud"
            label={t('shell.add-remote')}
            muted
            mode={t('sidebar.mount-remote')}
            testid="sidebar-mount-remote"
            onClick={() => setRemoteOpen(true)}
          />
          <Row icon="server" label={t('shell.catalogs')} muted onClick={() => setCatalogOpen(true)} />
        </Group>

        <Group title={t('shell.sub.maintain')}>
          <Row icon="warning" label={t('shell.menu.health')} active={scope?.kind === 'health'} onClick={() => choose({ kind: 'health' })} />
        </Group>
      </div>

      {remoteOpen ? <RemoteMountDialog onClose={() => setRemoteOpen(false)} /> : null}
      {catalogOpen ? <CatalogDialog onClose={() => setCatalogOpen(false)} /> : null}
    </aside>
  )
}

function Group({
  title,
  aside,
  children
}: {
  title: string
  aside?: string
  children: ReactNode
}): JSX.Element {
  return (
    <section className="mt-3 first:mt-2">
      <h2 className="flex items-center justify-between px-2 pb-1 text-caption font-extrabold tracking-caption text-ink-400">
        <span>{title}</span>
        {aside ? <span className="lp-tnum">{aside}</span> : null}
      </h2>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  )
}

function Hint({ children }: { children: ReactNode }): JSX.Element {
  return <p className="px-2 py-1.5 text-footnote text-ink-400">{children}</p>
}

function Tree({
  nodes,
  all,
  depth,
  selected,
  onPick
}: {
  nodes: TagNode[]
  all: TagNode[]
  depth: number
  selected: string | null
  onPick: (id: string) => void
}): JSX.Element {
  return (
    <>
      {nodes.map((node) => (
        <div key={node.id}>
          <button
            type="button"
            onClick={() => onPick(node.id)}
            style={{ paddingLeft: 8 + depth * 14 }}
            className={cn(
              'flex h-8 w-full items-center gap-1.5 rounded-sub pr-2 text-left text-callout transition-colors duration-hover',
              selected === node.id ? 'bg-c5 font-bold text-ink-900' : 'text-ink-700 hover:bg-cream'
            )}
          >
            <Icon name="tag" size={16} className="shrink-0 text-ink-400" />
            <span className="min-w-0 flex-1 truncate">{node.name}</span>
          </button>
          {all.some((child) => child.parentId === node.id) && depth < 1 ? (
            <Tree
              nodes={all.filter((child) => child.parentId === node.id)}
              all={all}
              depth={depth + 1} selected={selected} onPick={onPick} />
          ) : null}
        </div>
      ))}
    </>
  )
}

function Row({
  icon,
  label,
  meta,
  active = false,
  muted = false,
  mode,
  testid,
  onClick
}: {
  icon: IconName
  label: string
  meta?: string
  active?: boolean
  muted?: boolean
  mode?: string
  testid?: string
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      data-sub-item={label}
      data-testid={testid}
      data-scope-mode={mode}
      aria-label={mode}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-9 w-full items-center gap-2 rounded-sub border-2 px-2 text-left text-callout transition-[background-color,border-color] duration-hover',
        active
          ? 'border-ink-900 bg-c2 font-bold text-ink-900'
          : 'border-transparent text-ink-700 hover:border-ink-900 hover:bg-cream',
        muted && !active && 'text-ink-500'
      )}
    >
      <Icon name={icon} size={16} className={active ? 'text-ink-900' : 'text-ink-400'} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {meta ? <span className="lp-tnum text-caption text-ink-400">{meta}</span> : null}
    </button>
  )
}




