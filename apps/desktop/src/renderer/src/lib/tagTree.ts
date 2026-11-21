import type { TagNode } from '@reader/core'
import { compareNames } from '@reader/core'

/**
 * 标签树工具（渲染层）。
 *
 * 主进程 libraryStore 里有等价的 tagPath / descendantIds，但渲染层拿不到
 * 那个实例；这里按同一套规则重新算一遍，保证「界面显示的层级」和
 * 「主进程认的层级」是同一件事。
 */

export interface TagTreeNode {
  tag: TagNode
  depth: number
  children: TagTreeNode[]
}

/** parentId → 子节点 id 列表 */
export function childrenIndex(tags: readonly TagNode[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const tag of tags) {
    if (tag.parentId === null) continue
    const list = map.get(tag.parentId)
    if (list === undefined) map.set(tag.parentId, [tag.id])
    else list.push(tag.id)
  }
  return map
}

/**
 * 标签 id → 祖先链（从顶级到自身）。
 *
 * parentId 指向不存在节点时（理论上主进程 sanitize 已降级为顶级），
 * 视为顶级，不会丢标签。
 */
export function ancestorChain(
  tagId: string,
  byId: Map<string, TagNode>
): TagNode[] {
  const chain: TagNode[] = []
  const seen = new Set<string>()
  let current = byId.get(tagId)
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id)
    chain.unshift(current)
    current = current.parentId === null ? undefined : byId.get(current.parentId)
  }
  return chain
}

/** 标签 id → 完整路径文本（`父 / 子`）。 */
export function buildTagPaths(tags: readonly TagNode[]): Map<string, string> {
  const byId = new Map(tags.map((tag) => [tag.id, tag]))
  const paths = new Map<string, string>()
  for (const tag of tags) {
    const chain = ancestorChain(tag.id, byId)
    paths.set(tag.id, chain.map((item) => item.name).join(' / '))
  }
  return paths
}

/** 标签 id → 顶级祖先 id。用于「按标签分组」时把书归到根分类下。 */
export function buildRootAncestors(tags: readonly TagNode[]): Map<string, string> {
  const byId = new Map(tags.map((tag) => [tag.id, tag]))
  const roots = new Map<string, string>()
  for (const tag of tags) {
    const chain = ancestorChain(tag.id, byId)
    roots.set(tag.id, chain[0]?.id ?? tag.id)
  }
  return roots
}

/** 标签 id → 全部后代（含自身）。 */
export function buildDescendants(tags: readonly TagNode[]): Map<string, Set<string>> {
  const children = childrenIndex(tags)
  const map = new Map<string, Set<string>>()
  for (const tag of tags) {
    const out = new Set<string>([tag.id])
    const stack = [tag.id]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined) break
      for (const child of children.get(current) ?? []) {
        out.add(child)
        stack.push(child)
      }
    }
    map.set(tag.id, out)
  }
  return map
}

/** 把扁平标签数组拼成树（按名称自然序）。 */
export function buildTagTree(tags: readonly TagNode[]): TagTreeNode[] {
  const byId = new Map(
    tags.map((tag) => [tag.id, { tag, depth: 0, children: [] as TagTreeNode[] }])
  )
  const roots: TagTreeNode[] = []
  for (const node of byId.values()) {
    const parent = node.tag.parentId === null ? undefined : byId.get(node.tag.parentId)
    if (parent === undefined) roots.push(node)
    else parent.children.push(node)
  }
  const sortRec = (nodes: TagTreeNode[]): void => {
    nodes.sort((a, b) => compareNames(a.tag.name, b.tag.name))
    for (const node of nodes) sortRec(node.children)
  }
  sortRec(roots)
  const assignDepth = (nodes: TagTreeNode[], depth: number): void => {
    for (const node of nodes) {
      node.depth = depth
      assignDepth(node.children, depth + 1)
    }
  }
  assignDepth(roots, 0)
  return roots
}
