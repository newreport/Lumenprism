/**
 * 「整台服务器」Provider —— 共享名留空时挂载的根。
 *
 * 结构是把服务器当成一个只读虚拟根：
 *   1. 根目录（`lp://smb/`）列出服务器上的共享（`listWindowsShares`）；
 *   2. 共享之下的任何操作都原样转交给「该共享自己的 LocalProvider」
 *      （UNC 路径 `\\\\host\\share`，由系统 SMB 客户端处理认证与缓存）。
 *
 * 为什么不让通用递归删除穿过这一层：`delete` 只会落在共享内部，
 * 根目录 / 共享名本身一律拒绝删除 —— 那是别人的服务器，不是我们的书库。
 */

import type { FileSystemProvider, ProviderEntry } from '@reader/core'
import { natCompare } from '@reader/core'
import { createLocalProvider } from './localProvider'
import { providerIdFor } from './remote/remoteCommon'
import { listWindowsShares } from './remote/smbShares'

/** 沿用 SMB 的 uri 空间（`lp://smb/`），换客户端后已入库的 uri 仍然有效。 */
const SMB_URI_PREFIX = 'lp://smb/'

type LocalProvider = ReturnType<typeof createLocalProvider>

/** 共享的 UNC 根：`\\\\host\\share`（`@marsaud/smb2` 也要求这种写法）。 */
export function windowsSmbShareRoot(host: string, share: string): string {
  return `\\\\${host}\\\${share}`
}

/**
 * `share/dir/file` → `{ share, rest }`。
 * 根目录返回空 share：调用方据此区分「列共享」和「进入共享」。
 */
export function splitServerRelPath(relPath: string): { share: string; rest: string } {
  const segments = relPath.split('/').filter((part) => part.length > 0)
  return { share: segments[0] ?? '', rest: segments.slice(1).join('/') }
}

function normalizeRelPath(input: string): string {
  const segments: string[] = []
  for (const raw of input.replace(/\\/g, '/').split('/')) {
    if (raw === '' || raw === '.') continue
    if (raw === '..') throw new Error('资源地址非法：不允许跳出挂载根目录')
    if (raw.includes('\0')) throw new Error('资源地址非法：包含非法字符')
    segments.push(raw)
  }
  return segments.join('/')
}

export function createWindowsSmbServerProvider(host: string): FileSystemProvider {
  const rootUri = SMB_URI_PREFIX
  /** 每个共享一个 LocalProvider：共享内的读写全走系统客户端，不重复建连 */
  const children = new Map<string, LocalProvider>()

  function uriFor(relPathInput: string): string {
    const relPath = normalizeRelPath(relPathInput)
    return relPath === '' ? rootUri : SMB_URI_PREFIX + encodeURI(relPath)
  }

  function relPathOf(uri: string): string {
    if (typeof uri !== 'string' || !uri.startsWith(SMB_URI_PREFIX)) {
      throw new Error(`资源地址非法：${String(uri)}`)
    }
    let decoded: string
    try {
      decoded = decodeURI(uri.slice(SMB_URI_PREFIX.length))
    } catch {
      throw new Error(`资源地址无法解析：${uri}`)
    }
    return normalizeRelPath(decoded)
  }

  function childFor(share: string): LocalProvider {
    if (share.length === 0) throw new Error('资源地址缺少共享名')
    if (/[\\/]/.test(share) || share.includes('\0')) throw new Error('SMB 共享名不能包含路径分隔符')
    const cached = children.get(share)
    if (cached !== undefined) return cached
    const child = createLocalProvider(
      windowsSmbShareRoot(host, share),
      `${SMB_URI_PREFIX}${encodeURI(share)}/`
    )
    children.set(share, child)
    return child
  }

  /** 子 Provider 的条目 → 这一层的条目（relPath 前面补回共享名）。 */
  function remap(share: string, entry: ProviderEntry): ProviderEntry {
    const relPath = entry.relPath === '' ? share : `${share}/${entry.relPath}`
    return { ...entry, uri: uriFor(relPath), relPath }
  }

  /** 把 uri 拆成「哪个共享的哪个子路径」，并把子 Provider 的 uri 一起算好。 */
  function routeOf(uri: string): { share: string; rest: string; child: LocalProvider; childUri: string } {
    const relPath = relPathOf(uri)
    const { share, rest } = splitServerRelPath(relPath)
    const child = childFor(share)
    return { share, rest, child, childUri: child.uriFor(rest) }
  }

  async function listShares(): Promise<ProviderEntry[]> {
    const shares = await listWindowsShares(host)
    return shares
      .map((name) => ({
        uri: uriFor(name),
        relPath: name,
        name,
        size: 0,
        mtime: 0,
        isDir: true
      }))
      .sort((left, right) => natCompare(left.name, right.name))
  }

  async function list(dirUri: string): Promise<ProviderEntry[]> {
    const relPath = relPathOf(dirUri)
    if (relPath === '') return listShares()
    const { share, child, childUri } = routeOf(dirUri)
    const entries = await child.list(childUri)
    return entries.map((entry) => remap(share, entry))
  }

  async function stat(uri: string): Promise<ProviderEntry | null> {
    const relPath = relPathOf(uri)
    // 根目录与共享名本身是虚拟目录：服务器不给你 stat 它们
    if (relPath === '') return { uri: rootUri, relPath: '', name: host, size: 0, mtime: 0, isDir: true }
    const { share, rest, child, childUri } = routeOf(uri)
    if (rest === '') return { uri: uriFor(share), relPath: share, name: share, size: 0, mtime: 0, isDir: true }
    const entry = await child.stat(childUri)
    return entry === null ? null : remap(share, entry)
  }

  async function readRange(uri: string, offset: number, length: number): Promise<Uint8Array> {
    const { rest, child, childUri } = routeOf(uri)
    if (rest === '') throw new Error('不能直接读取服务器根目录')
    return child.readRange(childUri, offset, length)
  }

  async function readAll(uri: string): Promise<Uint8Array> {
    const { rest, child, childUri } = routeOf(uri)
    if (rest === '') throw new Error('不能直接读取服务器根目录')
    return child.readAll(childUri)
  }

  async function remove(uri: string): Promise<void> {
    const { rest, child, childUri } = routeOf(uri)
    if (rest === '') throw new Error('不能删除服务器上的共享目录')
    if (child.delete === undefined) throw new Error('这个共享不支持删除')
    await child.delete(childUri)
  }

  async function rename(uri: string, newName: string): Promise<string> {
    const { share, rest, child, childUri } = routeOf(uri)
    if (rest === '') throw new Error('不能重命名共享目录')
    if (child.rename === undefined) throw new Error('这个共享不支持重命名')
    const nextChildUri = await child.rename(childUri, newName)
    return uriFor(`${share}/${child.relPathOf(nextChildUri)}`)
  }

  async function move(uri: string, destDirUri: string): Promise<string> {
    const from = routeOf(uri)
    const destRel = relPathOf(destDirUri)
    if (from.rest === '') throw new Error('不能移动共享目录')
    const destShare = splitServerRelPath(destRel).share
    if (destShare !== from.share) throw new Error('不能跨共享移动文件')
    if (from.child.move === undefined) throw new Error('这个共享不支持移动')
    const nextChildUri = await from.child.move(
      from.childUri,
      from.child.uriFor(splitServerRelPath(destRel).rest)
    )
    return uriFor(`${from.share}/${from.child.relPathOf(nextChildUri)}`)
  }

  return {
    id: providerIdFor('smb', host),
    kind: 'smb',
    writable: true,
    rootUri,
    uriFor,
    relPathOf,
    list,
    stat,
    readRange,
    readAll,
    delete: remove,
    rename,
    move
  }
}
