/**
 * B6-T50：本地词典加载与查询。
 *
 * 目录由设置里的 `dictionaryDir` 决定；支持「根目录下每个子目录一本词典」的常见布局，
 * 也支持所有文件平铺在一个目录里。加载失败只记录在 `errors`，不影响其他词典。
 *
 * 所有解析都在 core 的纯函数里完成；这里只负责文件系统、gzip 解压与缓存。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { gunzipSync } from 'fflate'
import {
  MdxDictionary,
  StarDictDictionary,
  type DictionaryHit,
  type DictionaryInfo
} from '@reader/core'
import type { DictionaryLookupResult, DictionaryStatus } from '../../shared/ipc'

const MAX_IFO_BYTES = 2 * 1024 * 1024
const MAX_INDEX_BYTES = 128 * 1024 * 1024
const MAX_DICT_BYTES = 512 * 1024 * 1024
const MAX_DECOMPRESSED_BYTES = 768 * 1024 * 1024
const MAX_SCAN_DEPTH = 3
const MAX_SCAN_DIRS = 400

interface LoadedDictionary {
  file: string
  info: DictionaryInfo
  lookup(word: string): DictionaryHit[]
  suggest(prefix: string, limit: number): string[]
}

export interface DictionarySettingsView {
  dictionaryDir: string
}

export interface DictionaryServiceOptions {
  settings: () => DictionarySettingsView
}

function extensionOf(file: string): string {
  return path.extname(file).toLowerCase()
}

function baseOf(file: string, ext: string): string {
  return path.basename(file, ext)
}

async function collectFiles(root: string): Promise<{ files: string[]; errors: Array<{ file: string; message: string }> }> {
  const files: string[] = []
  const errors: Array<{ file: string; message: string }> = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  let visited = 0
  while (queue.length > 0) {
    const item = queue.shift()!
    if (item.depth > MAX_SCAN_DEPTH) continue
    visited += 1
    if (visited > MAX_SCAN_DIRS) {
      errors.push({ file: root, message: '词典目录层级过深或目录过多，已停止扫描' })
      break
    }
    let entries
    try {
      entries = await fsp.readdir(item.dir, { withFileTypes: true })
    } catch (error) {
      errors.push({ file: item.dir, message: error instanceof Error ? error.message : String(error) })
      continue
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(item.dir, entry.name)
      if (entry.isDirectory()) queue.push({ dir: full, depth: item.depth + 1 })
      else if (entry.isFile()) files.push(full)
    }
  }
  return { files, errors }
}

async function readCapped(file: string, maxBytes: number): Promise<Uint8Array> {
  const stat = await fsp.stat(file)
  if (!stat.isFile()) throw new Error('不是文件')
  if (stat.size > maxBytes) throw new Error(`文件过大（${Math.round(stat.size / 1024 / 1024)} MB）`)
  return new Uint8Array(await fsp.readFile(file))
}

function maybeGunzip(file: string, bytes: Uint8Array): Uint8Array {
  const ext = extensionOf(file)
  if (ext !== '.gz' && ext !== '.dz') return bytes
  const decompressed = gunzipSync(bytes)
  if (decompressed.length > MAX_DECOMPRESSED_BYTES) throw new Error('解压后词典过大')
  return decompressed
}

export class DictionaryService {
  private readonly options: DictionaryServiceOptions
  private loaded: LoadedDictionary[] = []
  private errors: Array<{ file: string; message: string }> = []
  private loadedDir: string | null = null
  private loading: Promise<void> | null = null

  constructor(options: DictionaryServiceOptions) {
    this.options = options
  }

  async status(): Promise<DictionaryStatus> {
    const dir = this.options.settings().dictionaryDir.trim()
    if (dir.length === 0) {
      this.loaded = []
      this.errors = []
      this.loadedDir = ''
      return { dir: '', dictionaries: [], totalWords: 0, errors: [], loading: false }
    }
    await this.ensureLoaded(dir)
    return this.snapshot(dir, false)
  }

  async refresh(): Promise<DictionaryStatus> {
    const dir = this.options.settings().dictionaryDir.trim()
    this.loaded = []
    this.errors = []
    this.loadedDir = null
    this.loading = null
    if (dir.length === 0) return { dir: '', dictionaries: [], totalWords: 0, errors: [], loading: false }
    await this.ensureLoaded(dir)
    return this.snapshot(dir, false)
  }

  async lookup(query: string, limit = 12): Promise<DictionaryLookupResult> {
    const needle = query.trim()
    if (needle.length === 0) return { query: '', entries: [], suggestions: [] }
    if (needle.length > 200) throw new Error('查词内容太长')
    const dir = this.options.settings().dictionaryDir.trim()
    if (dir.length === 0) return { query: needle, entries: [], suggestions: [] }
    await this.ensureLoaded(dir)
    const max = Math.max(1, Math.min(30, Math.round(limit)))
    const entries: DictionaryLookupResult['entries'] = []
    const suggestions: string[] = []
    for (const dictionary of this.loaded) {
      for (const hit of dictionary.lookup(needle).slice(0, max)) {
        if (hit.definition.length === 0) continue
        entries.push({ dictionary: dictionary.info.name, word: hit.word, definition: hit.definition })
        if (entries.length >= max) break
      }
      if (suggestions.length < max) {
        for (const word of dictionary.suggest(needle, max - suggestions.length)) {
          if (!suggestions.includes(word)) suggestions.push(word)
        }
      }
      if (entries.length >= max && suggestions.length >= max) break
    }
    return { query: needle, entries, suggestions }
  }

  private snapshot(dir: string, loading: boolean): DictionaryStatus {
    return {
      dir,
      dictionaries: this.loaded.map((dictionary) => ({
        ...dictionary.info,
        file: dictionary.file
      })),
      totalWords: this.loaded.reduce((sum, dictionary) => sum + dictionary.info.wordCount, 0),
      errors: this.errors.slice(0, 50),
      loading
    }
  }

  private async ensureLoaded(dir: string): Promise<void> {
    if (this.loadedDir === dir && this.loading === null) return
    if (this.loading !== null) {
      await this.loading
      if (this.loadedDir === dir) return
    }
    this.loading = this.load(dir)
    try {
      await this.loading
      this.loadedDir = dir
    } finally {
      this.loading = null
    }
  }

  private async load(dir: string): Promise<void> {
    const loaded: LoadedDictionary[] = []
    const errors: Array<{ file: string; message: string }> = []
    let resolved: string
    try {
      resolved = path.resolve(dir)
      const stat = await fsp.stat(resolved)
      if (!stat.isDirectory()) throw new Error('词典目录不存在或不是文件夹')
    } catch (error) {
      this.loaded = []
      this.errors = [{ file: dir, message: error instanceof Error ? error.message : String(error) }]
      return
    }

    const collected = await collectFiles(resolved)
    errors.push(...collected.errors)
    const files = collected.files
    const byBase = new Map<string, string[]>()
    for (const file of files) {
      const ext = extensionOf(file)
      if (ext !== '.ifo' && ext !== '.idx' && ext !== '.idx.gz' && ext !== '.dict' && ext !== '.dict.gz' && ext !== '.dict.dz' && ext !== '.syn' && ext !== '.mdx') continue
      const stem = ext === '.idx.gz' ? baseOf(file, '.idx.gz') : baseOf(file, ext)
      const list = byBase.get(stem)
      if (list === undefined) byBase.set(stem, [file])
      else list.push(file)
    }

    for (const [stem, group] of byBase) {
      const mdx = group.find((file) => extensionOf(file) === '.mdx')
      if (mdx !== undefined) {
        try {
          const bytes = await readCapped(mdx, MAX_DICT_BYTES)
          const dictionary = MdxDictionary.fromBuffer(bytes)
          loaded.push(this.wrapMdx(stem, dictionary))
        } catch (error) {
          errors.push({ file: mdx, message: error instanceof Error ? error.message : String(error) })
        }
        continue
      }

      const ifo = group.find((file) => extensionOf(file) === '.ifo')
      if (ifo === undefined) continue
      try {
        const idxPath =
          group.find((file) => file.toLowerCase().endsWith('.idx')) ??
          group.find((file) => file.toLowerCase().endsWith('.idx.gz'))
        const dictPath =
          group.find((file) => file.toLowerCase().endsWith('.dict')) ??
          group.find((file) => file.toLowerCase().endsWith('.dict.gz')) ??
          group.find((file) => file.toLowerCase().endsWith('.dict.dz'))
        if (idxPath === undefined || dictPath === undefined) {
          throw new Error('缺少 .idx 或 .dict 文件')
        }
        const ifoBytes = await readCapped(ifo, MAX_IFO_BYTES)
        const idxBytes = maybeGunzip(idxPath, await readCapped(idxPath, MAX_INDEX_BYTES))
        const dictBytes = maybeGunzip(dictPath, await readCapped(dictPath, MAX_DICT_BYTES))
        const synPath = group.find((file) => file.toLowerCase().endsWith('.syn'))
        const synBytes = synPath === undefined ? undefined : await readCapped(synPath, MAX_INDEX_BYTES)
        const dictionary = StarDictDictionary.fromBuffers(
          new TextDecoder('utf-8').decode(ifoBytes),
          idxBytes,
          dictBytes,
          synBytes
        )
        loaded.push(this.wrapStarDict(stem, dictionary))
      } catch (error) {
        errors.push({ file: ifo, message: error instanceof Error ? error.message : String(error) })
      }
    }

    loaded.sort((left, right) => left.info.name.localeCompare(right.info.name, 'zh-Hans'))
    this.loaded = loaded
    this.errors = errors
  }

  private wrapStarDict(stem: string, dictionary: StarDictDictionary): LoadedDictionary {
    return {
      file: stem,
      info: dictionary.info,
      lookup: (word) => dictionary.lookup(word),
      suggest: (prefix, limit) => dictionary.suggest(prefix, limit)
    }
  }

  private wrapMdx(stem: string, dictionary: MdxDictionary): LoadedDictionary {
    return {
      file: stem,
      info: dictionary.info,
      lookup: (word) => dictionary.lookup(word),
      suggest: (prefix, limit) => dictionary.suggest(prefix, limit)
    }
  }
}
