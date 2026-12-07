/**
 * 拖拽导入的纯规则（不碰文件系统）。
 *
 * 拖进来的路径怎么落进书库目录、重名怎么让路、什么格式收 —— 这些是可以脱离
 * Electron 直接断言的「规矩」，所以放在内核。真正拷贝的动作在 main/library/importer.ts。
 */

import type { BookFormat } from './types'
import { extensionOf } from './internal/media'

/** 扩展名 → 书的格式。拖进来时先在这里过一遍，免得把 .exe 之类拷进书库再标成「未识别」。 */
const IMPORT_FORMATS: Readonly<Record<string, BookFormat>> = {
  zip: 'zip',
  cbz: 'cbz',
  pdf: 'pdf',
  epub: 'epub',
  mobi: 'mobi',
  azw: 'mobi',
  azw3: 'azw3',
  txt: 'txt',
  md: 'txt',
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  gif: 'image',
  avif: 'image',
  bmp: 'image',
  /** cbr 暂不支持解包（扫描器会给提示），但先收进来：用户拖它就是要它进书库 */
  cbr: 'zip'
}

export const IMPORT_EXTENSIONS: ReadonlySet<string> = new Set(Object.keys(IMPORT_FORMATS))

/**
 * 文件名里的扩展名（小写、不含点）；没有扩展名返回空串。
 *
 * 与 `internal/media.extensionOf` 保持同一口径：先切掉目录段。
 * 以前这里直接用 `lastIndexOf('.')`，传进 `a.b/无扩展名` 这种路径时
 * 会把目录名里的点当扩展名（`b/无扩展名`），拖拽判定就和扫描器对不上。
 */
export function extensionOfName(name: string): string {
  return extensionOf(name)
}

/**
 * 拖进来的单个文件是不是能收的书：只认扩展名（内容是否真能解析交给扫描器判断）。
 * 文件夹一律收 —— 一堆图片的目录本身就是一种书（folder），里面的杂文件由扫描器过滤。
 */
export function isImportableFileName(name: string): boolean {
  return IMPORT_EXTENSIONS.has(extensionOfName(name))
}

/**
 * 重名让路：`书.cbz` 已存在就叫 `书 (2).cbz`，再撞就 `(3)`，直到不撞为止。
 *
 * 为什么不覆盖：书库里同名的那本可能带着阅读进度、标签、自定义封面，直接盖掉
 * 等于把用户的这些痕迹一起换掉了。新来的另起一个名字最稳妥。
 *
 * @param name     想用的文件名
 * @param existing 目标目录里已有的名字（不区分大小写比较，Windows / macOS 都不区分）
 */
export function planImportName(name: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((entry) => entry.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let n = 2; ; n += 1) {
    const candidate = `${stem} (${n})${ext}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

/** 一项导入的结局。 */
export type ImportEntryStatus = 'copied' | 'merged' | 'skipped' | 'failed'

export interface ImportEntryResult {
  /** 用户拖进来的原始路径（展示用） */
  source: string
  status: ImportEntryStatus
  /** 落到书库后的相对路径；skipped / failed 时为空串 */
  relPath: string
  /** 本次真正拷了几个文件（merged 时只算新拷进去的） */
  copiedFiles: number
  copiedBytes: number
  /** 同名同大小的文件已存在、没重复拷的数量 */
  skippedFiles: number
  /** failed 时的原因 */
  message: string
}

export interface ImportSummary {
  /** 拖进来几项 */
  total: number
  /** 新拷进书库的文件数（不含跳过的） */
  copiedFiles: number
  copiedBytes: number
  skippedFiles: number
  /** 整项没拷进去的（格式不支持 / 读不了） */
  failed: number
  /** 「整项跳过」= 路径本来就在书库里 */
  skipped: number
}

export function summarizeImport(entries: readonly ImportEntryResult[]): ImportSummary {
  const summary: ImportSummary = { total: entries.length, copiedFiles: 0, copiedBytes: 0, skippedFiles: 0, failed: 0, skipped: 0 }
  for (const entry of entries) {
    summary.copiedFiles += entry.copiedFiles
    summary.copiedBytes += entry.copiedBytes
    summary.skippedFiles += entry.skippedFiles
    if (entry.status === 'failed') summary.failed += 1
    else if (entry.status === 'skipped') summary.skipped += 1
  }
  return summary
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 导入结果 → 一句给用户看的话（toast）。
 *
 * 分四种口气：全部成功 / 有跳过 / 有失败 / 什么都没拷。全部失败时不该报「导入完成」。
 */
export function describeImport(summary: ImportSummary): { text: string; tone: 'success' | 'info' | 'error' } {
  if (summary.total === 0) return { text: '没有可导入的内容', tone: 'info' }
  if (summary.copiedFiles === 0) {
    if (summary.failed > 0 && summary.skipped === 0 && summary.skippedFiles === 0) {
      return { text: `${summary.failed} 项没能导入（格式不支持或无法读取）`, tone: 'error' }
    }
    if (summary.skippedFiles > 0) return { text: '这些文件书库里已经有了，没有重复拷贝', tone: 'info' }
    return { text: '这些内容已经在书库里了', tone: 'info' }
  }
  const copied = `已导入 ${summary.copiedFiles} 个文件（${formatBytesShort(summary.copiedBytes)}）`
  if (summary.failed > 0) return { text: `${copied}，${summary.failed} 项失败`, tone: 'info' }
  if (summary.skippedFiles > 0 || summary.skipped > 0) return { text: `${copied}，其余书库里已有`, tone: 'info' }
  return { text: copied, tone: 'success' }
}

/**
 * 拖进来的路径是不是已经躺在某个书库目录里。
 *
 * @param caseInsensitive Windows 的路径不区分大小写时传 `true`
 */
export function isInsideDir(child: string, parent: string, caseInsensitive = false): boolean {
  if (normalizePath(child, caseInsensitive) === normalizePath(parent, caseInsensitive)) return true
  return relativePath(child, parent, caseInsensitive) !== ''
}

function normalizePath(value: string, caseInsensitive: boolean): string {
  const unified = value.replace(/\\/g, '/').replace(/\/+$/, '')
  return caseInsensitive ? unified.toLowerCase() : unified
}

/**
 * `child` 相对 `parent` 的路径（用 `/` 分隔）；`child` 不在 `parent` 下时返回空串。
 * 按整段比较：`/a/bc` 不算在 `/a/b` 下面。
 */
export function relativePath(child: string, parent: string, caseInsensitive = false): string {
  const c = normalizePath(child, caseInsensitive).split('/')
  const p = normalizePath(parent, caseInsensitive).split('/')
  if (p.length > c.length) return ''
  for (let i = 0; i < p.length; i += 1) {
    if (c[i] !== p[i]) return ''
  }
  return c.slice(p.length).join('/')
}
