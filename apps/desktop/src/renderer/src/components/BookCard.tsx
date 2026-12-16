import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { BookItem, CoverSizeMode } from '@reader/core'
import { isDegradedCardWidth } from '@reader/core'
import { cn } from '@/lib/cn'
import { coverGradient, coverInitial, formatBytes, formatFormat, formatPermille } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { ensureBookCover } from '@/lib/coverQueue'
import { LONG_PRESS_MS } from '../../../shared/responsive'
import { useTouchLayout } from '@/lib/useLayoutTier'
import { BrokenFileIcon } from './icons'
import { t } from '@/lib/i18n'

interface BookCardProps {
  book: BookItem
  /** 标签的可读名（由上层按 tagIds 解析好传进来） */
  tagNames?: string[]
  /**
   * 封面尺寸模式（REQ-18）。
   *
   * - `uniform`：固定 2:3，封面按比例裁切填满；
   * - `firstPage`：卡片封面框按第一页的真实比例（`coverAspect` / 实测值）撑开，
   *   封面完整显示不裁切，不同比例的书高度自然不同。
   */
  coverSizeMode?: CoverSizeMode
  /**
   * 当前卡宽（px，REQ-17）。
   *
   * 由上层用 `shelfCardWidthPx()` 算好传进来（算式只有 core 那一份）：
   *  - 挂到根元素的 `data-lp-bookcard-width`（验收用它判断缩放是否生效）；
   *  - 小于降级阈值时改画「纯色块 + 书名首字」（REQ-17.2.8）。
   * 不传 = 不知道宽度，按可读处理（列表模式、老调用点）。
   */
  cardWidthPx?: number
  /** 封面流：只画封面，书名/格式/大小交给下方信息条，避免 3D 卡变成一整块文字板 */
  coverOnly?: boolean
  /**
   * 外层已经算好的卡片总高 / 封面框高（px）。
   *
   * 书架网格传这两个值后，卡片不再由文字内容撑高：根节点固定总高、封面框固定
   * 封面高，屏外卡片跳过绘制时滚动条长度才不会跟着内容塌陷。封面流 / 列表不传，
   * 保持原来的内容自适应。
   */
  cardHeightPx?: number
  coverHeightPx?: number
  /** 批量选择模式：单击只切换选中，不打开书 */
  selectMode?: boolean
  /** 当前是否被选中 */
  selected?: boolean
  /**
   * roving tabindex：同一网格里只有第一张卡可 Tab 到（0），其余 -1。
   * 不传 = 0（独立使用时的默认）。
   */
  tabIndex?: number
  onOpen(book: BookItem, modifiers?: { ctrlKey: boolean; shiftKey: boolean }): void
  onMenu(book: BookItem, x: number, y: number): void
}

/** 提前一屏抽取封面，滚动到卡片时图已就绪 */
const COVER_ROOT_MARGIN = '320px'
/** 抽取是 IO 操作：盘休眠 / 权限失败时给 2 次退避重试，之后永久占位 */
const COVER_RETRY_DELAY_MS = 8000
const COVER_MAX_ATTEMPTS = 3

export const BookCard = memo(function BookCard({
  book,
  tagNames = [],
  coverSizeMode = 'uniform',
  cardWidthPx,
  coverOnly = false,
  cardHeightPx,
  coverHeightPx,
  selectMode = false,
  selected = false,
  tabIndex = 0,
  onOpen,
  onMenu
}: BookCardProps): JSX.Element {
  const unsupported = book.kind === 'unsupported'
  const permille = book.progress?.permille ?? 0
  const touchLayout = useTouchLayout()

  /**
   * 卡太窄时降级为「纯色块 + 书名首字」（REQ-17.2.8）。
   *
   * 阈值判断放在 core（`isDegradedCardWidth`）：56px 这类数字只该有一份，
   * 组件里再写一遍 `width < 56` 就会和验收的阈值各说各话。
   * 卡窄到这个程度，封面已经糊成一团、书名挤成一条线 —— 信息少一点，
   * 也比「看不清的一堆碎片」强。
   */
  const degraded = cardWidthPx !== undefined && isDegradedCardWidth(cardWidthPx)

  /**
   * 这本书当前有没有可显示的封面：扫描抽出来的，或用户自己设的。
   * 两者可以只有其一 —— 自定义封面可以给一本「抽不出封面」的书补上。
   */
  const hasCover = !unsupported && (book.coverPath != null || book.coverCustom != null)
  const favorite = book.favorite === true

  const [coverSrc, setCoverSrc] = useState<string | null>(() =>
    hasCover ? coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined) : null
  )
  const [coverFailed, setCoverFailed] = useState(false)
  const [noCover, setNoCover] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [retryToken, setRetryToken] = useState(0)
  /**
   * 实测出来的封面宽高比（REQ-18）。
   *
   * 从 `<img>` 的 naturalWidth / naturalHeight 量 —— 浏览器比我们更清楚
   * 屏幕上这张图到底是什么比例，而且**不需要任何 IPC**。
   * 库里的 `book.coverAspect` 优先（那是落过盘的已知值），量出来的值兜底。
   */
  const [measuredAspect, setMeasuredAspect] = useState<number | null>(null)

  const pressTimer = useRef<number | undefined>(undefined)
  const longPressed = useRef(false)
  const coverTargetRef = useRef<HTMLDivElement | null>(null)
  const coverImgRef = useRef<HTMLImageElement | null>(null)
  const ensureStarted = useRef(false)
  const ensureAttempts = useRef(0)
  const retryTimer = useRef<number | null>(null)

  /**
   * 降级卡不画封面：一张 40px 宽的缩略图既认不出是哪本书，又要为它解一次
   * zip / epub —— 白花 IO 换一个糊图。
   */
  const showCover = !unsupported && !degraded && coverSrc !== null && !coverFailed

  /**
   * 生效的封面比例。
   *
   * 三种来源的优先级：库里记着的（`book.coverAspect`）→ 浏览器量出来的
   * （`measuredAspect`）→ 2:3 占位。拿不到比例时回退 2:3，**绝不**留空白框。
   */
  const effectiveAspect = book.coverAspect ?? measuredAspect

  /**
   * 封面加载完：量出真实比例。
   *
   * 不能只在 `firstPage` 时量：设置是异步 hydrate 的（settings.json 读回来之前
   * 组件已经渲染过一轮），首屏图片往往在模式切到 firstPage **之前**就已经
   * `load` 完了。那一刻若直接 return，`measuredAspect` 会永久为空，
   * 用户看到的第一个界面就是「按第一页大小没生效」。
   * 所以加载时无条件记录比例，渲染时再按模式决定用不用。
   */
  const handleCoverLoad = useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return
    setMeasuredAspect(image.naturalWidth / image.naturalHeight)
  }, [])

  /**
   * 模式切到 firstPage 时补量一次：
   * 图片可能早已加载完成（缓存命中 / 首屏先渲染），不会再派发 `load`。
   */
  useEffect(() => {
    if (coverSizeMode !== 'firstPage') return
    if (measuredAspect !== null) return
    const image = coverImgRef.current
    if (image === null || !image.complete) return
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return
    setMeasuredAspect(image.naturalWidth / image.naturalHeight)
  }, [coverSizeMode, measuredAspect, coverSrc])

  /**
   * REQ-18：比例还没落库时，让主进程算一次并写进 library.json。
   *
   * 存量书（封面早就在盘上、当年没记过比例）走的就是这条路径 ——
   * 主进程读封面文件反推尺寸，**不需要重扫整库**。
   * 走的是 `covers.ensure`：封面已在时它不会重复抽取，只是顺手把比例算出来。
   */
  useEffect(() => {
    if (unsupported || degraded || coverSizeMode !== 'firstPage') return
    if (book.coverAspect != null) return
    if (book.coverPath == null) return
    void ensureBookCover(book.id).catch(() => undefined)
  }, [book.coverAspect, book.coverPath, book.id, coverSizeMode, degraded, unsupported])

  // 扫描后补齐了封面路径：直接切到协议 URL，不必再抽一次
  useEffect(() => {
    if (unsupported || degraded || coverFailed) return
    if (book.coverPath != null && coverSrc === null) {
      setCoverSrc(coverSrcWithDisplay(window.reader.coverUrl(book.id)))
    }
  }, [book.coverPath, book.id, coverFailed, coverSrc, degraded, unsupported])

  /**
   * 自定义封面设置 / 恢复：换 URL 让浏览器重新取图。
   *
   * 协议路径不变（`lpcover://<id>`），主进程已经清了显示档缓存，但 Chromium
   * 自己的内存缓存不知道 —— 必须带一个新的 `v=` 才会重新请求，否则卡片
   * 会一直显示旧图，直到重启。`coverCustom` 是设置时间戳，天然每次不同；
   * 恢复原封面时它变回 null，URL 回到不带 `v` 的形态，命中的是原图缓存，正好。
   */
  const coverCustom = book.coverCustom ?? null
  useEffect(() => {
    if (unsupported || degraded) return
    if (coverCustom === null) {
      // 恢复原封面：只有原本有封面才回得去，否则清空走占位
      setCoverFailed(false)
      setCoverSrc(book.coverPath != null ? coverSrcWithDisplay(window.reader.coverUrl(book.id)) : null)
      return
    }
    setCoverFailed(false)
    setCoverSrc(coverSrcWithDisplay(window.reader.coverUrl(book.id), coverCustom))
  }, [book.coverPath, book.id, coverCustom, degraded, unsupported])

  // 进入视口才抽封面：zip / cbz 的首图需要解包，3500 本书不能一次性做
  useEffect(() => {
    if (unsupported || degraded || book.coverPath != null || book.coverCustom != null) return
    if (coverSrc !== null || coverFailed || noCover) return
    const node = coverTargetRef.current
    if (!node) return

    const scheduleRetry = (): void => {
      retryTimer.current = window.setTimeout(() => {
        retryTimer.current = null
        ensureStarted.current = false
        setRetryToken((value) => value + 1)
      }, COVER_RETRY_DELAY_MS)
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        if (ensureStarted.current) return
        ensureStarted.current = true
        ensureAttempts.current += 1
        setExtracting(true)
        Promise.resolve()
          .then(() => ensureBookCover(book.id))
          .then((ok) => {
            // false = 这本书确实没有可抽的封面；true = 已落盘
            if (ok) setCoverSrc(coverSrcWithDisplay(window.reader.coverUrl(book.id), Date.now()))
            else setNoCover(true)
          })
          .catch(() => {
            // 盘休眠 / 权限 / 读失败：退避重试，次数用尽才永久占位
            if (ensureAttempts.current < COVER_MAX_ATTEMPTS) scheduleRetry()
            else setNoCover(true)
          })
          .finally(() => setExtracting(false))
      },
      { rootMargin: COVER_ROOT_MARGIN }
    )
    observer.observe(node)
    return () => {
      observer.disconnect()
      if (retryTimer.current !== null) {
        window.clearTimeout(retryTimer.current)
        retryTimer.current = null
      }
    }
  }, [
    book.coverPath,
    book.coverCustom,
    book.id,
    coverFailed,
    coverSrc,
    noCover,
    retryToken,
    degraded,
    unsupported
  ])

  const clearTimer = useCallback(() => {
    if (pressTimer.current !== undefined) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = undefined
    }
  }, [])

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      longPressed.current = false
      const { clientX, clientY } = event
      clearTimer()
      pressTimer.current = window.setTimeout(() => {
        longPressed.current = true
        onMenu(book, clientX, clientY)
      }, LONG_PRESS_MS)
    },
    [book, clearTimer, onMenu]
  )

  const handleClick = useCallback((event: React.MouseEvent) => {
    if (longPressed.current) {
      longPressed.current = false
      return
    }
    onOpen(book, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey })
  }, [book, onOpen])

  const gradient = coverGradient(book.title)

  /**
   * 封面比例钩子（REQ-18 验收读它）：
   * 只有「按第一页大小」且比例已知时才有值，其余一律空串。
   *
   * ⚠️ 它既用于验收/诊断，也参与排版尺寸（`firstPage` 下封面框的 `aspect-ratio`）：
   * 比例未知时先按 2:3 占位，`covers.ensure` / `onLoad` 补齐后自动变成真实比例。
   */
  const aspectAttr = coverSizeMode === 'firstPage' && effectiveAspect !== null
    ? String(effectiveAspect)
    : ''
  const fixedBox = cardHeightPx !== undefined && coverHeightPx !== undefined

  return (
    <div
      data-book-card={book.id}
      /*
       * 键盘导航钩子：ShelfGrid 用 [data-book-id] 找同组卡片。
       * 书脊 / 列表行也用它，三种网格必须共用同一个属性名。
       */
      data-book-id={book.id}
      /*
       * 卡宽钩子：缩放是否真的生效，验收读这个属性，而不是去量 getBoundingClientRect
       * （后者受窗口宽度 / 缩放 / DPI 影响，跨环境不可复现）。
       */
      data-lp-bookcard-width={cardWidthPx === undefined ? undefined : String(Math.round(cardWidthPx))}
      data-lp-bookcard-aspect={aspectAttr}
      data-lp-bookcard-degraded={degraded ? 'true' : 'false'}
      data-lp-bookcard-selected={selected ? 'true' : 'false'}
      data-lp-bookcard-box-height={fixedBox ? String(Math.round(cardHeightPx)) : undefined}
      role="button"
      tabIndex={tabIndex}
      aria-label={
        selectMode
          ? `${selected ? t('shelf.select.deselect') : t('shelf.select.select')} ${book.title}`
          : unsupported
            ? t('shelf.card.unrecognized-title', { title: book.title })
            : t('shelf.card.open-title', { title: book.title })
      }
      className={cn(
        // 孟菲斯纸白卡：2px 墨线 + 硬投影，hover 抬起一格、投影加深
        'lp-pressable group cursor-pointer rounded-card border-2 border-ink-900 bg-surface p-2 shadow-hard-sm',
        coverOnly && 'p-1.5',
        // 外层已定高时，卡片自己撑满外层并把多出来的文字裁掉；不能反过来让文字撑高
        fixedBox && 'flex h-full flex-col overflow-hidden',
        'transition-[transform,box-shadow] duration-hover ease-ios',
        'hover:-translate-x-px hover:-translate-y-px hover:shadow-hard focus-visible:-translate-x-px focus-visible:-translate-y-px',
        unsupported && 'bg-cream',
        // 选中态归主题色：描边、底色与外环一起换，不再用墨黑 + 糖果色
        selected && 'border-accent bg-accent-soft ring-2 ring-accent'
      )}
      style={fixedBox ? { height: cardHeightPx } : undefined}
      onPointerDown={handlePointerDown}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onClick={handleClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(book)
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        clearTimer()
        onMenu(book, event.clientX, event.clientY)
      }}
    >
      <div
        ref={coverTargetRef}
        className={cn('pointer-events-none relative z-10', fixedBox && 'flex min-h-0 flex-1 flex-col')}
      >
        <div
          data-lp-bookcard-cover="true"
          className={cn(
            'relative overflow-hidden rounded-card bg-paper-200',
            fixedBox ? 'shrink-0' : coverSizeMode === 'firstPage' ? null : 'aspect-[2/3]',
            'transition-transform duration-300 [transition-timing-function:cubic-bezier(0.32,0.72,0,1)]',
            'group-hover:scale-[1.02]'
          )}
          style={
            fixedBox
              ? coverSizeMode === 'firstPage'
                ? { aspectRatio: `${effectiveAspect ?? 2 / 3}` }
                : { height: coverHeightPx }
              : coverSizeMode === 'firstPage'
                ? { aspectRatio: `${effectiveAspect ?? 2 / 3}` }
                : undefined
          }
        >
          {selectMode ? (
            <span
              data-testid="book-select-mark"
              className={cn(
                // 勾只在选中时画：前景色跟着选中态走，不要写成「无条件浅色 + 条件背景」，
                // 那种写法在浅色主题里会撞成同色（白勾配白底）。
                'absolute left-1.5 top-1.5 z-20 flex h-5 w-5 items-center justify-center rounded-full border-2 border-ink-900 shadow-hard-sm',
                selected ? 'border-accent bg-accent text-accent-contrast' : 'border-surface/80 bg-scrim/25'
              )}
            >
              {selected ? (
                <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                  <path
                    d="m2 6.2 2.5 2.6L10 3.4"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </svg>
              ) : null}
            </span>
          ) : favorite ? (
            /*
             * 收藏角标：琥珀色实心星 + 白色描边，压在任何封面上都读得清。
             * 选择模式下让位给左上角的勾选圈（两个角标叠在一起会糊）。
             */
            <span
              data-testid="book-favorite-mark"
              title={t('book.badge.favorited')}
              className="pointer-events-none absolute left-1.5 top-1.5 z-20 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-amber text-accent-contrast shadow-hard-sm ring-2 ring-surface/90"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"
                  fill="currentColor"
                />
              </svg>
            </span>
          ) : null}
          {unsupported ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-paper-200/70 px-3 text-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-ink-900 bg-surface text-ink-700">
                <BrokenFileIcon size={17} />
              </span>
              <span className="text-caption font-medium leading-tight text-ink-500">{t('book.badge.unrecognized')}</span>
            </div>
          ) : showCover ? (
            <img
              ref={coverImgRef}
              src={coverSrc ?? undefined}
              alt={book.title}
              draggable={false}
              loading="lazy"
              decoding="async"
              className={cn(
                'h-full w-full select-none',
                // firstPage 不裁切（object-contain）；uniform 裁切填满（object-cover）
                coverSizeMode === 'firstPage' ? 'object-contain' : 'object-cover'
              )}
              onLoad={handleCoverLoad}
              onError={() => setCoverFailed(true)}
            />
          ) : (
            <div
              className={cn(
                'relative flex h-full w-full flex-col items-center justify-center gap-1 overflow-hidden px-2',
                extracting && !degraded && 'lp-cover-shimmer'
              )}
              style={
                degraded
                  ? // 降级：**纯色块**，不叠渐变 —— 一张 40px 宽的卡上渐变只会显脏
                    { backgroundColor: gradient.from }
                  : { backgroundImage: `linear-gradient(150deg, ${gradient.from}, ${gradient.to})` }
              }
            >
              {touchLayout ? null : (
                <span
                  className={cn(
                    'font-semibold leading-none text-accent-contrast/85 drop-shadow-sm',
                    degraded ? 'text-callout' : 'text-large-title'
                  )}
                >
                  {coverInitial(book.title)}
                </span>
              )}
              {/* 降级卡上「ZIP / CBZ」这类小字挤不下，宁可不写 */}
              {degraded ? null : (
                <span className="mt-1 line-clamp-2 text-center text-caption leading-tight text-accent-contrast/70">
                  {formatFormat(book.format)}
                </span>
              )}
            </div>
          )}

          {book.needsConfirm && !unsupported ? (
            <span
              className="pointer-events-auto absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-surface/90"
              title={t('book.badge.needs-confirm-hint')}
            />
          ) : null}

          {permille > 0 ? (
            <span className="absolute inset-x-0 bottom-0 h-[3px] bg-scrim/15">
              <span
                className="block h-full rounded-r-full bg-accent transition-[width] duration-500"
                style={{ width: `${Math.max(2, Math.min(100, permille / 10))}%` }}
              />
            </span>
          ) : null}
        </div>

        {coverOnly ? null : (
        <div className={cn('lp-card-info px-0.5 pb-0.5 pt-2', fixedBox && 'min-h-0 flex-1 overflow-hidden')}>
          {degraded ? (
            /*
             * 降级卡只留「书名首字」。
             * 完整书名在这宽度下会被截成 "三…"，页数 / 大小 / 作者更是只剩数字碎片 ——
             * 与其显示一堆看不懂的残片，不如只保留「能认出是哪本书的那个字」。
             * 完整信息仍在 `aria-label` 与右键菜单里，没有丢。
             */
            <p className="truncate text-center text-caption font-semibold leading-tight text-ink-500">
              {coverInitial(book.title)}
            </p>
          ) : (
            <>
              <p className="line-clamp-2 min-h-[2.4em] text-callout font-semibold leading-snug tracking-tight text-ink-700">
                {book.title}
              </p>
              <p className="lp-card-meta mt-1 flex items-center gap-1 text-caption leading-none text-ink-400">
                <span className="shrink-0">{unsupported ? t('book.badge.unrecognized') : formatKindLabel(book.kind)}</span>
                {!unsupported && book.status !== null && book.status !== undefined ? (
                  <>
                    <span className="text-ink-300">·</span>
                    <span className="shrink-0 font-medium text-ink-500">{book.status}</span>
                  </>
                ) : null}
                {unsupported ? (
                  <>
                    <span className="text-ink-300">·</span>
                    <span className="shrink-0">{t('book.badge.needs-confirm')}</span>
                  </>
                ) : (
                  <>
                    {book.pageCount !== null && book.pageCount > 0 ? (
                      <>
                        <span className="text-ink-300">·</span>
                        <span className="shrink-0 tabular-nums" title={t('book.page-count', { count: book.pageCount })}>
                          {book.pageCount}P
                        </span>
                      </>
                    ) : null}
                    <span className="text-ink-300">·</span>
                    <span className="shrink-0 tabular-nums" title={t('book.file-size')}>
                      {formatBytes(book.sizeBytes)}
                    </span>
                  </>
                )}
              </p>
              {!unsupported && (book.author !== null || permille > 0) ? (
                <p
                  className="lp-card-author mt-1 truncate text-caption leading-none text-ink-400"
                  title={book.author ?? undefined}
                >
                  {book.author !== null ? book.author : null}
                  {book.author !== null && permille > 0 ? ' · ' : null}
                  {permille > 0 ? formatPermille(permille) : null}
                </p>
              ) : null}
              {!unsupported && (book.rating != null || book.readingStatus !== undefined) ? (
                <p className="lp-card-rating mt-1 flex items-center gap-1.5 text-caption leading-none">
                  {book.rating != null ? (
                    <span className="text-amber" title={t('book.rating.value', { value: book.rating })}>
                      {'★'.repeat(book.rating)}
                      <span className="text-ink-300">{'★'.repeat(5 - book.rating)}</span>
                    </span>
                  ) : null}
                  {book.readingStatus !== undefined ? (
                    <span className="rounded bg-ink-900/[0.05] px-1 py-[1px] text-ink-500">
                      {t(`book.reading.${book.readingStatus}`)}
                    </span>
                  ) : null}
                </p>
              ) : null}
              {/* 标签：最多显示两个，更多用 +N 折叠 */}
              {tagNames.length > 0 ? (
                <div className="mt-1.5 flex items-center gap-1 overflow-hidden">
                  {tagNames.slice(0, 2).map((name) => (
                    <span
                      key={name}
                      className="max-w-[92px] truncate rounded-control bg-accent-soft px-1.5 py-[1px] text-caption font-medium leading-[14px] text-accent-deep"
                      title={name}
                    >
                      {name}
                    </span>
                  ))}
                  {tagNames.length > 2 ? (
                    <span className="shrink-0 text-caption leading-[14px] text-ink-400">
                      +{tagNames.length - 2}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
        )}
      </div>
    </div>
  )
})

function formatKindLabel(kind: BookItem['kind']): string {
  if (kind === 'comic') return t('common.comic')
  if (kind === 'novel') return t('common.novel')
  return t('book.badge.unrecognized')
}
