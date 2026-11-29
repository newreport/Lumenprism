import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { SHELF_FORMAT_FILTERS } from '@/store/slices/organization'
import type {
  BookFormat,
  DirectoryLayout,
  ShelfSortKey,
  ShelfViewMode,
  SortDirection
} from '@reader/core'
import {
  bumpShelfScale,
  canBumpShelfScale,
  SHELF_SCALE_MAX,
  SHELF_SCALE_MIN,
  SHELF_SCALE_STEP
} from '@reader/core'
import {
  ChevronDownIcon,
  CheckIcon,
  RefreshIcon,
  SearchIcon,
  SortIcon,
  SortDirIcon,
  GridIcon,
  ListIcon,
  FolderTreeIcon,
  TagIcon,
  CollectionIcon,
  MinusIcon,
  PlusIcon,
  StarIcon,
  XIcon
} from './icons'

export type SortKey = ShelfSortKey
export type KindFilter = 'all' | 'comic' | 'novel' | 'unsupported'

export const SORT_LABELS: Record<SortKey, string> = {
  recent: '最近阅读',
  title: '名称',
  author: '作者',
  series: '系列',
  size: '大小',
  pages: '页数',
  added: '添加时间'
}

const KIND_FILTERS: ReadonlyArray<{ key: KindFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'comic', label: '漫画' },
  { key: 'novel', label: '小说' },
  { key: 'unsupported', label: '未识别' }
]

/** 视图模式：四种排布方式，用图标 + 悬停说明区分 */
const VIEW_MODES: ReadonlyArray<{ key: ShelfViewMode; label: string; hint: string; icon: JSX.Element }> = [
  { key: 'flat', label: '平铺', hint: '全部平铺，不分组', icon: <GridIcon size={14} /> },
  { key: 'directory', label: '目录', hint: '按原始目录结构分组', icon: <FolderTreeIcon size={14} /> },
  { key: 'tags', label: '标签', hint: '按标签分组', icon: <TagIcon size={14} /> },
  { key: 'collections', label: '合集', hint: '按合集分组', icon: <CollectionIcon size={14} /> }
]

/**
 * 目录视图内的呈现方式（REQ-02.1）。
 *
 * 与 `ShelfViewMode` **正交**：视图模式决定"怎么分组"，这个决定"一组里的书怎么排"。
 * 四个视图都共用这个设置（用户 2026-11-22 要求平铺 / 标签 / 合集同样能切网格/列表）。
 * 塞进 `ShelfViewMode` 会破坏已持久化的 4 值枚举，存量用户的值会变成非法值。
 */
const LAYOUTS: ReadonlyArray<{ key: DirectoryLayout; label: string; icon: JSX.Element }> = [
  { key: 'grid', label: '网格', icon: <GridIcon size={13} /> },
  { key: 'list', label: '列表', icon: <ListIcon size={13} /> }
]

/*
 * 「密」/「疏」两个装饰图标已随 REQ-24 删除。
 *
 * 原因：滑杆两端原来放的是两个只读图标（3×3 小方块 / 2×2 大方块）——
 * 它们只「暗示」拖动会改大小，不能操作。用户要的是**能点的加减号**，
 * 于是这两个位置换成了真正的 −/+ 按钮（走 `bumpShelfScale`），
 * 装饰图标留着只会和按钮抢位置、让「哪个能点」更难分辨。
 */

interface ToolbarProps {
  query: string
  onQueryChange(value: string): void
  sort: SortKey
  onSortChange(value: SortKey): void
  /** 排序方向：asc / desc */
  sortDir: SortDirection
  onSortDirChange(value: SortDirection): void
  /** 书架视图模式 */
  viewMode: ShelfViewMode
  onViewModeChange(value: ShelfViewMode): void
  kind: KindFilter
  onKindChange(value: KindFilter): void
  /** 各分类数量，用于胶囊右上角的计数 */
  kindCounts: Record<KindFilter, number>
  /** 当前源里出现过的标签（含计数），按数量降序 */
  tags: ReadonlyArray<{ id: string; name: string; count: number }>
  /**
   * 是否显示标签筛选胶囊。
   *
   * 合集视图下必须关掉：合集自带成员关系，标签筛选对它没有意义。
   * 显示一个点了不起作用的控件，用户会以为「合集里的书少了」是筛选干的 ——
   * 这正是「看起来串了」的直接来源。
   */
  showTagFilters: boolean
  /** 选中的标签 id；null = 不过滤 */
  activeTag: string | null
  onTagChange(tagId: string | null): void

  // ── 收藏 / 格式筛选（与类型、标签、关键词正交，可叠加） ──
  /** 只看收藏 */
  onlyFavorites: boolean
  onOnlyFavoritesChange(enabled: boolean): void
  /** 当前源里的收藏数（胶囊右上角的计数；不受其它筛选影响） */
  favoriteCount: number
  /** 格式筛选；null = 全部格式 */
  formatFilter: BookFormat | null
  onFormatFilterChange(format: BookFormat | null): void
  /** 当前源里各格式的书数；只给 count > 0 的格式出胶囊 */
  formatCounts: Partial<Record<BookFormat, number>>

  onRescan(): void
  scanning: boolean
  total: number
  shown: number

  // ── C：书架呈现方式（平铺 / 目录 / 标签 / 合集全部生效） ──
  /** 当前呈现方式（落盘在 `settings.directoryLayout`） */
  directoryLayout: DirectoryLayout
  onDirectoryLayoutChange(value: DirectoryLayout): void
  /** 只有目录视图才显示布局切换（其它视图没有"目录内"这个概念） */
  showLayoutToggle: boolean

  // ── REQ-17：书架卡片大小滑轮 ──
  /**
   * 当前书架卡片大小（百分比，50–200，步长 5）。
   * 名字与落盘键 `shelfCardScale` 一致 —— 滑轮同时影响书卡与目录卡，
   * 叫「book 卡片大小」会让人以为目录卡不跟着变。
   */
  shelfCardScale: number
  onShelfCardScaleChange(value: number): void
}

export function Toolbar({
  query,
  onQueryChange,
  sort,
  onSortChange,
  sortDir,
  onSortDirChange,
  viewMode,
  onViewModeChange,
  kind,
  onKindChange,
  kindCounts,
  tags,
  showTagFilters,
  activeTag,
  onTagChange,
  onlyFavorites,
  onOnlyFavoritesChange,
  favoriteCount,
  formatFilter,
  onFormatFilterChange,
  formatCounts,
  onRescan,
  scanning,
  total,
  shown,
  directoryLayout,
  onDirectoryLayoutChange,
  showLayoutToggle,
  shelfCardScale,
  onShelfCardScaleChange
}: ToolbarProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const sortRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    function onDown(event: PointerEvent): void {
      if (!sortRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  /** 当前源里有书的格式，按固定顺序（与 SHELF_FORMAT_FILTERS 同序） */
  const formatChips = SHELF_FORMAT_FILTERS
    .map((item) => ({ ...item, count: formatCounts[item.key] ?? 0 }))
    .filter((item) => item.count > 0)

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[140px] flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-300">
            <SearchIcon size={14} />
          </span>
          <input
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="搜索书名、作者、系列"
            className="h-9 w-full rounded-lg border border-ink-900/[0.06] bg-surface/80 pl-9 pr-8 text-[13px] text-ink-700 placeholder:text-ink-300 transition-all duration-200 focus:border-accent/40 focus:bg-surface focus:shadow-[0_0_0_3px_rgb(var(--accent)_/_0.10)]"
          />
          {query ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => onQueryChange('')}
              className="absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-ink-300 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-700"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path
                  d="M1.6 1.6l6.8 6.8M8.4 1.6L1.6 8.4"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          ) : null}
        </div>

        {/* ── 视图模式：iOS 分段控件 ─────────────────────────────────── */}
        <div className="flex rounded-lg bg-ink-900/[0.04] p-[2px]" role="group" aria-label="视图模式">
          {VIEW_MODES.map((item) => {
            const active = viewMode === item.key
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                title={item.hint}
                aria-label={item.label}
                onClick={() => onViewModeChange(item.key)}
                className={cn(
                  'flex h-[30px] w-8 items-center justify-center rounded-md transition-all duration-200',
                  active
                    ? 'bg-surface text-accent shadow-card'
                    : 'text-ink-400 hover:text-ink-700'
                )}
              >
                {item.icon}
              </button>
            )
          })}
        </div>

        {/* ── 呈现方式：网格 / 列表（平铺 / 目录 / 标签 / 合集通用） ───────────── */}
        {showLayoutToggle ? (
          <div
            data-testid="layout-toggle"
            className="flex rounded-lg bg-ink-900/[0.04] p-[2px]"
            role="group"
            aria-label="显示样式"
          >
            {LAYOUTS.map((item) => {
              const active = directoryLayout === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  data-layout={item.key}
                  // REQ-02.2：选中/未选中都要有 aria-pressed，不能只给选中的加
                  aria-pressed={active}
                  title={`${item.label}显示`}
                  aria-label={`${item.label}显示`}
                  onClick={() => onDirectoryLayoutChange(item.key)}
                  className={cn(
                    'flex h-[30px] items-center gap-1 rounded-md px-2 text-[12px] transition-all duration-200',
                    active
                      ? 'bg-surface font-medium text-accent shadow-card'
                      : 'text-ink-400 hover:text-ink-700'
                  )}
                >
                  {item.icon}
                  {item.label}
                </button>
              )
            })}
          </div>
        ) : null}

        <div ref={sortRef} className="relative flex items-center gap-1">
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className={cn(
              'flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] transition-colors duration-200',
              open
                ? 'border-accent/40 bg-surface text-ink-700'
                : 'border-ink-900/[0.06] bg-surface/80 text-ink-500 hover:text-ink-900'
            )}
          >
            <SortIcon size={13} />
            {SORT_LABELS[sort]}
            <ChevronDownIcon
              size={12}
              className={cn('transition-transform duration-200', open && 'rotate-180')}
            />
          </button>

          {/* 方向切换：独立按钮，一眼可见当前是升序还是降序 */}
          <button
            type="button"
            onClick={() => onSortDirChange(sortDir === 'desc' ? 'asc' : 'desc')}
            title={sortDir === 'desc' ? '当前：降序，点一下改成升序' : '当前：升序，点一下改成降序'}
            aria-label={sortDir === 'desc' ? '改为升序' : '改为降序'}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-ink-900/[0.06] bg-surface/80 text-ink-500 transition-colors duration-200 hover:text-ink-900"
          >
            <SortDirIcon size={14} direction={sortDir} />
          </button>

          {open ? (
            <div className="absolute right-0 top-11 z-30 w-[148px] rounded-xl2 border border-ink-900/[0.06] bg-surface/95 p-1.5 shadow-popover backdrop-blur-xl">
              {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    onSortChange(key)
                    setOpen(false)
                  }}
                  className={cn(
                    'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors',
                    key === sort ? 'bg-accent-soft font-medium text-accent-deep' : 'text-ink-700 hover:bg-ink-900/[0.04]'
                  )}
                >
                  {SORT_LABELS[key]}
                  {key === sort ? <CheckIcon size={13} /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* ── 书架卡片大小滑轮（REQ-17）──────────────────────────────── */}
        {/*
         * DOM 钩子是**验收硬契约**（qa-harness6 §6b/6c），一个都不能省：
         *  - `data-testid="shelf-size-slider"`：滑轮本体；
         *  - `role="slider"` + `aria-valuemin/max/now`：原生 `<input type=range>`
         *    **隐式** role 是 slider，但 harness 读的是**属性字符串**，
         *    没写就是 null —— 所以这里必须显式写全（还要跟 SHELF_SCALE_* 同源，
         *    否则「能拖到 250%」和「存盘夹到 200%」就会出现死区）；
         *  - `data-lp-toolbar-shelfScale`：当前百分比整数，断言读它而不是解析「120%」文案。
         */}
        <div
          data-testid="shelf-size-control"
          className="flex items-center gap-1 rounded-lg border border-ink-900/[0.06] bg-surface/80 px-1.5 py-1"
          title="拖动或点 −/+ 调整书架卡片的大小"
        >
          {/*
            −/+ 按钮（REQ-24）：每点一次走一个 `SHELF_SCALE_STEP`（当前 = 10%）。
            ★ 不能用「value - 10」这种就地算式：
              步长与夹紧必须在 core 里只有一份（`bumpShelfScale`），
              否则改步长时按钮和滑杆会分叉，而界面不会报错。
            ★ `disabled` 用 `canBumpShelfScale`（算一遍再比）而不是 `value > MIN`：
              历史数据里可能存在不在档位上的值（如 195），
              「比 MIN 大」成立但按一下并不变，按钮就成了「亮着却没反应」。
          */}
          <button
            type="button"
            data-testid="shelf-size-decrease"
            aria-label="减小书架卡片"
            disabled={!canBumpShelfScale(shelfCardScale, -1)}
            onClick={() => onShelfCardScaleChange(bumpShelfScale(shelfCardScale, -1))}
            className="flex h-5 w-5 items-center justify-center rounded text-ink-400 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <MinusIcon size={11} />
          </button>
          <input
            type="range"
            role="slider"
            min={SHELF_SCALE_MIN}
            max={SHELF_SCALE_MAX}
            step={SHELF_SCALE_STEP}
            value={shelfCardScale}
            aria-valuemin={SHELF_SCALE_MIN}
            aria-valuemax={SHELF_SCALE_MAX}
            aria-valuenow={shelfCardScale}
            aria-label="书架卡片大小"
            data-testid="shelf-size-slider"
            data-lp-toolbar-shelfScale={String(shelfCardScale)}
            onChange={(event) => onShelfCardScaleChange(Number(event.target.value))}
            className="h-1 w-[96px] cursor-pointer appearance-none rounded-full bg-scrim/10 accent-accent"
          />
          <button
            type="button"
            data-testid="shelf-size-increase"
            aria-label="增大书架卡片"
            disabled={!canBumpShelfScale(shelfCardScale, 1)}
            onClick={() => onShelfCardScaleChange(bumpShelfScale(shelfCardScale, 1))}
            className="flex h-5 w-5 items-center justify-center rounded text-ink-400 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <PlusIcon size={11} />
          </button>
          <span
            data-testid="shelf-size-value"
            className="w-9 text-right text-[11px] tabular-nums text-ink-400"
          >
            {shelfCardScale}%
          </span>
        </div>

        <button
          type="button"
          onClick={onRescan}
          disabled={scanning}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-ink-900/[0.06] bg-surface/80 px-2.5 text-[13px] text-ink-500 transition-colors duration-200 hover:text-ink-900 disabled:cursor-wait disabled:opacity-60"
        >
          <RefreshIcon size={13} className={cn(scanning && 'animate-spin')} />
          <span className="hidden sm:inline">{scanning ? '扫描中' : '重新扫描'}</span>
        </button>

        <span className="ml-auto hidden text-[11px] tabular-nums text-ink-400 md:inline">
          {shown === total ? `${total} 本` : `${shown} / ${total} 本`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按类型筛选">
        {/*
         * 收藏开关排在类型胶囊最前面、用一根细分隔线隔开：
         * 它和「漫画 / 小说」不是同一维度（一本收藏可以同时是漫画），
         * 挤在同一排没有分隔会被读成第四种类型。计数用琥珀色，与卡片角标同色。
         */}
        <button
          type="button"
          data-testid="filter-favorites"
          aria-pressed={onlyFavorites}
          onClick={() => onOnlyFavoritesChange(!onlyFavorites)}
          className={cn(
            'lp-pressable flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] transition-colors duration-200',
            onlyFavorites
              ? 'bg-amber-soft font-semibold text-amber-DEFAULT'
              : 'bg-surface/70 text-ink-500 hover:text-ink-900'
          )}
        >
          <StarIcon size={12} filled={onlyFavorites} />
          收藏
          <span
            className={cn(
              'text-[10.5px] tabular-nums',
              onlyFavorites ? 'text-amber-DEFAULT/80' : 'text-ink-300'
            )}
          >
            {favoriteCount}
          </span>
        </button>
        <span aria-hidden="true" className="h-4 w-px bg-ink-100" />
        {KIND_FILTERS.map((item) => {
          const active = kind === item.key
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={active}
              onClick={() => onKindChange(item.key)}
              className={cn(
                'lp-pressable flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] transition-colors duration-200',
                active
                  ? 'bg-accent-soft font-semibold text-accent-deep'
                  : 'bg-surface/70 text-ink-500 hover:text-ink-900'
              )}
            >
              {item.label}
              <span
                className={cn(
                  'text-[10.5px] tabular-nums',
                  active ? 'text-accent/70' : 'text-ink-300'
                )}
              >
                {kindCounts[item.key]}
              </span>
            </button>
          )
        })}
      </div>

      {/*
       * 格式筛选：只在库里真的有 ≥ 2 种格式时才出这一排 —— 清一色 CBZ 的库
       * 摆一排只有一个能点的胶囊，纯噪音。点了没反应的控件比没有控件更糟。
       */}
      {formatChips.length >= 2 || formatFilter !== null ? (
        <div
          data-testid="format-chips"
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="按格式筛选"
        >
          {formatFilter !== null ? (
            <button
              type="button"
              data-testid="format-clear"
              onClick={() => onFormatFilterChange(null)}
              className="lp-pressable flex h-7 items-center gap-1 rounded-full bg-ink-900/[0.05] px-2.5 text-[12px] text-ink-500 transition-colors duration-200 hover:text-ink-900"
            >
              <XIcon size={11} />
              全部格式
            </button>
          ) : null}
          {formatChips.map((item) => {
            const active = formatFilter === item.key
            return (
              <button
                key={item.key}
                type="button"
                data-format={item.key}
                aria-pressed={active}
                onClick={() => onFormatFilterChange(active ? null : item.key)}
                className={cn(
                  'lp-pressable flex h-7 items-center gap-1.5 rounded-full px-2.5 font-mono text-[11.5px] tracking-wide transition-colors duration-200',
                  active
                    ? 'bg-accent-soft font-semibold text-accent-deep'
                    : 'bg-surface/70 text-ink-500 hover:text-ink-900'
                )}
              >
                {item.label}
                <span
                  className={cn(
                    'font-sans text-[10.5px] tabular-nums',
                    active ? 'text-accent/70' : 'text-ink-300'
                  )}
                >
                  {item.count}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}

      {showTagFilters && tags.length > 0 ? (
        <div
          data-testid="tag-chips"
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="按标签筛选"
        >
          {activeTag !== null ? (
            <button
              type="button"
              onClick={() => onTagChange(null)}
              className="lp-pressable flex h-7 items-center rounded-full bg-ink-900/[0.05] px-2.5 text-[12px] text-ink-500 transition-colors duration-200 hover:text-ink-900"
            >
              清除标签筛选
            </button>
          ) : null}
          {tags.map((tag) => {
            const active = activeTag === tag.id
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={active}
                onClick={() => onTagChange(active ? null : tag.id)}
                className={cn(
                  'lp-pressable flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] transition-colors duration-200',
                  active
                    ? 'bg-accent-soft font-semibold text-accent-deep'
                    : 'bg-surface/70 text-ink-400 hover:text-ink-900'
                )}
              >
                {tag.name}
                <span
                  className={cn(
                    'text-[10.5px] tabular-nums',
                    active ? 'text-accent/70' : 'text-ink-300'
                  )}
                >
                  {tag.count}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
