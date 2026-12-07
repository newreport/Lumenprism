/**
 * 极简 WebDAV 客户端：只做同步需要的四件事。
 *
 * - `GET` 取同步包（带 ETag）
 * - `PUT` 写同步包（带 `If-Match`，避免两台设备同时上传互相覆盖）
 * - `MKCOL` 建目录（逐级，已存在不算错）
 * - `DELETE` 删探测文件
 *
 * 为什么不用第三方 WebDAV 库：同步只需要基本方法 + Basic Auth，
 * 引入一个库反而要多背一套重定向 / 锁 / 属性解析的实现和依赖。
 * 这里所有请求都有超时，错误信息面向用户（中文），不把响应体原样抛给 UI。
 */

export interface WebdavConfig {
  /** 根地址，可带子路径，如 https://dav.example.com/remote.php/dav/files/me */
  baseUrl: string
  /** 相对根地址的目录，如 Lumenprism；空串表示根 */
  dir: string
  username: string
  password: string
}

export interface WebdavTextFile {
  text: string
  etag: string | null
}

export interface WebdavEntry {
  /** 解码后的文件名；目录条目为空串。 */
  name: string
  href: string
  bytes: number
  modifiedAt: number | null
  etag: string | null
}

const REQUEST_TIMEOUT_MS = 20_000
const TEST_TIMEOUT_MS = 15_000

function normalizeBase(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('WebDAV 地址必须以 http:// 或 https:// 开头')
  }
  return trimmed
}

function encodePath(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

function authHeader(config: WebdavConfig): string {
  const raw = `${config.username}:${config.password}`
  return `Basic ${Buffer.from(raw, 'utf8').toString('base64')}`
}

function statusMessage(status: number): string {
  if (status === 401) return 'WebDAV 认证失败（401）：用户名或密码不对'
  if (status === 403) return 'WebDAV 拒绝访问（403）：账号没有这个目录的写权限'
  if (status === 404) return 'WebDAV 地址不存在（404）：检查地址与同步目录'
  if (status === 405) return 'WebDAV 服务器不允许这个操作（405）'
  if (status === 409) return 'WebDAV 目录冲突（409）：上级目录不存在'
  if (status === 412) return '云端文件已被另一台设备更新（412），请重试'
  if (status === 423) return '云端文件被锁定（423）'
  if (status === 507) return 'WebDAV 空间不足（507）'
  return `WebDAV 请求失败（HTTP ${status}）`
}

/** 取某个 WebDAV 属性的文本值；不区分 `D:` / `d:` / 无前缀。 */
function textOf(block: string, tag: string): string | null {
  const match = block.match(
    new RegExp(`<(?:[a-zA-Z0-9]+:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9]+:)?${tag}>`, 'i')
  )
  return match?.[1]?.trim() ?? null
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

export class WebdavClient {
  private readonly config: WebdavConfig
  private readonly rootUrl: string

  constructor(config: WebdavConfig) {
    this.config = { ...config, baseUrl: normalizeBase(config.baseUrl) }
    this.rootUrl = this.config.baseUrl
  }

  /** 同步目录的完整 URL（不带文件名）。 */
  private dirUrl(): string {
    const dir = encodePath(this.config.dir)
    return dir.length > 0 ? `${this.rootUrl}/${dir}` : this.rootUrl
  }

  private fileUrl(name: string): string {
    return `${this.dirUrl()}/${encodeURIComponent(name)}`
  }

  /**
   * 发请求并在**同一超时窗口内**读完响应体。
   *
   * 原来的 finally 在拿到响应头后就 clearTimeout 了：服务器回了 200 再慢慢滴
   * 响应体（或直接挂住），调用方会永远等下去。这里把清理放到 read 之后。
   */
  private async fetchWithDeadline<T>(
    url: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: authHeader(this.config),
          ...(init.headers ?? {})
        }
      })
      return await read(response)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`WebDAV 请求超时（${Math.round(timeoutMs / 1000)} 秒）`)
      }
      throw new Error(
        `连不上 WebDAV：${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      clearTimeout(timer)
    }
  }

  private async request(
    url: string,
    init: RequestInit,
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<Response> {
    return this.fetchWithDeadline(url, init, async (response) => response, timeoutMs)
  }

  /** 逐级建目录；已存在（405）视为成功。 */
  async ensureDir(): Promise<void> {
    const segments = this.config.dir
      .replace(/\\/g, '/')
      .split('/')
      .filter((segment) => segment.length > 0)
    let current = this.rootUrl
    for (const segment of segments) {
      current = `${current}/${encodeURIComponent(segment)}`
      const response = await this.request(current, { method: 'MKCOL' })
      if (response.ok || response.status === 405) continue
      throw new Error(`${statusMessage(response.status)}（创建目录 ${segment} 时）`)
    }
  }

  /**
   * 下载二进制文件；404 返回 null。
   *
   * 同步包是 gzip，必须按字节读：`response.text()` 会做一次 UTF-8 解码，
   * 二进制里的非法序列会被替换成 U+FFFD，再 `Buffer.from(text)` 就永远解不开。
   */
  async getBytes(
    name: string,
    maxBytes?: number
  ): Promise<{ bytes: Uint8Array; etag: string | null } | null> {
    return this.fetchWithDeadline(this.fileUrl(name), { method: 'GET' }, async (response) => {
      if (response.status === 404) return null
      if (!response.ok) throw new Error(statusMessage(response.status))
      if (maxBytes !== undefined) {
        const declared = Number(response.headers.get('content-length') ?? '')
        if (Number.isFinite(declared) && declared > maxBytes) {
          throw new Error(`WebDAV 文件过大（响应头声明 ${declared} 字节，上限 ${maxBytes} 字节）`)
        }
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
        throw new Error(`WebDAV 文件过大（实际 ${bytes.byteLength} 字节，上限 ${maxBytes} 字节）`)
      }
      return {
        bytes,
        etag: response.headers.get('etag')
      }
    })
  }

  /** 上传二进制文件；`ifMatch` 非空时做条件写。返回新 ETag。 */
  async putBytes(
    name: string,
    bytes: Uint8Array,
    ifMatch?: string | null,
    timeoutMs = REQUEST_TIMEOUT_MS,
    contentType = 'application/gzip'
  ): Promise<string | null> {
    const headers: Record<string, string> = { 'Content-Type': contentType }
    if (typeof ifMatch === 'string' && ifMatch.length > 0) headers['If-Match'] = ifMatch
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const response = await this.request(
      this.fileUrl(name),
      { method: 'PUT', headers, body },
      timeoutMs
    )
    if (!response.ok) throw new Error(statusMessage(response.status))
    return response.headers.get('etag')
  }

  /** 下载文本文件；404 返回 null。 */
  async getText(name: string): Promise<WebdavTextFile | null> {
    return this.fetchWithDeadline(this.fileUrl(name), { method: 'GET' }, async (response) => {
      if (response.status === 404) return null
      if (!response.ok) throw new Error(statusMessage(response.status))
      const text = await response.text()
      return { text, etag: response.headers.get('etag') }
    })
  }

  /** 上传文本文件；`ifMatch` 非空时做条件写。返回新 ETag。 */
  async putText(
    name: string,
    text: string,
    ifMatch?: string | null,
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<string | null> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' }
    if (typeof ifMatch === 'string' && ifMatch.length > 0) headers['If-Match'] = ifMatch
    const response = await this.request(
      this.fileUrl(name),
      {
        method: 'PUT',
        headers,
        body: text
      },
      timeoutMs
    )
    if (!response.ok) throw new Error(statusMessage(response.status))
    return response.headers.get('etag')
  }

  async delete(name: string): Promise<void> {
    const response = await this.request(this.fileUrl(name), { method: 'DELETE' })
    if (!response.ok && response.status !== 404) {
      throw new Error(statusMessage(response.status))
    }
  }

  /**
   * 列出同步目录第一层文件（PROPFIND Depth:1）。
   *
   * 只解析 WebDAV 最常见的 `D:` / `d:` 前缀与无前缀两种 XML；不引入 XML 库，
   * 因为快照列表只需要 href / 大小 / 时间 / ETag 四个值，多一层依赖不划算。
   */
  async list(): Promise<WebdavEntry[]> {
    const response = await this.request(this.dirUrl(), {
      method: 'PROPFIND',
      headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
      body: `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:displayname/>
    <d:getcontentlength/>
    <d:getlastmodified/>
    <d:getetag/>
    <d:resourcetype/>
  </d:prop>
</d:propfind>`
    })
    if (response.status === 404) return []
    if (!response.ok && response.status !== 207) throw new Error(statusMessage(response.status))
    const xml = await response.text()
    const blocks = xml.match(/<(?:[a-zA-Z0-9]+:)?response\b[\s\S]*?<\/(?:[a-zA-Z0-9]+:)?response>/gi) ?? []
    const entries: WebdavEntry[] = []
    for (const block of blocks) {
      const hrefMatch = block.match(/<(?:[a-zA-Z0-9]+:)?href[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9]+:)?href>/i)
      if (hrefMatch === null) continue
      const href = decodeXmlEntities(hrefMatch[1]?.trim() ?? '')
      // 目录自身（href 以 / 结尾）不算快照；有些服务器根目录不带结尾，用 resourcetype 兜底
      const isCollection = /<(?:(?:[a-zA-Z0-9]+):)?collection\b/i.test(block)
      if (isCollection || href.endsWith('/')) continue
      const name = decodeURIComponent(href.split('/').filter((part) => part.length > 0).pop() ?? '')
      if (name.length === 0) continue
      const sizeText = textOf(block, 'getcontentlength')
      const modifiedText = textOf(block, 'getlastmodified')
      const etagText = textOf(block, 'getetag')
      const bytes = sizeText === null ? 0 : Number(sizeText)
      const modifiedAt = modifiedText === null ? null : Date.parse(modifiedText)
      entries.push({
        name,
        href,
        bytes: Number.isFinite(bytes) ? bytes : 0,
        modifiedAt: modifiedAt !== null && Number.isFinite(modifiedAt) ? modifiedAt : null,
        etag: etagText === null ? null : etagText.replace(/^W\//, '').replace(/^"|"$/g, '')
      })
    }
    return entries
  }

  /** 连通 + 写权限探测：写一个小文件再删掉。 */
  async test(): Promise<void> {
    await this.ensureDir()
    const probe = `.lumenprism-probe-${Date.now()}.txt`
    const started = Date.now()
    await this.putText(probe, 'ok', undefined, TEST_TIMEOUT_MS)
    try {
      await this.delete(probe)
    } catch {
      // 探测文件删不掉不影响结论：能写就说明权限够，残留由用户自己清
    }
    if (Date.now() - started > TEST_TIMEOUT_MS) {
      throw new Error('WebDAV 写入超时')
    }
  }
}
