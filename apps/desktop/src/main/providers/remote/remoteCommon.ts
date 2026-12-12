/**
 * 远程 Provider 的共享零件。
 *
 * 三个协议（SMB / FTP / WebDAV）各有各的客户端库，但**对外契约完全一样**：
 *  - uri 形如 `lp://<kind>/<encodeURI(relPath)>`，可序列化、可跨重启还原；
 *  - relPath 统一 `/` 分���，根目录为空串；
 *  - 越界（`..` / 盘符 / 空字节）一律拒绝；
 *  - 错误消息只带协议、主机、路径 —— **绝不带密码**。
 *
 * 把这些共性抽出来，协议实现只剩「怎么列、怎么读、怎么写」三件事。
 */

import { createHash } from 'node:crypto'
import type { MountKind } from '@reader/core'

/** uri 前缀：`lp://smb/` / `lp://ftp/` / `lp://webdav/` */
export function uriPrefixFor(kind: MountKind): string {
  return `lp://${kind}/`
}

/**
 * uri → 挂载源的稳定 id。
 *
 * 同一个 uri 挂载两次必须得到同一个 id，否则：
 *  - 进度、标签、合集引用会分裂成两套；
 *  - 用户重挂一次 NAS，之前读的页就没了。
 *
 * 用 uri 的哈希而不是随机数 —— 这是「同一台机器上同一个源」的唯一标识。
 */
export function providerIdFor(kind: MountKind, rootUri: string): string {
  const hash = createHash('sha256').update(`${kind}:${rootUri}`).digest('hex')
  return `${kind}-${hash.slice(0, 16)}`
}

/** 统一成 `/` 分隔、去掉空段与 `.`，拒绝 `..` 与盘符。 */
export function normalizeRelPath(input: string): string {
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

/** 归一化并做边界检查的 uri → relPath */
export function relPathOfUri(kind: MountKind, uri: string): string {
  const prefix = uriPrefixFor(kind)
  if (typeof uri !== 'string' || !uri.startsWith(prefix)) {
    throw new Error(`资源地址非法：${String(uri)}`)
  }
  const raw = uri.slice(prefix.length)
  let decoded: string
  try {
    decoded = decodeURI(raw)
  } catch {
    throw new Error(`资源地址无法解析：${uri}`)
  }
  return normalizeRelPath(decoded)
}

/** relPath → uri */
export function uriForRelPath(kind: MountKind, relPath: string): string {
  const prefix = uriPrefixFor(kind)
  const normalized = normalizeRelPath(relPath)
  if (normalized === '') return prefix
  return prefix + encodeURI(normalized)
}

/**
 * 错误消息净化：**移除任何可能出现的密码**。
 *
 * 底层库（尤其 SMB 的 ntlm）有时会把连接串带进错误 message。
 * 这里做一次兜底清洗，确保密码永远不会出现在用户可见的文案或日志里。
 */
export function sanitizeError(error: unknown, secret?: string): string {
  let message: string
  if (error instanceof Error) {
    message = error.message
  } else if (typeof error === 'string') {
    message = error
  } else {
    message = String(error)
  }
  if (secret !== undefined && secret.length > 0) {
    message = message.split(secret).join('***')
  }
  // 兜底：形如 scheme://user:pass@host 的连接串
  message = message.replace(/:\/\/[^/\s]*:[^/\s@]*@/g, '://***@')
  return message
}

/** 连接超时的默认值：远程源卡住时不能无限等。 */
export const DEFAULT_REMOTE_TIMEOUT_MS = 30_000

/* ───────────────────────── 内容身份与缓存键 ───────────────────────── */

/**
 * 远端文件的内容身份。
 *
 * 缓存键不能只含 uri：同名文件被重写（换封面、重新导出、NAS 上覆盖保存）后，
 * uri 不变但字节已变，旧缓存会被盲命中。这里记录服务端能给出的内容身份：
 *  - WebDAV：优先 ETag（强/弱校验），否则 `getlastmodified` + `getcontentlength`；
 *  - FTP：SIZE + MDTM（部分服务器不支持 MDTM，至少有 SIZE）；
 *  - SMB：size + mtime（SMB provider 自身没有字节缓存，磁盘首页缓存用它）。
 *
 * 三个字段全空 = 无法证明内容未变，调用方必须「不缓存」并留 note，
 * 绝不允许把旧字节当命中返回。
 */
export interface RemoteContentIdentity {
  /** 字节数（WebDAV getcontentlength / FTP SIZE / SMB EndofFile） */
  size?: number
  /** 最后修改时间 epoch ms（WebDAV getlastmodified / FTP MDTM / SMB mtime） */
  mtime?: number
  /** 校验值（WebDAV ETag；FTP/SMB 通常没有） */
  etag?: string
}

/** 从 provider 的条目（或 WebDAV 原始 stat）里提取身份；全空返回 null。 */
export function identityFromRemoteEntry(entry: {
  size?: number | null
  mtime?: number | null
  etag?: string | null
} | null | undefined): RemoteContentIdentity | null {
  if (entry === null || entry === undefined) return null
  const size =
    typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size >= 0
      ? entry.size
      : undefined
  const mtime =
    typeof entry.mtime === 'number' && Number.isFinite(entry.mtime) && entry.mtime > 0
      ? entry.mtime
      : undefined
  const etag =
    typeof entry.etag === 'string' && entry.etag.length > 0 ? entry.etag : undefined
  if (size === undefined && mtime === undefined && etag === undefined) return null
  return { size, mtime, etag }
}

/**
 * 用「当前远端身份」比对「缓存记录的身份」。
 *
 * 保守语义：当前这次能提供的每个字段都必须与缓存一致；当前缺字段
 * （例如这次 MDTM 没取到）不反证缓存过期。但缓存里有、当前完全给不出
 * 任何字段时，调用方应先走 `identityFromRemoteEntry(...) === null` 分支，
 * 不要调用本函数。
 */
export function remoteIdentityMatches(
  cached: RemoteContentIdentity | null | undefined,
  current: RemoteContentIdentity | null | undefined
): boolean {
  if (cached === null || cached === undefined) return false
  if (current === null || current === undefined) return false
  if (current.etag !== undefined && current.etag !== cached.etag) return false
  if (current.size !== undefined && current.size !== cached.size) return false
  if (current.mtime !== undefined && current.mtime !== cached.mtime) return false
  return true
}

/** 身份的稳定短指纹（只用于缓存键与日志，不参与安全校验）。 */
export function remoteIdentityFingerprint(identity: RemoteContentIdentity): string {
  const payload = JSON.stringify({
    e: identity.etag ?? null,
    s: identity.size ?? null,
    m: identity.mtime ?? null
  })
  return createHash('sha256').update(payload).digest('hex').slice(0, 16)
}

/**
 * 规范化 uri：decode → 去空段/`.`/`..` → 重新 encode。
 * 同一个路径的不同写法（重复斜杠、百分号编码、`%2F` 之外的等价编码）
 * 会落到同一个键。非法 uri 不抛，退化为原样返回（调用方本来也会在
 * 读路径上报错，缓存层不该因为键规范化失败而吞掉真实错误）。
 */
export function canonicalRemoteUri(kind: MountKind, uri: string): string {
  try {
    return uriForRelPath(kind, relPathOfUri(kind, uri))
  } catch {
    return uri
  }
}

/**
 * 不依赖具体协议的 uri 规范化（从 `lp://<kind>/` 前缀识别协议）。
 * 磁盘首页缓存的 sidecar 只存 uri，失效时按前缀匹配，用这个统一归一。
 */
export function canonicalAnyRemoteUri(uri: string): string {
  const match = /^lp:\/\/([^/]+)\/(.*)$/.exec(uri)
  if (match === null || match[1] === undefined) return uri
  return canonicalRemoteUri(match[1] as MountKind, uri)
}

function encodeKeyPart(value: string): string {
  return encodeURIComponent(value)
}

/** 目标级键：sourceId + 规范化 uri（不含身份；TTL 快速命中与 in-flight 合并用）。 */
export function remoteTargetKey(sourceId: string, canonicalUri: string): string {
  return `${encodeKeyPart(sourceId)}|${encodeKeyPart(canonicalUri)}`
}

/**
 * 内容级缓存键：sourceId + 规范化 uri + 内容身份指纹。
 * 身份一变，键就变，旧字节不会被新身份的请求命中。
 */
export function remoteContentKey(
  sourceId: string,
  canonicalUri: string,
  identity: RemoteContentIdentity
): string {
  return `${remoteTargetKey(sourceId, canonicalUri)}|${remoteIdentityFingerprint(identity)}`
}

/** 目录前缀匹配：uri 等于前缀，或位于前缀目录之下（`prefix/...`）。 */
export function remoteUriMatchesPrefix(canonicalUri: string, canonicalPrefix: string): boolean {
  if (canonicalPrefix === '') return true
  return canonicalUri === canonicalPrefix || canonicalUri.startsWith(`${canonicalPrefix}/`)
}

/* ───────────────────────── TTL + in-flight 字节缓存 ───────────────────────── */

/** 缓存 note 回调：身份缺失、过期重验、淘汰等可观测事件（测试可收集断言）。 */
export type RemoteCacheNote = (message: string) => void

export interface IdentityAwareByteCacheOptions {
  /** 协议类型，用于 uri 规范化 */
  kind: MountKind
  /**
   * 源 id（书库 sourceId）。Provider 自身拿不到 sourceId 时可传
   * `provider.id`（挂载配置的稳定哈希）作为命名空间；同一 Provider 实例
   * 只服务一个源，二者等价。
   */
  sourceId: string
  /** 命中 TTL：TTL 内直接返回字节，不触网（连 stat 都不发）。默认 30s。 */
  ttlMs?: number
  /** 单文件超过该字节数不进缓存（避免为看文件头下载大文件）。默认 24MB。 */
  maxEntryBytes?: number
  /** 缓存总字节上限，LRU 淘汰。默认 64MB。 */
  maxTotalBytes?: number
  /** 测试用时钟 */
  now?: () => number
  /** 测试用 note 收集器；默认打到 console.warn */
  onNote?: RemoteCacheNote
}

interface ByteCacheEntry {
  bytes: Uint8Array
  identity: RemoteContentIdentity
  contentKey: string
  targetKey: string
  sourceId: string
  uri: string
  fetchedAt: number
}

/**
 * 远程小文件整包缓存（FTP / WebDAV 共用）。
 *
 * 正确性规则：
 *  1. TTL 内命中不触网；TTL 过期后先取远端身份（SIZE+MDTM / ETag+lastmod+size），
 *     身份一致才复用旧字节并续期，不一致则重新下载；
 *  2. 拿不到身份时**不写缓存、不返回旧字节**，直接走 loader 并留 note；
 *  3. 同一目标的并发读取合并成一次网络加载（in-flight）；
 *  4. 支持按 sourceId / uri 前缀（目录树）显式失效，供删除、改名、移动、
 *     移除源等写路径调用。
 *
 * 与 `ipc/shared.ts` 的 `TtlInflightCache` 思路一致，但那是 IPC 层通用缓存
 * （revision 来自 store），这里是主进程远程读路径专用：身份来自远端 stat、
 * 值是 Uint8Array、带字节 LRU 与目录前缀失效，故不跨层硬依赖。
 */
export class IdentityAwareByteCache {
  private readonly kind: MountKind
  private readonly sourceId: string
  private readonly ttlMs: number
  private readonly maxEntryBytes: number
  private readonly maxTotalBytes: number
  private readonly now: () => number
  private readonly note: RemoteCacheNote

  /** contentKey → 条目；Map 插入顺序即 LRU 顺序 */
  private readonly entries = new Map<string, ByteCacheEntry>()
  /** targetKey → 最新内容键（TTL 快速命中） */
  private readonly latest = new Map<string, string>()
  /** targetKey → 进行中的加载 Promise（并发合并） */
  private readonly inflight = new Map<string, Promise<Uint8Array>>()
  private totalBytes = 0

  constructor(options: IdentityAwareByteCacheOptions) {
    this.kind = options.kind
    this.sourceId = options.sourceId
    this.ttlMs = options.ttlMs ?? 30_000
    this.maxEntryBytes = options.maxEntryBytes ?? 24 * 1024 * 1024
    this.maxTotalBytes = options.maxTotalBytes ?? 64 * 1024 * 1024
    this.now = options.now ?? Date.now
    this.note =
      options.onNote ??
      ((message: string) => console.warn(`[remote-cache] ${message}`))
  }

  private canonicalize(uri: string): string {
    return canonicalRemoteUri(this.kind, uri)
  }

  /**
   * TTL 内的新鲜整包；过期、无条目或身份未知都返回 null（不触网）。
   * 供 readRange 在决定「整包切片还是走范围读」前做零成本快速路径。
   */
  peekFresh(uri: string): Uint8Array | null {
    const canonical = this.canonicalize(uri)
    const target = remoteTargetKey(this.sourceId, canonical)
    const contentKey = this.latest.get(target)
    if (contentKey === undefined) return null
    const entry = this.entries.get(contentKey)
    if (entry === undefined) return null
    if (this.now() - entry.fetchedAt > this.ttlMs) return null
    this.touch(contentKey)
    return entry.bytes
  }

  /**
   * 取一个文件的完整字节。
   *
   * @param uri 远端 uri
   * @param load 真正的网络下载（仅在需要时调用）
   * @param resolveIdentity 远端身份探测；不传或返回 null 表示服务端给不出身份
   */
  async get(
    uri: string,
    load: () => Promise<Uint8Array>,
    resolveIdentity?: () => Promise<RemoteContentIdentity | null>
  ): Promise<Uint8Array> {
    const canonical = this.canonicalize(uri)
    const target = remoteTargetKey(this.sourceId, canonical)

    // 1) TTL 新鲜命中：不触网，连身份探测都不做
    const fresh = this.peekFresh(canonical)
    if (fresh !== null) return fresh

    // 2) 同目标并发合并：过期重验 + 下载整段只发一次
    const flying = this.inflight.get(target)
    if (flying !== undefined) return flying

    const task = this.loadAndStore(target, canonical, load, resolveIdentity)
    this.inflight.set(target, task)
    task.finally(() => {
      if (this.inflight.get(target) === task) this.inflight.delete(target)
    })
    return task
  }

  private async loadAndStore(
    target: string,
    canonical: string,
    load: () => Promise<Uint8Array>,
    resolveIdentity?: () => Promise<RemoteContentIdentity | null>
  ): Promise<Uint8Array> {
    // 3) TTL 过期后先取远端身份
    let identity: RemoteContentIdentity | null = null
    if (resolveIdentity !== undefined) {
      try {
        identity = await resolveIdentity()
      } catch (error) {
        // 身份探测失败（网络抖动 / 服务端不支持）：不盲用旧字节，
        // 也不把这次结果写进缓存，直接走真实下载。
        this.note(
          `无法确认「${canonical}」的远端身份，本次不使用缓存：${
            error instanceof Error ? error.message : String(error)
          }`
        )
        identity = null
      }
    }

    if (identity === null) {
      // 拿不到身份：绝不缓存，每次都走网络（in-flight 合并仍生效）。
      this.note(`「${canonical}」缺少 size/mtime/etag 身份信息，本次读取不写入缓存`)
      return await load()
    }

    const contentKey = remoteContentKey(this.sourceId, canonical, identity)
    const existing = this.entries.get(contentKey)
    if (existing !== undefined) {
      // 身份一致：复用已下载字节并续期
      this.latest.set(target, contentKey)
      this.touch(contentKey)
      return existing.bytes
    }

    const bytes = await load()
    if (bytes.length === 0) return bytes
    if (bytes.length > this.maxEntryBytes) {
      // 超大文件不占内存缓存（调用方本应走范围读）
      return bytes
    }

    // 新身份：淘汰同目标的旧身份条目，避免同一 uri 堆积多份字节
    const previousKey = this.latest.get(target)
    if (previousKey !== undefined && previousKey !== contentKey) {
      this.evict(previousKey)
    }

    const entry: ByteCacheEntry = {
      bytes,
      identity,
      contentKey,
      targetKey: target,
      sourceId: this.sourceId,
      uri: canonical,
      fetchedAt: this.now()
    }
    this.entries.set(contentKey, entry)
    this.latest.set(target, contentKey)
    this.totalBytes += bytes.length
    this.evictLru()
    return bytes
  }

  /** 显式失效单个 uri（删除 / 改名 / 移动）。 */
  invalidateTarget(uri: string): void {
    const canonical = this.canonicalize(uri)
    const target = remoteTargetKey(this.sourceId, canonical)
    for (const [contentKey, entry] of [...this.entries]) {
      if (entry.targetKey === target) this.evict(contentKey)
    }
    this.latest.delete(target)
  }

  /** 失效某个源的全部字节缓存（移除源 / 换地址重挂）。 */
  invalidateSource(sourceId: string): void {
    for (const [contentKey, entry] of [...this.entries]) {
      if (entry.sourceId === sourceId) this.evict(contentKey)
    }
    for (const [target, contentKey] of [...this.latest]) {
      const entry = this.entries.get(contentKey)
      if (entry === undefined || entry.sourceId === sourceId) this.latest.delete(target)
    }
  }

  /** 按 uri 前缀失效（目录删除 / 目录改名 / 移动整棵树）。 */
  invalidateUriPrefix(uriPrefix: string): void {
    const canonicalPrefix = this.canonicalize(uriPrefix)
    for (const [contentKey, entry] of [...this.entries]) {
      if (
        entry.sourceId === this.sourceId &&
        remoteUriMatchesPrefix(entry.uri, canonicalPrefix)
      ) {
        this.evict(contentKey)
      }
    }
    for (const [target, contentKey] of [...this.latest]) {
      const entry = this.entries.get(contentKey)
      if (
        entry !== undefined &&
        entry.sourceId === this.sourceId &&
        remoteUriMatchesPrefix(entry.uri, canonicalPrefix)
      ) {
        this.latest.delete(target)
      }
    }
  }

  clear(): void {
    this.entries.clear()
    this.latest.clear()
    this.inflight.clear()
    this.totalBytes = 0
  }

  private touch(contentKey: string): void {
    const entry = this.entries.get(contentKey)
    if (entry === undefined) return
    this.entries.delete(contentKey)
    this.entries.set(contentKey, entry)
  }

  private evict(contentKey: string): void {
    const entry = this.entries.get(contentKey)
    if (entry === undefined) return
    this.entries.delete(contentKey)
    this.totalBytes -= entry.bytes.length
    if (this.latest.get(entry.targetKey) === contentKey) {
      this.latest.delete(entry.targetKey)
    }
  }

  private evictLru(): void {
    while (this.totalBytes > this.maxTotalBytes && this.entries.size > 0) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.evict(oldest)
    }
  }
}

/* ───────────────────────── 磁盘首页缓存 sidecar ───────────────────────── */

/**
 * `<bookId>.meta.json`：与 `<bookId>.<ext>` 并排的身份 sidecar。
 *
 * 为什么需要它：磁盘文件名只含 bookId（sourceId+relPath 的哈希），
 * 不含远端内容身份。换文件后同名覆盖，旧图会被一直当封面读。
 * sidecar 记录 sourceId、规范化 uri 与远端 size/mtime/etag，
 * warm 时先 stat 比对，身份一致才跳过下载。
 *
 * 目录仍是扁平的（不按 sourceId 分目录），lpcover 协议只按图片扩展名找文件，
 * `.json` 不会被当成封面。
 */
export interface RemotePageSidecar {
  v: 1
  sourceId: string
  uri: string
  identity: RemoteContentIdentity
  /** 写入时间 epoch ms */
  cachedAt: number
  /** 实际图片扩展名（jpg/png/...），删除时用 */
  ext: string
}

export function serializeRemotePageSidecar(meta: RemotePageSidecar): string {
  return JSON.stringify(meta)
}

export function parseRemotePageSidecar(text: string): RemotePageSidecar | null {
  try {
    const raw = JSON.parse(text) as Partial<RemotePageSidecar> | null
    if (raw === null || typeof raw !== 'object') return null
    if (raw.v !== 1) return null
    if (typeof raw.sourceId !== 'string' || raw.sourceId.length === 0) return null
    if (typeof raw.uri !== 'string' || raw.uri.length === 0) return null
    if (typeof raw.ext !== 'string' || raw.ext.length === 0) return null
    const identity = identityFromRemoteEntry(
      raw.identity as { size?: number; mtime?: number; etag?: string } | undefined
    )
    if (identity === null) return null
    return {
      v: 1,
      sourceId: raw.sourceId,
      uri: raw.uri,
      identity,
      cachedAt: typeof raw.cachedAt === 'number' && Number.isFinite(raw.cachedAt) ? raw.cachedAt : 0,
      ext: raw.ext
    }
  } catch {
    return null
  }
}

/**
 * warm 阶段判断「磁盘上的首页是否仍可复用」。
 *
 * @param meta sidecar；null 表示旧缓存/损坏/无身份，不可复用
 * @param sourceId 当前源 id（防止跨源 bookId 碰撞串图）
 * @param current 本次 stat 到的远端身份；null 表示服务端给不出身份
 * @param now 当前时间
 * @param maxAgeMs 磁盘 TTL；0 表示不按年龄过期（身份比对是主正确性机制）
 */
export function shouldReuseRemotePage(
  meta: RemotePageSidecar | null,
  sourceId: string,
  current: RemoteContentIdentity | null,
  now: number,
  maxAgeMs: number
): boolean {
  if (meta === null || current === null) return false
  if (meta.sourceId !== sourceId) return false
  if (maxAgeMs > 0 && now - meta.cachedAt > maxAgeMs) return false
  return remoteIdentityMatches(meta.identity, current)
}
