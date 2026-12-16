import { useCallback, useMemo, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import type { BookItem, Collection, CollectionRule } from '@reader/core'
import { compareNames } from '@reader/core'
import { ChevronRightIcon, HierarchyIcon, PlusIcon, SparkIcon, SubtreeIcon, TrashIcon } from './icons'
import { ConfirmDialog } from './ConfirmDialog'
import { t, useT } from '@/lib/i18n'
import { useTouchLayout } from '@/lib/useLayoutTier'

interface CollectionPanelProps {
  onClose?(): void
  /** drawer = 书库侧栏抽屉；picker = 整理页左侧选择器（不显示关闭按钮）。 */
  panelMode?: 'drawer' | 'picker'
}

/** 自动合集可选的规则维度 */
type RuleKind = NonNullable<CollectionRule>['kind']

const RULE_LABELS: Record<RuleKind, string> = {
  get kind() { return t('collections.rule.kind') },
  get tag() { return t('collections.rule.tag') },
  get source() { return t('collections.rule.source') },
  get series() { return t('collections.rule.series') },
  get author() { return t('collections.rule.author') },
  get reading() { return t('collections.rule.reading') },
  get rating() { return t('collections.rule.rating') },
}

/**
 * 按父子关系把合集排成树序（父紧跟其子），并标出每条的深度。
 *
 * 展示顺序沿用数组里的原序：子合集紧跟在父合集后面，兄弟之间仍按创建先后。
 * 孤儿（父已被删但 parentId 还指着它）落到顶层，不会被渲染丢掉。
 */
export function collectionTree(
  collections: ReadonlyArray<Collection>
): Array<{ collection: Collection; depth: number }> {
  const childrenOf = new Map<string | null, Collection[]>()
  for (const collection of collections) {
    const list = childrenOf.get(collection.parentId)
    if (list === undefined) childrenOf.set(collection.parentId, [collection])
    else list.push(collection)
  }
  const known = new Set(collections.map((collection) => collection.id))
  const out: Array<{ collection: Collection; depth: number }> = []
  const walk = (parentId: string | null, depth: number): void => {
    for (const collection of childrenOf.get(parentId) ?? []) {
      out.push({ collection, depth })
      walk(collection.id, depth + 1)
    }
  }
  walk(null, 0)
  // 父不在了（旧数据 / 迁移）：连同它的子树一起当顶层显示
  for (const collection of collections) {
    if (collection.parentId !== null && !known.has(collection.parentId)) {
      out.push({ collection, depth: 0 })
      walk(collection.id, 1)
    }
  }
  return out
}

/** 某合集自己 + 全部后代（移动时不能选这些当目标，否则成环） */
function selfAndDescendants(collections: ReadonlyArray<Collection>, id: string): Set<string> {
  const blocked = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const collection of collections) {
      if (collection.parentId !== null && blocked.has(collection.parentId) && !blocked.has(collection.id)) {
        blocked.add(collection.id)
        grew = true
      }
    }
  }
  return blocked
}

/** 子树高度（叶子 = 1），移动时用来判断挂到别处会不会超深度 */
function collectionHeight(collections: ReadonlyArray<Collection>, id: string): number {
  let height = 1
  for (const collection of collections) {
    if (collection.parentId === id) height = Math.max(height, 1 + collectionHeight(collections, collection.id))
  }
  return height
}

/**
 * 按判别联合逐分支构造规则对象。
 *
 * CollectionRule 是 `{ kind: 'kind'; value: BookKind } | { kind: 'tag'; value: string } | …`
 * 的联合类型，直接写 `{ kind: ruleKind, value: ruleValue }` 无法通过类型检查——
 * TS 不会把一个联合类型的 kind 收窄到具体分支。这里显式分支，类型就对了。
 */
function buildRule(kind: RuleKind, value: string): CollectionRule {
  switch (kind) {
    case 'kind':
      return { kind: 'kind', value: value === 'novel' ? 'novel' : 'comic' }
    case 'tag':
      return { kind: 'tag', value }
    case 'source':
      return { kind: 'source', value }
    case 'series':
      return { kind: 'series', value }
    case 'author':
      return { kind: 'author', value }
    case 'reading':
      return {
        kind: 'reading',
        value:
          value === 'reading' || value === 'finished' || value === 'paused'
            ? value
            : 'unread'
      }
    case 'rating': {
      const rating = Math.max(1, Math.min(5, Math.trunc(Number(value)) || 1))
      return { kind: 'rating', value: rating }
    }
    default:
      return { kind: 'kind', value: 'comic' }
  }
}

export function CollectionPanel({ onClose, panelMode = 'drawer' }: CollectionPanelProps): JSX.Element {
  const picker = panelMode === 'picker'
  /** 手机树：子页胶囊已写「合集」，同名标题与说明真删（不是 CSS 隐藏）。 */
  const touchLayout = useTouchLayout()
  const touch = touchLayout && !picker
  // 规则选项是 useMemo 缓存出来的文案，必须跟着语言变化重建
  const t = useT()
  const collections = useAppStore((state) => state.collections)
  const books = useAppStore((state) => state.books)
  const sources = useAppStore((state) => state.sources)
  const tags = useAppStore((state) => state.tags)
  const createCollection = useAppStore((state) => state.createCollection)
  const updateCollection = useAppStore((state) => state.updateCollection)
  const deleteCollection = useAppStore((state) => state.deleteCollection)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const activeCollection = useAppStore((state) => state.activeCollection)

  const [mode, setMode] = useState<'manual' | 'auto'>('manual')
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [ruleKind, setRuleKind] = useState<RuleKind>('kind')
  const [ruleValue, setRuleValue] = useState('comic')
  /** 待删除合集：应用内确认弹窗 */
  const [pendingDelete, setPendingDelete] = useState<Collection | null>(null)
  /** 新建时挂在哪个合集下面；null = 顶层 */
  const [createParentId, setCreateParentId] = useState<string | null>(null)
  /** 正在「移到…」的合集：同一时刻只展开一行，避免面板里到处是目标列表 */
  const [movingId, setMovingId] = useState<string | null>(null)
  /** 新建表单默认收起：先让用户看到已有合集，点「新建合集」再展开 */
  const [creating, setCreating] = useState(false)

  /** 树序的合集列表（父后紧跟子） */
  const tree = useMemo(() => collectionTree(collections), [collections])

  /**
   * 新建时能当上级的合集：深度已到上限（MAX_COLLECTION_DEPTH = 4）的不能再挂子级。
   * 深度口径 = 自身深度 + 1，与主进程 `collectionDepthOf` 一致。
   */
  const parentCandidates = useMemo(
    () => tree.filter((item) => item.depth + 1 < 4).map((item) => ({ id: item.collection.id, label: item.collection.name, depth: item.depth })),
    [tree]
  )

  /**
   * 某合集能移到的目标：顶层 + 除自己和后代以外、挂上去不超深度上限的合集。
   * 判据与主进程一致：`目标深度 + 1 + 自身子树高度 ≤ MAX_COLLECTION_DEPTH(4)`。
   */
  const moveTargetsOf = useCallback(
    (collection: Collection) => {
      const blocked = selfAndDescendants(collections, collection.id)
      const height = collectionHeight(collections, collection.id)
      return tree
        .filter((item) => !blocked.has(item.collection.id) && item.depth + 1 + height <= 4)
        .map((item) => ({ id: item.collection.id, label: item.collection.name, depth: item.depth }))
    },
    [collections, tree]
  )

  const moveTo = useCallback(
    (collection: Collection, parentId: string | null) => {
      setMovingId(null)
      if (collection.parentId === parentId) return
      void updateCollection(collection.id, { parentId })
    },
    [updateCollection]
  )

  /** 手动选书时的候选：当前源的书，按标题排 */
  const candidates = useMemo(() => {
    return [...books]
      .filter((book) => book.kind !== 'unsupported')
      .sort((a, b) => compareNames(a.title, b.title))
      .slice(0, 300)
  }, [books])

  /** 自动规则的候选值 */
  const ruleOptions = useMemo(() => {
    switch (ruleKind) {
      case 'kind':
        return [
          { value: 'comic', label: t('collections.rule.all-comics') },
          { value: 'novel', label: t('collections.rule.all-novels') }
        ]
      case 'source':
        return sources.map((source) => ({ value: source.id, label: source.label }))
      case 'tag':
        return tags.map((tag) => ({ value: tag.id, label: tag.name }))
      case 'series':
        return [
          ...new Set(books.map((book) => book.series).filter((s): s is string => s !== null))
        ].map((series) => ({ value: series, label: series }))
      case 'author':
        return [
          ...new Set(books.map((book) => book.author).filter((a): a is string => a !== null))
        ].map((author) => ({ value: author, label: author }))
      case 'reading':
        return [
          { value: 'unread', label: t('book.reading.unread') },
          { value: 'reading', label: t('book.reading.reading') },
          { value: 'finished', label: t('book.reading.finished') },
          { value: 'paused', label: t('book.reading.paused') }
        ]
      case 'rating':
        return [5, 4, 3, 2, 1].map((rating) => ({
          value: String(rating),
          label: t('collections.rule.rating-at-least', { rating })
        }))
      default:
        return []
    }
  }, [books, ruleKind, sources, tags, t])

  const toggle = useCallback((bookId: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(bookId)) next.delete(bookId)
      else next.add(bookId)
      return next
    })
  }, [])

  const handleCreate = useCallback(async () => {
    const trimmed = name.trim()
    if (trimmed.length === 0) return
    if (mode === 'manual') {
      if (selected.size === 0) return
      const created = await createCollection(trimmed, [...selected], null, null, createParentId)
      if (created !== null) {
        setName('')
        setSelected(new Set())
        setCreating(false)
      }
      return
    }
    const created = await createCollection(trimmed, [], buildRule(ruleKind, ruleValue), null, createParentId)
    if (created !== null) {
      setName('')
      setCreating(false)
    }
  }, [createCollection, createParentId, mode, name, ruleKind, ruleValue, selected])

  const handleDelete = useCallback((collection: Collection) => {
    setPendingDelete(collection)
  }, [])

  const confirmDelete = useCallback(() => {
    const collection = pendingDelete
    setPendingDelete(null)
    if (collection !== null) void deleteCollection(collection.id)
  }, [deleteCollection, pendingDelete])

  const ruleLabelOf = useCallback(
    (rule: CollectionRule | null): string => {
      if (rule === null) return t('collections.rule.manual')
      switch (rule.kind) {
        case 'kind':
          return rule.value === 'comic' ? t('collections.rule.all-comics') : rule.value === 'novel' ? t('collections.rule.all-novels') : rule.value
        case 'source':
          return sources.find((source) => source.id === rule.value)?.label ?? t('collections.rule.unknown-source')
        case 'tag':
          return tags.find((tag) => tag.id === rule.value)?.name ?? t('collections.rule.unknown-tag')
        case 'series':
          return rule.value
        case 'author':
          return rule.value
        case 'reading':
          return rule.value === 'reading'
            ? t('book.reading.reading')
            : rule.value === 'finished'
              ? t('book.reading.finished')
              : rule.value === 'paused'
                ? t('book.reading.paused')
                : t('book.reading.unread')
        case 'rating':
          return t('collections.rule.rating-at-least', { rating: rule.value })
        default:
          return t('common.auto')
      }
    },
    [sources, tags]
  )

  return (
    <div
      data-testid="collection-panel"
      className={cn(
        'flex w-full min-w-0 flex-col bg-surface',
        picker ? 'max-h-[calc(var(--lp-vh)-11rem)]' : 'h-full w-[320px] shrink-0 border-l-2 border-ink-900'
      )}
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-5">
        {/* 第十四批：手机树子页胶囊已写「合集」，同名 h2 真删。
            picker 变体（整理页合集子页）同样去掉：胶囊已经指明当前子页。 */}
        {touch || (picker && touchLayout) ? null : (
          <h2 className="text-title-3 font-semibold tracking-tight text-ink-700">{t('common.collection')}</h2>
        )}
        {!picker ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('collections.close-panel')}
            className="lp-pressable flex h-7 w-7 items-center justify-center rounded-control text-ink-400 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
          >
            <ChevronRightIcon size={14} />
          </button>
        ) : null}
      </div>

      {touch ? null : (
        <p className="px-4 text-caption leading-relaxed text-ink-400">
          {t('collections.subtitle')}</p>
      )}

      <div className="mt-2 flex items-center gap-2 px-3">
        <button
          type="button"
          onClick={() => setCreating((value) => !value)}
          aria-expanded={creating}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-control border-2 border-ink-900 bg-surface text-caption font-medium text-ink-500 transition-colors hover:border-accent hover:text-accent"
        >
          <PlusIcon size={12} />
          {creating ? t('common.cancel') : t('collections.create')}
        </button>
        <span className="rounded-full bg-ink-900/[0.04] px-2 py-1 text-caption tabular-nums text-ink-400">
          {collections.length}
        </span>
      </div>

      {/* ── 新建 ────────────────────────────────────────────────────── */}
      <div className={cn('mt-2 px-3', !creating && 'hidden')}>
        <div className="flex rounded-control bg-ink-900/[0.04] p-[2px]">
          {(
            [
              { key: 'manual' as const, label: t('collections.rule.manual') },
              { key: 'auto' as const, label: t('collections.mode.auto') }
            ]
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setMode(item.key)}
              className={cn(
                'flex-1 rounded-control py-1.5 text-footnote font-medium transition-all duration-200',
                mode === item.key ? 'bg-surface text-ink-700 shadow-hard-sm' : 'text-ink-500 hover:text-ink-700'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('collections.name')}
          className="mt-2.5 h-8 w-full rounded-control border-2 border-ink-900 bg-surface px-2 text-footnote text-ink-700 placeholder:text-ink-300 focus:border-accent focus:ring-2 focus:ring-accent/40"
        />

        {/* 上级合集：默认顶层；选了就成为它的子合集（书架里在父合集下缩进一层） */}
        <label className="mt-2 block">
          <span className="mb-1 block text-caption font-medium  tracking-wider text-ink-300">{t('collections.parent')}</span>
          <select
            value={createParentId ?? ''}
            onChange={(event) => setCreateParentId(event.target.value === '' ? null : event.target.value)}
            className="h-8 w-full rounded-control border-2 border-ink-900 bg-surface px-1.5 text-footnote text-ink-700"
          >
            <option value="">{t('collections.parent-none')}</option>
            {parentCandidates.map((item) => (
              <option key={item.id} value={item.id}>
                {`${'　'.repeat(item.depth)}${item.depth > 0 ? '└ ' : ''}${item.label}`}
              </option>
            ))}
          </select>
        </label>

        {mode === 'auto' ? (
          <div className="mt-2 flex gap-1.5">
            <select
              value={ruleKind}
              onChange={(event) => {
                const kind = event.target.value as RuleKind
                setRuleKind(kind)
                const first = ruleOptionsFor(kind, books, sources, tags)
                setRuleValue(first)
              }}
              className="h-8 min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-1.5 text-footnote text-ink-700"
            >
              {(Object.keys(RULE_LABELS) as RuleKind[]).map((kind) => (
                <option key={kind} value={kind}>
                  {RULE_LABELS[kind]}
                </option>
              ))}
            </select>
            <select
              value={ruleValue}
              onChange={(event) => setRuleValue(event.target.value)}
              className="h-8 min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-1.5 text-footnote text-ink-700"
            >
              {ruleOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="mt-2 flex items-center justify-between text-caption text-ink-400">
            <span>{t('collections.selected-count', { count: selected.size })}</span>
            {selected.size > 0 ? (
              <button type="button" onClick={() => setSelected(new Set())} className="text-accent hover:opacity-70">
                {t('common.clear')}</button>
            ) : null}
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleCreate()}
          disabled={name.trim().length === 0 || (mode === 'manual' && selected.size === 0)}
          className="lp-pressable mt-2 flex w-full items-center justify-center gap-1.5 rounded-control bg-accent py-2 text-footnote font-semibold text-accent-contrast shadow-hard-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <PlusIcon size={12} />
          {t('collections.create')}</button>
      </div>

      {/* 手动选书：可滚动的候选列表 */}
      {mode === 'manual' ? (
        <div className="lp-hide-scrollbar mt-3 max-h-[240px] min-h-0 overflow-y-auto rounded-control border-2 border-ink-900 bg-cream px-1">
          {candidates.length === 0 ? (
            <p className="px-2 py-6 text-center text-caption text-ink-400">{t('collections.empty-library')}</p>
          ) : (
            candidates.map((book) => (
              <BookPickRow
                key={book.id}
                book={book}
                checked={selected.has(book.id)}
                onToggle={() => toggle(book.id)}
              />
            ))
          )}
        </div>
      ) : null}

      {/* ── 已有合集 ────────────────────────────────────────────────── */}
      <div
        className={cn(
          'lp-hide-scrollbar mt-4 min-h-0 overflow-y-auto px-2',
          picker ? 'max-h-[calc(var(--lp-vh)-22rem)]' : 'flex-1'
        )}
      >
        {collections.length === 0 ? (
          <p className="px-2 py-8 text-center text-footnote text-ink-400">
            {t('collections.empty-title')}<br />
            {t('collections.empty-hint')}</p>
        ) : (
          tree.map(({ collection, depth }) => (
            <div key={collection.id} data-collection-id={collection.id} data-collection-depth={depth}>
              <div
                className={cn(
                  'group mb-1 flex items-center gap-1 rounded-control border px-2 py-2 transition-colors',
                  picker && activeCollection === collection.id
                    ? 'border-accent bg-accent-soft/70'
                    : 'border-transparent hover:bg-ink-900/[0.035]'
                )}
                style={{ paddingLeft: 8 + depth * 16 }}
              >
                {depth > 0 ? (
                  <span aria-hidden="true" className="shrink-0 text-ink-300">
                    <SubtreeIcon size={12} />
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setActiveCollection(collection.id)
                    if (!picker) onClose?.()
                  }}
                  aria-pressed={picker ? activeCollection === collection.id : undefined}
                  title={t('collections.browse-aria')}
                  className={cn(
                    'min-w-0 flex-1 truncate text-left text-callout font-medium hover:text-accent-deep',
                    picker && activeCollection === collection.id ? 'font-semibold text-accent-deep' : 'text-ink-700'
                  )}
                >
                  {collection.name}
                </button>
                <button
                  type="button"
                  onClick={() => setMovingId(movingId === collection.id ? null : collection.id)}
                  title={t('collections.move-under')}
                  aria-label={t('collections.move-name', { name: collection.name })}
                  aria-expanded={movingId === collection.id}
                  className="flex h-5 w-5 items-center justify-center rounded-control text-ink-300 opacity-50 transition-opacity hover:bg-ink-900/[0.06] hover:text-ink-700 focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <HierarchyIcon size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(collection)}
                  title={t('collections.delete')}
                  aria-label={t('collections.delete-name', { name: collection.name })}
                  className="flex h-5 w-5 items-center justify-center rounded-control text-ink-300 opacity-50 transition-opacity hover:bg-ink-900/[0.06] hover:text-rose focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <TrashIcon size={12} />
                </button>
              </div>
              <p className="-mt-1 mb-1 flex items-center gap-1 text-caption text-ink-400" style={{ paddingLeft: 8 + depth * 16 }}>
                {collection.rule !== null ? <SparkIcon size={10} /> : null}
                {t('collections.rule-summary', { rule: ruleLabelOf(collection.rule), bookIdCount: collection.bookIds.length })}</p>

              {/* 移动目标：顶层 + 可挂靠的合集；自己与后代不出现，从源头杜绝成环 */}
              {movingId === collection.id ? (
                <div
                  data-testid="collection-move-targets"
                  className="mb-1.5 flex flex-wrap gap-1 rounded-control border-2 border-ink-900 bg-cream px-1.5 py-1.5"
                  style={{ marginLeft: 8 + depth * 16 }}
                >
                  <button
                    type="button"
                    onClick={() => moveTo(collection, null)}
                    disabled={collection.parentId === null}
                    className="rounded-full border-2 border-ink-900 bg-surface px-2 py-0.5 text-caption text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-40"
                  >
                    {t('collections.top-level')}</button>
                  {moveTargetsOf(collection).map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => moveTo(collection, target.id)}
                      disabled={collection.parentId === target.id}
                      className="max-w-[150px] truncate rounded-full border-2 border-ink-900 bg-surface px-2 py-0.5 text-caption text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-40"
                    >
                      {target.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>

      <div className="border-t-2 border-dashed border-dash px-3 py-2.5">
        <p className="text-center text-caption text-ink-400">{t('collections.browse-aria')}</p>
      </div>

      {pendingDelete !== null ? (
        <ConfirmDialog
          title={t('collections.delete')}
          message={t('collections.delete-confirm', { name: pendingDelete.name })}
          confirmLabel={t('collections.delete')}
          danger
          testId="delete-collection-dialog"
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      ) : null}
    </div>
  )
}

function BookPickRow({
  book,
  checked,
  onToggle
}: {
  book: BookItem
  checked: boolean
  onToggle(): void
}): JSX.Element {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-control px-1.5 py-1 transition-colors hover:bg-ink-900/[0.03]">
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="h-3.5 w-3.5 shrink-0 accent-accent"
      />
      <span className="min-w-0 flex-1 truncate text-footnote text-ink-700" title={book.title}>
        {book.title}
      </span>
      <span className="shrink-0 text-caption text-ink-400">{book.kind === 'comic' ? t('collections.glyph-comic') : t('collections.glyph-novel')}</span>
    </label>
  )
}

/** 规则维度切换时给出该维度的第一个候选值。 */
function ruleOptionsFor(
  kind: RuleKind,
  books: BookItem[],
  sources: { id: string; label: string }[],
  tags: { id: string; name: string }[]
): string {
  switch (kind) {
    case 'kind':
      return 'comic'
    case 'source':
      return sources[0]?.id ?? ''
    case 'tag':
      return tags[0]?.id ?? ''
    case 'series':
      return books.find((book) => book.series !== null)?.series ?? ''
    case 'author':
      return books.find((book) => book.author !== null)?.author ?? ''
    case 'reading':
      return 'unread'
    case 'rating':
      return '5'
    default:
      return ''
  }
}
