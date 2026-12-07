/**
 * 只读 OPDS 1.2 服务端（B12 T80）。
 *
 * 安全默认：
 *  - 默认关闭，监听 127.0.0.1；
 *  - 改成 0.0.0.0 时**强制**要求 Basic 口令，没有口令拒绝启动，避免把整库裸奔在局域网；
 *  - 只读：只暴露已有的书与封面，不提供上传 / 删除 / 改名；
 *  - 下载按 Range 分块走 provider，不把远程大文件整包读进内存。
 *
 * 路由：
 *  /opds                导航 feed
 *  /opds/all|recent|novels|comics    acquisition feed
 *  /opds/book/:id       原文件（支持 Range / HEAD）
 *  /opds/book/:id/cover 封面 JPEG
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import * as fsp from 'node:fs/promises'
import type { BookFormat, BookItem, FileSystemProvider, SourceRecord } from '@reader/core'
import type { OpdsServerStatus } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { CoverService } from '../covers/coverService'

export interface OpdsServerSettings {
  enabled: boolean
  bind: '127.0.0.1' | '0.0.0.0'
  port: number
  requireAuth: boolean
  user: string
}

const FEED_TYPE = 'application/atom+xml;profile=opds-catalog;kind=acquisition'
const NAV_TYPE = 'application/atom+xml;profile=opds-catalog;kind=navigation'
const CHUNK_SIZE = 256 * 1024
/** 每页默认 / 上限条数：整库拼一个 XML 会让手机端 OPDS 客户端直接卡死 */
const PAGE_SIZE_DEFAULT = 100
const PAGE_SIZE_MAX = 500
/** 同一 IP 连续失败的口令尝试退避（30s 起，指数增长，封顶 15min） */
const AUTH_BACKOFF_BASE_MS = 30_000
const AUTH_BACKOFF_MAX_MS = 15 * 60_000

/** 定长比较，避免口令逐字符比较时通过响应时间泄漏前缀。 */
function safeEqual(left: string, right: string): boolean {
  const a = createHash('sha256').update(left, 'utf8').digest()
  const b = createHash('sha256').update(right, 'utf8').digest()
  return timingSafeEqual(a, b)
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function mediaTypeOf(format: BookFormat): string {
  switch (format) {
    case 'epub':
      return 'application/epub+zip'
    case 'pdf':
      return 'application/pdf'
    case 'cbz':
      return 'application/vnd.comicbook+zip'
    case 'cbr':
      return 'application/vnd.comicbook-rar'
    case 'mobi':
      return 'application/x-mobipocket-ebook'
    case 'azw3':
      return 'application/vnd.amazon.ebook'
    case 'fb2':
      return 'application/fb2'
    case 'txt':
      return 'text/plain'
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    case 'rtf':
      return 'application/rtf'
    case 'html':
    case 'mhtml':
      return 'text/html'
    default:
      return 'application/octet-stream'
  }
}

function isoTime(ms: number): string {
  const value = Number.isFinite(ms) && ms > 0 ? ms : Date.now()
  return new Date(value).toISOString()
}

function basicAuth(header: string | undefined): { user: string; password: string } | null {
  if (header === undefined || !header.toLowerCase().startsWith('basic ')) return null
  try {
    const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8')
    const colon = decoded.indexOf(':')
    if (colon < 0) return null
    return { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) }
  } catch {
    return null
  }
}

export class OpdsServer {
  private readonly store: LibraryStore
  private readonly covers: CoverService
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly getSettings: () => OpdsServerSettings
  private readonly getPassword: () => string | null
  private server: Server | null = null
  private running = false
  private lastError: string | null = null
  /** IP → 连续失败次数与解封时间（口令爆破退避） */
  private readonly authFailures = new Map<string, { count: number; until: number }>()
  private activePort = 0

  constructor(options: {
    store: LibraryStore
    covers: CoverService
    getProvider: (source: SourceRecord) => FileSystemProvider
    settings: () => OpdsServerSettings
    password: () => string | null
  }) {
    this.store = options.store
    this.covers = options.covers
    this.getProvider = options.getProvider
    this.getSettings = options.settings
    this.getPassword = options.password
  }

  status(): OpdsServerStatus {
    const settings = this.getSettings()
    const port = this.running ? this.activePort : settings.port
    return {
      enabled: settings.enabled,
      running: this.running,
      bind: settings.bind,
      port,
      url: this.running ? `http://${settings.bind === '0.0.0.0' ? '<本机局域网 IP>' : settings.bind}:${port}/opds` : '',
      requireAuth: settings.requireAuth,
      hasPassword: this.getPassword() !== null,
      bookCount: this.visibleBooks().length,
      lastError: this.lastError,
    }
  }

  async start(): Promise<OpdsServerStatus> {
    if (this.running) return this.status()
    const settings = this.getSettings()
    if (!settings.enabled) throw new Error('OPDS 服务端未启用')
    const password = this.getPassword()
    if (settings.requireAuth && password === null) throw new Error('已要求口令但还没有设置 OPDS 密码')
    if (settings.bind === '0.0.0.0' && (!settings.requireAuth || password === null)) {
      throw new Error('绑定局域网地址时必须启用口令并设置密码')
    }
    const server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        this.lastError = message
        if (!response.headersSent) {
          response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
        }
        response.end(`OPDS 内部错误：${message}`)
      })
    })
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(settings.port, settings.bind)
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = `OPDS 启动失败：${message}`
      throw new Error(this.lastError)
    })
    this.server = server
    this.running = true
    this.activePort = settings.port
    this.lastError = null
    return this.status()
  }

  async stop(): Promise<OpdsServerStatus> {
    const server = this.server
    this.server = null
    this.running = false
    if (server !== null) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    return this.status()
  }

  async syncFromSettings(): Promise<void> {
    const settings = this.getSettings()
    if (settings.enabled && !this.running) {
      await this.start().catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : String(error)
      })
    } else if (!settings.enabled && this.running) {
      await this.stop()
    }
  }

  private visibleBooks(): BookItem[] {
    return this.store
      .listBooks()
      .filter((book) => book.archived !== true)
      .sort((left, right) => right.addedAt - left.addedAt)
  }

  private authorized(request: IncomingMessage): boolean {
    const settings = this.getSettings()
    if (!settings.requireAuth) return true
    const password = this.getPassword()
    if (password === null) return false
    const credential = basicAuth(request.headers.authorization)
    // 口令用定长比较，避免按字符比较的时序泄漏
    return (
      credential !== null &&
      safeEqual(credential.user, settings.user) &&
      safeEqual(credential.password, password)
    )
  }

  /** 失败退避：同一 IP 连续输错口令时按指数拉长拒绝窗口。 */
  private throttleOf(request: IncomingMessage): { blocked: boolean; retryAfterSec: number } {
    const ip = request.socket.remoteAddress ?? 'unknown'
    const entry = this.authFailures.get(ip)
    if (entry === undefined) return { blocked: false, retryAfterSec: 0 }
    const remaining = entry.until - Date.now()
    return remaining > 0 ? { blocked: true, retryAfterSec: Math.ceil(remaining / 1000) } : { blocked: false, retryAfterSec: 0 }
  }

  private noteAuthFailure(request: IncomingMessage): void {
    const ip = request.socket.remoteAddress ?? 'unknown'
    const entry = this.authFailures.get(ip)
    const count = (entry?.count ?? 0) + 1
    const delay = Math.min(AUTH_BACKOFF_MAX_MS, AUTH_BACKOFF_BASE_MS * 2 ** Math.min(10, count - 1))
    this.authFailures.set(ip, { count, until: Date.now() + delay })
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const throttle = this.throttleOf(request)
    if (throttle.blocked) {
      response.writeHead(429, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Retry-After': String(throttle.retryAfterSec),
      })
      response.end('口令尝试过于频繁，请稍后再试')
      return
    }
    if (!this.authorized(request)) {
      this.noteAuthFailure(request)
      response.writeHead(401, {
        'Content-Type': 'text/plain; charset=utf-8',
        'WWW-Authenticate': 'Basic realm="Lumenprism OPDS"',
      })
      response.end('需要 OPDS 账号口令')
      return
    }
    // 成功一次就清零该 IP 的失败计数
    this.authFailures.delete(request.socket.remoteAddress ?? 'unknown')
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' })
      response.end('只读服务')
      return
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    const pathname = decodeURIComponent(url.pathname)
    if (pathname === '/opds' || pathname === '/opds/') {
      this.sendNavigation(response, request.method === 'HEAD')
      return
    }
    if (pathname === '/opds/all' || pathname === '/opds/recent' || pathname === '/opds/novels' || pathname === '/opds/comics') {
      this.sendAcquisition(response, pathname, url, request.method === 'HEAD')
      return
    }
    const cover = /^\/opds\/book\/([^/]+)\/cover$/.exec(pathname)
    if (cover !== null) {
      await this.sendCover(response, cover[1] ?? '', request.method === 'HEAD')
      return
    }
    const book = /^\/opds\/book\/([^/]+)$/.exec(pathname)
    if (book !== null) {
      await this.sendBook(request, response, book[1] ?? '')
      return
    }
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('没有这个 OPDS 资源')
  }

  private sendNavigation(response: ServerResponse, headOnly: boolean): void {
    const now = new Date().toISOString()
    const entries = [
      ['全部书籍', '/opds/all'],
      ['最近添加', '/opds/recent'],
      ['小说', '/opds/novels'],
      ['漫画', '/opds/comics'],
    ]
      .map(
        ([title, href]) => `<entry>
  <title>${xmlEscape(title ?? '')}</title>
  <id>urn:lumenprism:feed:${xmlEscape(href ?? '')}</id>
  <updated>${now}</updated>
  <link rel="subsection" href="${xmlEscape(href ?? '')}" type="${FEED_TYPE}"/>
</entry>`,
      )
      .join('\n')
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
  <id>urn:lumenprism:opds</id>
  <title>Lumenprism 书库</title>
  <updated>${now}</updated>
  <author><name>Lumenprism</name></author>
  <link rel="self" href="/opds" type="${NAV_TYPE}"/>
  <link rel="start" href="/opds" type="${NAV_TYPE}"/>
  ${entries}
</feed>`
    response.writeHead(200, {
      'Content-Type': NAV_TYPE,
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    })
    response.end(headOnly ? undefined : body)
  }

  private sendAcquisition(
    response: ServerResponse,
    pathname: string,
    url: URL,
    headOnly: boolean
  ): void {
    const now = new Date().toISOString()
    let books = this.visibleBooks()
    if (pathname === '/opds/recent') books = books.slice(0, 100)
    if (pathname === '/opds/novels') books = books.filter((book) => book.kind === 'novel')
    if (pathname === '/opds/comics') books = books.filter((book) => book.kind === 'comic')

    /*
     * 分页：以前 /opds/all 把整库拼成一个 XML，几千本时客户端要等几十 MB。
     * page 从 1 开始；size 默认 100、上限 500（再大就不是分页而是换一种卡）。
     */
    const sizeRaw = Number(url.searchParams.get('size') ?? '')
    const pageRaw = Number(url.searchParams.get('page') ?? '')
    const size = Number.isFinite(sizeRaw) && sizeRaw > 0 ? Math.min(PAGE_SIZE_MAX, Math.trunc(sizeRaw)) : PAGE_SIZE_DEFAULT
    const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.trunc(pageRaw) : 1
    const total = books.length
    const start = (page - 1) * size
    const pageBooks = books.slice(start, start + size)

    const entries = pageBooks
      .map((book) => {
        const updated = isoTime(book.progress?.updatedAt ?? book.addedAt)
        const author = book.author === null ? '' : `<author><name>${xmlEscape(book.author)}</name></author>`
        const cover = `/opds/book/${encodeURIComponent(book.id)}/cover`
        return `<entry>
  <title>${xmlEscape(book.title)}</title>
  <id>urn:lumenprism:book:${xmlEscape(book.id)}</id>
  <updated>${updated}</updated>
  <dc:language>zh</dc:language>
  ${author}
  <link rel="http://opds-spec.org/image" href="${cover}" type="image/jpeg"/>
  <link rel="http://opds-spec.org/image/thumbnail" href="${cover}" type="image/jpeg"/>
  <link rel="http://opds-spec.org/acquisition" href="/opds/book/${encodeURIComponent(book.id)}" type="${mediaTypeOf(book.format)}" length="${book.sizeBytes}"/>
</entry>`
      })
      .join('\n')
    const title =
      pathname === '/opds/novels'
        ? '小说'
        : pathname === '/opds/comics'
          ? '漫画'
          : pathname === '/opds/recent'
            ? '最近添加'
            : '全部书籍'
    const nextHref = start + size < total ? `${pathname}?page=${page + 1}&size=${size}` : null
    const selfHref = page === 1 && size === PAGE_SIZE_DEFAULT ? pathname : `${pathname}?page=${page}&size=${size}`
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/" xmlns:opds="http://opds-spec.org/2010/catalog">
  <id>urn:lumenprism:feed:${xmlEscape(selfHref)}</id>
  <title>${xmlEscape(title)} · Lumenprism</title>
  <updated>${now}</updated>
  <author><name>Lumenprism</name></author>
  <link rel="self" href="${xmlEscape(selfHref)}" type="${FEED_TYPE}"/>
  <link rel="start" href="/opds" type="${NAV_TYPE}"/>
  <link rel="up" href="/opds" type="${NAV_TYPE}"/>
  ${nextHref === null ? '' : `<link rel="next" href="${xmlEscape(nextHref)}" type="${FEED_TYPE}"/>`}
  ${entries}
</feed>`
    response.writeHead(200, {
      'Content-Type': FEED_TYPE,
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    })
    response.end(headOnly ? undefined : body)
  }

  private async sendCover(response: ServerResponse, bookId: string, headOnly: boolean): Promise<void> {
    const book = this.store.getBook(bookId)
    if (book === null) {
      response.writeHead(404).end()
      return
    }
    let filePath = (await this.covers.customPathOf(bookId)) ?? (await this.covers.pathOf(bookId))
    if (filePath === null) {
      const source = this.store.getSource(book.sourceId)
      if (source !== null) {
        await this.covers.ensure(book, this.getProvider(source)).catch(() => false)
      }
      filePath = (await this.covers.customPathOf(bookId)) ?? (await this.covers.pathOf(bookId))
    }
    if (filePath === null) {
      response.writeHead(404).end()
      return
    }
    const data = await fsp.readFile(filePath)
    response.writeHead(200, {
      'Content-Type': filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
      'Content-Length': data.length,
      'Cache-Control': 'public, max-age=3600',
    })
    response.end(headOnly ? undefined : data)
  }

  private async sendBook(
    request: IncomingMessage,
    response: ServerResponse,
    bookId: string,
  ): Promise<void> {
    const book = this.store.getBook(bookId)
    if (book === null) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('书不存在')
      return
    }
    const source = this.store.getSource(book.sourceId)
    if (source === null) {
      response.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('书所属挂载源已移除')
      return
    }
    const provider = this.getProvider(source)
    const entry = await provider.stat(book.uri)
    if (entry === null) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('书文件不存在')
      return
    }
    const size = entry.size
    const range = request.headers.range
    let start = 0
    let end = size - 1
    let status = 200
    if (range !== undefined) {
      const matched = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
      if (matched !== null) {
        const rawStart = matched[1] === '' ? null : Number(matched[1])
        const rawEnd = matched[2] === '' ? null : Number(matched[2])
        if (rawStart !== null) {
          start = rawStart
          end = rawEnd === null ? size - 1 : Math.min(rawEnd, size - 1)
        } else if (rawEnd !== null) {
          start = Math.max(0, size - rawEnd)
        }
        if (start >= size || start > end) {
          response.writeHead(416, { 'Content-Range': `bytes */${size}` })
          response.end()
          return
        }
        status = 206
      }
    }
    const length = end - start + 1
    const headers: Record<string, string | number> = {
      'Content-Type': mediaTypeOf(book.format),
      'Content-Length': length,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(book.title)}`,
    }
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    response.writeHead(status, headers)
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    let offset = start
    while (offset <= end) {
      const want = Math.min(CHUNK_SIZE, end - offset + 1)
      const chunk = await provider.readRange(book.uri, offset, want)
      if (chunk.length === 0) break
      if (!response.write(Buffer.from(chunk))) {
        await new Promise<void>((resolve) => response.once('drain', () => resolve()))
      }
      offset += chunk.length
    }
    response.end()
  }
}
