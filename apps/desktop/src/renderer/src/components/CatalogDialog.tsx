import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { pickOpdsFormat, type OpdsEntry, type OpdsFeed } from '@reader/core'
import type {
  CatalogRecord,
  DownloadJob,
  DownloadProgress,
  RemoteBookCachedItem,
  RemoteBookProgress
} from '../../../shared/ipc'
import type { PluginCatalogSource } from '../../../shared/pluginApi'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import {
  BookIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderIcon,
  ImportIcon,
  InfoIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ServerIcon,
  TrashIcon,
  XIcon
} from './icons'

interface CatalogDialogProps {
  onClose(): void
  /** page = 书库 → 来源 → 网络书库的独立页面；dialog = 旧弹窗 */
  variant?: 'dialog' | 'page'
}

type Tab = 'browse' | 'downloads' | 'cached'
type CatalogKind = CatalogRecord['kind']

interface TrailItem {
  title: string
  url: string
}

const FIELD_CLASS =
  'mt-1 h-9 w-full rounded-control border-2 border-ink-900 bg-surface px-3 text-callout text-ink-900 outline-none transition-[border-color,box-shadow] placeholder:text-ink-300 focus:border-accent focus:ring-4 focus:ring-accent/10'

const LABEL_CLASS = 'text-footnote font-medium text-ink-500'

/**
 * 内置兜底只有通用 OPDS：订阅源（Komga/Kavita/LANraragi/Suwayomi）由 catalog 插件声明。
 * 插件全部禁用时仍能添加任意 OPDS 地址；协议适配器本身不是内容源。
 */
const FALLBACK_SOURCE: CatalogSourceOption = {
  kind: 'opds',
  // getter：模块级求值会把标题冻结成加载时的语言（同 P0-4）。
  get title() {
    return t('catalog.kind.opds')
  },
  auth: 'basic',
  supportsSearch: true
}

interface CatalogSourceOption {
  kind: CatalogKind
  title: string
  description?: string
  urlHint?: string
  defaultPath?: string
  auth: string
  supportsSearch: boolean
}

function pluginSourceOption(source: PluginCatalogSource): CatalogSourceOption {
  const text = source.title
  const title =
    text['zh-Hans'] ?? text['en'] ?? Object.values(text).find((value) => typeof value === 'string' && value.length > 0) ?? source.kind
  const description = source.description
  return {
    kind: source.kind,
    title,
    ...(description === undefined
      ? {}
      : {
          description:
            description['zh-Hans'] ??
            description['en'] ??
            Object.values(description).find((value) => typeof value === 'string' && value.length > 0)
        }),
    ...(source.urlHint === undefined ? {} : { urlHint: source.urlHint }),
    ...(source.defaultPath === undefined ? {} : { defaultPath: source.defaultPath }),
    auth: source.auth,
    supportsSearch: source.supportsSearch === true
  }
}

/** 在线阅读只收阅读器能直接解析的格式；其余仍可下载入书库。 */
const READABLE_EXTENSIONS = new Set(['cbz', 'zip', 'pdf', 'epub', 'mobi', 'azw3', 'txt'])

const coverCache = new Map<string, string | null>()

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return t('catalog.progress.unknown')
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`
  if (value >= 1024) return `${Math.ceil(value / 1024)} KB`
  return `${value} B`
}

function statusLabel(status: DownloadJob['status']): string {
  return t(`catalog.status.${status}`)
}

function statusTone(status: DownloadJob['status']): string {
  if (status === 'done') return 'bg-green-soft text-green-deep'
  if (status === 'failed') return 'bg-rose-soft text-rose-deep'
  if (status === 'paused' || status === 'cancelled') return 'bg-cream text-ink-500'
  if (status === 'downloading') return 'bg-accent-soft text-accent-deep'
  return 'bg-amber-soft text-amber-deep'
}

function acquisitionOf(entry: OpdsEntry): { href: string; extension: string; size: number } | null {
  const format = entry.formats[0]
  if (format !== undefined) {
    return { href: format.href, extension: extensionFrom(format.href, format.type, format.label), size: format.size ?? 0 }
  }
  const link = entry.links.find((item) => item.rel.startsWith('http://opds-spec.org/acquisition'))
  if (link === undefined) return null
  return { href: link.href, extension: extensionFrom(link.href, link.type, link.title), size: link.length ?? 0 }
}

function extensionFrom(href: string, type: string | null, label: string | null): string {
  const fromLabel = label?.trim().toLowerCase().replace(/^\./, '')
  if (fromLabel !== undefined && /^[a-z0-9]{2,8}$/.test(fromLabel)) return fromLabel
  const pathname = href.split(/[?#]/)[0] ?? ''
  const match = /\.([a-zA-Z0-9]{2,8})$/.exec(pathname)
  if (match !== null && match[1] !== undefined) return match[1].toLowerCase()
  const mime = type ?? ''
  if (mime.includes('epub')) return 'epub'
  if (mime.includes('pdf')) return 'pdf'
  if (mime.includes('comicbook') || mime.includes('zip')) return 'cbz'
  if (mime.includes('mobipocket')) return 'mobi'
  if (mime.includes('amazon')) return 'azw3'
  if (mime === 'text/plain') return 'txt'
  return 'epub'
}

function Cover({ catalogId, url }: { catalogId: string; url: string | null }): JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    if (url === null) {
      setSrc(null)
      return () => {
        alive = false
      }
    }
    const key = `${catalogId}|${url}`
    if (coverCache.has(key)) {
      setSrc(coverCache.get(key) ?? null)
      return () => {
        alive = false
      }
    }
    void window.reader.catalogs
      .image(catalogId, url)
      .then((value) => {
        coverCache.set(key, value)
        if (alive) setSrc(value)
      })
      .catch(() => {
        coverCache.set(key, null)
        if (alive) setSrc(null)
      })
    return () => {
      alive = false
    }
  }, [catalogId, url])

  if (src === null) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-cream text-ink-300">
        <FolderIcon size={22} />
      </div>
    )
  }
  return <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
}

export function CatalogDialog({ onClose, variant = 'dialog' }: CatalogDialogProps): JSX.Element {
  const isPage = variant === 'page'
  const sources = useAppStore((state) => state.sources)
  const refreshBooks = useAppStore((state) => state.refreshBooks)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [tab, setTab] = useState<Tab>('browse')
  const [catalogs, setCatalogs] = useState<CatalogRecord[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [feed, setFeed] = useState<OpdsFeed | null>(null)
  const [pageUrl, setPageUrl] = useState<string | null>(null)
  const [searchTemplate, setSearchTemplate] = useState<string | null>(null)
  const [trail, setTrail] = useState<TrailItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [kind, setKind] = useState<CatalogKind>('opds')
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [adding, setAdding] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [jobs, setJobs] = useState<DownloadJob[]>([])
  const [targetId, setTargetId] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [cached, setCached] = useState<RemoteBookCachedItem[]>([])
  const [preparingId, setPreparingId] = useState<string | null>(null)
  const [readProgress, setReadProgress] = useState<RemoteBookProgress | null>(null)
  const readSeq = useRef(0)
  const [pluginSources, setPluginSources] = useState<PluginCatalogSource[]>([])

  useEffect(() => {
    let alive = true
    void window.reader.plugins
      .catalogSources()
      .then((list) => {
        if (!alive) return
        setPluginSources(list)
        setKind((current) => {
          if (list.some((source) => source.kind === current)) return current
          const first = list[0]
          return first === undefined ? 'opds' : first.kind
        })
      })
      .catch(() => {
        // 插件子系统异常时退回通用 OPDS，不能把「添加书库」整块打死
        if (alive) setPluginSources([])
      })
    return () => {
      alive = false
    }
  }, [])

  const sourceOptions = useMemo<CatalogSourceOption[]>(
    () => (pluginSources.length > 0 ? pluginSources.map(pluginSourceOption) : [FALLBACK_SOURCE]),
    [pluginSources]
  )
  const selectedSource = sourceOptions.find((source) => source.kind === kind) ?? sourceOptions[0] ?? FALLBACK_SOURCE

  useEffect(() => {
    return () => {
      // 弹窗被关掉后，迟到的缓存结果不能再把用户拽进阅读器。
      readSeq.current += 1
    }
  }, [])

  const localSources = useMemo(() => sources.filter((source) => source.kind === 'local'), [sources])
  const selected = catalogs.find((catalog) => catalog.id === selectedId) ?? null
  const activeJobs = jobs.filter((job) => job.status === 'queued' || job.status === 'downloading').length

  const loadPage = useCallback(
    async (record: CatalogRecord, target?: string, nextTrail?: TrailItem[], replaceTrail = false) => {
      setLoading(true)
      setError(null)
      try {
        const page = await window.reader.catalogs.browse(record.id, target)
        setFeed(page.feed)
        setPageUrl(page.url)
        setSearchTemplate(page.searchTemplate)
        if (nextTrail !== undefined) setTrail(nextTrail)
        else if (replaceTrail) setTrail([])
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : String(loadError))
      } finally {
        setLoading(false)
      }
    },
    []
  )

  const refreshJobs = useCallback(async () => {
    try {
      setJobs(await window.reader.downloads.list())
    } catch {
      setJobs([])
    }
  }, [])

  const refreshCached = useCallback(async () => {
    try {
      setCached(await window.reader.catalogs.cached())
    } catch {
      setCached([])
    }
  }, [])

  useEffect(() => {
    let alive = true
    void window.reader.catalogs
      .list()
      .then((rows) => {
        if (!alive) return
        setCatalogs(rows)
        if (rows.length > 0) {
          const first = rows[0]
          if (first !== undefined) {
            setSelectedId(first.id)
            void loadPage(first, undefined, [], true)
          }
        }
      })
      .catch((loadError: unknown) => {
        if (alive) setError(loadError instanceof Error ? loadError.message : String(loadError))
      })
    void refreshJobs()
    void refreshCached()
    return () => {
      alive = false
    }
  }, [loadPage, refreshJobs, refreshCached])

  useEffect(() => {
    if (targetId.length === 0 && localSources.length > 0) setTargetId(localSources[0]?.id ?? '')
    if (targetId.length > 0 && !localSources.some((source) => source.id === targetId)) {
      setTargetId(localSources[0]?.id ?? '')
    }
  }, [localSources, targetId])

  useEffect(() => {
    return window.reader.catalogs.onReadProgress((progress) => setReadProgress(progress))
  }, [])

  useEffect(() => {
    const unsubscribe = window.reader.downloads.onProgress((progress: DownloadProgress) => {
      setJobs((previous) =>
        previous.map((job) =>
          job.id === progress.jobId
            ? {
                ...job,
                status: progress.status,
                receivedBytes: progress.receivedBytes,
                totalBytes: progress.totalBytes,
                error: progress.error,
                bookId: progress.bookId
              }
            : job
        )
      )
      if (progress.status === 'done') {
        void refreshJobs()
        if (progress.bookId !== null) void refreshBooks()
      }
    })
    return unsubscribe
  }, [refreshBooks, refreshJobs])

  useEffect(() => {
    if (isPage) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.body.style.overflow = overflow
      window.removeEventListener('keydown', onKeyDown, true)
      previous?.focus()
    }
  }, [isPage, onClose])

  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => setNotice(null), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])

  const chooseCatalog = (record: CatalogRecord): void => {
    setSelectedId(record.id)
    setFeed(null)
    setPageUrl(null)
    setSearchTemplate(null)
    setTrail([])
    setQuery('')
    setError(null)
    void loadPage(record, undefined, [], true)
  }

  const openNavigation = (entry: OpdsEntry): void => {
    if (selected === null || feed === null || pageUrl === null) return
    const href = entry.links.find((link) => link.rel === 'subsection')?.href ?? entry.links[0]?.href
    if (href === undefined) return
    const nextTrail = [...trail, { title: feed.title, url: pageUrl }]
    void loadPage(selected, href, nextTrail)
  }

  const jumpTrail = (index: number): void => {
    if (selected === null) return
    const target = trail[index]
    if (target === undefined) return
    void loadPage(selected, target.url, trail.slice(0, index))
  }

  const runSearch = (event?: FormEvent): void => {
    event?.preventDefault()
    if (selected === null || query.trim().length === 0) return
    setSearching(true)
    setError(null)
    const template = searchTemplate ?? ''
    void window.reader.catalogs
      .search(selected.id, template, query.trim())
      .then((page) => {
        const nextTrail =
          feed !== null && pageUrl !== null ? [...trail, { title: feed.title, url: pageUrl }] : trail
        setFeed({ ...page.feed, title: `${page.feed.title} · ${query.trim()}` })
        setPageUrl(page.url)
        setSearchTemplate(page.searchTemplate)
        setTrail(nextTrail)
      })
      .catch((searchError: unknown) => {
        setError(searchError instanceof Error ? searchError.message : String(searchError))
      })
      .finally(() => setSearching(false))
  }

  const queueDownload = async (entry: OpdsEntry): Promise<void> => {
    if (selected === null) return
    const acquisition = acquisitionOf(entry)
    if (acquisition === null) return
    if (targetId.length === 0) {
      setNotice(t('catalog.error.no-local'))
      setTab('downloads')
      return
    }
    try {
      const job = await window.reader.downloads.enqueue({
        catalogId: selected.id,
        title: entry.title,
        url: acquisition.href,
        extension: acquisition.extension,
        totalBytes: acquisition.size,
        targetSourceId: targetId
      })
      setJobs((previous) => [job, ...previous.filter((item) => item.id !== job.id)])
      setNotice(t('catalog.download.queued'))
    } catch (queueError) {
      setNotice(`${t('catalog.download.failed')}：${queueError instanceof Error ? queueError.message : String(queueError)}`)
    }
  }

  const addCatalog = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (adding) return
    setAdding(true)
    setFormError(null)
    try {
      const record = await window.reader.catalogs.add({
        kind,
        label: label.trim(),
        url: url.trim(),
        ...(username.trim().length === 0 ? {} : { username: username.trim() }),
        ...(password.length === 0 ? {} : { password })
      })
      setCatalogs((previous) => [record, ...previous])
      setAddOpen(false)
      setLabel('')
      setUrl('')
      setUsername('')
      setPassword('')
      setKind(sourceOptions[0]?.kind ?? 'opds')
      chooseCatalog(record)
    } catch (addError) {
      setFormError(addError instanceof Error ? addError.message : String(addError))
    } finally {
      setAdding(false)
    }
  }

  const removeCatalog = async (record: CatalogRecord): Promise<void> => {
    if (!window.confirm(t('catalog.remove.confirm', { label: record.label }))) return
    try {
      await window.reader.catalogs.remove(record.id)
      const remaining = catalogs.filter((item) => item.id !== record.id)
      setCatalogs(remaining)
      if (selectedId === record.id) {
        setFeed(null)
        setPageUrl(null)
        setTrail([])
        setSelectedId(remaining[0]?.id ?? null)
        if (remaining[0] !== undefined) chooseCatalog(remaining[0])
      }
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : String(removeError))
    }
  }

  const controlJob = async (action: 'pause' | 'resume' | 'retry' | 'cancel', id: string): Promise<void> => {
    try {
      const updated = await window.reader.downloads[action](id)
      if (updated !== null) setJobs((previous) => previous.map((job) => (job.id === id ? updated : job)))
    } catch (controlError) {
      setNotice(controlError instanceof Error ? controlError.message : String(controlError))
    }
  }

  const openDownloaded = async (job: DownloadJob): Promise<void> => {
    if (job.bookId === null) return
    const book = await window.reader.library.get(job.bookId)
    if (book !== null) {
      onClose()
      await openBook(book)
    }
  }

  /**
   * 在线阅读：主进程先缓存整本，再按普通 BookItem 打开；不写书库表。
   * 进度事件只更新当前条目上的缓存进度，下载完成后清掉。
   */
  const readRemote = async (entry: OpdsEntry): Promise<void> => {
    if (selected === null || preparingId !== null) return
    const preferred = pickOpdsFormat(entry)
    if (preferred === null || !READABLE_EXTENSIONS.has(preferred.extension)) {
      setNotice(t('catalog.read.unsupported'))
      return
    }
    const seq = ++readSeq.current
    setPreparingId(entry.id)
    setReadProgress(null)
    try {
      const result = await window.reader.catalogs.prepareRead({
        catalogId: selected.id,
        entryId: entry.id,
        title: entry.title,
        url: preferred.format.href,
        extension: preferred.extension,
        author: entry.author,
        summary: entry.summary,
        coverUrl: entry.thumbnailUrl ?? entry.coverUrl
      })
      // 下载期间用户可能已经关掉弹窗；此时不要再打开阅读器。
      if (seq !== readSeq.current) return
      if (result.warning !== null) pushToast(result.warning, 'info')
      const opened = await openBook(result.book)
      if (seq !== readSeq.current) return
      if (opened) {
        readSeq.current += 1
        void refreshCached()
        onClose()
      } else {
        setNotice(t('catalog.read.failed'))
      }
    } catch (readError) {
      if (seq !== readSeq.current) return
      setNotice(`${t('catalog.read.failed')}：${readError instanceof Error ? readError.message : String(readError)}`)
    } finally {
      if (seq === readSeq.current) {
        setPreparingId(null)
        setReadProgress(null)
      }
    }
  }

  const openCachedBook = async (item: RemoteBookCachedItem): Promise<void> => {
    try {
      const book = await window.reader.catalogs.openCached(item.book.id)
      const opened = await openBook(book)
      if (opened) {
        void refreshCached()
        onClose()
      }
    } catch (openError) {
      setNotice(openError instanceof Error ? openError.message : String(openError))
      void refreshCached()
    }
  }

  const card = (
    <div
      className={cn(
        isPage ? 'h-full' : 'fixed inset-0 z-[125] flex items-center justify-center bg-scrim/30 px-4 py-6 '
      )}
      role="presentation"
      onMouseDown={(event) => {
        if (!isPage && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal={isPage ? undefined : true}
        aria-labelledby="catalog-dialog-title"
        data-testid={isPage ? 'network-page' : 'catalog-dialog'}
        className={cn(
          'relative flex flex-col overflow-hidden bg-surface',
          isPage
            ? 'h-full rounded-card border-2 border-ink-900 shadow-none'
            : 'animate-reveal h-[min(780px,calc(100vh-48px))] w-full max-w-[1060px] rounded-card border-2 border-ink-900 shadow-l3'
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b-2 border-dashed border-dash px-6 pb-4 pt-5">
          <div>
            <h2 id="catalog-dialog-title" className="text-title-2 font-semibold tracking-tight text-ink-900">
              {t('catalog.title')}
            </h2>
            <p className="mt-1 text-footnote text-ink-400">{t('catalog.subtitle')}</p>
          </div>
          {isPage ? null : (
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="lp-pressable flex h-8 w-8 items-center justify-center rounded-control text-ink-400 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-700"
            >
              <XIcon size={15} />
            </button>
          )}
        </header>

        <div className="flex items-center gap-1 border-b-2 border-dashed border-dash px-5">
          {(['browse', 'downloads', 'cached'] as const).map((item) => (
            <button
              key={item}
              type="button"
              data-testid={`catalog-tab-${item}`}
              onClick={() => {
                setTab(item)
                if (item === 'cached') void refreshCached()
              }}
              className={cn(
                'lp-pressable relative px-3 py-2.5 text-footnote font-medium transition-colors',
                tab === item ? 'text-ink-900' : 'text-ink-400 hover:text-ink-700'
              )}
            >
              {t(item === 'browse' ? 'catalog.tab.browse' : item === 'downloads' ? 'catalog.tab.downloads' : 'catalog.tab.cached')}
              {item === 'downloads' && activeJobs > 0 ? (
                <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 py-[1px] text-caption tabular-nums text-accent-deep">
                  {activeJobs}
                </span>
              ) : null}
              {item === 'cached' && cached.length > 0 ? (
                <span className="ml-1.5 rounded-full bg-cream px-1.5 py-[1px] text-caption tabular-nums text-ink-500">
                  {cached.length}
                </span>
              ) : null}
              {tab === item ? <span className="absolute inset-x-2 -bottom-px h-[2px] rounded-full bg-accent" /> : null}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-2 pb-1">
            {tab === 'cached' ? null : localSources.length > 0 ? (
              <label className="flex items-center gap-1.5 text-caption text-ink-400">
                <span>{t('catalog.target')}</span>
                <select
                  data-testid="catalog-target"
                  value={targetId}
                  onChange={(event) => setTargetId(event.target.value)}
                  className="h-7 max-w-[170px] rounded-control border-2 border-ink-900 bg-surface px-1.5 text-caption text-ink-700 outline-none focus:border-accent"
                >
                  {localSources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="flex items-center gap-1 text-caption text-amber-700">
                <InfoIcon size={12} /> {t('catalog.target.empty')}
              </span>
            )}
          </div>
        </div>

        {tab === 'browse' ? (
          <div className="flex min-h-0 flex-1">
            <aside className="flex w-[220px] shrink-0 flex-col border-r-2 border-dashed border-dash bg-cream">
              <div className="flex items-center justify-between px-3 pb-1 pt-3">
                <span className="text-caption font-semibold text-ink-300">
                  {t('catalog.title')}
                </span>
                <button
                  type="button"
                  onClick={() => setAddOpen((value) => !value)}
                  title={t('catalog.add')}
                  aria-label={t('catalog.add')}
                  data-testid="catalog-add-toggle"
                  className="lp-pressable flex h-6 w-6 items-center justify-center rounded-control text-ink-400 hover:bg-ink-900/[0.05] hover:text-accent"
                >
                  <PlusIcon size={12} />
                </button>
              </div>

              {addOpen ? (
                <form onSubmit={(event) => void addCatalog(event)} className="mx-2 mb-2 rounded-sub border-2 border-ink-900 bg-surface p-2.5 shadow-hard-sm">
                  <div className="mb-2 grid grid-cols-2 gap-1">
                    {sourceOptions.map((item) => (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => setKind(item.kind)}
                        data-testid={`catalog-kind-${item.kind}`}
                        title={item.description ?? item.title}
                        className={cn(
                          'rounded-control px-1 py-1 text-caption font-medium transition-colors',
                          kind === item.kind ? 'bg-accent text-accent-contrast shadow-hard-sm' : 'bg-cream text-ink-500 hover:text-ink-700'
                        )}
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                  <label className="block">
                    <span className={LABEL_CLASS}>{t('catalog.field.label')}</span>
                    <input
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                      maxLength={60}
                      required
                      className={FIELD_CLASS}
                      placeholder="My library"
                    />
                  </label>
                  <label className="mt-2 block">
                    <span className={LABEL_CLASS}>{t('catalog.field.url')}</span>
                    <input
                      value={url}
                      onChange={(event) => setUrl(event.target.value)}
                      required
                      inputMode="url"
                      className={FIELD_CLASS}
                      placeholder={selectedSource.urlHint ?? 'https://…'}
                    />
                    {selectedSource.defaultPath !== undefined ? (
                      <span className="mt-1 block text-caption leading-relaxed text-ink-300">
                        {t('catalog.field.path-hint', { path: selectedSource.defaultPath })}
                      </span>
                    ) : null}
                  </label>
                  {selectedSource.auth === 'basic' ? (
                    <label className="mt-2 block">
                      <span className={LABEL_CLASS}>{t('catalog.field.username')}</span>
                      <input
                        value={username}
                        onChange={(event) => setUsername(event.target.value)}
                        autoComplete="username"
                        className={FIELD_CLASS}
                      />
                    </label>
                  ) : null}
                  {selectedSource.auth !== 'none' ? (
                    <>
                      <label className="mt-2 block">
                        <span className={LABEL_CLASS}>{t('catalog.field.password')}</span>
                        <input
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          type="password"
                          autoComplete="current-password"
                          className={FIELD_CLASS}
                        />
                      </label>
                      <p className="mt-1.5 text-caption leading-relaxed text-ink-400">
                        {t('catalog.field.password.hint')}
                      </p>
                    </>
                  ) : null}                  {formError !== null ? <p className="mt-2 text-caption leading-relaxed text-rose-600">{formError}</p> : null}
                  <div className="mt-2 flex gap-1.5">
                    <button
                      type="submit"
                      disabled={adding || label.trim().length === 0 || url.trim().length === 0}
                      className="lp-pressable flex-1 rounded-control border-2 border-ink-900 bg-accent px-2 py-1.5 text-caption font-medium text-accent-contrast shadow-hard-sm disabled:opacity-50"
                    >
                      {adding ? t('catalog.add.busy') : t('catalog.add.submit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddOpen(false)}
                      className="rounded-control px-2 py-1.5 text-caption text-ink-400 hover:bg-ink-900/[0.05]"
                    >
                      {t('catalog.add.cancel')}
                    </button>
                  </div>
                </form>
              ) : null}

              <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {catalogs.length === 0 ? (
                  <div className="px-2 py-6 text-center text-caption leading-relaxed text-ink-400">
                    <ServerIcon size={22} className="mx-auto mb-2 text-ink-300" />
                    {t('catalog.empty.body')}
                  </div>
                ) : (
                  catalogs.map((record) => (
                    <div
                      key={record.id}
                      data-testid="catalog-item"
                      data-label={record.label}
                      className={cn(
                        'group mb-0.5 flex items-center gap-2 rounded-control px-2 py-2 transition-colors',
                        record.id === selectedId ? 'bg-accent-soft text-accent-deep' : 'text-ink-700 hover:bg-ink-900/[0.04]'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => chooseCatalog(record)}
                        className="lp-pressable min-w-0 flex-1 text-left"
                        title={record.url}
                      >
                        <span className="block truncate text-footnote font-medium">{record.label}</span>
                        <span className="mt-0.5 block text-caption  tracking-wide opacity-60">{record.kind}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeCatalog(record)}
                        title={t('catalog.remove')}
                        aria-label={t('catalog.remove')}
                        className="lp-hover-reveal flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-ink-300 opacity-0 transition-opacity hover:bg-rose-500/10 hover:text-rose-600 group-hover:opacity-100"
                      >
                        <TrashIcon size={12} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </aside>

            <section className="flex min-w-0 flex-1 flex-col">
              {selected !== null && feed !== null ? (
                <div className="flex items-center gap-2 border-b-2 border-dashed border-dash px-4 py-2.5">
                  <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-caption text-ink-400">
                    <button
                      type="button"
                      onClick={() => chooseCatalog(selected)}
                      className="shrink-0 truncate rounded-control px-1 py-0.5 hover:bg-ink-900/[0.05] hover:text-ink-700"
                    >
                      {selected.label}
                    </button>
                    {trail.map((item, index) => (
                      <span key={`${item.url}-${index}`} className="flex min-w-0 shrink items-center gap-1">
                        <ChevronRightIcon size={10} className="shrink-0 text-ink-300" />
                        <button
                          type="button"
                          onClick={() => jumpTrail(index)}
                          className="max-w-[150px] truncate rounded-control px-1 py-0.5 hover:bg-ink-900/[0.05] hover:text-ink-700"
                        >
                          {item.title}
                        </button>
                      </span>
                    ))}
                    <ChevronRightIcon size={10} className="shrink-0 text-ink-300" />
                    <span className="min-w-0 truncate px-1 font-medium text-ink-700">{feed.title}</span>
                  </nav>
                  <button
                    type="button"
                    onClick={() => {
                      if (selected !== null && pageUrl !== null) void loadPage(selected, pageUrl, trail)
                    }}
                    title={t('common.refresh')}
                    aria-label={t('common.refresh')}
                    className="lp-pressable flex h-7 w-7 items-center justify-center rounded-control text-ink-400 hover:bg-ink-900/[0.05] hover:text-ink-700"
                  >
                    <RefreshIcon size={12} />
                  </button>
                </div>
              ) : null}

              {selected !== null && (selectedSource.supportsSearch || searchTemplate !== null) ? (
                <form onSubmit={runSearch} className="flex items-center gap-2 border-b-2 border-dashed border-dash px-4 py-2">
                  <div className="relative flex-1">
                    <SearchIcon size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-300" />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t('catalog.search.placeholder')}
                      className="h-8 w-full rounded-control border-2 border-ink-900 bg-cream pl-8 pr-3 text-footnote text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-accent focus:bg-surface"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={searching || query.trim().length === 0}
                    className="rounded-control px-2.5 py-1.5 text-caption font-medium text-accent-deep hover:bg-accent-soft disabled:opacity-40"
                  >
                    {t('catalog.search.submit')}
                  </button>
                </form>
              ) : null}

              <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3">
                {loading ? (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
                    {Array.from({ length: 8 }).map((_, index) => (
                      <div key={index} className="animate-pulse">
                        <div className="aspect-[2/3] rounded-control bg-cream" />
                        <div className="mt-2 h-3 w-3/4 rounded-control bg-cream" />
                      </div>
                    ))}
                  </div>
                ) : error !== null ? (
                  <div className="mx-auto max-w-[420px] px-4 py-16 text-center">
                    <InfoIcon size={24} className="mx-auto mb-3 text-rose-400" />
                    <p className="text-footnote font-medium text-ink-700">{t('catalog.browse.failed')}</p>
                    <p className="mt-1 break-words text-caption leading-relaxed text-ink-400">{error}</p>
                  </div>
                ) : selected === null ? (
                  <div className="flex h-full flex-col items-center justify-center text-footnote text-ink-400">
                    <ServerIcon size={26} className="mb-3 text-ink-300" />
                    {t('catalog.empty.feed')}
                  </div>
                ) : feed === null || feed.entries.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-footnote text-ink-400">
                    <SearchIcon size={24} className="mb-3 text-ink-300" />
                    {query.trim().length > 0 ? t('catalog.search.empty') : t('catalog.empty.feed')}
                  </div>
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-3 gap-y-5">
                    {feed.entries.map((entry) => {
                      const acquisition = acquisitionOf(entry)
                      const downloading = jobs.some(
                        (job) => job.url === acquisition?.href && job.status !== 'failed' && job.status !== 'cancelled'
                      )
                      return (
                        <div key={entry.id} data-testid="catalog-entry" data-title={entry.title} data-navigation={entry.navigation ? 'true' : 'false'} className="group min-w-0">
                          {entry.navigation ? (
                            <button
                              type="button"
                              onClick={() => openNavigation(entry)}
                              className="lp-pressable block w-full text-left"
                            >
                              <div className="relative aspect-[2/3] overflow-hidden rounded-control border-2 border-ink-900 bg-cream shadow-hard-sm transition-shadow group-hover:shadow-hard">
                                <Cover catalogId={selected.id} url={entry.thumbnailUrl ?? entry.coverUrl} />
                                <span className="absolute left-1.5 top-1.5 rounded-control bg-ink-900/60 px-1.5 py-0.5 text-caption font-medium text-accent-contrast/90 ">
                                  {t('catalog.nav.entry')}
                                </span>
                              </div>
                              <p className="mt-2 line-clamp-2 text-footnote font-medium leading-snug text-ink-900">{entry.title}</p>
                            </button>
                          ) : (
                            <>
                              <div className="relative aspect-[2/3] overflow-hidden rounded-control border-2 border-ink-900 bg-cream shadow-hard-sm transition-shadow group-hover:shadow-hard">
                                <Cover catalogId={selected.id} url={entry.thumbnailUrl ?? entry.coverUrl} />
                                {acquisition !== null && READABLE_EXTENSIONS.has(acquisition.extension) ? (
                                  <button
                                    type="button"
                                    data-testid="catalog-read"
                                    onClick={() => void readRemote(entry)}
                                    disabled={preparingId !== null}
                                    title={preparingId === entry.id ? t('catalog.read.preparing') : t('catalog.read.open')}
                                    aria-label={t('catalog.read.open')}
                                    className="lp-hover-reveal absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-pill border-2 border-ink-900 bg-ink-900/70 text-accent-contrast opacity-0  transition-opacity hover:bg-accent focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent/70 group-hover:opacity-100 disabled:opacity-60"
                                  >
                                    {preparingId === entry.id ? (
                                      <RefreshIcon size={13} className="animate-spin" />
                                    ) : (
                                      <BookIcon size={14} />
                                    )}
                                  </button>
                                ) : null}
                                {preparingId === entry.id ? (
                                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-ink-900/80 px-2 py-1.5 text-caption text-accent-contrast ">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="truncate">{t('catalog.read.preparing')}</span>
                                      <span className="shrink-0 tabular-nums">
                                        {readProgress !== null && readProgress.totalBytes > 0
                                          ? `${Math.min(100, Math.round((readProgress.receivedBytes / readProgress.totalBytes) * 100))}%`
                                          : formatBytes(readProgress?.receivedBytes ?? 0)}
                                      </span>
                                    </div>
                                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-ink-100">
                                      <div
                                        className="h-full rounded-full bg-accent transition-[width] duration-200"
                                        style={{
                                          width:
                                            readProgress !== null && readProgress.totalBytes > 0
                                              ? `${Math.max(2, Math.min(100, (readProgress.receivedBytes / readProgress.totalBytes) * 100))}%`
                                              : '10%'
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : null}
                                {acquisition !== null ? (
                                  <button
                                    type="button"
                                    data-testid="catalog-download"
                                    onClick={() => void queueDownload(entry)}
                                    disabled={downloading || targetId.length === 0}
                                    title={downloading ? t('catalog.book.downloading') : t('catalog.book.download')}
                                    aria-label={t('catalog.book.download')}
                                    className="lp-hover-reveal absolute inset-x-1.5 bottom-1.5 flex h-8 items-center justify-center gap-1 rounded-control border-2 border-ink-900 bg-ink-900/70 text-caption font-medium text-accent-contrast opacity-0  transition-opacity hover:bg-accent group-hover:opacity-100 disabled:opacity-50"
                                  >
                                    {downloading ? <CheckIcon size={12} /> : <ImportIcon size={12} />}
                                    {downloading ? t('catalog.book.downloading') : t('catalog.book.download')}
                                  </button>
                                ) : null}
                              </div>
                              <p className="mt-2 line-clamp-2 text-footnote font-medium leading-snug text-ink-900">{entry.title}</p>
                              <p className="mt-0.5 truncate text-caption text-ink-400">
                                {entry.author ?? entry.formats[0]?.label ?? ''}
                              </p>
                            </>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {feed !== null && (feed.prevUrl !== null || feed.nextUrl !== null) ? (
                <div className="flex items-center justify-between border-t-2 border-dashed border-dash px-4 py-2">
                  <button
                    type="button"
                    disabled={feed.prevUrl === null || selected === null}
                    onClick={() => {
                      if (selected !== null && feed.prevUrl !== null) void loadPage(selected, feed.prevUrl, trail)
                    }}
                    className="flex items-center gap-1 rounded-control px-2 py-1 text-caption text-ink-500 hover:bg-ink-900/[0.05] disabled:opacity-30"
                  >
                    <ChevronLeftIcon size={12} /> {t('catalog.page.prev')}
                  </button>
                  <button
                    type="button"
                    disabled={feed.nextUrl === null || selected === null}
                    onClick={() => {
                      if (selected !== null && feed.nextUrl !== null) void loadPage(selected, feed.nextUrl, trail)
                    }}
                    className="flex items-center gap-1 rounded-control px-2 py-1 text-caption text-ink-500 hover:bg-ink-900/[0.05] disabled:opacity-30"
                  >
                    {t('catalog.page.next')} <ChevronRightIcon size={12} />
                  </button>
                </div>
              ) : null}
            </section>
          </div>
        ) : tab === 'downloads' ? (
          <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {jobs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-footnote text-ink-400">
                <ImportIcon size={26} className="mb-3 text-ink-300" />
                {t('catalog.download.empty')}
              </div>
            ) : (
              <div className="mx-auto flex max-w-[760px] flex-col gap-2">
                {jobs.map((job) => {
                  const percent =
                    job.totalBytes > 0 ? Math.min(100, Math.round((job.receivedBytes / job.totalBytes) * 100)) : 0
                  const active = job.status === 'downloading' || job.status === 'queued'
                  return (
                    <article key={job.id} data-testid="download-job" data-job-id={job.id} data-status={job.status} className="rounded-card border-2 border-ink-900 bg-surface px-3.5 py-3 shadow-hard-sm">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h3 className="truncate text-footnote font-medium text-ink-900">{job.title}</h3>
                            <span className={cn('shrink-0 rounded-full px-1.5 py-[1px] text-caption font-medium', statusTone(job.status))}>
                              {statusLabel(job.status)}
                            </span>
                          </div>
                          <p className="mt-1 text-caption tabular-nums text-ink-400">
                            {formatBytes(job.receivedBytes)} / {formatBytes(job.totalBytes)}
                            {job.status === 'downloading' && job.totalBytes > 0 ? ` · ${percent}%` : ''}
                          </p>
                          {job.error !== null ? (
                            <p className="mt-1 break-words text-caption leading-relaxed text-rose-600">{job.error}</p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {job.status === 'downloading' || job.status === 'queued' ? (
                            <button
                              type="button"
                              onClick={() => void controlJob('pause', job.id)}
                              className="rounded-control px-2 py-1 text-caption text-ink-500 hover:bg-ink-900/[0.05]"
                            >
                              {t('catalog.action.pause')}
                            </button>
                          ) : null}
                          {job.status === 'paused' ? (
                            <button
                              type="button"
                              onClick={() => void controlJob('resume', job.id)}
                              className="rounded-control px-2 py-1 text-caption text-accent-deep hover:bg-accent-soft"
                            >
                              {t('catalog.action.resume')}
                            </button>
                          ) : null}
                          {job.status === 'failed' || job.status === 'cancelled' ? (
                            <button
                              type="button"
                              onClick={() => void controlJob('retry', job.id)}
                              className="rounded-control px-2 py-1 text-caption text-accent-deep hover:bg-accent-soft"
                            >
                              {t('catalog.action.retry')}
                            </button>
                          ) : null}
                          {active || job.status === 'paused' ? (
                            <button
                              type="button"
                              onClick={() => void controlJob('cancel', job.id)}
                              className="rounded-control px-2 py-1 text-caption text-ink-400 hover:bg-rose-500/10 hover:text-rose-600"
                            >
                              {t('catalog.action.cancel')}
                            </button>
                          ) : null}
                          {job.status === 'done' && job.bookId !== null ? (
                            <button
                              type="button"
                              onClick={() => void openDownloaded(job)}
                              className="rounded-control border-2 border-ink-900 bg-accent px-2.5 py-1 text-caption font-medium text-accent-contrast shadow-hard-sm"
                            >
                              {t('catalog.action.open')}
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {job.status === 'downloading' || job.status === 'paused' ? (
                        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-cream">
                          <div
                            className={cn('h-full rounded-full transition-[width] duration-300', job.status === 'paused' ? 'bg-ink-300' : 'bg-accent')}
                            style={{ width: `${job.totalBytes > 0 ? Math.max(2, percent) : 8}%` }}
                          />
                        </div>
                      ) : null}
                    </article>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {cached.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-footnote text-ink-400">
                <BookIcon size={26} className="mb-3 text-ink-300" />
                {t('catalog.cached.empty')}
              </div>
            ) : (
              <div className="mx-auto flex max-w-[760px] flex-col gap-2" data-testid="cached-list">
                {cached.map((item) => {
                  const percent = item.book.progress?.permille ?? 0
                  return (
                    <article
                      key={item.book.id}
                      data-testid="cached-book"
                      data-title={item.book.title}
                      className="flex items-start gap-3 rounded-card border-2 border-ink-900 bg-surface px-3.5 py-3 shadow-hard-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-footnote font-medium text-ink-900">{item.book.title}</h3>
                        <p className="mt-1 text-caption text-ink-400">
                          {item.catalogLabel}
                          {item.cachedAt !== null ? ` · ${new Date(item.cachedAt).toLocaleDateString()}` : ''}
                          {percent > 0 ? ` · ${Math.round(percent / 10)}%` : ''}
                        </p>
                        {item.lastError !== null ? (
                          <p className="mt-1 break-words text-caption leading-relaxed text-amber-700">{item.lastError}</p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        data-testid="cached-open"
                        onClick={() => void openCachedBook(item)}
                        className="lp-pressable shrink-0 rounded-control border-2 border-ink-900 bg-accent px-2.5 py-1 text-caption font-medium text-accent-contrast shadow-hard-sm"
                      >
                        {t('catalog.read.open')}
                      </button>
                    </article>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {notice !== null ? (
          <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 rounded-pill border-2 border-ink-900 bg-ink-900 px-3.5 py-1.5 text-caption text-accent-contrast shadow-l2 ">
            {notice}
          </div>
        ) : null}
      </div>
    </div>
  )

  return isPage ? card : createPortal(card, document.body)
}
