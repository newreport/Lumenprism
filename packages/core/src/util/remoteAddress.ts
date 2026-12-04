/**
 * 远程挂载地址的格式化与解析（纯函数）。
 *
 * 为什么单独抽到 core：同一个地址会在三个地方被解释 ——
 *  1. 渲染层表单（用户只填主机 / 共享名 / 路径，不该手拼 `smb://...`）；
 *  2. 主进程 IPC 校验（不能相信渲染层，必须再格式化一次）；
 *  3. Provider 工厂（要拆出 host / share / path / port）。
 *
 * 三处各写一份的后果是「界面显示连上了，实际路径却多了个斜杠」——
 * 所以这里只留一份口径：接受用户粘贴的完整 URL / UNC / 主机名，
 * 统一拆成字段，再由 `buildRemoteUri` 生成规范地址。
 */

export type RemoteProtocol = 'smb' | 'ftp' | 'webdav'

/** 远程地址的规范化字段。`path` 不带首尾斜杠；根目录为空串。 */
export interface RemoteAddress {
  host: string
  port: number | null
  /** 仅 SMB；FTP / WebDAV 为 null */
  share: string | null
  path: string
  /** 从 https:// / ftps:// 推断出的加密意图；没有协议前缀时为 null */
  inferredSecure: boolean | null
}

export interface RemoteAddressFields {
  host: string
  port?: number | null
  share?: string | null
  path?: string | null
}

const DEFAULT_PORTS: Record<RemoteProtocol, { plain: number; secure: number }> = {
  smb: { plain: 445, secure: 445 },
  ftp: { plain: 21, secure: 21 },
  webdav: { plain: 80, secure: 443 }
}

export function remoteDefaultPort(kind: RemoteProtocol, secure: boolean): number {
  return secure ? DEFAULT_PORTS[kind].secure : DEFAULT_PORTS[kind].plain
}

/** 安全 decode：地址里的 `%` 被用户写坏时不要直接抛 URIError。 */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * 目录路径规范化：`/` 分隔、去空段与 `.`、拒绝 `..`。
 *
 * 拒绝 `..` 不是洁癖：Provider 会把 relPath 直接拼到服务端路径，
 * 放过去就等于允许挂载根之外的任意读写。
 */
export function normalizeRemotePath(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return ''
  const unified = String(raw).trim().replace(/\\/g, '/')
  const segments: string[] = []
  for (const part of unified.split('/')) {
    if (part.length === 0 || part === '.') continue
    const decoded = decodeSegment(part)
    if (decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
      throw new Error('远程目录不能包含 .. 或分隔符')
    }
    if (decoded.includes('\0')) throw new Error('远程目录包含非法字符')
    segments.push(decoded)
  }
  return segments.join('/')
}

/** 主机字段校验：不允许把 scheme、路径、账号密码塞进 host。 */
function assertHost(host: string): string {
  const trimmed = host.trim()
  if (trimmed.length === 0) throw new Error('请填写服务器地址')
  if (/[/\\?#@]/.test(trimmed)) throw new Error('服务器地址只填主机名或 IP，不要带路径')
  if (/\s/.test(trimmed)) throw new Error('服务器地址不能包含空格')
  return trimmed
}

/** `host:port` / `[IPv6]:port` → { host, port }；非法端口直接忽略并报错。 */
function splitHostPort(input: string): { host: string; port: number | null } {
  const raw = input.trim()
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    if (end < 0) throw new Error('IPv6 地址缺少右方括号')
    const host = raw.slice(1, end)
    const rest = raw.slice(end + 1)
    if (rest.length === 0) return { host: assertHost(host), port: null }
    if (!rest.startsWith(':')) throw new Error('IPv6 地址端口格式不正确')
    return { host: assertHost(host), port: parsePort(rest.slice(1)) }
  }
  const colon = raw.lastIndexOf(':')
  if (colon > 0 && /^\d+$/.test(raw.slice(colon + 1))) {
    return { host: assertHost(raw.slice(0, colon)), port: parsePort(raw.slice(colon + 1)) }
  }
  return { host: assertHost(raw), port: null }
}

function parsePort(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const port = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1–65535 的整数')
  return port
}

/** 从完整地址里拆出 host + port + 路径（不含协议语义的 share 切分）。 */
function splitAbsoluteInput(input: string): {
  host: string
  port: number | null
  path: string
  inferredSecure: boolean | null
} {
  const raw = input.trim()

  // 完整 URL：smb:// / ftp:// / http(s):// / webdav://
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/i.exec(raw)
    if (match === null) throw new Error('地址格式不正确，请检查主机与路径')
    const scheme = (match[1] ?? '').toLowerCase()
    const authority = match[2] ?? ''
    if (authority.includes('@')) {
      throw new Error('不要把账号密码写进地址，请使用下面的用户名与密码输入框')
    }
    const host = splitHostPort(authority)
    return {
      host: host.host,
      port: host.port,
      path: normalizeRemotePath(match[3] ?? ''),
      inferredSecure: scheme === 'https' || scheme === 'ftps' ? true : null
    }
  }

  // Windows UNC：\\host\share\path
  if (raw.startsWith('\\\\')) {
    const parts = raw.slice(2).split(/[\\/]/).filter((part) => part.length > 0)
    return {
      host: assertHost(parts[0] ?? ''),
      port: null,
      // 第一段是 host，不是路径；SMB 的共享名由 parseRemoteAddress 再切
      path: normalizeRemotePath(parts.slice(1).join('/')),
      inferredSecure: null
    }
  }

  // 没有协议前缀：host[:port][/path]
  const slash = raw.indexOf('/')
  const hostPart = slash < 0 ? raw : raw.slice(0, slash)
  const pathPart = slash < 0 ? '' : raw.slice(slash + 1)
  const host = splitHostPort(hostPart)
  return {
    host: host.host,
    port: host.port,
    path: normalizeRemotePath(pathPart),
    inferredSecure: null
  }
}

/**
 * 解析用户输入的完整地址（可粘贴 URL / UNC / 主机名）。
 *
 * SMB 的第一段路径是共享名，后面的才是目录：
 *   `smb://192.168.1.10/share/books` → host=192.168.1.10, share=share, path=books
 */
export function parseRemoteAddress(kind: RemoteProtocol, raw: string): RemoteAddress {
  const absolute = splitAbsoluteInput(raw)
  let path = absolute.path
  let share: string | null = null

  if (kind === 'smb') {
    // 共享名留空是合法状态：地址只到服务器根（`smb://192.168.1.10`），
    // 挂载后由服务器列出它自己的共享。此时 share 是 null 而不是空串 ——
    // 上层用 null / 非 null 区分「整台服务器」和「某个共享」。
    const segments = path.split('/').filter((part) => part.length > 0)
    share = segments[0] ?? null
    path = segments.slice(1).join('/')
  }

  return {
    host: absolute.host,
    port: absolute.port,
    share,
    path,
    inferredSecure: absolute.inferredSecure
  }
}

/**
 * 把表单字段规范化为地址。`host` 字段若被粘贴成完整 URL / UNC，
 * 里面带的 share / path 会被采用；显式填写了 share / path 时以显式值为准。
 *
 * SMB 的共享名是选填的：留空时把 `path` 第一段当共享名；共享名若也写进
 * `path` 首段，会去重，保证最终地址里只出现一次共享名。
 * 共享名与路径都留空 → `share = null`，表示「整台服务器」（服务器根）。
 */
export function normalizeRemoteAddress(
  kind: RemoteProtocol,
  fields: RemoteAddressFields
): RemoteAddress {
  const hostRaw = fields.host.trim()
  let absoluteHost: { host: string; port: number | null; path: string; inferredSecure: boolean | null }
  let embeddedShare: string | null = null

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(hostRaw) || hostRaw.startsWith('\\\\') || hostRaw.includes('/')) {
    const parsed = parseRemoteAddress(kind, hostRaw)
    absoluteHost = {
      host: parsed.host,
      port: parsed.port,
      path: parsed.path,
      inferredSecure: parsed.inferredSecure
    }
    embeddedShare = parsed.share
  } else {
    const split = splitHostPort(hostRaw)
    absoluteHost = {
      host: split.host,
      port: split.port,
      path: '',
      inferredSecure: null
    }
  }

  const shareInput = fields.share === null || fields.share === undefined ? '' : fields.share.trim()
  const explicitPath = fields.path === null || fields.path === undefined ? '' : fields.path
  const pathSource = explicitPath.trim().length > 0 ? explicitPath : absoluteHost.path
  let path = normalizeRemotePath(pathSource)
  const port = parsePort(fields.port ?? absoluteHost.port)
  let share = kind === 'smb' ? (shareInput.length > 0 ? shareInput : embeddedShare) : null

  if (kind === 'smb') {
    // 共享名是选填项：留空时，路径第一段就是共享名。
    // 例如 host=192.168.1.10、路径 sync/benzi → share=sync、path=benzi。
    if ((share === null || share.length === 0) && path.length > 0) {
      const segments = path.split('/')
      share = segments[0] ?? null
      path = segments.slice(1).join('/')
    }
    // 共享名不参与“共享内路径”：用户把共享名也写进路径时，去掉重复的一段。
    // 例如 share=sync、路径 sync/benzi → path=benzi，最终 URI 仍然只有一次 sync。
    if (share !== null && share.length > 0) {
      const segments = path.split('/')
      if (segments[0] !== undefined && segments[0].toLowerCase() === share.toLowerCase()) {
        path = segments.slice(1).join('/')
      }
    }
  }

  // 共享名留空 + 路径也留空 = 服务器根（share 归一成 null）。
  // 空串必须折成 null，否则 buildRemoteUri / Provider 会把空串当共享名，拼出 `smb://host/`。
  if (kind === 'smb' && share !== null && share.length === 0) share = null
  if (share !== null && (/[/\\?#]/.test(share) || share.includes('\0'))) {
    throw new Error('SMB 共享名不能包含路径分隔符')
  }

  return {
    host: absoluteHost.host,
    port,
    share,
    path,
    inferredSecure: absoluteHost.inferredSecure
  }
}

/** 生成规范地址：SMB 用 smb://，FTP 用 ftp://，WebDAV 用 http(s)://。 */
export function buildRemoteUri(kind: RemoteProtocol, address: RemoteAddress, secure: boolean): string {
  const port = address.port
  const defaultPort = remoteDefaultPort(kind, secure)
  const portPart = port !== null && port !== defaultPort ? `:${port}` : ''
  const hostPart = address.host.includes(':') ? `[${address.host}]` : address.host
  const encodePath = (value: string): string =>
    value
      .split('/')
      .filter((part) => part.length > 0)
      .map((part) => encodeURIComponent(part))
      .join('/')

  if (kind === 'smb') {
    const tail = encodePath(address.path)
    // 共享名留空 = 服务器根：地址只写到主机（`smb://host[:port]`）。
    // 挂载后由服务器列出共享，所以这里不能再把主机当成共享名。
    if (address.share === null || address.share.length === 0) {
      if (tail.length > 0) throw new Error('SMB 路径缺少共享名')
      return `smb://${hostPart}${portPart}`
    }
    return `smb://${hostPart}${portPart}/${encodeURIComponent(address.share)}${tail.length > 0 ? `/${tail}` : ''}`
  }

  const path = encodePath(address.path)
  const tail = path.length > 0 ? `/${path}` : ''
  if (kind === 'webdav') {
    return `${secure ? 'https' : 'http'}://${hostPart}${portPart}${tail}`
  }
  // FTP 的加密走 AUTH TLS（显式 FTPS），scheme 仍是 ftp://，端口默认 21
  return `ftp://${hostPart}${portPart}${tail}`
}

/** 给侧栏用的短名：SMB 优先共享名，其余取路径最后一段，退化为主机。 */
export function remoteDisplayName(kind: RemoteProtocol, address: RemoteAddress): string {
  if (kind === 'smb' && address.share !== null && address.share.length > 0) return address.share
  const last = address.path.split('/').filter((part) => part.length > 0).pop()
  return last ?? address.host
}
