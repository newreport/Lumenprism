import { useAppStore } from '@/store/appStore'

/**
 * 合集 / 标签成员关系的共用写操作。
 *
 * 桌面（OrganizeCollectionsPage / OrganizeTagsPage）与触控树
 * （features/touch-shared/organize）都通过这里操作，保证「移除成员」「批量加入」
 * 的语义、去重与刷新行为一致。只改成员关系，绝不删除书库文件。
 */
export type OrganizeMemberKind = 'tag' | 'collection'

/**
 * 移除单个成员：
 * - 标签：对该书执行「摘标签」（setTagOnBooks add=false）；
 * - 合集：用过滤后的 bookIds 整体更新（updateCollection 会刷新合集列表）。
 *
 * 合集实体不存在（已被删除）时静默返回，避免对失效 id 发写请求。
 */
export async function removeOrganizeMember(
  kind: OrganizeMemberKind,
  entityId: string,
  bookId: string
): Promise<void> {
  if (kind === 'tag') {
    await useAppStore.getState().setTagOnBooks([bookId], entityId, false)
    return
  }
  const collection = useAppStore
    .getState()
    .collections.find((item) => item.id === entityId)
  if (!collection) return
  await useAppStore.getState().updateCollection(entityId, {
    bookIds: collection.bookIds.filter((id) => id !== bookId)
  })
}

/**
 * 批量加入候选书：
 * - 标签：批量打标（setTagOnBooks add=true）；
 * - 合集：与现有 bookIds 去重合并后整体更新。
 */
export async function addOrganizeMembers(
  kind: OrganizeMemberKind,
  entityId: string,
  bookIds: readonly string[]
): Promise<void> {
  if (bookIds.length === 0) return
  if (kind === 'tag') {
    await useAppStore.getState().setTagOnBooks([...bookIds], entityId, true)
    return
  }
  const collection = useAppStore
    .getState()
    .collections.find((item) => item.id === entityId)
  if (!collection) return
  const merged = [...new Set([...collection.bookIds, ...bookIds])]
  await useAppStore.getState().updateCollection(entityId, { bookIds: merged })
}
