/**
 * 第一层「文件夹浏览器」：**只列目录卡片，不列任何书**（PRD §5.1 A2/A3）。
 *
 * 两条硬约束直接写进结构里，而不是靠自觉：
 *  1. **REQ-20（推翻 REQ-02.7）：目录卡在**网格**分支可以叠放 1–4 张组内书的封面。**
 *     「一个目录长什么样」用一张小图比一个文件夹图标直观得多 —— 原来 REQ-02.7
 *     要求「`<img>` 数量必须为 0」，那是"目录卡不该画子书封面"的旧结论，
 *     现在改成「**可以**画，但必须是**组内真实存在的书**的封面」。
 *     仍然保留的硬约束：
 *       - 组内**没有可出图书**时，一个 `<img>` 都不许有（退回纯内联 SVG，
 *         不留空白占位、不留破图）；
 *       - **列表分支永远无图**（一行一个目录，缩略图没有位置放）；
 *       - 不得触发**全书库**封面预抽（只抽被挑中的那 1–4 本，且进视口才抽）。
 *  2. **根目录下散落的书不能丢**：它们被打成一张「根目录直接放着的书」卡
 *     （路径为空串），点进去才看得到。少了这张卡，那批书在第一层就消失了。
 *
 * 统计数字一律来自 `lib/directoryStats`（口径不受筛选影响），本组件只负责画。
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { BookItem, DirectoryLayout } from '@reader/core'
import {
  FOLDER_COVER_COUNT,
  pickRandomCovers,
  shelfGridStyle
} from '@reader/core'
import type { DirectoryEntry } from '@/lib/directoryStats'
import { formatBytes, coverGradient, coverInitial } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { cn } from '@/lib/cn'
import { useNarrowViewport } from '@/lib/useViewport'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { shelfTierColumns, shelfTierGapX, shelfTierGapY } from '../features/library/shelfGridLayout'
import { ChevronRightIcon, FolderIcon } from './icons'
import { t } from '@/lib/i18n'

interface ShelfFolderCardsProps {
  /** 直接子目录 + 根目录桶（由 `firstLevelEntries` 产出，已排好序） */
  folders: DirectoryEntry[]
  /**
   * 呈现方式（REQ-02.2 / C5）：目录层也要跟着变行。
   *
   * 只让书卡跟着变的话，用户在目录视图第一层点「列表」画面毫无变化，
   * 会认为按钮坏了 —— 必须在这一层也看出效果。
   */
  layout?: DirectoryLayout
  /**
   * 书架卡片大小（REQ-17，百分比 50–200）：目录卡网格跟着缩放。
   * 与 `ShelfGrid` 共用同一个百分比 —— 两层卡片必须同步变大变小，
   * 否则从第一层点进目录时卡片会突然跳一号。
   */
  shelfCardScale?: number
  /**
   * 是否画组内随机封面（REQ-20 / settings 的 `folderCardCover`）。
   * 不传 = 画（默认开启）。
   */
  showCover?: boolean
  /**
   * 某个目录下的书（REQ-20：用来挑随机封面）。
   *
   * 由上层按「顶层目录」聚合好传进来 —— 本组件不该自己去遍历整库。
   * 不传 = 不画封面（等价于「组内没有可出图书」）。
   */
  coverCandidatesOf?: (dir: string) => BookItem[]
  /**
   * 重掷序号（REQ-20）：参与随机种子，决定挑哪几张封面。
   *
   * 同一个序号必然挑出同一批封面（确定性），序号 +1 = 重掷一次。
   */
  coverRerollSeed?: number
  /** 点某张卡：进入该目录（根目录桶传空串） */
  onOpenDir(path: string): void
}

/**
 * 能抽封面的格式（REQ-20）。
 *
 * 「可出图书」= **有可提取封面的书**：
 *  - zip / cbz：取压缩包里的第一张图；
 *  - folder：取目录里的第一张图；
 *  - image：这张图本身就是；
 *  - epub：取 OPF 里声明的封面资源。
 *
 * **PDF 不算**：它的封面要等阅读器把首页渲染出来才回存，此刻多半还没有；
 * 把 PDF 算进去就会挑出「点了也没封面」的书，卡上留下破图。
 * txt / unknown 显然没有封面。
 */
/**
 * 能抽得出封面的容器格式。
 *
 * `'mobi'` 必须在内：本批次（REQ-19）打通了 MOBI 解析后，
 * 漫画型 MOBI（`book-type=comic`，如「昨日之歌」）是**真实的漫画书**，
 * 封面从 EXTH 201/202 或首个图片记录里取（`covers/coverService.ts` 已支持）。
 * 漏掉它 ⇒ 这类书在文件夹卡上一张封面都不出，
 * 而单本书卡却有封面 —— 同一个组里两种观感，用户会以为是坏图。
 */
const COVERABLE_FORMATS = new Set<BookItem['format']>([
  'zip',
  'cbz',
  'folder',
  'image',
  'epub',
  'mobi',
  'azw3',
  'tar',
  'cbt',
  'djvu',
  'umd'
])

/**
 * 一本书是否进入目录卡的封面候选池。
 *
 * 漫画与小说都要能出封面：`xs` 这类小说目录原来被 `kind !== 'comic'` 整条挡掉，
 * 目录卡永远只剩文件夹图标；而单本书卡上小说的封面（EPUB / MOBI / AZW3）
 * 明明已经能抽。这里把两类都放开，后面再按「有没有图」决定画真图还是占位封面。
 *
 * 不支持的内容永远不进候选池 —— 它们没有封面，也不该在目录卡上占位。
 *
 * @param book 待判断的书
 */
function isCoverCandidate(book: BookItem): boolean {
  if (book.kind === 'unsupported') return false
  if (book.kind === 'novel') return true
  return COVERABLE_FORMATS.has(book.format)
}

/**
 * 按「宽屏 / 窄屏 × 书架卡片大小」算出目录卡网格样式（REQ-17）。
 *
 * 基准宽度与间距住在 core（`SHELF_CARD_FOLDER_BASE_PX` 等四个常量），
 * 换算也在 core（`shelfGridStyle`）—— 这里只挑基准、不写算式。
 *
 * @param narrow 是否窄屏
 * @param scale  书架卡片大小（百分比）
 */
function folderGridStyleFor(narrow: boolean, scale: number): React.CSSProperties {
  return {
    display: 'grid',
    ...shelfGridStyle(scale, narrow, 'folder')
  }
}

/**
 * 列表布局：一行一个目录。
 *
 * 与 `ShelfGrid` 的 `LIST_STYLE` 同一套（flex 纵向 + 6px 间距），
 * 这样从第一层点进某个目录时，行高与间距不会突然跳一下。
 */
const LIST_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px'
}

/** 目录卡上的统计：显示格式化值，同时把原始数值挂到 `data-*` 上供断言 */
interface FolderStatProps {
  entry: DirectoryEntry
  className?: string
}

/**
 * 「N 本 · X GB」。
 *
 * 数字的**原始值**挂在目录卡的 `data-count` / `data-bytes` 上（见渲染处），
 * 这里只负责显示：QA 断言数字时不该去解析 `7.8 KB` 这种文案 —— 单位与取整规则
 * （REQ-03.7 要按 locale 格式化）一变断言就假红，而且看起来像"统计算错了"。
 *
 * @param props.entry 目录条目
 */
function FolderStat({ entry, className }: FolderStatProps): JSX.Element {
  return (
    <span className={cn('flex items-baseline gap-1 text-caption tabular-nums text-ink-400', className)}>
      <span data-testid="folder-count">{entry.count}</span>
      <span>{t('shelf.folder.count-suffix')}</span>
      <span data-testid="folder-size">{formatBytes(entry.bytes)}</span>
    </span>
  )
}

/**
 * 目录卡上的随机封面叠放（REQ-20）。
 *
 * 三条硬约束都在这里落地：
 *  1. **组内没有可出图书 → 一个 `<img>` 都不渲染**（连容器都不渲染），
 *     卡上只剩内联 SVG 的文件夹图标 —— 不留空白占位，更不留破图；
 *  2. **不预抽全书库**：只对**被挑中的那 1–3 本**调 `covers.ensure`，
 *     而且必须等这张卡**进入视口**才抽（IntersectionObserver）；
 *  3. **确定性**：挑哪几本由 `pickRandomCovers(组键, 候选, 张数, 重掷序号)` 决定，
 *     同一个重掷序号必然挑出同一批 —— 不会每帧都在换。
 *
 * 张数固定为 `FOLDER_COVER_COUNT`（3，REQ-20.1.2）：不再按组大小「动态决定几张」。
 * 卡上的位置只有三个，组里有一百本也只叠三张；「有时两张有时三张」只会让
 * 第一层的卡片墙看起来参差不齐。
 *
 * 还没抽出来的封面**先不画**（而不是画一个破图占位）：抽完再补上。
 */
interface FolderCoverStackProps {
  /** 组键（目录路径）；参与随机种子 */
  groupKey: string
  /** 组内的书 */
  candidates: BookItem[]
  /** 重掷序号 */
  seed: number
  /** 书架卡片大小（百分比）；目录卡与封面堆一起缩放 */
  scale: number
}

function FolderCoverStack({
  groupKey,
  candidates,
  seed,
  scale
}: FolderCoverStackProps): JSX.Element | null {
  /** 组内能出封面的书 —— 「可出图书」（漫画 + 小说） */
  const coverable = useMemo(
    () => candidates.filter((book) => isCoverCandidate(book)),
    [candidates]
  )

  /** 被挑中的那几本（确定性；张数固定，取候选数与 3 的较小值） */
  const picked = useMemo(
    () =>
      pickRandomCovers(
        groupKey,
        coverable,
        Math.min(FOLDER_COVER_COUNT, coverable.length),
        seed
      ),
    [coverable, groupKey, seed]
  )

  /** 已经拿到 URL 的封面（bookId → src） */
  const [resolved, setResolved] = useState<Record<string, string>>({})
  /** 抽取失败的小说：退回「文字占位封面」，而不是留空 */
  const [missing, setMissing] = useState<Record<string, true>>({})
  const hostRef = useRef<HTMLDivElement | null>(null)

  // 已经有封面缓存的书直接给 URL；没有的等进视口再抽
  useEffect(() => {
    const next: Record<string, string> = {}
    for (const book of picked) {
      if (book.coverPath != null) next[book.id] = coverSrcWithDisplay(window.reader.coverUrl(book.id))
    }
    setResolved(next)
  }, [picked])

  useEffect(() => {
    if (picked.length === 0) return
    const node = hostRef.current
    if (node === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        for (const book of picked) {
          if (book.coverPath != null) continue
          void window.reader.covers
            .ensure(book.id)
            .then((ok) => {
              if (!ok) {
                setMissing((prev) => ({ ...prev, [book.id]: true }))
                return
              }
              setResolved((prev) => ({
                ...prev,
                [book.id]: coverSrcWithDisplay(window.reader.coverUrl(book.id), Date.now())
              }))
            })
            .catch(() => {
              setMissing((prev) => ({ ...prev, [book.id]: true }))
            })
        }
      },
      { rootMargin: '200px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [picked])

  // 组内没有可出图书 → 什么都不渲染（连容器都没有）
  if (picked.length === 0) return null

  /**
   * 封面堆随书架卡片大小线性缩放。
   *
   * 原来这里写死 58×48 / 34×46 / 每张错 9px：卡片缩到 50% 时这堆图比卡还宽，
   * 拉到 200% 又显得像几片邮票。基准值保持不变，只按 `shelfCardScale` 乘一次。
   */
  const factor = Math.max(0.5, Math.min(2, scale / 100))
  const hostWidth = 58 * factor
  const hostHeight = 48 * factor
  const coverWidth = 34 * factor
  const coverHeight = 46 * factor
  const coverStep = 9 * factor

  return (
    <div
      ref={hostRef}
      data-testid="folder-covers"
      data-count={picked.length}
      data-scale={Math.round(factor * 100)}
      aria-hidden="true"
      className="pointer-events-none absolute right-2.5 top-2.5"
      style={{ height: hostHeight, width: hostWidth }}
    >
      {picked.map((book, index) => {
        const src = resolved[book.id]
        const shellStyle = {
          left: index * coverStep,
          width: coverWidth,
          height: coverHeight,
          zIndex: index
        }
        if (src !== undefined) {
          return (
            <img
              key={book.id}
              src={src}
              alt=""
              draggable={false}
              decoding="async"
              loading="lazy"
              /* 验收钩子（qa-harness6 REQ-20.1）：每张小封面自带 bookId 与来源类型。
                 漫画与小说都会进来，`kind` 如实标注。 */
              data-lp-folder-cover={book.id}
              data-lp-folder-cover-kind={book.kind}
              className="absolute bottom-0 rounded-control border-2 border-ink-900 object-cover shadow-hard-sm"
              style={shellStyle}
            />
          )
        }
        // 小说没有可提取的封面资源（典型的是一整个目录的 TXT）：
        // 画一张与书卡同款的渐变首字封面，而不是让目录卡退回文件夹图标。
        if (book.kind === 'novel' && (missing[book.id] === true || !COVERABLE_FORMATS.has(book.format))) {
          const gradient = coverGradient(book.title)
          return (
            <div
              key={book.id}
              data-lp-folder-cover={book.id}
              data-lp-folder-cover-kind={book.kind}
              data-lp-folder-cover-fallback="true"
              className="absolute bottom-0 flex items-center justify-center overflow-hidden rounded-control border-2 border-ink-900 shadow-hard-sm"
              style={
                {
                  ...shellStyle,
                  backgroundImage: `linear-gradient(150deg, ${gradient.from}, ${gradient.to})`,
                  '--lp-folder-cover-font': `${Math.max(8, 16 * factor)}px`
                } as CSSProperties
              }
            >
              <span
                className="text-[length:var(--lp-folder-cover-font)] font-semibold leading-none text-accent-contrast/85"
              >
                {coverInitial(book.title)}
              </span>
            </div>
          )
        }
        // 漫画还没抽出来 / 抽失败 → 先不画（不画破图，也不留灰框）
        return null
      })}
    </div>
  )
}

/**
 * 目录卡片墙（第一层）。
 *
 * @param props.folders          目录条目
 * @param props.layout           网格 / 列表
 * @param props.shelfCardScale   书架卡片大小（百分比）
 * @param props.showCover        是否画组内随机封面（settings 的 `folderCardCover`）
 * @param props.coverCandidatesOf 某目录下的书（挑随机封面用）
 * @param props.coverRerollSeed  重掷序号
 * @param props.onOpenDir        进入目录
 */
export function ShelfFolderCards({
  folders,
  layout = 'folder',
  shelfCardScale = 100,
  showCover = true,
  coverCandidatesOf,
  coverRerollSeed = 0,
  onOpenDir
}: ShelfFolderCardsProps): JSX.Element {
  const narrow = useNarrowViewport()
  // 结构级档位：compact/medium 的目录卡列数按实测可用宽度在 JS 里定（与 ShelfGrid
  // 同阈值，见 shelfGridLayout.ts 的 SHELF_TIER_GRID）；expanded 继续用 core 的
  // shelfGridStyle（桌面像素不变）。
  const tier = useLayoutTier()
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [gridWidth, setGridWidth] = useState(0)
  useLayoutEffect(() => {
    if (tier === 'expanded' || layout === 'list') {
      setGridWidth(0)
      return
    }
    const node = gridRef.current
    if (node === null) return
    const measure = (width: number): void => {
      setGridWidth((previous) => (Math.abs(previous - width) < 0.5 ? previous : width))
    }
    measure(node.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry !== undefined) measure(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [tier, layout])
  const tierColumns = tier === 'expanded' ? 0 : (shelfTierColumns(tier, gridWidth) ?? 2)
  const gridStyle = useMemo(() => {
    if (tier === 'expanded') return folderGridStyleFor(narrow, shelfCardScale)
    // 触控档：固定列数 + minmax(0,1fr)，实际列宽由容器宽均分（与 ShelfGrid 一致）。
    return {
      display: 'grid',
      gridTemplateColumns: `repeat(${tierColumns}, minmax(0, 1fr))`,
      columnGap: `${shelfTierGapX(tier)}px`,
      rowGap: `${shelfTierGapY(tier)}px`
    }
  }, [narrow, shelfCardScale, tier, tierColumns])

  if (layout === 'list') {
    return (
      <div style={LIST_STYLE}>
        {folders.map((folder) => (
          <button
            key={folder.path === '' ? '__root__' : folder.path}
            type="button"
            data-testid="folder-card"
            data-dir={folder.path}
            data-layout="list"
            data-count={folder.count}
            data-bytes={folder.bytes}
            onClick={() => onOpenDir(folder.path)}
            title={folder.path === '' ? folder.name : folder.path}
            className="lp-pressable flex w-full items-center gap-3 rounded-control border-2 border-ink-900 bg-surface px-2.5 py-1.5 text-left shadow-hard-sm transition-[transform,box-shadow] duration-hover ease-ios hover:-translate-x-px hover:-translate-y-px hover:shadow-hard"
          >
            <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-control bg-paper-100 text-ink-500">
              <FolderIcon size={13} />
            </span>
            <span className="min-w-0 flex-1 truncate text-callout font-medium text-ink-700">
              {folder.name}
            </span>
            <FolderStat entry={folder} className="shrink-0" />
            <ChevronRightIcon size={12} className="shrink-0 text-ink-300" />
          </button>
        ))}
      </div>
    )
  }

  return (
    <div
      ref={gridRef}
      style={gridStyle}
      className={tier === 'expanded' ? undefined : 'lp-folder-grid'}
      data-lp-folder-grid={tier === 'expanded' ? undefined : 'true'}
      data-lp-shelf-tier={tier}
      data-lp-shelf-columns={tierColumns > 0 ? String(tierColumns) : undefined}
    >
      {folders.map((folder) => (
        <button
          key={folder.path === '' ? '__root__' : folder.path}
          type="button"
          data-testid="folder-card"
          data-dir={folder.path}
          data-layout="grid"
          data-count={folder.count}
          data-bytes={folder.bytes}
          onClick={() => onOpenDir(folder.path)}
          title={folder.path === '' ? folder.name : folder.path}
          className={cn(
            'lp-pressable group relative flex flex-col items-start rounded-card border-2 border-ink-900 bg-surface text-left shadow-hard-sm transition-[transform,box-shadow] duration-hover ease-ios hover:-translate-x-px hover:-translate-y-px hover:shadow-hard',
            'hover:border-accent/40',
            narrow ? 'gap-1 p-2.5' : 'gap-1.5 p-3.5'
          )}
        >
          {/* REQ-20：组内可出图书的随机封面叠放（没有可出图书 / 开关关闭时这个组件返回 null） */}
          {showCover ? (
            <FolderCoverStack
              groupKey={folder.path === '' ? '__root__' : folder.path}
              candidates={coverCandidatesOf?.(folder.path) ?? []}
              seed={coverRerollSeed}
              scale={shelfCardScale}
            />
          ) : null}
          <span
            className={cn(
              'flex items-center justify-center rounded-control bg-paper-100 text-ink-500 transition-colors',
              'group-hover:bg-accent-soft group-hover:text-accent-deep',
              narrow ? 'h-7 w-7' : 'h-8 w-8'
            )}
          >
            <FolderIcon size={narrow ? 14 : 16} />
          </span>
          <span
            className={cn(
              'mt-0.5 line-clamp-2 w-full font-medium leading-snug text-ink-700',
              narrow ? 'text-footnote' : 'text-callout'
            )}
          >
            {folder.name}
          </span>
          <FolderStat entry={folder} />
        </button>
      ))}
    </div>
  )
}

interface ShelfBreadcrumbProps {
  /** 源名（面包屑第一级；点它回第一层） */
  sourceLabel: string
  /** 当前浏览的目录；空串表示根目录桶 */
  dir: string
  /** 当前层的统计（右侧概要） */
  stat: { count: number; bytes: number }
  onNavigate(dir: string | null): void
}

/**
 * 面包屑：`源名 / 一级 / 二级 …`，**每一级都可点回退**。
 *
 * `data-dir` 约定（供 UI 断言用）：
 *  - 第一级（源名）：`'.'` —— 语义是「回到第一层」，不是某个真实目录；
 *  - 根目录桶：`''`；
 *  - 其余：该级的完整相对路径（如 `漫画` / `漫画/单行本`）。
 *
 * @param props.sourceLabel 源名
 * @param props.dir         当前目录
 * @param props.stat        当前层「N 本 · X GB」
 * @param props.onNavigate  点击某一级（null = 回第一层）
 */
export function ShelfBreadcrumb({
  sourceLabel,
  dir,
  stat,
  onNavigate
}: ShelfBreadcrumbProps): JSX.Element {
  const segments = dir === '' ? [] : dir.split('/')
  const prefixAt = (index: number): string => segments.slice(0, index + 1).join('/')
  const isLast = (index: number): boolean => index === segments.length - 1 && dir !== ''

  return (
    <div
      data-testid="breadcrumb"
      className="mb-3 flex flex-wrap items-center gap-1 text-footnote text-ink-400"
    >
      <button
        type="button"
        data-testid="breadcrumb-node"
        data-dir="."
        onClick={() => onNavigate(null)}
        className="lp-pressable max-w-[10rem] truncate rounded px-1 py-0.5 text-ink-500 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-900"
      >
        {sourceLabel}
      </button>

      {segments.map((segment, index) => (
        <span key={prefixAt(index)} className="flex items-center gap-1">
          <ChevronRightIcon size={10} className="text-ink-300" />
          <button
            type="button"
            data-testid="breadcrumb-node"
            data-dir={prefixAt(index)}
            onClick={() => onNavigate(prefixAt(index))}
            className={cn(
              'lp-pressable max-w-[12rem] truncate rounded px-1 py-0.5 transition-colors',
              isLast(index)
                ? 'font-medium text-ink-700'
                : 'text-ink-500 hover:bg-ink-900/[0.04] hover:text-ink-900'
            )}
          >
            {segment}
          </button>
        </span>
      ))}

      {dir === '' ? (
        <span className="flex items-center gap-1">
          <ChevronRightIcon size={10} className="text-ink-300" />
          <span
            data-testid="breadcrumb-node"
            data-dir=""
            className="rounded px-1 py-0.5 font-medium text-ink-700"
          >
            {t('common.root')}</span>
        </span>
      ) : null}

      {/* 和目录卡 / 组标题一样：原始数值挂 data-*，显示值才走 formatBytes。
          断言读文案的话，「单位变了」和「统计错了」会是同一条红。 */}
      <span
        data-testid="dir-summary"
        data-count={stat.count}
        data-bytes={stat.bytes}
        className="ml-2 tabular-nums text-ink-400"
      >
        {t('shelf.folder.stat', { count: stat.count, bytes: formatBytes(stat.bytes) })}</span>
    </div>
  )
}
