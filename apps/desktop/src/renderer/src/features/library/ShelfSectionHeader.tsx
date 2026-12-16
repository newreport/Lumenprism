import { ChevronRightIcon, MinusIcon, PlusIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import { formatBytes } from '@/lib/format'
import { t } from '@/lib/i18n'
export function SectionHeader({
  title,
  count,
  part,
  parts,
  bytes,
  rendered,
  collapsed,
  full,
  groupKey,
  canDrill,
  onToggle,
  onToggleFull,
  onDrill
}: {
  title: string
  count: number
  /** 目录分页：当前是这一组的第几片（1 基），不切分时为 undefined */
  part?: number
  /** 目录分页：这一组一共几片 */
  parts?: number
  /**
   * 本组总字节（REQ-03.2：**每个**分组标题旁都要显示，无视图条件）。
   *
   * 两个来源、同一个口径含义「这一组一共多大」：
   *  - 目录视图 → `statsByGroupKey`（来源口径：含子树、含未识别、不受筛选影响）；
   *  - 标签 / 合集视图 → `groupTotals`（当前 `visibleBooks` 口径，随筛选变化，
   *    这就是 REQ-03.8 要的行为）。
   * 永远不是 null —— 没有"没有字节口径"这回事。
   */
  bytes: number
  /** 本组本次已经铺出来的条数（分批裁剪后），不能读 section.books.length */
  rendered: number
  collapsed: boolean
  /** 是否被 ⊞ 强制全开 */
  full: boolean
  groupKey: string
  /** 该组还能继续往下钻（目录视图、且不是当前目录自己） */
  canDrill: boolean
  onToggle(): void
  onToggleFull(): void
  onDrill(): void
}): JSX.Element {
  return (
    <div
      data-testid="group-header"
      data-group={groupKey}
      data-collapsed={collapsed ? 'true' : 'false'}
      /*
       * 原始数值直接挂在属性上，**不解析中文文案**。
       * `N 本 · X GB` 里的数字会随 i18n 与格式化（REQ-03.7 走 Intl）变样，
       * 断言读文案等于让「翻译改动」和「聚合口径坏了」在日志里长得一样。
       * `data-bytes` **恒存在**（REQ-03.2 没有视图条件）：属性缺省会逼着断言
       * 回去解析文案，那正是这条规矩要禁掉的事。
       */
      data-count={count}
      data-part={part}
      data-parts={parts}
      data-bytes={bytes}
      /*
       * `data-count` / `data-bytes` / `data-rendered` 三个数不是重复的，别合并：
       *   - `data-count`    = 这一组**一共**多少本（目录视图走聚合口径，含子树、
       *                       不受筛选影响；其它视图 = 当前筛选后的本组书数）；
       *   - `data-bytes`    = 同一口径的总字节（原始字节，恒存在）；
       *   - `data-rendered` = 这一次**真的铺出来**多少条（分批裁剪 + 折叠之后）。
       *
       * 「N 本必须用聚合值，不能用 section.books.length」这条验收，判据正是
       * `data-count !== data-rendered`（2500 vs 120）而书卡数 === data-rendered。
       * 三个数如果只留一个，这条就没有可断言的落点了。
       */
      data-rendered={rendered}
      className="lp-group-header col-span-full mb-1.5 mt-4 flex items-center gap-2 first:mt-0"
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        title={collapsed ? t('shelf.group.expand') : t('shelf.group.collapse')}
        className="lp-group-title-btn lp-pressable flex items-baseline gap-2 rounded-control px-1 py-0.5 text-left transition-colors hover:bg-cream"
      >
        <ChevronRightIcon
          size={11}
          className={cn(
            'shrink-0 self-center text-ink-300 transition-transform duration-200',
            collapsed ? null : 'rotate-90'
          )}
        />
        <h2 className="lp-group-title-text text-headline font-semibold tracking-tight text-ink-700">{title}</h2>
        {part !== undefined && parts !== undefined && parts > 1 ? (
          <span
            data-testid="group-part"
            className="shrink-0 rounded-pill border-2 border-ink-900 bg-cream px-2 py-0.5 text-caption tabular-nums text-ink-700"
          >
            {part > 1
              ? t('shelf.group.part-continued', { part: part, parts: parts })
              : t('shelf.group.part', { part: part, parts: parts })}
          </span>
        ) : null}
        {/* REQ-03.2：数量与大小一起显示，四态（展开/折叠 × 各视图）都一样 */}
        <span className="text-caption tabular-nums text-ink-400">
          {t('shelf.folder.stat', { count: count, bytes: formatBytes(bytes) })}</span>
        {collapsed ? (
          <span className="text-caption text-ink-300">{t('shelf.group.collapsed-hint')}</span>
        ) : rendered < count ? (
          <span data-testid="group-rendered" className="text-caption tabular-nums text-ink-300">
            {t('shelf.group.rendered', { rendered: rendered, count: count })}</span>
        ) : null}
      </button>

      <span className="lp-group-spacer h-px flex-1 bg-ink-100/70" />

      <button
        type="button"
        data-testid="group-toggle"
        data-full={full ? 'true' : 'false'}
        aria-pressed={full}
        onClick={onToggleFull}
        title={full ? t('shelf.group.collapse-default') : t('shelf.group.expand-all')}
        aria-label={full ? t('shelf.group.collapse-title', { title: title }) : t('shelf.group.expand-title', { title: title })}
        className="lp-tap lp-pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-ink-900 bg-surface text-ink-700 transition-[transform,box-shadow] duration-hover ease-ios hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm"
      >
        {full ? <MinusIcon size={11} /> : <PlusIcon size={11} />}
      </button>

      {/*
       * 「进入此目录」= 钻取，与折叠**职责分离**：
       * 点标题是折叠 / 展开，点这里是下一层。合成一个按钮的话，
       * 用户想折叠时会莫名钻进一个空目录（或反之），而且第三级永远进不去
       * （REQ-02.4 要求 `a/b/c` 的书在展开到第 3 级时可见）。
       * 只在目录视图、且该组真的有子目录时渲染。
       */}
      {canDrill ? (
        <button
          type="button"
          data-testid="group-drill"
          data-dir={groupKey}
          onClick={onDrill}
          title={t('shelf.group.enter', { title: title })}
          aria-label={t('shelf.group.enter-dir', { title: title })}
          className="lp-tap lp-pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-ink-900 bg-surface text-ink-700 transition-[transform,box-shadow] duration-hover ease-ios hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm"
        >
          <ChevronRightIcon size={12} />
        </button>
      ) : null}
    </div>
  )
}

