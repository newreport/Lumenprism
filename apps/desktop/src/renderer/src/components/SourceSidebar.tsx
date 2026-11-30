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

  const [remoteOpen, setRemoteOpen] = useState(false)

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
        </div>

        <button
          type="button"
          onClick={() => setView('settings')}
          title={t('common.settings')}
          aria-label={t('common.settings')}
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
        </div>

        {/* ── 标签与合集：管理面板入口 ─────────────────────────────── */}
        {/*
          高亮只看 panel，不看 shelfView。

          这两个按钮是「打开标签面板 / 打开合集面板」的开关，高亮就该回答
          「面板开着没有」。以前把 shelfView 也混进来当高亮条件，于是
          「标签视图 + 打开合集面板」时两个入口同时高亮 —— 面板状态与
          视图状态互相串，用户看着就像两个面板在抢同一个状态。
          视图模式的高亮由工具栏的分段控件负责，两件事各管各的。
        */}
        <div className="mt-5 space-y-3">
          <button
            type="button"
            onClick={() => setPanel(panel === 'tags' ? 'none' : 'tags')}
            title={t('sidebar.open-tags')}
            aria-pressed={panel === 'tags'}
            className={cn(
              'lp-pressable flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
              panel === 'tags'
                ? 'bg-accent-soft text-accent-deep'
                : 'text-ink-500 hover:bg-ink-900/[0.035] hover:text-ink-700'
            )}
          >
            <TagIcon size={14} />
            <span className="flex-1 text-[12px] font-medium">{t('common.tag')}</span>
            <span className="text-[10.5px] tabular-nums text-ink-400">{tags.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setPanel(panel === 'collections' ? 'none' : 'collections')}
            title={t('sidebar.open-collections')}
            aria-pressed={panel === 'collections'}
            className={cn(
              'lp-pressable flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
              panel === 'collections'
                ? 'bg-accent-soft text-accent-deep'
                : 'text-ink-500 hover:bg-ink-900/[0.035] hover:text-ink-700'
            )}
          >
            <CollectionIcon size={14} />
            <span className="flex-1 text-[12px] font-medium">{t('common.collection')}</span>
            <span className="text-[10.5px] tabular-nums text-ink-400">{collections.length}</span>
          </button>
        </div>

        <p className="mt-5 px-2 text-[11px] leading-relaxed text-ink-400">
          {t('sidebar.note-delete-prefix')}<br />
          {t('sidebar.note-delete-suffix')}</p>
      </div>

      <div className="px-2.5 pb-3 pt-2">
        <button
          type="button"
          onClick={() => setView('settings')}
          className="lp-pressable flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-[13px] font-medium text-ink-500 transition-colors hover:bg-ink-900/[0.035] hover:text-ink-900"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ink-900/[0.05]">
            <GearIcon size={14} />
          </span>
          {t('common.settings')}<ChevronRightIcon size={12} className="ml-auto text-ink-300" />
        </button>
      </div>

      {remoteOpen ? <RemoteMountDialog onClose={() => setRemoteOpen(false)} /> : null}
    </aside>
  )
}
