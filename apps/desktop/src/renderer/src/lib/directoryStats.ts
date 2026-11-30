/**
 * 目录统计：把一本书的 `groupPath` 折算成「目录 → 书数 / 总字节」。
 *
 * 为什么单独抽成纯函数：
 *  1. 这是 REQ-03.x 的口径所在（含不含未识别、算不算子目录），口径必须是
 *     **一处定义**，不能在组件里散着写；
 *  2. 纯函数能在 node 里被 verify 脚本直接断言（字节级累加错一位，
 *     界面上根本看不出来，只能靠断言钉住）；
 *  3. `App.tsx` 里那个 useMemo 就只剩「调一次函数」，依赖数组不容易写歪。
 *
 * 目录键统一用「相对挂载根的 `/` 分隔路径」，根目录是空串 `''`。
 * 举例（书籍 groupPath 与它在 map 里出现的键）：
 *
 *   ''            → ['']                        （只算根目录自己）
 *   '漫画'        → ['', '漫画']
 *   '漫画/单行本' → ['', '漫画', '漫画/单行本']
 *
 * 也就是说 **每个键的数值都含其整棵子树**：`漫画` 的 count 是漫画下
 * （含单行本、含更深层）的全部书数。理由很实际 —— 第一层目录卡上写
 * 「128 本」，点进去必须看到 128 本；如果这里只算直接子项，卡片会写
 * 「0 本」而点进去有 128 本，用户会以为统计坏了。
 */

import type { BookItem } from '@reader/core'
import { t } from '../../../shared/i18n'

/** 目录口径的一条统计：书数 + 总字节 */
export interface DirectoryStat {
  count: number
  bytes: number
}

/**
 * 一张目录卡的数据（第一层）。
 *
 * `path === ''` 是特殊的「根目录直接放着的书」桶 —— REQ §5.1 A2 要求
 * 根下散落的书不能因为「只看目录」就从界面上消失，所以给它们一张卡。
 */
export interface DirectoryEntry {
  /** 完整相对路径（`/` 分隔）；根目录桶为空串 */
  path: string
  /** 展示名：路径最后一段；根目录桶用固定文案 */
  name: string
  count: number
  bytes: number
}

/**
 * 🔴 口径开关：目录统计是否把「未识别」条目也算进去。
 *
 * **PRD REQ-03.4 明文：「该目录在当前源下的全部书数」**，第 03.5 条又要求
 * 统计不随类型/标签/关键词筛选变化。架构文档里有一句「`kind !== 'comic'`
 * 就跳过」，与 PRD 冲突 —— 已裁决按 PRD 走（全部书都算）。
 *
 * 将来若要改成「只算已识别的书」，**只改这一行的值**，全仓口径随之变化：
 * 目录卡上的 N 本、组标题上的 N 本、面包屑右侧的概要都读同一份统计。
 */
export const DIRECTORY_STATS_INCLUDE_UNSUPPORTED = true

/**
 * 一本书是否计入目录统计。
 *
 * @param book 待判断的书
 * @returns 计入返回 true
 */
export function isCountedInDirectoryStats(book: BookItem): boolean {
  return DIRECTORY_STATS_INCLUDE_UNSUPPORTED || book.kind !== 'unsupported'
}

/**
 * 一本书所在目录及其全部祖先目录的路径（由浅到深，含根 `''`）。
 *
 * @param groupPath 书的 `groupPath`（相对挂载根，`/` 分隔，根为空串）
 * @returns 例如 `'漫画/单行本'` → `['', '漫画', '漫画/单行本']`
 */
export function ancestorPathsOf(groupPath: string): string[] {
  if (groupPath === '') return ['']
  const segments = groupPath.split('/')
  const paths: string[] = ['']
  let current = ''
  for (const segment of segments) {
    current = current === '' ? segment : `${current}/${segment}`
    paths.push(current)
  }
  return paths
}

/**
 * 一本书的**顶层目录键**（`null` 层的分组键）。
 *
 * 🔴 这个函数是「两把钥匙必须对齐」的唯一实现点：
 * `App.tsx` 的 `groupKeyOf()` 在 `browsingDir === null` 时就调它，
 * `SectionHeader` 也拿它的返回值去 `statsByGroupKey` 里查表。
 * 如果这两处各写一遍 `groupPath.split('/')`，只要有一天改岔（比如一边加了
 * 前缀、一边没加），症状是**分组标题静默显示 0 本** —— 不抛错、不报错，
 * 只是数字不对，最难查。所以这里只许有一份实现。
 *
 * @param groupPath 书的 `groupPath`
 * @returns 第一段；根目录下的书返回空串
 */
export function topLevelDirOf(groupPath: string): string {
  if (groupPath === '') return ''
  return groupPath.split('/')[0] ?? ''
}

/**
 * 构建目录统计。
 *
 * **必须只依赖「当前源的书」**（`sourceBooks`）。一旦把 `kind` / `activeTag` /
 * 关键词也算进来，筛选一变统计就变，REQ-03.5 要求的「统计口径不受筛选影响」
 * 就退化成「跟着筛选跳数字」。
 *
 * @param books 当前挂载源下的全部书（不要传已筛选的子集）
 * @returns 目录路径 → {count, bytes}，每个键都含其整棵子树
 */
export function buildDirectoryStats(books: readonly BookItem[]): Map<string, DirectoryStat> {
  const stats = new Map<string, DirectoryStat>()
  for (const book of books) {
    if (!isCountedInDirectoryStats(book)) continue
    const sizeBytes = Number.isFinite(book.sizeBytes) ? book.sizeBytes : 0
    for (const path of ancestorPathsOf(book.groupPath)) {
      const entry = stats.get(path)
      if (entry === undefined) {
        stats.set(path, { count: 1, bytes: sizeBytes })
      } else {
        entry.count += 1
        entry.bytes += sizeBytes
      }
    }
  }
  return stats
}

/**
 * 根目录下「直接放着」的书（不含子目录里的）。
 *
 * 这部分书不属于任何子目录卡，必须单独聚一张卡，否则第一层看不见它们 ——
 * 用户会以为书丢了（§5.1 A2 明确点名的坑）。
 *
 * @param books 当前源下的全部书
 * @returns 根目录直接放着的书的统计
 */
export function buildRootBucketStat(books: readonly BookItem[]): DirectoryStat {
  let count = 0
  let bytes = 0
  for (const book of books) {
    if (book.groupPath !== '' || !isCountedInDirectoryStats(book)) continue
    count += 1
    bytes += Number.isFinite(book.sizeBytes) ? book.sizeBytes : 0
  }
  return { count, bytes }
}

/**
 * 路径的最后一段（目录卡的展示名）。
 *
 * @param path 完整相对路径
 * @returns 最后一段；空串输入返回空串
 */
export function lastSegmentOf(path: string): string {
  if (path === '') return ''
  const segments = path.split('/')
  return segments[segments.length - 1] ?? path
}

/**
 * 列出第一层的目录卡（只取直接子目录，不递归铺平）。
 *
 * @param stats    `buildDirectoryStats` 的结果
 * @param rootStat `buildRootBucketStat` 的结果
 * @param compare  名称比较器（传 core 的 natCompare 保持一致的自然序）
 * @returns 直接子目录按名称排序；根目录桶（非空时）排在最后
 */
export function firstLevelEntries(
  stats: Map<string, DirectoryStat>,
  rootStat: DirectoryStat,
  compare: (left: string, right: string) => number
): DirectoryEntry[] {
  const entries: DirectoryEntry[] = []
  for (const [path, stat] of stats) {
    // 只要直接子目录：更深层的路径由第二层分组负责
    if (path === '' || path.includes('/')) continue
    if (stat.count === 0) continue
    entries.push({ path, name: lastSegmentOf(path), count: stat.count, bytes: stat.bytes })
  }
  entries.sort((left, right) => compare(left.name, right.name))
  if (rootStat.count > 0) {
    entries.push({
      path: '',
      name: t('shelf.group.root-books'),
      count: rootStat.count,
      bytes: rootStat.bytes
    })
  }
  return entries
}

/**
 * 书是否落在当前浏览目录的子树里。
 *
 * `browsingDir === null` 表示「第一层」（不按目录收窄）。
 * `browsingDir === ''` 是根目录桶：**只含直接放在根下的书**，
 * 不能写成 `startsWith('')`（那样等于全通过，根目录桶会把整个书库都列出来）。
 *
 * @param groupPath   书的目录
 * @param browsingDir 当前浏览的目录（null = 第一层）
 * @returns 是否纳入当前层
 */
export function isInBrowsingDir(groupPath: string, browsingDir: string | null): boolean {
  if (browsingDir === null) return true
  if (browsingDir === '') return groupPath === ''
  return groupPath === browsingDir || groupPath.startsWith(`${browsingDir}/`)
}

/**
 * 第二层的分组键：相对当前浏览目录的**下一级**目录。
 *
 * 直接放在当前目录下的书归入「当前目录自己」这一组（键 = 当前目录完整路径），
 * 这样组标题就是当前目录的名字，不会出现一堆「未分组」。
 *
 * @param groupPath   书的目录
 * @param browsingDir 当前浏览的目录（调用前应已用 `isInBrowsingDir` 过滤）
 * @returns 分组键（完整路径）
 */
export function nextLevelKeyOf(groupPath: string, browsingDir: string): string {
  if (browsingDir === '') return ''
  if (groupPath === browsingDir) return browsingDir
  if (!groupPath.startsWith(`${browsingDir}/`)) return browsingDir
  const rest = groupPath.slice(browsingDir.length + 1)
  const next = rest.split('/')[0] ?? ''
  return next === '' ? browsingDir : `${browsingDir}/${next}`
}

/**
 * 还有下级目录的目录集合（「进入此目录」按钮的渲染条件）。
 *
 * 为什么需要它：两层导航只能覆盖 `a/b` 这种深度，`a/b/c` 的书会被并进
 * `a/b` 那一组，第三级永远进不去（REQ-02.4 要求展开到第 3 级时可见）。
 * 组标题右侧加一个独立的 `›` 按钮就能逐级向下 —— 但按钮不能对**叶子目录**
 * 也渲染：点进去只会看到与刚才完全一样的一屏书，看起来像没生效。
 *
 * 判定与 `groupKeyOf` **同源**：`stats` 的键就是「有书直接放着的目录」及其
 * 全部祖先，所以「`key` 是某个更长键的祖先」等价于「`key` 下有子目录」。
 * 这里用一遍遍历生成，不做 O(组数 × 键数) 的两两比较。
 *
 * @param stats `buildDirectoryStats` 的结果
 * @returns 含子目录的路径集合（不含根、不含空串）
 */
export function buildDrillableDirs(stats: ReadonlyMap<string, DirectoryStat>): Set<string> {
  const dirs = new Set<string>()
  for (const path of stats.keys()) {
    if (path === '') continue
    const segments = path.split('/')
    // 只登记严格祖先：path 自己不算「有子目录」
    let prefix = ''
    for (let index = 0; index < segments.length - 1; index += 1) {
      const segment = segments[index] ?? ''
      if (segment === '') continue
      prefix = prefix === '' ? segment : `${prefix}/${segment}`
      dirs.add(prefix)
    }
  }
  return dirs
}
