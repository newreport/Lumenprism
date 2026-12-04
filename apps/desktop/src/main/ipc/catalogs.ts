/**
 * 网络书库 IPC：目录 CRUD、浏览 / 搜索 / 封面、下载队列控制。
 *
 * 校验分两层：
 *  - 这里挡住类型 / 长度 / 协议，保证主进程拿到的是可预期入参；
 *  - CatalogClient / DownloadManager 再挡一次网络与路径边界（凭据只发同源）。
 */

import { randomUUID } from 'node:crypto'
import type {
  CatalogInput,
  CatalogKind,
  CatalogRecord,
  DownloadRequest,
  RemoteBookRequest
} from '../../shared/ipc'
import { IPC } from '../../shared/ipc'
import { sanitizeCatalogUrl, normalizeCatalogUrl } from '@reader/core'
import type { IpcContext, IpcHandle } from './shared'
import { requireString } from './shared'
import { catalogCredentialKey } from '../opds/catalogClient'

const MAX_LABEL = 60
const MAX_USERNAME = 128
const MAX_SECRET = 512
const MAX_URL = 4096
const MAX_TITLE = 300

function normalizeKind(value: unknown): CatalogKind {
  if (
    value === 'opds' ||
    value === 'komga' ||
    value === 'kavita' ||
    value === 'lanraragi' ||
    value === 'suwayomi'
  ) {
    return value
  }
  throw new Error('书库类型无效')
}

function normalizeUrl(value: unknown, field = 'url'): string {
  if (typeof value !== 'string' || value.length > MAX_URL) throw new Error(`参数 ${field} 无效`)
  const clean = sanitizeCatalogUrl(value)
  if (clean === null) throw new Error('地址无效：只支持 http / https')
  return clean
}

function optionalString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > max) throw new Error(`参数 ${field} 无效`)
  return value
}

function normalizeInput(value: unknown): CatalogInput {
  if (typeof value !== 'object' || value === null) throw new Error('参数 input 无效')
  const raw = value as Record<string, unknown>
  const label = typeof raw['label'] === 'string' ? raw['label'].trim() : ''
  if (label.length === 0 || label.length > MAX_LABEL) throw new Error('名称不能为空，且不超过 60 个字')
  const username = optionalString(raw['username'], 'username', MAX_USERNAME)
  const password = optionalString(raw['password'], 'password', MAX_SECRET)
  return {
    kind: normalizeKind(raw['kind']),
    label,
    url: normalizeUrl(raw['url']),
    ...(username === undefined ? {} : { username }),
    ...(password === undefined ? {} : { password })
  }
}

function normalizeDownload(value: unknown): DownloadRequest {
  if (typeof value !== 'object' || value === null) throw new Error('参数 request 无效')
  const raw = value as Record<string, unknown>
  const title = typeof raw['title'] === 'string' ? raw['title'].trim() : ''
  if (title.length === 0 || title.length > MAX_TITLE) throw new Error('书名不能为空，且不超过 300 个字')
  const extension = typeof raw['extension'] === 'string' ? raw['extension'].trim() : ''
  if (!/^[a-zA-Z0-9]{1,8}$/.test(extension)) throw new Error('文件格式无效')
  const total = raw['totalBytes']
  if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) {
    throw new Error('文件大小无效')
  }
  return {
    catalogId: requireString(raw['catalogId'], 'catalogId'),
    title,
    url: normalizeUrl(raw['url'], 'downloadUrl'),
    extension: extension.toLowerCase(),
    totalBytes: Math.trunc(total),
    targetSourceId: requireString(raw['targetSourceId'], 'targetSourceId')
  }
}

function normalizeRemoteRequest(value: unknown): RemoteBookRequest {
  if (typeof value !== 'object' || value === null) throw new Error('参数 request 无效')
  const raw = value as Record<string, unknown>
  const title = typeof raw['title'] === 'string' ? raw['title'].trim() : ''
  if (title.length === 0 || title.length > MAX_TITLE) throw new Error('书名不能为空，且不超过 300 个字')
  const entryId = requireString(raw['entryId'], 'entryId')
  if (entryId.length > 512) throw new Error('目录条目 id 过长')
  const extension = typeof raw['extension'] === 'string' ? raw['extension'].trim() : ''
  if (!/^[a-zA-Z0-9]{1,8}$/.test(extension)) throw new Error('文件格式无效')
  const optional = (field: string, max: number): string | null => {
    const item = raw[field]
    if (item === undefined || item === null) return null
    if (typeof item !== 'string' || item.length > max) throw new Error(`参数 ${field} 无效`)
    return item
  }
  return {
    catalogId: requireString(raw['catalogId'], 'catalogId'),
    entryId,
    title,
    url: normalizeUrl(raw['url'], 'readUrl'),
    extension: extension.toLowerCase(),
    author: optional('author', 300),
    summary: optional('summary', 4000),
    coverUrl: raw['coverUrl'] === null || raw['coverUrl'] === undefined ? null : normalizeUrl(raw['coverUrl'], 'coverUrl')
  }
}

export function registerCatalogHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { handle } = ipc
  const { catalogs, downloads, credentials, remoteBooks } = context
  const client = context.catalogClient

  handle(IPC.catalogsList, () => catalogs.list())

  handle(IPC.catalogsAdd, async (inputArg) => {
    const input = normalizeInput(inputArg)
    const normalized = normalizeCatalogUrl(input.kind, input.url)
    if (normalized === null) throw new Error('地址无效：只支持 http / https')
    const record: CatalogRecord = {
      id: `cat-${randomUUID().slice(0, 8)}`,
      kind: input.kind,
      label: input.label,
      url: normalized.url,
      username: input.username !== undefined && input.username.length > 0 ? input.username : null,
      createdAt: Date.now()
    }
    // LANraragi 允许 ?key=...；key 只进 CredentialStore，CatalogRecord.url 里不留明文。
    const secret =
      input.password !== undefined && input.password.length > 0
        ? input.password
        : normalized.apiKey ?? ''
    const needsCredential = (input.username ?? '').length > 0 || secret.length > 0
    if (needsCredential) {
      credentials.set(catalogCredentialKey(record.id), {
        username: input.username ?? '',
        password: secret
      })
    }
    try {
      // 先真连一次：地址 / 凭据 / 服务类型不对时不要落进目录列表。
      await client.browse(record)
    } catch (error) {
      if (needsCredential) credentials.remove(catalogCredentialKey(record.id))
      throw error
    }
    try {
      return catalogs.add(record)
    } catch (error) {
      if (needsCredential) credentials.remove(catalogCredentialKey(record.id))
      throw error
    }
  })

  handle(IPC.catalogsRemove, async (idArg) => {
    const id = requireString(idArg, 'id')
    catalogs.remove(id)
    credentials.remove(catalogCredentialKey(id))
    return null
  })

  handle(IPC.catalogsBrowse, async (idArg, urlArg) => {
    const id = requireString(idArg, 'id')
    const record = catalogs.get(id)
    if (record === null) throw new Error('网络书库不存在')
    const url = urlArg === undefined ? undefined : normalizeUrl(urlArg, 'url')
    return client.browse(record, url)
  })

  handle(IPC.catalogsSearch, async (idArg, templateArg, queryArg) => {
    const id = requireString(idArg, 'id')
    const template = templateArg === '' ? '' : normalizeUrl(templateArg, 'template')
    const query = requireString(queryArg, 'query').trim()
    if (query.length > 120) throw new Error('搜索词太长')
    const record = catalogs.get(id)
    if (record === null) throw new Error('网络书库不存在')
    return client.search(record, template, query)
  })

  handle(IPC.catalogsImage, async (idArg, urlArg) => {
    const id = requireString(idArg, 'id')
    const record = catalogs.get(id)
    if (record === null) return null
    return client.image(record, normalizeUrl(urlArg, 'url'))
  })

  handle(IPC.catalogsPrepareRead, async (requestArg) => remoteBooks.prepare(normalizeRemoteRequest(requestArg)))

  handle(IPC.catalogsCached, async () => remoteBooks.cached())

  handle(IPC.catalogsOpenCached, async (bookIdArg) => remoteBooks.openCached(requireString(bookIdArg, 'bookId')))

  handle(IPC.downloadsList, () => downloads.list())

  handle(IPC.downloadsEnqueue, async (requestArg) => downloads.enqueue(normalizeDownload(requestArg)))

  handle(IPC.downloadsPause, async (idArg) => downloads.pause(requireString(idArg, 'id')))

  handle(IPC.downloadsResume, async (idArg) => downloads.resume(requireString(idArg, 'id')))

  handle(IPC.downloadsRetry, async (idArg) => downloads.retry(requireString(idArg, 'id')))

  handle(IPC.downloadsCancel, async (idArg) => downloads.cancel(requireString(idArg, 'id')))
}
