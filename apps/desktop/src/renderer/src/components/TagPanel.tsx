import { useCallback, useMemo, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import type { TagNode } from '@reader/core'
import { compareNames } from '@reader/core'
import { ChevronRightIcon, PlusIcon, SubtreeIcon, TrashIcon } from './icons'
import { ConfirmDialog } from './ConfirmDialog'

interface TagPanelProps {
  onClose(): void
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

export function TagPanel({ onClose }: TagPanelProps): JSX.Element {
  const tags = useAppStore((state) => state.tags)
  const books = useAppStore((state) => state.books)
  const createTag = useAppStore((state) => state.createTag)
  const deleteTag = useAppStore((state) => state.deleteTag)
  const setShelfView = useAppStore((state) => state.setShelfView)

  const [draft, setDraft] = useState('')
  /** 正在给哪个标签加子级；null = 建顶级 */
  const [parentOf, setParentOf] = useState<string | null>(null)
  /** 待删除标签：用应用内弹窗确认，不再走 window.confirm */
  const [pendingDelete, setPendingDelete] = useState<TagNode | null>(null)

  const tree = useMemo(() => buildTree(tags), [tags])

  /** 每个标签（含后代）关联的书数 */
  const counts = useMemo(() => {
    const byId = new Map(tags.map((tag) => [tag.id, tag]))
    const childrenOf = new Map<string, string[]>()
    for (const tag of tags) {
      if (tag.parentId === null) continue
      const list = childrenOf.get(tag.parentId) ?? []
      list.push(tag.id)
      childrenOf.set(tag.parentId, list)
    }
    const descendants = (id: string): string[] => {
      const out = [id]
      const stack = [id]
      while (stack.length > 0) {
        const current = stack.pop()
        if (current === undefined) break
        for (const child of childrenOf.get(current) ?? []) {
          out.push(child)
          stack.push(child)
        }
      }
      return out
    }
    const map = new Map<string, number>()
    for (const book of books) {
      const ids = book.tagIds
      if (ids.length === 0) continue
      const hit = new Set<string>()
      for (const id of ids) {
        for (const d of descendants(id)) hit.add(d)
      }
      for (const id of hit) map.set(id, (map.get(id) ?? 0) + 1)
    }
    void byId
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

  const deleteMessage = useMemo(() => {
    if (pendingDelete === null) return ''
    const count = counts.get(pendingDelete.id) ?? 0
    return count > 0
      ? `关联的 ${count} 本书会解除这个标签，书本身保留。`
      : '删除后无法恢复。'
  }, [counts, pendingDelete])

  const renderNodes = (nodes: TagTreeNode[]): JSX.Element[] =>
    nodes.flatMap((node) => [
      <div
        key={node.tag.id}
        className="group flex items-center gap-1.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-ink-900/[0.035]"
        style={{ paddingLeft: `${8 + node.depth * 14}px` }}
      >
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink-700" title={node.tag.name}>
          {node.tag.name}
        </span>
        <span className="text-[10.5px] tabular-nums text-ink-400">{counts.get(node.tag.id) ?? 0}</span>
        <button
          type="button"
          onClick={() => {
            setParentOf(node.tag.id)
            setDraft('')
          }}
          title="加子标签"
          aria-label={`给 ${node.tag.name} 加子标签`}
          className="flex h-5 w-5 items-center justify-center rounded text-ink-300 opacity-0 transition-opacity hover:bg-ink-900/[0.06] hover:text-ink-700 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <SubtreeIcon size={12} />
        </button>
        <button
          type="button"
          onClick={() => handleDelete(node.tag)}
          title="删除标签"
          aria-label={`删除 ${node.tag.name}`}
          className="flex h-5 w-5 items-center justify-center rounded text-ink-300 opacity-0 transition-opacity hover:bg-ink-900/[0.06] hover:text-rose focus-visible:opacity-100 group-hover:opacity-100"
        >
          <TrashIcon size={12} />
        </button>
      </div>,
      ...renderNodes(node.children),
    ])

  return (
    <div className="flex h-full w-[300px] shrink-0 flex-col border-l border-ink-900/[0.06] bg-surface/70">
      <div className="flex items-center justify-between px-4 pb-2 pt-5">
        <h2 className="text-[15px] font-semibold tracking-tight text-ink-700">标签</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭标签面板"
          className="lp-pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
        >
          <ChevronRightIcon size={14} />
        </button>
      </div>

      <p className="px-4 text-[11px] leading-relaxed text-ink-400">
        标签可以嵌套。书可以同时挂多个标签。
      </p>

      {/* 新建：输入框 + 父级指示 */}
      <div className="mt-3 px-3">
        <div className="flex items-center gap-1.5">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleCreate()
            }}
            placeholder={parentOf === null ? '新建标签' : '新建子标签'}
            className="h-8 min-w-0 flex-1 rounded-md border border-ink-900/[0.08] bg-surface px-2 text-[12px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgb(var(--accent)_/_0.12)]"
          />
          <button
            type="button"
            onClick={() => void handleCreate()}
            title="创建标签"
            aria-label="创建标签"
            className="lp-pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-contrast transition-opacity hover:opacity-90"
          >
            <PlusIcon size={13} />
          </button>
        </div>
        {parentOf !== null ? (
          <button
            type="button"
            onClick={() => setParentOf(null)}
            className="mt-1.5 flex items-center gap-1 text-[11px] text-accent hover:opacity-70"
          >
            <SubtreeIcon size={11} />
            正在给「{tags.find((tag) => tag.id === parentOf)?.name ?? ''}」加子级 · 点此取消
          </button>
        ) : null}
      </div>

      <div className="lp-hide-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto px-2">
        {tags.length === 0 ? (
          <p className="px-2 py-8 text-center text-[12px] text-ink-400">
            还没有标签。
            <br />
            建一个，然后在书的「编辑信息」里挂上去。
          </p>
        ) : (
          renderNodes(tree)
        )}
      </div>

      <div className="border-t border-ink-900/[0.06] px-3 py-2.5">
        <button
          type="button"
          onClick={() => {
            setShelfView('tags')
            onClose()
          }}
          className="lp-pressable w-full rounded-lg bg-accent-soft py-2 text-[12px] font-semibold text-accent-deep transition-opacity hover:opacity-80"
        >
          按标签浏览书架
        </button>
        <p className="mt-1.5 text-center text-[10.5px] text-ink-400">
          提示：右键书的「编辑信息」可挂多个标签
        </p>
      </div>

      {pendingDelete !== null ? (
        <ConfirmDialog
          title="删除标签"
          message={`确定删除「${pendingDelete.name}」？\n${deleteMessage}`}
          confirmLabel="删除标签"
          danger
          testId="delete-tag-dialog"
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      ) : null}
    </div>
  )
}
