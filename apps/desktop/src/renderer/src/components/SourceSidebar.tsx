import { useMemo, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { useNarrowViewport } from '@/lib/useViewport'
import type { SourceRecord } from '@reader/core'
import { BlurFade } from './magic/BlurFade'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudIcon,
  FolderIcon,
  GearIcon,
  NetworkIcon,
  PlusIcon,
  ServerIcon,
  TagIcon,
  CollectionIcon
} from './icons'
import { RemoteMountDialog } from './RemoteMountDialog'
import { CatalogDialog } from './CatalogDialog'
import { t } from '@/lib/i18n'

function SourceIcon({ kind }: { kind: SourceRecord['kind'] }): JSX.Element {
  if (kind === 'smb') return <NetworkIcon size={15} />
  if (kind === 'webdav') return <CloudIcon size={15} />
  if (kind === 'ftp') return <ServerIcon size={15} />
  return <FolderIcon size={15} />
}

export function SourceSidebar(): JSX.Element {
  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const selectSource = useAppStore((state) => state.selectSource)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const setView = useAppStore((state) => state.setView)
  const collapsed = useAppStore((state) => state.sidebarCollapsed)
  const setCollapsed = useAppStore((state) => state.setSidebarCollapsed)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const panel = useAppStore((state) => state.panel)
  const setPanel = useAppStore((state) => state.setPanel)
  const setShelfFormat = useAppStore((state) => state.setShelfFormat)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const activeTag = useAppStore((state) => state.activeTag)
  const shelfFormat = useAppStore((state) => state.shelfFormat)

  const [remoteOpen, setRemoteOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)

  /**
   * 窄屏（< 720px）时强制收成图标条。
   *
   * 用户明确要求「最小宽度缩到手机可以用的程度」：展开态侧栏 232px，
   * 420px 的窗口里主区域只剩 188px —— 工具栏挤成一列、搜索框文字被裁、
   * 底部还冒出横向滚动条。手机上这样是没法用的。
   *
   * 窄屏下用户手动展开侧栏也没意义（照样挤），所以这里直接锁死成图标态。
   * 回到宽屏时恢复用户自己的折叠偏好。
   */
  const narrow = useNarrowViewport()
  const isCollapsed = narrow || collapsed

  /** 每个源的书数：一次遍历算完，不在渲染里 filter */
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const book of books) {
      map.set(book.sourceId, (map.get(book.sourceId) ?? 0) + 1)
    }
    return map
  }, [books])

  if (isCollapsed) {
    // 折叠态：只留图标条。用 title 而不是 tooltip（Electron 里 tooltip 需要额外实现）
    return (
      <aside className="lp-frosted flex w-[60px] shrink-0 flex-col items-center border-r border-ink-900/[0.06] py-3">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          disabled={narrow}
          title={narrow ? t('sidebar.too-narrow') : t('sidebar.expand')}
          aria-label={t('sidebar.expand')}
          className="lp-pressable flex h-9 w-9 items-center justify-center rounded-xl text-ink-500 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRightIcon size={15} />
        </button>

        <div className="mt-4 flex flex-1 flex-col items-center gap-1.5 overflow-y-auto">
          {sources.map((source) => {
            const active = source.id === currentSourceId
            return (
              <button
                key={source.id}
                type="button"
                onClick={() => selectSource(source.id)}
                title={source.label}
                aria-label={source.label}
                className={cn(
                  'lp-pressable flex h-9 w-9 items-center justify-center rounded-xl transition-colors',
                  active ? 'bg-accent text-accent-contrast' : 'text-ink-500 hover:bg-ink-900/[0.04] hover:text-ink-700'
                )}
              >
                <SourceIcon kind={source.kind} />
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => void mountLocal()}
            title={t('sidebar.mount-folder')}
            aria-label={t('sidebar.mount-folder')}
            className="lp-pressable flex h-9 w-9 items-center justify-center rounded-xl border border-dashed border-ink-200 text-ink-400 transition-colors hover:border-accent/50 hover:text-accent"
          >
            <PlusIcon size={13} />
          </button>
          <button
            type="button"
            onClick={() => setCatalogOpen(true)}
            title={t('catalog.title')}
            aria-label={t('catalog.title')}
            data-testid="catalog-open"
            className="lp-pressable flex h-9 w-9 items-center justify-center rounded-xl text-ink-500 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
          >
            <ServerIcon size={15} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setView('settings')}
          title={t('common.settings')}
          aria-label={t('common.settings')}
          data-testid="settings-open"
          className="lp-pressable flex h-9 w-9 items-center justify-center rounded-xl text-ink-500 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
        >
          <GearIcon size={15} />
        </button>
      </aside>
    )
  }

  return (
    <aside className="lp-frosted flex w-[232px] shrink-0 flex-col border-r border-ink-900/[0.06]">
      <div className="flex items-center justify-between px-4 pb-1 pt-5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-400">
          {t('sidebar.library')}</span>
        <div className="flex items-center gap-1">
          <span className="rounded-full bg-ink-900/[0.05] px-1.5 py-[1px] text-[10px] font-medium tabular-nums text-ink-500">
            {sources.length}
          </span>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title={t('sidebar.collapse')}
            aria-label={t('sidebar.collapse')}
            className="lp-pressable flex h-6 w-6 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
          >
            <ChevronLeftIcon size={13} />
          </button>
        </div>
      </div>

      <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto px-2.5">
        <div className="flex flex-col gap-0.5">
          {sources.map((source, index) => {
            const active = source.id === currentSourceId
            const count = counts.get(source.id) ?? 0
            return (
              <BlurFade key={source.id} delay={index * 0.04} y={6}>
                <button
                  type="button"
                  onClick={() => selectSource(source.id)}
                  title={source.uri}
                  className={cn(
                    'lp-pressable group flex w-full items-center gap-2.5 rounded-lg px-2 py-[7px] text-left transition-colors duration-200',
                    active
                      ? 'bg-accent-soft text-accent-deep'
                      : 'text-ink-700 hover:bg-ink-900/[0.035]'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors',
                      active ? 'bg-accent text-accent-contrast' : 'bg-ink-900/[0.05] text-ink-500 group-hover:bg-ink-900/[0.08]'
                    )}
                  >
                    <SourceIcon kind={source.kind} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium leading-tight">
                      {source.label}
                    </span>
                    <span
                      className={cn(
                        'block truncate text-[11px] leading-tight',
                        active ? 'text-accent/70' : 'text-ink-400'
                      )}
                    >
                      {count > 0 ? t('common.books', { count: count }) : t('sidebar.empty-folder')}
                    </span>
                  </span>
                </button>
              </BlurFade>
            )
          })}
        </div>

        <div className="mt-2.5 flex gap-1.5">
          <button
            type="button"
            onClick={() => void mountLocal()}
            className="lp-pressable flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-dashed border-ink-200 bg-surface/50 py-1.5 text-[12px] font-medium text-ink-500 transition-colors hover:border-accent/50 hover:text-accent"
          >
            <PlusIcon size={12} />
            {t('sidebar.local-folder')}</button>
          <button
            type="button"
            onClick={() => setRemoteOpen(true)}
            title={t('sidebar.mount-remote')}
            aria-label={t('sidebar.mount-remote')}
            className="lp-pressable flex items-center justify-center rounded-lg border border-dashed border-ink-200 bg-surface/50 px-2.5 py-1.5 text-[12px] font-medium text-ink-500 transition-colors hover:border-accent/50 hover:text-accent"
          >
            <NetworkIcon size={12} />
          </button>
          <button
            type="button"
            onClick={() => setCatalogOpen(true)}
            title={t('catalog.title')}
            aria-label={t('catalog.title')}
            data-testid="catalog-open"
            className="lp-pressable flex items-center justify-center rounded-lg border border-dashed border-ink-200 bg-surface/50 px-2 py-1.5 text-ink-500 transition-colors hover:border-accent/50 hover:text-accent"
          >
            <ServerIcon size={12} />
          </button>
        </div>

        {/* ── 标签与合集 ─────────────────────────────────────────────
            以前这里只有两个光秃秃的全宽按钮，点下去整个侧栏被管理面板顶掉，
            用户看不到自己有哪些标签、哪些合集，也不知道点按钮会发生什么。
            现在改成「分区标题 + 前几个可点的标签 / 合集 + 管理入口」：
            常用项一步直达，管理仍然走原来的面板。 */}
        <div className="mt-5">
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-ink-300">
              {t('sidebar.organize')}
            </span>
            <button
              type="button"
              onClick={() => setPanel(panel === 'tags' ? 'none' : 'tags')}
              title={t('sidebar.open-tags')}
              aria-pressed={panel === 'tags'}
              className="rounded px-1.5 py-0.5 text-[10.5px] text-ink-400 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
            >
              {t('sidebar.manage')}
            </button>
          </div>

          <div className="space-y-1">
            <div className="rounded-lg border border-transparent px-1.5 py-1">
              <button
                type="button"
                onClick={() => setPanel(panel === 'tags' ? 'none' : 'tags')}
                title={t('sidebar.open-tags')}
                aria-pressed={panel === 'tags'}
                className={cn(
                  'lp-pressable flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors',
                  panel === 'tags'
                    ? 'bg-accent-soft text-accent-deep'
                    : 'text-ink-600 hover:bg-ink-900/[0.035] hover:text-ink-900'
                )}
              >
                <TagIcon size={13} />
                <span className="flex-1 text-[12px] font-medium">{t('common.tag')}</span>
                <span className="text-[10.5px] tabular-nums text-ink-400">{tags.length}</span>
              </button>
              {tags.length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1 px-0.5 pb-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShelfFormat('flat')
                      setActiveTag(null)
                    }}
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10.5px] transition-colors',
                      activeTag === null && shelfFormat === 'flat'
                        ? 'bg-ink-900 text-paper-100'
                        : 'bg-ink-900/[0.04] text-ink-500 hover:bg-ink-900/[0.08]'
                    )}
                  >
                    {t('common.all')}
                  </button>
                  {tags.slice(0, 4).map((tag) => (
                    <button
                      key={tag.id}
                      type="button"
                      title={tag.name}
                      onClick={() => {
                        setShelfFormat('flat')
                        setActiveTag(tag.id)
                        setPanel('none')
                      }}
                      className={cn(
                        'max-w-[92px] truncate rounded-full px-2 py-0.5 text-[10.5px] transition-colors',
                        activeTag === tag.id
                          ? 'bg-accent-soft text-accent-deep'
                          : 'bg-ink-900/[0.04] text-ink-500 hover:bg-ink-900/[0.08]'
                      )}
                    >
                      #{tag.name}
                    </button>
                  ))}
                  {tags.length > 4 ? (
                    <button
                      type="button"
                      onClick={() => setPanel('tags')}
                      className="rounded-full px-1.5 py-0.5 text-[10.5px] text-ink-400 hover:bg-ink-900/[0.04] hover:text-ink-700"
                    >
                      +{tags.length - 4}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="rounded-lg border border-transparent px-1.5 py-1">
              <button
                type="button"
                onClick={() => setPanel(panel === 'collections' ? 'none' : 'collections')}
                title={t('sidebar.open-collections')}
                aria-pressed={panel === 'collections'}
                className={cn(
                  'lp-pressable flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors',
                  panel === 'collections'
                    ? 'bg-accent-soft text-accent-deep'
                    : 'text-ink-600 hover:bg-ink-900/[0.035] hover:text-ink-900'
                )}
              >
                <CollectionIcon size={13} />
                <span className="flex-1 text-[12px] font-medium">{t('common.collection')}</span>
                <span className="text-[10.5px] tabular-nums text-ink-400">{collections.length}</span>
              </button>
              {collections.length > 0 ? (
                <div className="mt-1 space-y-0.5 px-0.5 pb-0.5">
                  {collections.slice(0, 3).map((collection) => (
                    <button
                      key={collection.id}
                      type="button"
                      title={collection.name}
                      onClick={() => {
                        setShelfFormat('folder')
                        setPanel('none')
                        /*
                         * 合集视图是按合集分组的。只切视图的话用户还要自己在
                         * 长列表里找刚才点的那个合集；这里等分组挂载后把目标组
                         * 滚到顶部，点哪个合集就落到哪个合集。
                         */
                        window.setTimeout(() => {
                          document
                            .querySelector(`[data-section="${CSS.escape(collection.id)}"]`)
                            ?.scrollIntoView({ block: 'start' })
                        }, 80)
                      }}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11px] transition-colors',
                        shelfFormat === 'folder'
                          ? 'text-accent-deep hover:bg-accent-soft/60'
                          : 'text-ink-500 hover:bg-ink-900/[0.035] hover:text-ink-700'
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{collection.name}</span>
                      <span className="shrink-0 text-[10px] tabular-nums text-ink-400">
                        {collection.bookIds.length}
                      </span>
                    </button>
                  ))}
                  {collections.length > 3 ? (
                    <button
                      type="button"
                      onClick={() => setPanel('collections')}
                      className="w-full rounded-md px-1.5 py-0.5 text-left text-[10.5px] text-ink-400 hover:bg-ink-900/[0.04] hover:text-ink-700"
                    >
                      +{collections.length - 3}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <p className="mt-5 px-2 text-[11px] leading-relaxed text-ink-400">
          {t('sidebar.note-delete-prefix')}<br />
          {t('sidebar.note-delete-suffix')}</p>
      </div>

      <div className="px-2.5 pb-3 pt-2">
        <button
          type="button"
          onClick={() => setView('settings')}
          data-testid="settings-open"
          className="lp-pressable flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-[13px] font-medium text-ink-500 transition-colors hover:bg-ink-900/[0.035] hover:text-ink-900"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ink-900/[0.05]">
            <GearIcon size={14} />
          </span>
          {t('common.settings')}<ChevronRightIcon size={12} className="ml-auto text-ink-300" />
        </button>
      </div>

      {remoteOpen ? <RemoteMountDialog onClose={() => setRemoteOpen(false)} /> : null}
      {catalogOpen ? <CatalogDialog onClose={() => setCatalogOpen(false)} /> : null}
    </aside>
  )
}
