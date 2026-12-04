/**
 * B14-T88：自定义字体库。
 *
 * 字体文件复制到 `<数据目录>/fonts/`，元信息侧车 JSON 保存；渲染层只拿到
 * `lpfont://` 只读 URL 与显示名，拿不到磁盘绝对路径。全程不联网。
 */

import { dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { CustomFontInfo } from '../../shared/ipc'

interface FontRecord {
  id: string
  name: string
  file: string
  format: 'ttf' | 'otf' | 'woff2'
  size: number
  createdAt: string
}

const MAX_FONT_BYTES = 30 * 1024 * 1024
const ALLOWED = new Map<string, FontRecord['format']>([
  ['.ttf', 'ttf'],
  ['.otf', 'otf'],
  ['.woff2', 'woff2']
])

const MIME: Record<FontRecord['format'], string> = {
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff2: 'font/woff2'
}

function safeName(value: string): string {
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 80)
}

export class FontService {
  private readonly dir: string
  private readonly metaPath: string

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'fonts')
    this.metaPath = path.join(this.dir, 'fonts.json')
  }

  private read(): FontRecord[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.metaPath, 'utf8')) as unknown
      if (typeof raw !== 'object' || raw === null) return []
      const list = (raw as Record<string, unknown>)['fonts']
      if (!Array.isArray(list)) return []
      return list.filter((item): item is FontRecord => {
        if (typeof item !== 'object' || item === null) return false
        const record = item as Record<string, unknown>
        return (
          typeof record['id'] === 'string' &&
          typeof record['name'] === 'string' &&
          typeof record['file'] === 'string' &&
          typeof record['format'] === 'string'
        )
      })
    } catch {
      return []
    }
  }

  private write(list: FontRecord[]): void {
    fs.mkdirSync(this.dir, { recursive: true })
    const temp = `${this.metaPath}.tmp-${process.pid}-${Date.now()}`
    fs.writeFileSync(temp, JSON.stringify({ version: 1, fonts: list }, null, 2), 'utf8')
    fs.renameSync(temp, this.metaPath)
  }

  list(): CustomFontInfo[] {
    return this.read()
      .map((record) => ({
        id: record.id,
        name: record.name,
        format: record.format,
        size: record.size,
        url: `lpfont://font/${encodeURIComponent(record.id)}`
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  }

  async import(): Promise<CustomFontInfo[]> {
    const picked = await dialog.showOpenDialog({
      title: '选择字体文件',
      properties: ['openFile'],
      filters: [{ name: '字体', extensions: ['ttf', 'otf', 'woff2'] }]
    })
    if (picked.canceled || picked.filePaths.length === 0) return this.list()

    const source = picked.filePaths[0]!
    const ext = path.extname(source).toLowerCase()
    const format = ALLOWED.get(ext)
    if (format === undefined) throw new Error('只支持 TTF / OTF / WOFF2 字体')
    const stat = fs.statSync(source)
    if (!stat.isFile()) throw new Error('选择的不是字体文件')
    if (stat.size <= 0) throw new Error('字体文件为空')
    if (stat.size > MAX_FONT_BYTES) throw new Error('字体文件超过 30 MB')

    const id = randomUUID()
    const file = `${id}${ext}`
    fs.mkdirSync(this.dir, { recursive: true })
    fs.copyFileSync(source, path.join(this.dir, file))
    const record: FontRecord = {
      id,
      name: safeName(path.basename(source, ext)) || '自定义字体',
      file,
      format,
      size: stat.size,
      createdAt: new Date().toISOString()
    }
    const list = this.read()
    list.push(record)
    this.write(list)
    return this.list()
  }

  remove(id: string): CustomFontInfo[] {
    const list = this.read()
    const target = list.find((item) => item.id === id)
    if (target === undefined) return this.list()
    const targetPath = path.join(this.dir, target.file)
    if (!targetPath.startsWith(`${this.dir}${path.sep}`)) return this.list()
    try {
      fs.rmSync(targetPath, { force: true })
    } catch {
      // 文件删不掉时仍把元信息移除，避免 UI 一直显示一个坏条目
    }
    this.write(list.filter((item) => item.id !== id))
    return this.list()
  }

  resolve(id: string): { path: string; mediaType: string } | null {
    const record = this.read().find((item) => item.id === id)
    if (record === undefined) return null
    const target = path.join(this.dir, record.file)
    if (!target.startsWith(`${this.dir}${path.sep}`)) return null
    try {
      if (!fs.statSync(target).isFile()) return null
    } catch {
      return null
    }
    return { path: target, mediaType: MIME[record.format] }
  }
}
