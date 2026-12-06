import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { formatBytes, formatFormat } from '@/lib/format'
import { buildTagPaths, buildTagTree, type TagTreeNode } from '@/lib/tagTree'
import { CheckIcon, PlusIcon, StarIcon, SubtreeIcon, TagIcon } from './icons'
import { t } from '@/lib/i18n'

interface BookInfoDialogProps {
  book: BookItem
  onClose(): void
}

const MAX_SUGGESTIONS = 12

/**
 * 把待添加的标签并进已有列表：忽略大小写重复，最多 12 个，单个不超过 24 字。
 * 纯函数——保存路径与失焦提交共用同一套规则。
 */
function applyTagsResult(current: string[], incoming: string[]): string[] {
  const seen = new Set(current.map((tag) => tag.toLowerCase()))
  const next = [...current]
  for (const tag of incoming) {
    if (tag.length > 24) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    next.push(tag)
    if (next.length >= 12) break
  }
  return next
}

/**
 * 书目信息编辑：多级标签（多选）/ 作者 / 系列 / 卷号。
 *
 * 标签有两条并存的路：
 *  - tagIds：多级标签树里的节点，可以多选、可以嵌套，是新标签的主入口；
 *  - tags：早期版本留下的扁平字符串标签，保留为兼容区，不再强推。
 *
 * 保存走 meta 覆盖表（store.updateMeta），此后重扫不会冲掉用户写下的内容。
 */
export function BookInfoDialog({ book, onClose }: BookInfoDialogProps): JSX.Element {
  const setMeta = useAppStore((state) => state.setMeta)
  const pushToast = useAppStore((state) => state.pushToast)
  const allBooks = useAppStore((state) => state.books)
  const allTags = useAppStore((state) => state.tags)
  const createTag = useAppStore((state) => state.createTag)

  // 对话框打开期间 store 可能刚更新过这本书（如保存成功），永远读最新版本
  const live = useMemo(
    () => allBooks.find((item) => item.id === book.id) ?? book,
    [allBooks, book]
  )

  const [tagIds, setTagIds] = useState<string[]>(() => [...live.tagIds])
  const [tags, setTags] = useState<string[]>(() => [...live.tags])
  const [author, setAuthor] = useState(live.author ?? '')
  const [series, setSeries] = useState(live.series ?? '')
  const [seriesIndex, setSeriesIndex] = useState(
    live.seriesIndex === null ? '' : String(live.seriesIndex)
  )
  const [rating, setRating] = useState<number | null>(live.rating ?? null)
  const [readingStatus, setReadingStatus] = useState<'auto' | NonNullable<BookItem['readingStatus']>>(
    live.readingStatus ?? 'auto'
  )
  const [review, setReview] = useState(live.review ?? '')
  const [draftTag, setDraftTag] = useState('')
  const [newTagName, setNewTagName] = useState('')
  const [newTagParent, setNewTagParent] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  /**
   * 标签的「真相来源」。
   * 只靠 state 会有一个真实缺陷：用户敲完标签不按回车、直接点「保存」时，
   * blur 先跑（提交草稿 → setState），click 紧随其后 —— 此时 handleSave 闭包里的
   * `tags` 还是旧值，刚敲的标签会丢。ref 与 state 同步写入即可绕开。
   */
  const tagsRef = useRef<string[]>([...live.tags])
  const tagIdsRef = useRef<string[]>([...live.tagIds])

  // 列表 IPC 不再带 review（大字段）；打开详情时补一次整本，避免保存时把已有书评清空。
  useEffect(() => {
    if (book.review !== undefined) return
    let cancelled = false
    void window.reader.library
      .get(book.id)
      .then((full) => {
        if (cancelled || full === null) return
        setReview((previous) => (previous.length === 0 ? (full.review ?? '') : previous))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [book.id, book.review])

  const applyTags = useCallback((updater: (previous: string[]) => string[]): void => {
    const next = updater(tagsRef.current)
    tagsRef.current = next
    setTags(next)
  }, [])

  const applyTagIds = useCallback((updater: (previous: string[]) => string[]): void => {
    const next = updater(tagIdsRef.current)
    tagIdsRef.current = next
    setTagIds(next)
  }, [])

  /** 标签树的完整路径（父 / 子），用于显示与新建时的父级选择 */
  const tagPaths = useMemo(() => buildTagPaths(allTags), [allTags])
  const tree = useMemo(() => buildTagTree(allTags), [allTags])

  /** 每个标签（含后代）关联的书数 —— 让人知道挂上去值不值 */
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>()
    const direct = new Map<string, number>()
    for (const item of allBooks) {
      for (const id of item.tagIds) direct.set(id, (direct.get(id) ?? 0) + 1)
    }
    // 父标签的计数 = 自身 + 所有后代
    const byId = new Map(allTags.map((tag) => [tag.id, tag]))
    const childrenOf = new Map<string, string[]>()
    for (const tag of allTags) {
      if (tag.parentId === null) continue
      const list = childrenOf.get(tag.parentId) ?? []
      list.push(tag.id)
      childrenOf.set(tag.parentId, list)
    }
    for (const tag of allTags) {
      let total = direct.get(tag.id) ?? 0
      const stack = [tag.id]
      while (stack.length > 0) {
        const current = stack.pop()
        if (current === undefined) break
        for (const child of childrenOf.get(current) ?? []) {
          total += direct.get(child) ?? 0
          stack.push(child)
        }
      }
      counts.set(tag.id, total)
    }
    void byId
    return counts
  }, [allBooks, allTags])

  /** 全库已有标签，按使用次数降序，作为快捷建议 */
  const suggestions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of allBooks) {
      for (const tag of item.tags) {
        if (!tags.includes(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SUGGESTIONS)
      .map(([name]) => name)
  }, [allBooks, tags])

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    inputRef.current?.focus()
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const commitDraft = useCallback(() => {
    const parts = draftTag
      .split(/[,，、]/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
    if (parts.length === 0) return
    applyTags((current) => applyTagsResult(current, parts))
    setDraftTag('')
  }, [applyTags, draftTag])

  const removeTag = useCallback(
    (tag: string) => {
      applyTags((current) => current.filter((item) => item !== tag))
    },
    [applyTags]
  )

  const toggleTagId = useCallback(
    (id: string) => {
      applyTagIds((current) =>
        current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
      )
    },
    [applyTagIds]
  )

  /** 即时新建标签并挂上：省掉「先去标签面板建、再回来挂」的两步 */
  const handleCreateTag = useCallback(async () => {
    const name = newTagName.trim()
    if (name.length === 0) return
    const created = await createTag(name, newTagParent)
    if (created === null) return
    setNewTagName('')
    applyTagIds((current) => (current.includes(created.id) ? current : [...current, created.id]))
  }, [applyTagIds, createTag, newTagName, newTagParent])

  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      // 草稿里还有没回车确认的标签：保存前一并算进去
      const pending = draftTag
        .split(/[,，、]/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && part.length <= 24)
      const finalTags =
        pending.length === 0
          ? tagsRef.current
          : applyTagsResult(tagsRef.current, pending)
      if (pending.length > 0) {
        tagsRef.current = finalTags
        setTags(finalTags)
      }
      const trimmedIndex = seriesIndex.trim()
      const updated = await setMeta(live.id, {
        tags: finalTags,
        tagIds: tagIdsRef.current,
        author: author.trim().length === 0 ? null : author.trim(),
        series: series.trim().length === 0 ? null : series.trim(),
        seriesIndex:
          trimmedIndex.length === 0 ? null : Math.max(0, Math.trunc(Number(trimmedIndex))),
        rating,
        review: review.trim().length === 0 ? null : review.trim(),
        readingStatus: readingStatus === 'auto' ? null : readingStatus
      })
      if (updated !== null) {
        pushToast(t('book.info.saved'), 'success')
        onClose()
      }
    } finally {
      setSaving(false)
    }
  }, [
    author,
    draftTag,
    live.id,
    onClose,
    pushToast,
    rating,
    readingStatus,
    review,
    series,
    seriesIndex,
    setMeta
  ])

  const renderTree = (nodes: TagTreeNode[]): JSX.Element[] =>
    nodes.flatMap((node) => [
      <label
        key={node.tag.id}
        className={cn(
          'flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-ink-900/[0.03]',
          tagIds.includes(node.tag.id) && 'bg-accent-soft'
        )}
        style={{ paddingLeft: `${8 + node.depth * 14}px` }}
      >
        <input
          type="checkbox"
          checked={tagIds.includes(node.tag.id)}
          onChange={() => toggleTagId(node.tag.id)}
          className="h-3.5 w-3.5 shrink-0 accent-[#007aff]"
        />
        <span
          className="min-w-0 flex-1 truncate text-[12.5px] text-ink-700"
          title={tagPaths.get(node.tag.id) ?? node.tag.name}
        >
          {node.tag.name}
        </span>
        <span className="shrink-0 text-[10.5px] tabular-nums text-ink-400">
          {tagCounts.get(node.tag.id) ?? 0}
        </span>
      </label>,
      ...renderTree(node.children),
    ])

  return (
    <div
      className="fixed inset-y-0 right-0 z-50 flex"
      onPointerDown={onClose}
    >
      <aside
        data-testid="book-info-panel"
        aria-label={live.title}
        className="lp-sheet-enter flex h-full w-[360px] max-w-full flex-col overflow-y-auto border-l border-separator bg-surface p-5 shadow-l3"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start gap-3">
          <img
            src={window.reader.coverUrl(live.id)}
            alt=""
            className="h-36 w-24 shrink-0 rounded-card bg-paper-100 object-cover shadow-l1"
            onError={(event) => {
              event.currentTarget.style.visibility = 'hidden'
            }}
          />
          <div className="min-w-0 flex-1 pt-1">
            <h2 className="line-clamp-3 text-title-3 font-semibold text-ink-900" title={live.title}>
              {live.title}
            </h2>
            <p className="mt-1.5 line-clamp-2 text-caption text-ink-300" title={live.relPath}>
              {formatFormat(live.format)}
              {live.pageCount !== null && live.pageCount > 0 ? ` · ${live.pageCount}P` : ''} ·{' '}
              {formatBytes(live.sizeBytes)}
            </p>
          </div>
        </div>

        {/* ── B9：个人评分 / 阅读状态 / 书评 ───────────────────────── */}
        <div className="mt-4 space-y-3 rounded-xl border border-ink-900/[0.06] bg-paper-50/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-[52px] shrink-0 text-[11px] font-semibold text-ink-400">
              {t('book.info.rating')}
            </span>
            <div className="flex items-center gap-0.5" role="radiogroup" aria-label={t('book.info.rating')}>
              {[1, 2, 3, 4, 5].map((value) => {
                const active = rating !== null && value <= rating
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={rating === value}
                    aria-label={t('book.rating.value', { value })}
                    data-testid={`book-rating-${value}`}
                    onClick={() => setRating(rating === value ? null : value)}
                    className={cn(
                      'flex h-6 w-6 items-center justify-center rounded transition-transform hover:scale-110',
                      active ? 'text-amber-DEFAULT' : 'text-ink-200 hover:text-amber-DEFAULT/60'
                    )}
                  >
                    <StarIcon size={17} filled={active} />
                  </button>
                )
              })}
              {rating !== null ? (
                <button
                  type="button"
                  onClick={() => setRating(null)}
                  className="ml-1 text-[10.5px] text-ink-300 hover:text-ink-600"
                >
                  {t('book.info.rating-clear')}
                </button>
              ) : null}
            </div>
            <select
              value={readingStatus}
              onChange={(event) =>
                setReadingStatus(event.target.value as typeof readingStatus)
              }
              aria-label={t('book.info.reading-status')}
              data-testid="book-reading-status"
              className="ml-auto h-7 rounded-lg border border-ink-900/10 bg-surface px-2 text-[11.5px] text-ink-600 outline-none focus:border-accent/40"
            >
              <option value="auto">{t('book.reading.auto')}</option>
              <option value="unread">{t('book.reading.unread')}</option>
              <option value="reading">{t('book.reading.reading')}</option>
              <option value="finished">{t('book.reading.finished')}</option>
              <option value="paused">{t('book.reading.paused')}</option>
            </select>
          </div>
          <textarea
            value={review}
            onChange={(event) => setReview(event.target.value)}
            placeholder={t('book.info.review-placeholder')}
            data-testid="book-review"
            maxLength={2000}
            rows={3}
            className="w-full resize-none rounded-lg border border-ink-900/10 bg-surface px-2.5 py-2 text-[12px] leading-relaxed text-ink-700 outline-none placeholder:text-ink-300 focus:border-accent/40"
          />
        </div>

        {/* ── 多级标签（多选）─────────────────────────────────────── */}
        <p className="mt-4 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-300">
          <TagIcon size={12} />
          {t('book.info.tags')}</p>

        {tagIds.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {tagIds.map((id) => (
              <span
                key={id}
                className="flex h-7 items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft pl-3 pr-2 text-[12px] text-accent-deep"
                title={tagPaths.get(id) ?? id}
              >
                {tagPaths.get(id) ?? id}
                <button
                  type="button"
                  aria-label={t('book.info.remove-tag', { get: tagPaths.get(id) ?? id })}
                  onClick={() => toggleTagId(id)}
                  className="flex h-4 w-4 items-center justify-center rounded-full transition-colors hover:bg-accent/15"
                >
                  <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
                    <path
                      d="M1.6 1.6l6.8 6.8M8.4 1.6L1.6 8.4"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {allTags.length === 0 ? (
          <p className="mt-2 rounded-lg bg-paper-100/70 px-3 py-3 text-center text-[11.5px] leading-relaxed text-ink-400">
            {t('book.info.no-tags')}</p>
        ) : (
          <div className="lp-hide-scrollbar mt-2 max-h-[168px] min-h-0 overflow-y-auto rounded-xl border border-ink-900/[0.06] bg-surface/60 p-1">
            {renderTree(tree)}
          </div>
        )}

        {/* 即时新建标签 */}
        <div className="mt-2 flex items-center gap-1.5">
          <input
            value={newTagName}
            onChange={(event) => setNewTagName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleCreateTag()
            }}
            placeholder={t('book.info.create-tag')}
            className="h-8 min-w-0 flex-1 rounded-lg border border-ink-100 bg-surface px-2.5 text-[12.5px] text-ink-900 placeholder:text-ink-300 focus:border-accent/40 focus:shadow-[0_0_0_4px_rgb(var(--accent)_/_0.08)]"
          />
          {allTags.length > 0 ? (
            <select
              value={newTagParent ?? ''}
              onChange={(event) =>
                setNewTagParent(event.target.value === '' ? null : event.target.value)
              }
              title={t('book.info.new-tag-parent')}
              className="h-8 max-w-[112px] shrink-0 rounded-lg border border-ink-100 bg-surface px-1.5 text-[11.5px] text-ink-700"
            >
              <option value="">{t('book.info.top-level')}</option>
              {allTags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tagPaths.get(tag.id) ?? tag.name}
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            onClick={() => void handleCreateTag()}
            disabled={newTagName.trim().length === 0}
            title={t('book.info.create-and-attach')}
            aria-label={t('book.info.create-and-attach')}
            className="lp-pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-contrast transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <PlusIcon size={13} />
          </button>
        </div>
        {newTagParent !== null ? (
          <button
            type="button"
            onClick={() => setNewTagParent(null)}
            className="mt-1.5 flex items-center gap-1 text-[11px] text-accent hover:opacity-70"
          >
            <SubtreeIcon size={11} />
            {t('book.info.parent-hint', { get: tagPaths.get(newTagParent) ?? '' })}</button>
        ) : null}

        {/* ── 早期版本的扁平标签（兼容区）─────────────────────────── */}
        <details className="mt-3 rounded-xl border border-ink-900/[0.06] bg-paper-50/70 px-3 py-2">
          <summary className="cursor-pointer list-none text-[11.5px] font-medium text-ink-500">
            <span className="inline-flex items-center gap-1.5">
              <CheckIcon size={11} className="text-ink-300" />
              {t('book.info.custom-tags', { count: tags.length })}</span>
          </summary>
          <div className="mt-2">
            {tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="flex h-7 items-center gap-1.5 rounded-full border border-ink-100 bg-surface pl-3 pr-2 text-[12px] text-ink-700"
                  >
                    {tag}
                    <button
                      type="button"
                      aria-label={t('book.info.remove-custom-tag', { tag: tag })}
                      onClick={() => removeTag(tag)}
                      className="flex h-4 w-4 items-center justify-center rounded-full transition-colors hover:bg-ink-900/[0.06]"
                    >
                      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
                        <path
                          d="M1.6 1.6l6.8 6.8M8.4 1.6L1.6 8.4"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <input
              ref={inputRef}
              value={draftTag}
              onChange={(event) => setDraftTag(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitDraft()
                }
              }}
              onBlur={commitDraft}
              placeholder={t('book.info.tag-input-hint')}
              className="mt-2 h-9 w-full rounded-xl border border-ink-100 bg-surface px-3 text-[13px] text-ink-900 placeholder:text-ink-300 focus:border-accent/40 focus:shadow-[0_0_0_4px_rgb(var(--accent)_/_0.08)]"
            />
            {suggestions.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {suggestions.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      applyTags((current) =>
                        current.some((item) => item.toLowerCase() === tag.toLowerCase())
                          ? current
                          : applyTagsResult(current, [tag])
                      )
                    }}
                    className="h-6 rounded-full border border-ink-100/70 bg-surface px-2.5 text-[11px] text-ink-400 transition-colors hover:border-ink-100 hover:text-ink-700"
                  >
                    + {tag}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </details>

        {/* 作者 / 系列 */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-300">
              {t('common.author')}</span>
            <input
              value={author}
              onChange={(event) => setAuthor(event.target.value)}
              placeholder={t('book.info.optional')}
              className="mt-1.5 h-9 w-full rounded-xl border border-ink-100 bg-surface px-3 text-[13px] text-ink-900 placeholder:text-ink-300 focus:border-accent/40 focus:shadow-[0_0_0_4px_rgb(var(--accent)_/_0.08)]"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-300">
              {t('book.info.series')}</span>
            <input
              value={series}
              onChange={(event) => setSeries(event.target.value)}
              placeholder={live.series ?? t('book.info.optional')}
              className="mt-1.5 h-9 w-full rounded-xl border border-ink-100 bg-surface px-3 text-[13px] text-ink-900 placeholder:text-ink-300 focus:border-accent/40 focus:shadow-[0_0_0_4px_rgb(var(--accent)_/_0.08)]"
            />
          </label>
        </div>
        <label className="mt-3 block">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-300">
            {t('book.info.volume')}</span>
          <input
            value={seriesIndex}
            onChange={(event) => setSeriesIndex(event.target.value.replace(/[^0-9]/g, ''))}
            placeholder={t('common.unknown')}
            inputMode="numeric"
            className="mt-1.5 h-9 w-full rounded-xl border border-ink-100 bg-surface px-3 text-[13px] tabular-nums text-ink-900 placeholder:text-ink-300 focus:border-accent/40 focus:shadow-[0_0_0_4px_rgb(var(--accent)_/_0.08)]"
          />
        </label>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 items-center rounded-full border border-ink-100 px-4 text-[13px] text-ink-500 transition-colors hover:text-ink-900"
          >
            {t('common.cancel')}</button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            data-testid="book-info-save"
            className={cn(
              'flex h-9 items-center rounded-full px-5 text-[13px] font-medium text-white transition-opacity',
              saving ? 'cursor-wait opacity-60' : 'hover:opacity-85'
            )}
            style={{ background: '#101014' }}
          >
            {saving ? t('book.info.saving') : t('common.save')}
          </button>
        </div>
      </aside>
    </div>
  )
}

