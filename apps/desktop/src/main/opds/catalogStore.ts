/**
 * 网络书库目录（OPDS / Komga / Kavita）的本地清单。
 *
 * 只存「地址 + 显示名 + 用户名」；密码与 API key 一律进 CredentialStore，
 * 文件本身要能被用户直接打开检查，不能出现明文凭据。
 *
 * 文件是 `<数据目录>/catalogs.json`，原子写；坏档退回空清单，不让应用起不来。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import type { CatalogKind, CatalogRecord } from '../../shared/ipc'
import { sanitizeCatalogUrl } from '@reader/core'

const CATALOGS_FILE = 'catalogs.json'
const CATALOGS_VERSION = 1
const MAX_CATALOGS = 50

interface CatalogsFile {
  version: number
  catalogs: CatalogRecord[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeKind(value: unknown): CatalogKind | null {
  return value === 'opds' || value === 'komga' || value === 'kavita' || value === 'lanraragi' || value === 'suwayomi'
    ? value
    : null
}

function normalizeRecord(value: unknown): CatalogRecord | null {
  if (!isPlainObject(value)) return null
  const id = typeof value['id'] === 'string' ? value['id'].trim() : ''
  const label = typeof value['label'] === 'string' ? value['label'].trim() : ''
  const kind = normalizeKind(value['kind'])
  const urlRaw = typeof value['url'] === 'string' ? value['url'] : ''
  const url = sanitizeCatalogUrl(urlRaw)
  if (id.length === 0 || label.length === 0 || kind === null || url === null) return null
  return {
    id,
    kind,
    label: label.slice(0, 60),
    url,
    username: typeof value['username'] === 'string' && value['username'].length > 0 ? value['username'] : null,
    createdAt:
      typeof value['createdAt'] === 'number' && Number.isFinite(value['createdAt'])
        ? Math.trunc(value['createdAt'])
        : Date.now()
  }
}

export class CatalogStore {
  private readonly filePath: string
  private readonly tempPath: string
  private catalogs: CatalogRecord[] = []

  constructor(dataDir: string) {
    this.filePath = path.join(path.resolve(dataDir), CATALOGS_FILE)
    this.tempPath = `${this.filePath}.tmp`
    this.load()
  }

  private load(): void {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as unknown
      if (!isPlainObject(parsed)) return
      const rows = parsed['catalogs']
      if (!Array.isArray(rows)) return
      this.catalogs = rows
        .map((row) => normalizeRecord(row))
        .filter((row): row is CatalogRecord => row !== null)
        .slice(0, MAX_CATALOGS)
    } catch {
      this.catalogs = []
    }
  }

  list(): CatalogRecord[] {
    return this.catalogs.map((catalog) => ({ ...catalog }))
  }

  get(id: string): CatalogRecord | null {
    const found = this.catalogs.find((catalog) => catalog.id === id)
    return found === undefined ? null : { ...found }
  }

  add(catalog: CatalogRecord): CatalogRecord {
    this.catalogs = [catalog, ...this.catalogs.filter((item) => item.id !== catalog.id)].slice(0, MAX_CATALOGS)
    this.save()
    return { ...catalog }
  }

  remove(id: string): boolean {
    const before = this.catalogs.length
    this.catalogs = this.catalogs.filter((catalog) => catalog.id !== id)
    if (this.catalogs.length === before) return false
    this.save()
    return true
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const payload: CatalogsFile = { version: CATALOGS_VERSION, catalogs: this.catalogs }
      fs.writeFileSync(this.tempPath, JSON.stringify(payload, null, 2), 'utf8')
      fs.renameSync(this.tempPath, this.filePath)
    } catch (error) {
      console.warn('[catalogs] 保存网络书库清单失败：', error)
    }
  }
}
