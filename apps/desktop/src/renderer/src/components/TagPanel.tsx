import { useCallback, useMemo, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import type { TagNode } from '@reader/core'
import { compareNames } from '@reader/core'
import { ChevronRightIcon, EditIcon, MergeIcon, PlusIcon, SubtreeIcon, TrashIcon } from './icons'
import { ConfirmDialog } from './ConfirmDialog'
import { t, useT } from '@/lib/i18n'
import { buildDescendants } from '@/lib/tagTree'
import { useTouchLayout } from '@/lib/useLayoutTier'

interface TagPanelProps {
  onClose?(): void
  /**
   * drawer = 书库侧栏抽屉（默认，保留关闭按钮与固定 300px 宽）；
   * picker = 整理页左侧选择器（不显示关闭按钮，宽度交给父容器）。
   */
  mode?: 'drawer' | 'picker'
}

interface TagTreeNode {
  tag: TagNode
  depth: number
  children: TagTreeNode[]
}

/**
 * 把扁平的标签数组拼成树。
 *
 * parentId 指向不存在节点的标签（理论上 sanitize 时已降级为顶级）
 * 会被当作顶级处理，不会丢。
 */
function buildTree(tags: TagNode[]): TagTreeNode[] {
  const byId = new Map(tags.map((tag) => [tag.id, { tag, depth: 0, children: [] as TagTreeNode[] }]))
  const roots: TagTreeNode[] = []
  for (const node of byId.values()) {
    const parent = node.tag.parentId === null ? undefined : byId.get(node.tag.parentId)
    if (parent === undefined) roots.push(node)
    else parent.children.push(node)
  }
  const sortRec = (nodes: TagTreeNode[]): void => {
    nodes.sort((a, b) => compareNames(a.tag.name, b.tag.name))
    for (const node of nodes) {
      node.depth = 0
      sortRec(node.children)
    }
  }
  sortRec(roots)
  // 深度计算：递归下发
  const assignDepth = (nodes: TagTreeNode[], depth: number): void => {
    for (const node of nodes) {
      node.depth = depth
      assignDepth(node.children, depth + 1)
    }
  }
  assignDepth(roots, 0)
  return roots
}

export function TagPanel({ onClose, mode = 'drawer' }: TagPanelProps): JSX.Element {
  const picker = mode === 'picker'
  /**
   * 手机树：子页胶囊已写「标签」，同名标题与说明真删（不是 CSS 隐藏）。
   * `touchLayout` 是「在手机树上」的原始判定，`touch` 是「抽屉变体且在手机树上」——
   * picker 变体（整理页标签子页）也要按手机树去掉 h2，所以两者分开。
   */
  const touchLayout = useTouchLayout()
  const touch = touchLayout && !picker
  // 删除确认文案是 useMemo 缓存出来的，必须跟着语言变化重建
  const t = useT()
  const tags = useAppStore((state) => state.tags)
  const books = useAppStore((state) => state.books)
  const createTag = useAppStore((state) => state.createTag)
  const renameTag = useAppStore((state) => state.renameTag)
  const mergeTags = useAppStore((state) => state.mergeTags)
  const deleteTag = useAppStore((state) => state.deleteTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const activeTag = useAppStore((state) => state.activeTag)

  const [draft, setDraft] = useState('')
  /** 正在给哪个标签加子级；null = 建顶级 */
  const [parentOf, setParentOf] = useState<string | null>(null)
  /** 待删除标签：用应用内弹窗确认，不再走 window.confirm */
  const [pendingDelete, setPendingDelete] = useState<TagNode | null>(null)
  /** B9：正在改名的标签与草稿 */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  /** B9：待合并的源标签 */
  const [mergeSource, setMergeSource] = useState<TagNode | null>(null)
  const [mergeTarget, setMergeTarget] = useState('')

  const tree = useMemo(() => buildTree(tags), [tags])

  /** 每个标签（含后代）关联的书数 */
  const counts = useMemo(() => {
    /*
     * 后代集合按 tagId 预先算好：标签树很小（几十个节点），一次预计算即可。
     * 以前是「每本书 × 每个标签」都现走一遍子树（`descendants(id)` 每次新建数组），
     * 4 千本书 × 3 标签 × 深度 5 ≈ 6 万次数组分配；`books` 引用一变就整趟重算。
     * 口径不变：父标签的计数仍然包含其全部后代标签。
     */
    const descendantsOf = buildDescendants(tags)
    const map = new Map<string, number>()
    for (const book of books) {
      const ids = book.tagIds
      if (ids.length === 0) continue
      const hit = new Set<string>()
      for (const id of ids) {
        const descendants = descendantsOf.get(id)
        if (descendants === undefined) continue
        for (const d of descendants) hit.add(d)
      }
      for (const id of hit) map.set(id, (map.get(id) ?? 0) + 1)
    }
    return map
  }, [books, tags])

  const handleCreate = useCallback(async () => {
    const name = draft.trim()
    if (name.length === 0) return
    const tag = await createTag(name, parentOf)
    if (tag !== null) {
      setDraft('')
      setParentOf(null)
    }
  }, [createTag, draft, parentOf])

  const handleDelete = useCallback((tag: TagNode) => {
    setPendingDelete(tag)
  }, [])

  const confirmDelete = useCallback(() => {
    const tag = pendingDelete
    setPendingDelete(null)
    if (tag !== null) void deleteTag(tag.id)
  }, [deleteTag, pendingDelete])

  /** 行内改名：Enter 提交，Esc 取消；名字没变直接退出。 */
  const commitRename = useCallback(
    async (tag: TagNode) => {
      const name = editingName.trim()
      setEditingId(null)
      setEditingName('')
      if (name.length === 0 || name === tag.name) return
      await renameTag(tag.id, name)
    },
    [editingName, renameTag]
  )

  const confirmMerge = useCallback(async () => {
    if (mergeSource === null || mergeTarget === '') return
    const source = mergeSource
    const target = mergeTarget
    setMergeSource(null)
    setMergeTarget('')
    await mergeTags(source.id, target)
  }, [mergeSource, mergeTags, mergeTarget])

  const deleteMessage = useMemo(() => {
    if (pendingDelete === null) return ''
    const count = counts.get(pendingDelete.id) ?? 0
    return count > 0
      ? t('tags.delete-desc', { count: count })
      : t('tags.delete-warning')
  }, [counts, pendingDelete, t])

  const renderNodes = (nodes: TagTreeNode[]): JSX.Element[] =>
    nodes.flatMap((node) => [
      <div
        key={node.tag.id}
        className={cn(
          'group flex items-center gap-1.5 rounded-control border px-2 py-1.5 transition-colors',
          picker && activeTag === node.tag.id
            ? 'border-accent bg-accent-soft/70'
            : 'border-transparent hover:bg-ink-900/[0.035]'
        )}
        style={{ paddingLeft: `${8 + node.depth * 14}px` }}
      >
        {editingId === node.tag.id ? (
          <input
            autoFocus
            value={editingName}
            onChange={(event) => setEditingName(event.target.value)}
            onBlur={() => void commitRename(node.tag)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void commitRename(node.tag)
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setEditingId(null)
                setEditingName('')
              }
            }}
            aria-label={t('tags.rename')}
            className="h-7 min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-1.5 text-footnote text-ink-700 outline-none"
          />
        ) : (
          /*
           * 标签名本身可点：点一下直接回书架，只显示挂了这个标签的书。
           * 以前只能先点底部「浏览全部标签」，再在书架里找同名分组 —— 多两步，
           * 而且分组按顶级祖先合并，子标签根本点不出来。
           */
          <button
            type="button"
            onClick={() => {
              setActiveTag(node.tag.id)
              if (!picker) onClose?.()
            }}
            aria-pressed={picker ? activeTag === node.tag.id : undefined}
            title={t('tags.filter-hint', { name: node.tag.name })}
            className={cn(
              'min-w-0 flex-1 truncate text-left text-callout hover:text-accent-deep',
              picker && activeTag === node.tag.id ? 'font-semibold text-accent-deep' : 'text-ink-700'
            )}
          >
            {node.tag.name}
          </button>
        )}
        <span className="rounded-full bg-ink-900/[0.04] px-1.5 py-[1px] text-caption tabular-nums text-ink-400">
          {counts.get(node.tag.id) ?? 0}
        </span>
        <button
          type="button"
          onClick={() => {
            setEditingId(node.tag.id)
            setEditingName(node.tag.name)
          }}
          title={t('tags.rename')}
          aria-label={t('tags.rename-name', { name: node.tag.name })}
          className="flex h-5 w-5 items-center justify-center rounded-control text-ink-300 opacity-50 transition-opacity hover:bg-ink-900/[0.06] hover:text-ink-700 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <EditIcon size={12} />
        </button>
        <button
          type="button"
          onClick={() => {
            setMergeSource(node.tag)
            setMergeTarget('')
          }}
          title={t('tags.merge')}
          aria-label={t('tags.merge-name', { name: node.tag.name })}
          className="flex h-5 w-5 items-center justify-center rounded-control text-ink-300 opacity-50 transition-opacity hover:bg-ink-900/[0.06] hover:text-ink-700 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <MergeIcon size={12} />
        </button>
        <button
          type="button"
          onClick={() => {
            setParentOf(node.tag.id)
            setDraft('')
          }}
          title={t('tags.add-child')}
          aria-label={t('tags.add-child-aria', { name: node.tag.name })}
          className="flex h-5 w-5 items-center justify-center rounded-control text-ink-300 opacity-50 transition-opacity hover:bg-ink-900/[0.06] hover:text-ink-700 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <SubtreeIcon size={12} />
        </button>
        <button
          type="button"
          onClick={() => handleDelete(node.tag)}
          title={t('tags.delete')}
          aria-label={t('tags.delete-name', { name: node.tag.name })}
          className="flex h-5 w-5 items-center justify-center rounded-control text-ink-300 opacity-50 transition-opacity hover:bg-ink-900/[0.06] hover:text-rose focus-visible:opacity-100 group-hover:opacity-100"
        >
          <TrashIcon size={12} />
        </button>
      </div>,
      ...renderNodes(node.children),
    ])

  return (
    <div
      data-testid="tag-panel"
      className={cn(
        'flex w-full min-w-0 flex-col bg-surface',
        picker ? 'max-h-[calc(var(--lp-vh)-11rem)]' : 'h-full w-[300px] shrink-0 border-l-2 border-ink-900'
      )}
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-5">
        {/* 第十四批：手机树子页胶囊已经写了「标签」，这里真删同名 h2（不再用 CSS 隐藏）。
            picker 变体（整理页左栏选择器）同样算手机树子页：胶囊已经指明当前是「标签」，
            再画一个同名 h2 就是重复标题，且会和分段条抢同一行。 */}
        {touch || (picker && touchLayout) ? null : (
          <h2 className="text-title-3 font-semibold tracking-tight text-ink-700">{t('common.tag')}</h2>
        )}
        {!picker ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('tags.close-panel')}
            className="lp-pressable flex h-7 w-7 items-center justify-center rounded-control text-ink-400 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
          >
            <ChevronRightIcon size={14} />
          </button>
        ) : null}
      </div>

      {touch ? null : (
        <p className="px-4 text-caption leading-relaxed text-ink-400">
          {t('tags.subtitle')}</p>
      )}

      {/* 新建：输入框 + 父级指示 */}
      <div className="mt-3 px-3">
        <div className="flex items-center gap-1.5">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleCreate()
            }}
            placeholder={parentOf === null ? t('tags.create') : t('tags.create-child')}
            className="h-8 min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-2 text-footnote text-ink-700 placeholder:text-ink-300 focus:border-accent focus:ring-2 focus:ring-accent/40"
          />
          <button
            type="button"
            onClick={() => void handleCreate()}
            title={t('tags.create-action')}
            aria-label={t('tags.create-action')}
            className="lp-pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-accent text-accent-contrast transition-opacity hover:opacity-90"
          >
            <PlusIcon size={13} />
          </button>
        </div>
        {parentOf !== null ? (
          <button
            type="button"
            onClick={() => setParentOf(null)}
            className="mt-1.5 flex items-center gap-1 text-caption text-accent hover:opacity-70"
          >
            <SubtreeIcon size={11} />
            {t('tags.adding-child', { find: tags.find((tag) => tag.id === parentOf)?.name ?? '' })}</button>
        ) : null}
      </div>

      {mergeSource !== null ? (
        <div
          data-testid="tag-merge-bar"
          className="mx-3 mt-2 rounded-control border-2 border-ink-900 bg-accent-soft/60 p-2"
        >
          <p className="text-caption text-ink-500">
            {t('tags.merge-hint', { name: mergeSource.name })}
          </p>
          <div className="mt-1.5 flex items-center gap-1.5">
            <select
              value={mergeTarget}
              onChange={(event) => setMergeTarget(event.target.value)}
              aria-label={t('tags.merge-target')}
              className="h-7 min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-1.5 text-caption outline-none"
            >
              <option value="">{t('tags.merge-choose')}</option>
              {tags
                .filter((tag) => tag.id !== mergeSource.id)
                .map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={mergeTarget === ''}
              onClick={() => void confirmMerge()}
              className="h-7 shrink-0 rounded-control bg-accent px-2 text-caption font-medium text-accent-contrast disabled:opacity-40"
            >
              {t('tags.merge-confirm')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMergeSource(null)
                setMergeTarget('')
              }}
              className="h-7 shrink-0 rounded-control px-2 text-caption text-ink-400 hover:text-ink-700"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : null}

      <div
        className={cn(
          'lp-hide-scrollbar mt-3 min-h-0 overflow-y-auto px-2',
          picker ? 'max-h-[calc(var(--lp-vh)-20rem)]' : 'flex-1'
        )}
      >
        {tags.length === 0 ? (
          <p className="px-2 py-8 text-center text-footnote text-ink-400">
            {t('tags.empty-title')}<br />
            {t('tags.empty-hint')}</p>
        ) : (
          renderNodes(tree)
        )}
      </div>

      <div className="border-t-2 border-dashed border-dash px-3 py-2.5">
        <p className="text-center text-caption text-ink-400">
          {t('tags.hint')}</p>
      </div>

      {pendingDelete !== null ? (
        <ConfirmDialog
          title={t('tags.delete')}
          message={t('tags.delete-confirm', { name: pendingDelete.name, deleteMessage: deleteMessage })}
          confirmLabel={t('tags.delete')}
          danger
          testId="delete-tag-dialog"
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      ) : null}
    </div>
  )
}
