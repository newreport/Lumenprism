/**
 * 网络书库 HTTP 客户端。
 *
 * 统一处理三件事，避免每个适配器各写一遍：
 *  - 地址只允许 http/https，且清掉 userinfo / fragment；
 *  - Basic 用户名密码与 Komga/Kavita API key 只从 CredentialStore 取，日志不打印；
 *  - 目录响应有大小上限与超时，401/403/5xx 变成可读中文错误。
 *
 * 下载流不在这里落盘：这里只把 Response 交给 DownloadManager，
 * 这样暂停 / Range 续传 / 磁盘余量检查都集中在一个地方。
 */

import { net } from 'electron'
import {
  parseOpenSearchTemplate,
  sanitizeCatalogUrl,
  type BookProgress,
  type OpdsEntry,
  type OpdsFeed,
  type OpdsFormat
} from '@reader/core'
import type { CatalogPage, CatalogRecord } from '../../shared/ipc'
import type { CredentialStore } from '../store/credentialStore'
import { parseOpdsFeed } from '@reader/core'

const FEED_MAX_BYTES = 8 * 1024 * 1024
const IMAGE_MAX_BYTES = 8 * 1024 * 1024
const FEED_TIMEOUT_MS = 20_000
const USER_AGENT = 'Lumenprism/0.1 (+https://github.com/lumenprism)'

export function catalogCredentialKey(catalogId: string): string {
  return `catalog:${catalogId}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 凭据只发给目录自身的 origin；跨域 open-access 链接照样能下，但不带账号。 */
function sameOrigin(left: string, right: string): boolean {
  try {
    return new URL(left).origin === new URL(right).origin
  } catch {
    return false
  }
}

function httpError(status: number): Error {
  if (status === 401) return new Error('服务器要求登录：用户名 / 密码或 API key 不正确')
  if (status === 403) return new Error('服务器拒绝访问：请检查账号权限或 API key')
  if (status === 404) return new Error('目录地址不存在（404）')
  if (status === 429) return new Error('服务器限流（429），请稍后再试')
  if (status >= 500) return new Error(`服务器错误（${status}）`)
  return new Error(`请求失败（${status}）`)
}

interface RequestOptions {
  timeoutMs?: number
  signal?: AbortSignal
  headers?: Record<string, string>
  accept?: string
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH'
  /** 已序列化的 JSON 请求体；只有写进度会用到 */
  body?: string
}

export class CatalogClient {
  constructor(private readonly credentials: CredentialStore) {}

  /** 浏览一个地址；url 省略时用目录根地址。 */
  async browse(catalog: CatalogRecord, url?: string): Promise<CatalogPage> {
    if (catalog.kind === 'komga') return this.browseKomga(catalog, url)
    if (catalog.kind === 'kavita') return this.browseKavita(catalog, url)
    return this.browseOpds(catalog, url)
  }

  private async browseOpds(catalog: CatalogRecord, url?: string): Promise<CatalogPage> {
    const requested = url ?? catalog.url
    const response = await this.request(catalog, requested, {
      timeoutMs: FEED_TIMEOUT_MS,
      accept:
        'application/atom+xml, application/opensearchdescription+xml, application/opds+json;q=0.9, application/xml;q=0.7, */*;q=0.1'
    })
    const body = await this.readText(response, FEED_MAX_BYTES)
    const contentType = response.headers.get('content-type') ?? 'application/atom+xml'
    const finalUrl = sanitizeCatalogUrl(response.url) ?? sanitizeCatalogUrl(requested) ?? requested
    const feed = parseOpdsFeed(body, contentType, finalUrl)
    let searchTemplate: string | null = null
    if (feed.searchUrl !== null) {
      try {
        const description = await this.request(catalog, feed.searchUrl, {
          timeoutMs: FEED_TIMEOUT_MS,
          accept: 'application/opensearchdescription+xml, application/xml;q=0.8, */*;q=0.1'
        })
        searchTemplate = parseOpenSearchTemplate(await this.readText(description, FEED_MAX_BYTES), feed.searchUrl)
      } catch {
        searchTemplate = null
      }
    }
    return { feed, url: finalUrl, searchTemplate }
  }

  /** 用 OpenSearch 模板搜索；模板里的 {searchTerms} 会做 URL 编码。 */
  async search(catalog: CatalogRecord, template: string, query: string): Promise<CatalogPage> {
    const cleaned = query.trim()
    if (cleaned.length === 0) throw new Error('搜索词不能为空')
    if (cleaned.length > 120) throw new Error('搜索词太长')
    if (catalog.kind === 'komga') {
      const base = catalog.url.replace(/\/+$/, '')
      const target = `${base}/api/v1/series?search=${encodeURIComponent(cleaned)}&page=0&size=50`
      const data = await this.fetchJson<KomgaPage<KomgaSeries>>(catalog, target)
      const feed = syntheticFeed(`${catalog.id}:search:${cleaned}`, catalog.label)
      feed.entries = paginateList<KomgaSeries>(data.content).map((series) =>
        navEntry(
          `komga:series:${series.id}`,
          series.metadata?.title ?? series.name,
          `${base}/api/v1/series/${encodeURIComponent(series.id)}/books?page=0&size=50`,
          series.metadata?.summary ?? null,
          `${base}/api/v1/series/${encodeURIComponent(series.id)}/thumbnail`
        )
      )
      if (data.totalPages !== undefined && data.totalPages > 1) feed.nextUrl = withPage(target, 1)
      return { feed, url: target, searchTemplate: null }
    }
    if (catalog.kind === 'kavita') {
      const base = catalog.url.replace(/\/+$/, '')
      const target = `${base}/api/Series?PageNumber=1&PageSize=50&search=${encodeURIComponent(cleaned)}`
      const raw = await this.fetchJson<unknown>(catalog, target)
      const feed = syntheticFeed(`${catalog.id}:search:${cleaned}`, catalog.label)
      feed.entries = paginateList<KavitaSeries>(raw).map((series) =>
        navEntry(
          `kavita:series:${series.id}`,
          series.localizedName ?? series.name,
          `${base}/api/Series/volumes?seriesId=${encodeURIComponent(String(series.id))}`,
          null,
          `${base}/api/Image/series-cover?seriesId=${encodeURIComponent(String(series.id))}`
        )
      )
      return { feed, url: target, searchTemplate: null }
    }
    const base = sanitizeCatalogUrl(template)
    if (base === null) throw new Error('搜索模板地址无效')
    const url = base
      .replace(/\{searchTerms\}/gi, encodeURIComponent(cleaned))
      .replace(/\{startPage\??\}/gi, '1')
      .replace(/\{[^}]+\}/g, '')
    return this.browse(catalog, url)
  }

  /**
   * 把本地阅读进度回写服务端。
   *
   * 只有 Komga（read-progress）和 Kavita（/api/Reader/progress）有稳定的
   * 进度接口；通用 OPDS / LANraragi / Suwayomi 没有统一写回协议，返回 false，
   * 由调用方保留本地进度即可，不能把「服务端不支持」当成阅读失败。
   */
  async writeProgress(
    catalog: CatalogRecord,
    entryId: string,
    progress: BookProgress,
    pageCount: number
  ): Promise<boolean> {
    const base = catalog.url.replace(/\/+$/, '')
    const pageIndex = Math.max(0, Math.trunc(progress.pageIndex))
    const total = Number.isFinite(pageCount) ? Math.max(0, Math.trunc(pageCount)) : 0
    const completed = total > 0 && pageIndex >= total - 1

    if (catalog.kind === 'komga') {
      const match = /^komga:book:([^:]+)$/.exec(entryId)
      if (match === null) return false
      const bookId = decodeURIComponent(match[1] ?? '')
      if (bookId.length === 0) return false
      const page = total > 0 ? Math.min(total, pageIndex + 1) : Math.max(1, pageIndex + 1)
      await this.request(catalog, `${base}/api/v1/books/${encodeURIComponent(bookId)}/read-progress`, {
        method: 'PATCH',
        timeoutMs: FEED_TIMEOUT_MS,
        accept: 'application/json',
        body: JSON.stringify({ page, completed })
      })
      return true
    }

    if (catalog.kind === 'kavita') {
      const parts = entryId.split(':')
      if (parts[0] !== 'kavita' || parts[1] !== 'chapter') return false
      const chapterId = Number(parts[2])
      if (!Number.isInteger(chapterId) || chapterId <= 0) return false
      const volumeId = Number(parts[3] ?? 0)
      const seriesId = Number(parts[4] ?? 0)
      const pageNum = total > 0 ? Math.min(total, pageIndex + 1) : Math.max(1, pageIndex + 1)
      await this.request(catalog, `${base}/api/Reader/progress`, {
        method: 'POST',
        timeoutMs: FEED_TIMEOUT_MS,
        accept: 'application/json',
        body: JSON.stringify({
          chapterId,
          pageNum,
          volumeId: Number.isInteger(volumeId) ? volumeId : 0,
          seriesId: Number.isInteger(seriesId) ? seriesId : 0,
          libraryId: 0
        })
      })
      return true
    }

    return false
  }

  /** 受保护的封面转 data URL；拿不到或不是图片返回 null。 */
  async image(catalog: CatalogRecord, url: string): Promise<string | null> {
    if (!sameOrigin(catalog.url, url)) return null
    try {
      const response = await this.request(catalog, url, {
        timeoutMs: FEED_TIMEOUT_MS,
        accept: 'image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8'
      })
      const contentType = response.headers.get('content-type') ?? ''
      if (!contentType.startsWith('image/')) return null
      const bytes = await this.readBytes(response, IMAGE_MAX_BYTES)
      if (bytes.length === 0) return null
      return `data:${contentType.split(';')[0]};base64,${Buffer.from(bytes).toString('base64')}`
    } catch {
      return null
    }
  }

  /**
   * 打开下载流。允许 416：调用方据此判断本地 .part 已经完整。
   * 不在这里判断 2xx，下载管理器需要按 200/206/416 分别处理。
   */
  async openDownload(
    catalog: CatalogRecord,
    url: string,
    options: { rangeStart?: number; signal?: AbortSignal } = {}
  ): Promise<Response> {
    const headers: Record<string, string> = {}
    const start = Math.max(0, Math.trunc(options.rangeStart ?? 0))
    if (start > 0) headers['Range'] = `bytes=${start}-`
    const response = await this.request(catalog, url, {
      signal: options.signal,
      headers,
      timeoutMs: 0,
      accept: '*/*'
    })
    if (response.status !== 200 && response.status !== 206 && response.status !== 416) {
      throw httpError(response.status)
    }
    return response
  }

  /**
   * Komga 适配：库 → 系列 → 单本。
   *
   * 不要求用户填 `/api/v1`：根地址填服务器主页即可，下面统一拼 API 路径。
   * 所有条目都转换成标准 OpdsFeed，UI 不需要知道 Komga 的分页形状。
   */
  private async browseKomga(catalog: CatalogRecord, url?: string): Promise<CatalogPage> {
    const base = catalog.url.replace(/\/+$/, '')
    const requested = url ?? base
    let parsed: URL
    try {
      parsed = new URL(requested)
    } catch {
      throw new Error('Komga 地址无效')
    }
    const path = parsed.pathname.replace(/\/+$/, '')

    if (!path.includes('/api/v1/')) {
      const target = `${base}/api/v1/libraries`
      const libraries = await this.fetchJson<KomgaLibrary[]>(catalog, target)
      const feed = syntheticFeed(`${catalog.id}:libraries`, catalog.label)
      feed.entries = paginateList<KomgaLibrary>(libraries).map((library) =>
        navEntry(
          `komga:library:${library.id}`,
          library.name,
          `${base}/api/v1/series?library_id=${encodeURIComponent(library.id)}&page=0&size=50`
        )
      )
      return { feed, url: target, searchTemplate: null }
    }

    if (/\/api\/v1\/series$/.test(path)) {
      const page = numberParam(parsed.searchParams.get('page'), 0)
      const libraryId = parsed.searchParams.get('library_id') ?? ''
      const target = `${base}/api/v1/series?${libraryId.length > 0 ? `library_id=${encodeURIComponent(libraryId)}&` : ''}page=${page}&size=50`
      const data = await this.fetchJson<KomgaPage<KomgaSeries>>(catalog, target)
      const feed = syntheticFeed(`${catalog.id}:series:${libraryId}:${page}`, catalog.label)
      feed.entries = paginateList<KomgaSeries>(data.content).map((series) => {
        const title = series.metadata?.title ?? series.name
        return navEntry(
          `komga:series:${series.id}`,
          title,
          `${base}/api/v1/series/${encodeURIComponent(series.id)}/books?page=0&size=50`,
          series.metadata?.summary ?? null,
          `${base}/api/v1/series/${encodeURIComponent(series.id)}/thumbnail`
        )
      })
      feed.nextUrl = data.totalPages !== undefined && page + 1 < data.totalPages ? withPage(target, page + 1) : null
      feed.prevUrl = page > 0 ? withPage(target, page - 1) : null
      return { feed, url: target, searchTemplate: null }
    }

    const booksMatch = /\/api\/v1\/series\/([^/]+)\/books$/.exec(path)
    if (booksMatch !== null) {
      const seriesId = decodeURIComponent(booksMatch[1] ?? '')
      const page = numberParam(parsed.searchParams.get('page'), 0)
      const target = `${base}/api/v1/series/${encodeURIComponent(seriesId)}/books?page=${page}&size=50`
      const data = await this.fetchJson<KomgaPage<KomgaBook>>(catalog, target)
      const feed = syntheticFeed(`${catalog.id}:books:${seriesId}:${page}`, catalog.label)
      feed.entries = paginateList<KomgaBook>(data.content).map((book) => {
        const title = book.metadata?.title ?? book.name
        const extension = komgaExtension(book)
        const size = typeof book.sizeBytes === 'number' ? book.sizeBytes : null
        return bookEntry(
          `komga:book:${book.id}`,
          title,
          `${base}/api/v1/books/${encodeURIComponent(book.id)}/file`,
          extension,
          size,
          `${base}/api/v1/books/${encodeURIComponent(book.id)}/thumbnail`,
          book.metadata?.writer ?? null
        )
      })
      feed.nextUrl = data.totalPages !== undefined && page + 1 < data.totalPages ? withPage(target, page + 1) : null
      feed.prevUrl = page > 0 ? withPage(target, page - 1) : null
      return { feed, url: target, searchTemplate: null }
    }

    throw new Error('这个 Komga 地址不是可浏览的目录；请填服务器主页')
  }

  /**
   * Kavita 适配：库 → 系列 → 章节。
   *
   * 下载走 `/api/Download/chapter`，封面走 `/api/Image/chapter-cover`。
   * 章节可能由多个文件组成，此时扩展名按 zip 处理（Kavita 会打包）。
   */
  private async browseKavita(catalog: CatalogRecord, url?: string): Promise<CatalogPage> {
    const base = catalog.url.replace(/\/+$/, '')
    const requested = url ?? base
    let parsed: URL
    try {
      parsed = new URL(requested)
    } catch {
      throw new Error('Kavita 地址无效')
    }
    const path = parsed.pathname.replace(/\/+$/, '')

    if (!path.toLowerCase().includes('/api/')) {
      const target = `${base}/api/Library`
      const libraries = await this.fetchJson<KavitaLibrary[]>(catalog, target)
      const feed = syntheticFeed(`${catalog.id}:libraries`, catalog.label)
      feed.entries = paginateList<KavitaLibrary>(libraries).map((library) =>
        navEntry(
          `kavita:library:${library.id}`,
          library.name,
          `${base}/api/Series?PageNumber=1&PageSize=50&libraryId=${encodeURIComponent(String(library.id))}`
        )
      )
      return { feed, url: target, searchTemplate: null }
    }

    if (/\/api\/series$/i.test(path)) {
      const pageNumber = numberParam(parsed.searchParams.get('PageNumber'), 1)
      const size = numberParam(parsed.searchParams.get('PageSize'), 50)
      const libraryId = parsed.searchParams.get('libraryId')
      const target = `${base}/api/Series?PageNumber=${pageNumber}&PageSize=${size}${libraryId === null ? '' : `&libraryId=${encodeURIComponent(libraryId)}`}`
      const raw = await this.fetchJson<unknown>(catalog, target)
      const series = paginateList<KavitaSeries>(raw)
      const feed = syntheticFeed(`${catalog.id}:series:${libraryId ?? 'all'}:${pageNumber}`, catalog.label)
      feed.entries = series.map((item) => {
        const row = item as KavitaSeries
        return navEntry(
          `kavita:series:${row.id}`,
          row.localizedName ?? row.name,
          `${base}/api/Series/volumes?seriesId=${encodeURIComponent(String(row.id))}`,
          null,
          `${base}/api/Image/series-cover?seriesId=${encodeURIComponent(String(row.id))}`
        )
      })
      if (series.length >= size) feed.nextUrl = withPageNumber(target, pageNumber + 1)
      if (pageNumber > 1) feed.prevUrl = withPageNumber(target, pageNumber - 1)
      return { feed, url: target, searchTemplate: null }
    }

    if (/\/api\/series\/volumes$/i.test(path)) {
      const seriesId = parsed.searchParams.get('seriesId')
      if (seriesId === null) throw new Error('缺少 Kavita 系列 ID')
      const target = `${base}/api/Series/volumes?seriesId=${encodeURIComponent(seriesId)}`
      const volumes = await this.fetchJson<KavitaVolume[]>(catalog, target)
      const feed = syntheticFeed(`${catalog.id}:volumes:${seriesId}`, catalog.label)
      for (const volume of paginateList<KavitaVolume>(volumes)) {
        for (const chapter of paginateList<KavitaChapter>(volume.chapters ?? [])) {
          const labelParts = [volume.name, chapter.number === undefined ? null : `#${chapter.number}`].filter(
            (part): part is string => typeof part === 'string' && part.length > 0
          )
          const title = chapter.title ?? (labelParts.length > 0 ? labelParts.join(' ') : `章节 ${chapter.id}`)
          const file = chapter.files?.[0]
          const extension = file === undefined ? 'cbz' : (extensionOfPath(file.filePath) ?? 'cbz')
          const multipleFiles = (chapter.files?.length ?? 0) > 1
          const finalExtension = multipleFiles ? 'zip' : extension
          const size =
            chapter.files?.reduce((sum, item) => sum + (typeof item.bytes === 'number' ? item.bytes : 0), 0) ?? null
          feed.entries.push(
            bookEntry(
              `kavita:chapter:${chapter.id}:${volume.id}:${seriesId}`,
              title,
              `${base}/api/Download/chapter?chapterId=${encodeURIComponent(String(chapter.id))}`,
              finalExtension,
              size,
              `${base}/api/Image/chapter-cover?chapterId=${encodeURIComponent(String(chapter.id))}`,
              null
            )
          )
          if (feed.entries.length >= 200) break
        }
        if (feed.entries.length >= 200) break
      }
      return { feed, url: target, searchTemplate: null }
    }

    throw new Error('这个 Kavita 地址不是可浏览的目录；请填服务器主页')
  }

  private async fetchJson<T>(catalog: CatalogRecord, url: string): Promise<T> {
    const response = await this.request(catalog, url, {
      timeoutMs: FEED_TIMEOUT_MS,
      accept: 'application/json'
    })
    return readJsonResponse<T>(response)
  }

  private async request(catalog: CatalogRecord, url: string, options: RequestOptions): Promise<Response> {

    const clean = sanitizeCatalogUrl(url)
    if (clean === null) throw new Error('地址无效：只支持 http / https')
    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      ...(options.accept === undefined ? {} : { Accept: options.accept }),
      ...(options.headers ?? {})
    }
    const credential = this.credentials.get(catalogCredentialKey(catalog.id))
    if (credential !== null && sameOrigin(catalog.url, clean)) {
      if (catalog.kind === 'komga' || catalog.kind === 'kavita') {
        if (typeof credential.password === 'string' && credential.password.length > 0) {
          headers['X-API-Key'] = credential.password
        }
      } else if (catalog.kind === 'lanraragi') {
        // LANraragi No-Fun 的 API key 只认 Bearer；填了用户名则按 Basic 处理。
        // `?key=` 形式在添加目录时已经提取进 CredentialStore，URL 里不留明文。
        if (typeof credential.username === 'string' && credential.username.length > 0) {
          headers['Authorization'] =
            'Basic ' +
            Buffer.from(`${credential.username}:${credential.password ?? ''}`, 'utf8').toString('base64')
        } else if (typeof credential.password === 'string' && credential.password.length > 0) {
          headers['Authorization'] = `Bearer ${credential.password}`
        }
      } else if (typeof credential.username === 'string' && typeof credential.password === 'string') {
        headers['Authorization'] =
          'Basic ' + Buffer.from(`${credential.username}:${credential.password}`, 'utf8').toString('base64')
      }
    }

    const controller = new AbortController()
    let timer: NodeJS.Timeout | null = null
    const timeoutMs = options.timeoutMs ?? FEED_TIMEOUT_MS
    if (timeoutMs > 0) {
      timer = setTimeout(() => controller.abort(), timeoutMs)
    }
    const external = options.signal
    const onAbort = (): void => controller.abort()
    if (external !== undefined) {
      if (external.aborted) controller.abort()
      else external.addEventListener('abort', onAbort, { once: true })
    }

    try {
      const response = await net.fetch(clean, {
        method: options.method ?? 'GET',
        headers:
          options.body === undefined
            ? headers
            : { ...headers, 'Content-Type': 'application/json' },
        body: options.body,
        redirect: 'follow',
        signal: controller.signal
      })
      if (!response.ok && response.status !== 206 && response.status !== 416) {
        throw httpError(response.status)
      }
      return response
    } catch (error) {
      if (controller.signal.aborted) {
        if (external?.aborted === true) {
          const aborted = new Error('请求已取消')
          aborted.name = 'AbortError'
          throw aborted
        }
        throw new Error('连接超时：服务器没有在限定时间内响应')
      }
      throw new Error(`连接网络书库失败：${messageOf(error)}`)
    } finally {
      if (timer !== null) clearTimeout(timer)
      external?.removeEventListener('abort', onAbort)
    }
  }

  private async readText(response: Response, maxBytes: number): Promise<string> {
    const bytes = await this.readBytes(response, maxBytes)
    return new TextDecoder('utf-8').decode(bytes)
  }

  private async readBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
    const lengthHeader = response.headers.get('content-length')
    if (lengthHeader !== null && Number(lengthHeader) > maxBytes) {
      throw new Error('响应内容过大')
    }
    if (response.body === null) return new Uint8Array()
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value !== undefined) {
          total += value.byteLength
          if (total > maxBytes) throw new Error('响应内容过大')
          chunks.push(value)
        }
      }
    } finally {
      reader.releaseLock()
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return merged
  }
}

/* ─────────────── Komga / Kavita → OpdsFeed 适配辅助 ─────────────── */

interface KomgaLibrary {
  id: string
  name: string
}

interface KomgaPage<T> {
  content?: T[]
  totalPages?: number
  number?: number
}

interface KomgaSeries {
  id: string
  name: string
  metadata?: { title?: string; summary?: string; writer?: string }
}

interface KomgaBook {
  id: string
  name: string
  url?: string
  sizeBytes?: number
  media?: { mediaType?: string; pagesCount?: number }
  metadata?: { title?: string; number?: string; writer?: string }
}

interface KavitaLibrary {
  id: number
  name: string
}

interface KavitaSeries {
  id: number
  name: string
  localizedName?: string
  pages?: number
}

interface KavitaVolume {
  id: number
  name?: string
  chapters?: KavitaChapter[]
}

interface KavitaChapter {
  id: number
  title?: string
  number?: string
  pages?: number
  files?: Array<{ filePath?: string; bytes?: number }>
}

function syntheticFeed(id: string, title: string): OpdsFeed {
  return {
    id,
    title,
    icon: null,
    updated: null,
    entries: [],
    nextUrl: null,
    prevUrl: null,
    upUrl: null,
    startUrl: null,
    searchUrl: null
  }
}

function navEntry(
  id: string,
  title: string,
  href: string,
  summary: string | null = null,
  coverUrl: string | null = null
): OpdsEntry {
  return {
    id,
    title,
    author: null,
    summary,
    updated: null,
    navigation: true,
    coverUrl,
    thumbnailUrl: coverUrl,
    formats: [],
    links: [{ rel: 'subsection', href, type: 'application/atom+xml', title: null, length: null }],
    categories: []
  }
}

function bookEntry(
  id: string,
  title: string,
  href: string,
  extension: string,
  size: number | null,
  coverUrl: string | null,
  author: string | null
): OpdsEntry {
  const type = mimeForExtension(extension)
  const format: OpdsFormat = { type, href, size, label: extension.toUpperCase() }
  return {
    id,
    title,
    author,
    summary: null,
    updated: null,
    navigation: false,
    coverUrl,
    thumbnailUrl: coverUrl,
    formats: [format],
    links: [
      { rel: 'http://opds-spec.org/acquisition', href, type, title: title, length: size },
      ...(coverUrl === null
        ? []
        : [{ rel: 'http://opds-spec.org/image/thumbnail', href: coverUrl, type: null, title: null, length: null }])
    ],
    categories: []
  }
}

function paginateList<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[]
  if (typeof raw === 'object' && raw !== null) {
    const content = (raw as { content?: unknown }).content
    if (Array.isArray(content)) return content as T[]
    const items = (raw as { items?: unknown }).items
    if (Array.isArray(items)) return items as T[]
  }
  return []
}

function numberParam(raw: string | null, fallback: number): number {
  if (raw === null) return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : fallback
}

function withPage(url: string, page: number): string {
  const next = new URL(url)
  next.searchParams.set('page', String(page))
  return next.toString()
}

function withPageNumber(url: string, page: number): string {
  const next = new URL(url)
  next.searchParams.set('PageNumber', String(page))
  return next.toString()
}

function extensionOfPath(filePath: string | undefined): string | null {
  if (filePath === undefined) return null
  const clean = filePath.split(/[?#]/)[0] ?? ''
  const match = /\.([a-zA-Z0-9]{2,8})$/.exec(clean)
  return match === null ? null : (match[1] ?? '').toLowerCase()
}

function komgaExtension(book: KomgaBook): string {
  const mediaType = book.media?.mediaType ?? ''
  if (mediaType.includes('epub')) return 'epub'
  if (mediaType.includes('pdf')) return 'pdf'
  if (mediaType.includes('zip') || mediaType.includes('cbz')) return 'cbz'
  const fromUrl = extensionOfPath(book.url)
  if (fromUrl !== null) return fromUrl
  const fromName = extensionOfPath(book.name)
  return fromName ?? 'cbz'
}

function mimeForExtension(extension: string): string {
  switch (extension.toLowerCase()) {
    case 'epub':
      return 'application/epub+zip'
    case 'pdf':
      return 'application/pdf'
    case 'cbz':
      return 'application/vnd.comicbook+zip'
    case 'zip':
      return 'application/zip'
    case 'mobi':
      return 'application/x-mobipocket-ebook'
    case 'azw3':
      return 'application/vnd.amazon.ebook'
    case 'txt':
      return 'text/plain'
    case 'md':
      return 'text/markdown'
    case 'html':
      return 'text/html'
    default:
      return 'application/octet-stream'
  }
}

/** 适配器共用：把 API 返回的 JSON 转成统一 feed；这里只做安全解析。 */
export async function readJsonResponse<T>(response: Response, maxBytes = FEED_MAX_BYTES): Promise<T> {
  const lengthHeader = response.headers.get('content-length')
  if (lengthHeader !== null && Number(lengthHeader) > maxBytes) throw new Error('响应内容过大')
  const text = await response.text()
  if (text.length > maxBytes) throw new Error('响应内容过大')
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error('服务器返回的不是 JSON')
  }
}

export type { OpdsFeed }
