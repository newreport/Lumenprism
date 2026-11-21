/**
 * 递归删除：跨协议统一的「删目录」实现。
 *
 * 为什么需要它：
 *  - SMB 的 `rmdir` **不递归**：目录里有子项就报错；
 *  - FTP 的 `DELE` 只认文件，目录要另外发 `RMD`；
 *  - WebDAV 的 `deleteFile` 对非空集合多半被服务端拒绝。
 *
 * 目录型漫画（图片夹）在真实书库里很常见，删不掉就等于「删除功能不可用」。
 *
 * 三条设计原则：
 *
 *  1. **只走 FileSystemProvider 契约**（list / stat / delete）。
 *     三个远程 provider 共用这一份实现：不会变成三份重复逻辑，
 *     也不会有某个协议绕过下面的护栏。
 *
 *  2. **先算清再动手**（plan → execute）。
 *     计划阶段只读不删：深度或条目数超限时当场抛错，**一个条目都不会被删掉**。
 *     这就是「宁可失败也不删半棵树」—— 删到一半失败对用户最糟糕：
 *     目录还在、内容没了，用户看到的是一本被掏空的漫画。
 *
 *  3. **自底向上**：先删文件，再删子目录，最后删空目录。
 *     空目录的删除仍然交给 `provider.delete`（协议层的 rmdir / RMD 干这件事）。
 *
 * 纯 TS 内核：**不 import 任何 node: 模块**，只用 FileSystemProvider 契约。
 */

import type { FileSystemProvider } from '../provider'
import type { ProviderEntry } from '../types'

export interface RecursiveDeleteOptions {
  /**
   * 深度上限（防环）。默认 16。
   *
   * 口径是**相对被删目标**的深度，不是相对挂载根：目标目录自身算 0，
   * 它的直接子目录算 1，逐层递增。所以 maxDepth=16 表示「从这本书的目录
   * 往下最多再套 16 层」，与它在挂载根下第几层**无关**（挂载根下第 20 层
   * 的书照样能删干净）。
   */
  maxDepth?: number
  /** 条目数上限（防误删整棵树）：一次最多删多少条目。默认 20000 */
  maxEntries?: number
}

/** 默认深度上限：够深，也够挡住「目录套自己」这种环。 */
const DEFAULT_MAX_DEPTH = 16

/** 默认条目数上限：一棵漫画目录树几百项，20000 足够宽松又能挡住误删整盘。 */
const DEFAULT_MAX_ENTRIES = 20000

/**
 * 正在删除中的目标（provider.id + uri）—— **纵深防御，不是主路径**。
 *
 * 正常链路根本碰不到它，因为每个 provider 的 `delete()` 都是三段式：
 *
 *   ① 试删文件（unlink / DELE / HTTP DELETE）      → 成功即返回
 *   ② 试删**空**目录（rmdir / RMD / HTTP DELETE）  → 成功即返回
 *   ③ 前两步都不行，且 `stat` 确认是目录 → 才交回本函数递归
 *
 * 所以本函数跑到「删空目录」那一步时，provider 会在 ② 用原生「删空目录」
 * 能力把它删掉并直接返回，**不会**带着同一个 uri 再进本函数 —— 也就是说
 * 正常删除不会触发这个集合（verify-v5 里 `recursive === 0` 那条断言正是在钉这一点）。
 *
 * 只有服务端连「删空目录」都不支持时（例如某些 WebDAV 实现拒绝 DELETE 集合），
 * 才会出现「同一目标第二次进来」。那种情况不是 bug 而是真实能力缺失：
 * 这里明确报错并说明原因，而不是让进程无限递归下去。
 */
const inFlight = new Set<string>()

/**
 * 递归删除一个文件或目录树。
 *
 * @param provider 目标 provider（必须实现 delete）
 * @param uri 目标 uri（不能是挂载根）
 * @param options 护栏参数
 * @returns 实际删除的条目数（文件 + 目录）
 */
export async function deleteRecursive(
  provider: FileSystemProvider,
  uri: string,
  options?: RecursiveDeleteOptions
): Promise<number> {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES

  const remove = provider.delete
  if (typeof remove !== 'function') {
    throw new Error('这个挂载源不支持删除操作')
  }
  if (isMountRoot(provider, uri)) {
    throw new Error('不能删除挂载根目录')
  }

  const key = `${provider.id}\u0000${uri}`
  if (inFlight.has(key)) {
    throw new Error(
      `删除 ${labelOf(provider, uri)} 失败：删除没有完成（同一目标重复进入，可能服务端不支持删除空目录）`
    )
  }
  inFlight.add(key)

  try {
    // 阶段一：只读，算出要删什么。超限就在这里失败，一个条目都不会被删。
    const plan = await planDeletion(provider, uri, { maxDepth, maxEntries })

    // 阶段二：按计划删。文件先、目录后（自底向上）。
    let deleted = 0
    for (const target of plan) {
      try {
        await remove.call(provider, target)
      } catch (error) {
        throw new Error(
          `删除 ${labelOf(provider, target)} 失败：${messageOf(error)}（已删除 ${deleted} 项）`
        )
      }
      deleted += 1
    }
    return deleted
  } finally {
    inFlight.delete(key)
  }
}

interface PlanLimits {
  maxDepth: number
  maxEntries: number
}

/**
 * 计划阶段：算出删除顺序，全程不删任何东西。
 *
 * 顺序：某个目录里**先文件后子目录**，目录自己排在自己的内容之后（自底向上）。
 */
async function planDeletion(
  provider: FileSystemProvider,
  uri: string,
  limits: PlanLimits
): Promise<string[]> {
  const order: string[] = []

  const entry = await provider.stat(uri)
  if (entry === null) {
    // 幂等性取舍：这里选择**抛错**而不是静默返回 0。
    // 理由：调用方（删书）需要知道「我本来要删的东西不在了」，才能决定
    // 是否顺带修书库条目；静默成功会让「文件早被别人删了」变成无声假设。
    // 但 message 必须说清是「不在了」而不是「删失败」，否则批量删除时
    // 会让人误以为磁盘出了问题。
    throw new Error(`删除 ${labelOf(provider, uri)} 失败：目标不存在（可能已被其它程序删除）`)
  }

  // 目标是文件：直接删，不需要递归。
  if (!entry.isDir) {
    order.push(uri)
    return order
  }

  await collectDirectory(provider, uri, 0, limits, order)
  return order
}

/**
 * 把一个目录（及其子树）铺进删除序列。
 *
 * @param depth 当前目录的层级，**相对被删目标**：被删目标自身是 0，
 *        它的直接子目录是 1，逐层递增。与挂载根无关 —— 一本书挂在
 *        挂载根下第 20 层，它的 maxDepth 仍然从 0 起算。
 */
async function collectDirectory(
  provider: FileSystemProvider,
  dirUri: string,
  depth: number,
  limits: PlanLimits,
  order: string[]
): Promise<void> {
  const children = await provider.list(dirUri)

  const files: ProviderEntry[] = []
  const directories: ProviderEntry[] = []
  for (const child of children) {
    if (child.isDir) directories.push(child)
    else files.push(child)
  }

  // 先文件：文件删掉不影响目录结构，可以放心批量删。
  for (const file of files) {
    pushEntry(provider, order, limits, file.uri)
  }

  // 再子目录：递归到底之后再删目录自己。
  for (const directory of directories) {
    const childDepth = depth + 1
    if (childDepth > limits.maxDepth) {
      throw new Error(
        `删除 ${labelOf(provider, directory.uri)} 失败：目录层级超过上限 ${limits.maxDepth}（已删除 0 项）`
      )
    }
    await collectDirectory(provider, directory.uri, childDepth, limits, order)
  }

  // 最后才轮到目录自己（此时它已经空了）。
  pushEntry(provider, order, limits, dirUri)
}

/** 往序列里加一项，并守住条目数上限。 */
function pushEntry(
  provider: FileSystemProvider,
  order: string[],
  limits: PlanLimits,
  uri: string
): void {
  if (order.length + 1 > limits.maxEntries) {
    throw new Error(
      `删除 ${labelOf(provider, uri)} 失败：条目数超过上限 ${limits.maxEntries}（已删除 0 项）`
    )
  }
  order.push(uri)
}

/** 目标是不是挂载根？根目录删掉就是灾难，直接拒绝。 */
function isMountRoot(provider: FileSystemProvider, uri: string): boolean {
  if (uri === provider.rootUri) return true
  try {
    return provider.relPathOf(uri) === ''
  } catch {
    return false
  }
}

/** 给用户看的路径标签（相对挂载根）。取不到就退回原始 uri。 */
function labelOf(provider: FileSystemProvider, uri: string): string {
  try {
    return provider.relPathOf(uri)
  } catch {
    return uri
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
