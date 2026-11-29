/**
 * local Provider —— FileSystemProvider 的 Node 实现。
 *
 * 约定：
 *  - 一个 Provider 实例绑定一个挂载根（绝对路径），uri 只编码「相对根」的路径，
 *    因此 uri 可序列化、可跨进程重启还原，不依赖进程内的 Map。
 *  - 支持写操作：删除 / 重命名 / 同挂载点内移动。写操作一律经 absoluteOf
 *    做越界校验，防止 `..` 或盘符把操作引到挂载根之外。
 *  - 所有错误都转成面向用户的中文 message，调用方无需关心 errno。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { FileSystemProvider, MountKind, ProviderEntry } from '@reader/core'
import { natCompare } from '@reader/core'

/** uri 前缀：`lp://local/<encodeURI(relPath)>`，根目录就是 `lp://local/`。 */
export const LOCAL_URI_PREFIX = 'lp://local/'

/** 系统垃圾 / 版本库目录，扫描时一律跳过（隐藏项另按 `.` 前缀过滤）。 */
const SKIP_NAMES = new Set(['thumbs.db', '@eadir', '#recycle', 'node_modules', 'system volume information'])

export interface LocalProvider extends FileSystemProvider {
  /** 挂载根的绝对路径 */
  readonly root: string
  /** uri 空间本身（根目录 uri） */
  readonly rootUri: string
  /** relPath → uri */
  uriFor(relPath: string): string
  /** uri → relPath（`/` 分隔，根为空串） */
  relPathOf(uri: string): string
  /** uri → 绝对路径；越界（`..` / 盘符）直接抛错 */
  absoluteOf(uri: string): string
}

function messageOf(error: unknown): string {
  if (error instanceof Error) {
    // Node 的 errno 文案带路径，直接透出对用户可读
    return error.message
  }
  return String(error)
}

function shouldSkip(name: string): boolean {
  if (name.length === 0) return true
  if (name.startsWith('.')) return true
  return SKIP_NAMES.has(name.toLowerCase())
}

/** 统一成 `/` 分隔、去掉空段与 `.`，拒绝 `..` 与盘符。 */
function normalizeRelPath(input: string): string {
  const unified = input.replace(/\\/g, '/')
  const segments: string[] = []
  for (const raw of unified.split('/')) {
    if (raw === '' || raw === '.') continue
    if (raw === '..') throw new Error('资源地址非法：不允许跳出挂载根目录')
    if (/^[a-zA-Z]:$/.test(raw)) throw new Error('资源地址非法：不应包含盘符')
    if (raw.includes('\0')) throw new Error('资源地址非法：包含非法字符')
    segments.push(raw)
  }
  return segments.join('/')
}

export function createLocalProvider(rootInput: string, uriPrefix = LOCAL_URI_PREFIX): LocalProvider {
  const root = path.resolve(rootInput)
  if (typeof uriPrefix !== 'string' || !uriPrefix.endsWith('/')) {
    throw new Error('Provider 的 uri 前缀必须以 / 结尾')
  }
  const rootUri = uriPrefix

  function uriFor(relPathInput: string): string {
    const relPath = normalizeRelPath(relPathInput)
    if (relPath === '') return rootUri
    return uriPrefix + encodeURI(relPath)
  }

  function relPathOf(uri: string): string {
    if (typeof uri !== 'string' || !uri.startsWith(uriPrefix)) {
      throw new Error(`资源地址非法：${String(uri)}`)
    }
    const raw = uri.slice(uriPrefix.length)
    let decoded: string
    try {
      decoded = decodeURI(raw)
    } catch {
      // encodeURI 的输出一定能 decode，走到这里说明 uri 被外部改写过
      throw new Error(`资源地址无法解析：${uri}`)
    }
    return normalizeRelPath(decoded)
  }

  function absoluteOf(uri: string): string {
    const relPath = relPathOf(uri)
    const absolute = relPath === '' ? root : path.resolve(root, ...relPath.split('/'))
    if (absolute !== root && !absolute.startsWith(root + path.sep)) {
      throw new Error('资源地址非法：超出挂载根目录范围')
    }
    return absolute
  }

  function relPathForAbsolute(absolute: string): string {
    const relative = path.relative(root, absolute)
    return relative.split(path.sep).join('/')
  }

  function entryOf(absolute: string, name: string, size: number, mtime: number, isDir: boolean): ProviderEntry {
    const relPath = relPathForAbsolute(absolute)
    return {
      uri: uriFor(relPath),
      relPath,
      name,
      size: isDir ? 0 : size,
      mtime: Math.trunc(mtime),
      isDir,
    }
  }

  async function list(dirUri: string): Promise<ProviderEntry[]> {
    const absolute = absoluteOf(dirUri)
    let dirents
    try {
      dirents = await fsp.readdir(absolute, { withFileTypes: true })
    } catch (error) {
      throw new Error(`无法读取目录 ${absolute}：${messageOf(error)}`)
    }

    const entries: ProviderEntry[] = []
    for (const dirent of dirents) {
      if (shouldSkip(dirent.name)) continue
      const childAbsolute = path.join(absolute, dirent.name)
      let stats
      try {
        stats = await fsp.stat(childAbsolute)
      } catch {
        // 扫描过程中文件被删 / 权限不足：跳过即可，不中断整个目录
        continue
      }
      entries.push(entryOf(childAbsolute, dirent.name, stats.size, stats.mtimeMs, stats.isDirectory()))
    }

    entries.sort((left, right) => {
      if (left.isDir !== right.isDir) return left.isDir ? -1 : 1
      return natCompare(left.name, right.name)
    })
    return entries
  }

  async function stat(uri: string): Promise<ProviderEntry | null> {
    const absolute = absoluteOf(uri)
    let stats
    try {
      stats = await fsp.stat(absolute)
    } catch {
      return null
    }
    return entryOf(absolute, path.basename(absolute) || path.basename(root), stats.size, stats.mtimeMs, stats.isDirectory())
  }

  async function readRange(uri: string, offset: number, length: number): Promise<Uint8Array> {
    const absolute = absoluteOf(uri)
    if (!Number.isFinite(offset) || offset < 0) {
      throw new Error(`无法读取 ${absolute}：偏移量 ${offset} 非法`)
    }
    if (!Number.isFinite(length) || length < 0) {
      throw new Error(`无法读取 ${absolute}：长度 ${length} 非法`)
    }
    const start = Math.trunc(offset)
    const want = Math.trunc(length)
    if (want === 0) return new Uint8Array(0)

    let handle
    try {
      handle = await fsp.open(absolute, 'r')
    } catch (error) {
      throw new Error(`无法读取 ${absolute}：${messageOf(error)}`)
    }

    try {
      const buffer = Buffer.alloc(want)
      let total = 0
      while (total < want) {
        const { bytesRead } = await handle.read(buffer, total, want - total, start + total)
        if (bytesRead <= 0) break
        total += bytesRead
      }
      // 短读（文件被截断 / 请求越界）返回实际可用长度，由调用方判断
      return new Uint8Array(buffer.buffer, buffer.byteOffset, total)
    } catch (error) {
      throw new Error(`无法读取 ${absolute}：${messageOf(error)}`)
    } finally {
      await handle.close().catch(() => undefined)
    }
  }

  async function readAll(uri: string): Promise<Uint8Array> {
    const absolute = absoluteOf(uri)
    try {
      const buffer = await fsp.readFile(absolute)
      // 复制成纯 Uint8Array：Buffer 走 IPC 会带上额外元信息
      return new Uint8Array(buffer)
    } catch (error) {
      throw new Error(`无法读取 ${absolute}：${messageOf(error)}`)
    }
  }

  async function remove(uri: string): Promise<void> {
    const absolute = absoluteOf(uri)
    // 删挂载根本身是灾难性操作：直接拒绝
    if (absolute === root) throw new Error('不能删除挂载根目录')
    try {
      await fsp.rm(absolute, { recursive: true, force: false })
    } catch (error) {
      throw new Error(`删除失败 ${absolute}：${messageOf(error)}`)
    }
  }

  async function rename(uri: string, newName: string): Promise<string> {
    const absolute = absoluteOf(uri)
    const parent = path.dirname(absolute)
    const target = path.join(parent, newName)
    // 新名字不能带路径分隔符：重命名只改同级名字，跨目录请用 move
    if (newName.length === 0 || newName.includes('/') || newName.includes('\\')) {
      throw new Error('新名字不能包含路径分隔符')
    }
    if (path.resolve(target) === root) throw new Error('不能覆盖挂载根目录')
    try {
      await fsp.rename(absolute, target)
    } catch (error) {
      throw new Error(`重命名失败 ${absolute}：${messageOf(error)}`)
    }
    return uriFor(relPathForAbsolute(target))
  }

  async function move(uri: string, destDirUri: string): Promise<string> {
    const absolute = absoluteOf(uri)
    const destDir = absoluteOf(destDirUri)
    if (absolute === root) throw new Error('不能移动挂载根目录')
    // 目标目录**可以是**挂载根：把书从子目录挪回根目录是合法的同挂载点移动。
    //
    // 「不能移到自己子目录」只在**目标目录位于源目录内部**时才成立，
    // 即 destDir 是 absolute 的后代（destDir 以 absolute + 分隔符开头）。
    // 判断方向不能反：absolute 以 destDir 开头是常态（目标在源的祖先或兄弟），
    // 那样写会把「移到根目录」也误判成非法。
    const isInsideSource =
      destDir !== absolute && destDir.startsWith(absolute + path.sep)
    if (isInsideSource) {
      throw new Error('不能把目录移动到它自己的子目录里')
    }
    const target = path.join(destDir, path.basename(absolute))
    if (path.resolve(target) === path.resolve(absolute)) return uri
    try {
      // 目标已存在：Windows 的 rename 会覆盖，那会静默吃掉用户的文件。
      // 明确报错，让用户自己决定怎么处理。
      const exists = await fsp
        .stat(target)
        .then(() => true)
        .catch(() => false)
      if (exists) throw new Error(`目标已存在：${target}`)
      await fsp.rename(absolute, target)
    } catch (error) {
      throw new Error(`移动失败 ${absolute}：${messageOf(error)}`)
    }
    return uriFor(relPathForAbsolute(target))
  }

  return {
    id: 'local',
    kind: 'local' as MountKind,
    writable: true,
    root,
    rootUri,
    uriFor,
    relPathOf,
    absoluteOf,
    list,
    stat,
    readRange,
    readAll,
    delete: remove,
    rename,
    move,
  }
}
