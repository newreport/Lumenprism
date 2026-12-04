/**
 * OPDS 1 / OPDS 2 解析（纯函数，主进程与单测共用）。
 *
 * 只做「把目录文档变成 UI 能直接用的结构」：
 *  - 相对链接按 feed 地址解析成绝对 URL；
 *  - acquisition 链接按格式拆开，封面 / 缩略图单独挑出来；
 *  - 导航条目与书目条目分开，分页与搜索链接保留原始绝对地址。
 *
 * 不在这里发网络请求、不碰凭据：认证、超时、大小上限都在主进程的 OpdsClient。
 */

import { XMLParser } from 'fast-xml-parser'

export interface OpdsLink {
  rel: string
  href: string
  type: string | null
  title: string | null
  /** Content-Length（如果有） */
  length: number | null
}

export interface OpdsFormat {
  type: string
  href: string
  size: number | null
  /** 链接自带的标题，例如 "EPUB" */
  label: string | null
}

export interface OpdsEntry {
  id: string
  title: string
  author: string | null
  summary: string | null
  updated: string | null
  /** true = 下一层目录；false = 可下载书目 */
  navigation: boolean
  coverUrl: string | null
  thumbnailUrl: string | null
  formats: OpdsFormat[]
  links: OpdsLink[]
  categories: string[]
}

export interface OpdsFeed {
  id: string
  title: string
  icon: string | null
  updated: string | null
  entries: OpdsEntry[]
  nextUrl: string | null
  prevUrl: string | null
  upUrl: string | null
  startUrl: string | null
  /** OpenSearch 描述文档地址；不是搜索模板本身 */
  searchUrl: string | null
}

const ACQUISITION_REL = 'http://opds-spec.org/acquisition'
const IMAGE_REL = 'http://opds-spec.org/image'
const THUMBNAIL_REL = 'http://opds-spec.org/image/thumbnail'
const MAX_LINK_COUNT = 200

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: false,
  isArray: (name) => name === 'entry' || name === 'link' || name === 'author'
})

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function textOf(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
  }
  if (typeof value === 'number') return String(value)
  if (typeof value === 'object' && value !== null) {
    const text = (value as Record<string, unknown>)['#text']
    return typeof text === 'string' && text.trim().length > 0 ? text.trim() : null
  }
  return null
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.trunc(value))
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim())
  return null
}

/** 只接受 http/https；去掉 userinfo、fragment，避免把密码写进目录树。 */
export function sanitizeCatalogUrl(raw: string, base?: string): string | null {
  const value = raw.trim()
  if (value.length === 0) return null
  try {
    const url = base === undefined ? new URL(value) : new URL(value, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    url.username = ''
    url.password = ''
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

export interface CatalogUrlNormalization {
  /** 去掉用户信息 / fragment，并补全到该服务的 OPDS 根 */
  url: string
  /** LANraragi 的 `?key=` 提取出来交给 CredentialStore，URL 里不留明文 */
  apiKey: string | null
}

/**
 * 网络书库地址归一化。
 *
 * 用户通常只会粘贴服务主页，而不是完整的 OPDS 地址；这里按类型补全：
 *  - lanraragi: `/api/opds`
 *  - suwayomi:  `/api/opds/v1.2`
 *  - opds / komga / kavita: 原样保留（适配器自己拼 API 路径）
 *
 * LANraragi 的 No-Fun 模式允许 `?key=` 放在 URL 上；这个 key 会被提取出来，
 * 由调用方写进 CredentialStore，URL 里不再保留明文凭据。
 */
export function normalizeCatalogUrl(kind: string, raw: string): CatalogUrlNormalization | null {
  const clean = sanitizeCatalogUrl(raw)
  if (clean === null) return null
  const url = new URL(clean)
  let apiKey: string | null = null

  if (kind === 'lanraragi') {
    const key = url.searchParams.get('key')
    if (key !== null && key.trim().length > 0) {
      apiKey = key.trim()
      url.searchParams.delete('key')
    }
    const path = url.pathname.replace(/\/+$/, '')
    url.pathname = path.length === 0
      ? '/api/opds'
      : /\/api\/opds(\/|$)/i.test(path)
        ? path
        : `${path}/api/opds`
  } else if (kind === 'suwayomi') {
    const path = url.pathname.replace(/\/+$/, '')
    if (/\/api\/opds\/v1\.2$/i.test(path)) {
      url.pathname = path
    } else if (/\/api\/opds$/i.test(path)) {
      url.pathname = `${path}/v1.2`
    } else {
      url.pathname = `${path}/api/opds/v1.2`
    }
  }

  return { url: url.toString(), apiKey }
}

function linkFromXml(raw: Record<string, unknown>, base: string): OpdsLink | null {
  const hrefRaw = typeof raw['@_href'] === 'string' ? raw['@_href'] : ''
  const href = sanitizeCatalogUrl(hrefRaw, base)
  if (href === null) return null
  const rel = typeof raw['@_rel'] === 'string' ? raw['@_rel'].trim() : ''
  return {
    rel,
    href,
    type: typeof raw['@_type'] === 'string' ? raw['@_type'].trim() : null,
    title: typeof raw['@_title'] === 'string' ? raw['@_title'].trim() : null,
    length: numberOrNull(raw['@_length'])
  }
}

function linksFromXml(value: unknown, base: string): OpdsLink[] {
  const links: OpdsLink[] = []
  for (const raw of asArray(value)) {
    if (typeof raw !== 'object' || raw === null) continue
    const link = linkFromXml(raw as Record<string, unknown>, base)
    if (link !== null) links.push(link)
    if (links.length >= MAX_LINK_COUNT) break
  }
  return links
}

function relMatches(rel: string, wanted: string): boolean {
  if (rel === wanted) return true
  // OPDS 1 允许带 profile：http://opds-spec.org/acquisition/open-access
  return rel.startsWith(`${wanted}/`)
}

function isAcquisition(link: OpdsLink): boolean {
  return relMatches(link.rel, ACQUISITION_REL) && link.type !== null && !isNavigationType(link.type)
}

function isNavigationType(type: string | null): boolean {
  if (type === null) return false
  return (
    type.includes('application/atom+xml') ||
    type.includes('application/opds+json') ||
    type.includes('application/opds')
  )
}

function pickLink(links: readonly OpdsLink[], wanted: string): OpdsLink | null {
  return links.find((link) => relMatches(link.rel, wanted)) ?? null
}

function authorFromXml(value: unknown): string | null {
  for (const raw of asArray(value)) {
    if (typeof raw === 'string') {
      const name = textOf(raw)
      if (name !== null) return name
    }
    if (typeof raw === 'object' && raw !== null) {
      const name = textOf((raw as Record<string, unknown>)['name'])
      if (name !== null) return name
    }
  }
  return null
}

function categoriesFromXml(value: unknown): string[] {
  const result: string[] = []
  for (const raw of asArray(value)) {
    if (typeof raw !== 'object' || raw === null) continue
    const item = raw as Record<string, unknown>
    const label = typeof item['@_label'] === 'string' ? item['@_label'].trim() : ''
    const term = typeof item['@_term'] === 'string' ? item['@_term'].trim() : ''
    const valueText = label.length > 0 ? label : term
    if (valueText.length > 0 && !result.includes(valueText)) result.push(valueText)
  }
  return result
}

function formatsOf(links: readonly OpdsLink[]): OpdsFormat[] {
  return links.filter(isAcquisition).map((link) => {
    const type = link.type ?? 'application/octet-stream'
    const extension = opdsFormatExtension({ type, href: link.href, size: link.length, label: link.title })
    return {
      type,
      href: link.href,
      size: link.length,
      label: link.title ?? extension?.toUpperCase() ?? null
    }
  })
}

function feedLinks(feed: Record<string, unknown>, base: string): OpdsLink[] {
  return linksFromXml(feed['link'], base)
}

function parseAtomFeed(root: Record<string, unknown>, base: string): OpdsFeed {
  const links = feedLinks(root, base)
  const entries: OpdsEntry[] = []

  for (const raw of asArray(root['entry'])) {
    if (typeof raw !== 'object' || raw === null) continue
    const item = raw as Record<string, unknown>
    const entryLinks = linksFromXml(item['link'], base)
    const formats = formatsOf(entryLinks)
    const navigation =
      formats.length === 0 &&
      (entryLinks.some((link) => link.rel === 'subsection' || isNavigationType(link.type)) ||
        item['content'] === undefined)
    const cover = pickLink(entryLinks, IMAGE_REL)
    const thumbnail = pickLink(entryLinks, THUMBNAIL_REL)
    const id = textOf(item['id']) ?? entryLinks[0]?.href ?? `${textOf(item['title']) ?? 'entry'}-${entries.length}`
    entries.push({
      id,
      title: textOf(item['title']) ?? '(无标题)',
      author: authorFromXml(item['author']),
      summary: textOf(item['summary']) ?? textOf(item['content']),
      updated: textOf(item['updated']) ?? textOf(item['issued']),
      navigation,
      coverUrl: cover?.href ?? null,
      thumbnailUrl: thumbnail?.href ?? cover?.href ?? null,
      formats,
      links: entryLinks,
      categories: categoriesFromXml(item['category'])
    })
    if (entries.length >= 500) break
  }

  return {
    id: textOf(root['id']) ?? base,
    title: textOf(root['title']) ?? 'OPDS',
    icon: textOf(root['icon']),
    updated: textOf(root['updated']),
    entries,
    nextUrl: pickLink(links, 'next')?.href ?? null,
    prevUrl: pickLink(links, 'previous')?.href ?? pickLink(links, 'prev')?.href ?? null,
    upUrl: pickLink(links, 'up')?.href ?? null,
    startUrl: pickLink(links, 'start')?.href ?? null,
    searchUrl: pickLink(links, 'search')?.href ?? null
  }
}

function jsonLink(raw: unknown, base: string): OpdsLink | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  const hrefRaw = typeof item['href'] === 'string' ? item['href'] : ''
  const href = sanitizeCatalogUrl(hrefRaw, base)
  if (href === null) return null
  const relValue = item['rel']
  const rel = Array.isArray(relValue)
    ? relValue.filter((value): value is string => typeof value === 'string').join(' ')
    : typeof relValue === 'string'
      ? relValue
      : ''
  const titles = item['titles']
  const title =
    typeof item['title'] === 'string'
      ? item['title']
      : typeof titles === 'object' && titles !== null && typeof (titles as Record<string, unknown>)['title'] === 'string'
        ? String((titles as Record<string, unknown>)['title'])
        : null
  return {
    rel,
    href,
    type: typeof item['type'] === 'string' ? item['type'] : null,
    title,
    length: numberOrNull(item['length'])
  }
}

function parseJsonFeed(root: Record<string, unknown>, base: string): OpdsFeed {
  const links: OpdsLink[] = []
  for (const raw of asArray(root['links'])) {
    const link = jsonLink(raw, base)
    if (link !== null) links.push(link)
    if (links.length >= MAX_LINK_COUNT) break
  }

  const metadata =
    typeof root['metadata'] === 'object' && root['metadata'] !== null
      ? (root['metadata'] as Record<string, unknown>)
      : {}
  const entries: OpdsEntry[] = []

  for (const raw of asArray(root['navigation'])) {
    if (typeof raw !== 'object' || raw === null) continue
    const item = raw as Record<string, unknown>
    const href = sanitizeCatalogUrl(typeof item['href'] === 'string' ? item['href'] : '', base)
    if (href === null) continue
    const title = typeof item['title'] === 'string' ? item['title'] : '(无标题)'
    entries.push({
      id: href,
      title,
      author: null,
      summary: typeof item['description'] === 'string' ? item['description'] : null,
      updated: null,
      navigation: true,
      coverUrl: null,
      thumbnailUrl: null,
      formats: [],
      links: [{ rel: 'subsection', href, type: typeof item['type'] === 'string' ? item['type'] : null, title, length: null }],
      categories: []
    })
  }

  for (const raw of asArray(root['publications'])) {
    if (typeof raw !== 'object' || raw === null) continue
    const item = raw as Record<string, unknown>
    const pubMeta =
      typeof item['metadata'] === 'object' && item['metadata'] !== null
        ? (item['metadata'] as Record<string, unknown>)
        : {}
    const pubLinks: OpdsLink[] = []
    for (const linkRaw of asArray(item['links'])) {
      const link = jsonLink(linkRaw, base)
      if (link !== null) pubLinks.push(link)
    }
    const images: OpdsLink[] = []
    for (const imageRaw of asArray(item['images'])) {
      const link = jsonLink(imageRaw, base)
      if (link !== null) images.push(link)
    }
    const author =
      typeof pubMeta['author'] === 'string'
        ? pubMeta['author']
        : Array.isArray(pubMeta['author'])
          ? pubMeta['author']
              .map((value) =>
                typeof value === 'string'
                  ? value
                  : typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>)['name'] === 'string'
                    ? String((value as Record<string, unknown>)['name'])
                    : ''
              )
              .filter((value) => value.length > 0)
              .join(', ') || null
          : typeof pubMeta['author'] === 'object' && pubMeta['author'] !== null
            ? textOf((pubMeta['author'] as Record<string, unknown>)['name'])
            : null
    const identifier = textOf(pubMeta['identifier'])
    const cover =
      images.find((image) => image.rel.includes('cover') || image.rel.includes('image')) ?? images[0] ?? null
    entries.push({
      id: identifier ?? pubLinks[0]?.href ?? `${textOf(pubMeta['title']) ?? 'publication'}-${entries.length}`,
      title: textOf(pubMeta['title']) ?? '(无标题)',
      author,
      summary: textOf(pubMeta['description']),
      updated: textOf(pubMeta['modified']) ?? textOf(pubMeta['published']),
      navigation: false,
      coverUrl: cover?.href ?? null,
      thumbnailUrl: cover?.href ?? null,
      formats: formatsOf(pubLinks),
      links: pubLinks,
      categories: []
    })
    if (entries.length >= 500) break
  }

  return {
    id: textOf(metadata['identifier']) ?? base,
    title: textOf(metadata['title']) ?? 'OPDS',
    icon: null,
    updated: textOf(metadata['modified']),
    entries,
    nextUrl: pickLink(links, 'next')?.href ?? null,
    prevUrl: pickLink(links, 'previous')?.href ?? pickLink(links, 'prev')?.href ?? null,
    upUrl: pickLink(links, 'up')?.href ?? null,
    startUrl: pickLink(links, 'start')?.href ?? null,
    searchUrl: pickLink(links, 'search')?.href ?? null
  }
}

/**
 * 解析一个 OPDS 1 (Atom) 或 OPDS 2 (JSON) 文档。
 * `baseUrl` 必须是已经清洗过的 http/https 地址。
 */
export function parseOpdsFeed(body: string, contentType: string, baseUrl: string): OpdsFeed {
  const trimmed = body.trim()
  if (trimmed.length === 0) throw new Error('目录返回空内容')
  const looksJson = contentType.toLowerCase().includes('json') || trimmed.startsWith('{')
  if (looksJson) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed) as unknown
    } catch {
      throw new Error('OPDS JSON 解析失败')
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('OPDS JSON 根节点不是对象')
    }
    return parseJsonFeed(parsed as Record<string, unknown>, baseUrl)
  }

  let parsed: unknown
  try {
    parsed = xmlParser.parse(trimmed) as unknown
  } catch {
    throw new Error('OPDS XML 解析失败')
  }
  if (typeof parsed !== 'object' || parsed === null) throw new Error('OPDS XML 根节点为空')
  const root = parsed as Record<string, unknown>
  const feed = root['feed']
  if (typeof feed !== 'object' || feed === null) throw new Error('不是 OPDS 目录：缺少 <feed>')
  return parseAtomFeed(feed as Record<string, unknown>, baseUrl)
}

/** 解析 OpenSearch 描述文档里的 URL 模板；没有可用模板返回 null。 */
export function parseOpenSearchTemplate(xml: string, baseUrl: string): string | null {
  let parsed: unknown
  try {
    parsed = xmlParser.parse(xml) as unknown
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const root = parsed as Record<string, unknown>
  const description = root['OpenSearchDescription'] ?? root['opensearchdescription']
  if (typeof description !== 'object' || description === null) return null
  for (const raw of asArray((description as Record<string, unknown>)['Url'])) {
    if (typeof raw !== 'object' || raw === null) continue
    const item = raw as Record<string, unknown>
    const templateRaw = typeof item['@_template'] === 'string' ? item['@_template'] : ''
    const type = typeof item['@_type'] === 'string' ? item['@_type'] : ''
    if (!templateRaw.includes('{searchTerms}')) continue
    if (type.length > 0 && !type.includes('atom') && !type.includes('opds') && !type.includes('json')) continue
    const template = sanitizeCatalogUrl(templateRaw, baseUrl)
    if (template !== null) return template
  }
  return null
}

const EXTENSION_BY_TYPE: Readonly<Record<string, string>> = {
  'application/epub+zip': 'epub',
  'application/pdf': 'pdf',
  'application/x-cbz': 'cbz',
  'application/vnd.comicbook+zip': 'cbz',
  'application/zip': 'zip',
  'application/x-mobipocket-ebook': 'mobi',
  'application/vnd.amazon.ebook': 'azw3',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/html': 'html'
}

/** 从 acquisition 链接推一个落盘扩展名；推不出返回 null（调用方按不支持处理）。 */
export function opdsFormatExtension(format: OpdsFormat): string | null {
  const byType = EXTENSION_BY_TYPE[format.type.split(';')[0]?.trim().toLowerCase() ?? '']
  if (byType !== undefined) return byType
  try {
    const pathname = new URL(format.href).pathname
    const match = /\.([a-z0-9]{2,5})$/i.exec(pathname)
    if (match !== null) return match[1]?.toLowerCase() ?? null
  } catch {
    return null
  }
  return null
}

const DOWNLOAD_PRIORITY = ['epub', 'pdf', 'cbz', 'mobi', 'azw3', 'zip', 'txt', 'md', 'html']

/** 一本书有多个格式时，优先挑阅读器支持且体验最好的那个。 */
export function pickOpdsFormat(entry: OpdsEntry): { format: OpdsFormat; extension: string } | null {
  for (const wanted of DOWNLOAD_PRIORITY) {
    const found = entry.formats.find((format) => opdsFormatExtension(format) === wanted)
    if (found !== undefined) return { format: found, extension: wanted }
  }
  return null
}

/** 清洗文件名：去掉路径分隔符与控制字符，限制长度，保留扩展名。 */
export function opdsFileName(title: string, extension: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  const stem = cleaned.length > 0 ? cleaned : '未命名'
  return `${stem}.${extension}`
}
