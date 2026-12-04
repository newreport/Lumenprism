/**
 * 小说容器总入口。
 *
 * 判定顺序全部基于「证据」而不是扩展名：
 *   魔数 → 容器结构（EPUB 的 container.xml / mimetype）→ 文本条目 → 扩展名兜底。
 * 扩展名只用于「明确是 txt/md」时省掉二次探测。
 */

import { extractZipEntry, type ZipEntry } from '../archive/zipDirectory'
import { extensionOf } from '../internal/media'
import { decodeText } from './encoding'
import { createEpubNovelSource } from './epub'
import { createMobiNovelSource } from './mobiNovel'
import { createPalmDocNovelSource } from './palmDocNovel'
import { createTextNovelSource } from './textFile'
import { createFb2NovelSource } from './fb2'
import { createDocxNovelSource } from './docx'
import { createHtmlNovelSource } from './htmlFile'
import { createZipTextNovelSource, zipTextEntryCount } from './zipText'
import { openPptxNovel } from './pptx'
import { openRtfNovel } from './rtf'
import { openMhtmlNovel } from './mhtml'
import { openUmdNovel } from './umd'
import { readZipDirectory } from '../archive/zipDirectory'
import { isPalmDocIdent, palmIdentOf } from '../mobi/palmDocContainer'
import type { NovelSource, OpenNovelOptions } from './types'

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'mdown', 'mkd', 'text'])
const PROBE_BYTES = 4096
/** PalmDB 头里 ident 的位置：type(4) + creator(4) = 'BOOKMOBI' */
const PALM_IDENT_OFFSET = 60
const PALM_IDENT_BYTES = 68

function isMobiMagic(bytes: Uint8Array): boolean {
  if (bytes.length < PALM_IDENT_BYTES) return false
  let ident = ''
  for (let i = PALM_IDENT_OFFSET; i < PALM_IDENT_BYTES; i += 1) {
    ident += String.fromCharCode(bytes[i] as number)
  }
  return ident === 'BOOKMOBI'
}

function isZipMagic(bytes: Uint8Array): boolean {
  const b0 = bytes[0]
  const b1 = bytes[1]
  const b2 = bytes[2]
  const b3 = bytes[3]
  if (b0 !== 0x50 || b1 !== 0x4b) return false
  // PK\x03\x04 普通条目；PK\x05\x06 空包；PK\x07\x08 分卷标记
  return (b2 === 0x03 && b3 === 0x04) || (b2 === 0x05 && b3 === 0x06) || (b2 === 0x07 && b3 === 0x08)
}

function isPdfMagic(bytes: Uint8Array): boolean {
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
}

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false
  for (let i = 0; i < text.length; i += 1) if (bytes[i] !== text.charCodeAt(i)) return false
  return true
}

function titleFromName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? name
  const dot = base.lastIndexOf('.')
  return (dot > 0 ? base.slice(0, dot) : base).trim() || '未命名文档'
}

async function wholeFile(range: OpenNovelOptions['range'], size: number, limit: number, label: string): Promise<Uint8Array> {
  if (size > limit) throw new Error(`${label} 文件超过 ${Math.round(limit / 1024 / 1024)}MB，无法在阅读器中打开`)
  const bytes = await range(0, size)
  if (bytes.length !== size) throw new Error(`${label} 读取不完整`)
  return bytes
}

function hasUtf16Bom(bytes: Uint8Array): boolean {
  const b0 = bytes[0]
  const b1 = bytes[1]
  return (b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff)
}

/** 粗略判断一段字节是否像可读文本（0x00、控制字符、替换字符比例）。 */
function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true
  if (hasUtf16Bom(bytes)) return true
  let zeros = 0
  let controls = 0
  for (const byte of bytes) {
    if (byte === 0) zeros += 1
    else if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) controls += 1
  }
  if (zeros / bytes.length > 0.01) return false
  if (controls / bytes.length > 0.05) return false
  const decoded = decodeText(bytes, { partial: true })
  if (decoded.suspicious) return false
  // 解码后替换字符超过 5% 一律视为二进制
  if (decoded.text.length === 0) return true
  let replacements = 0
  for (let i = 0; i < decoded.text.length; i += 1) {
    if (decoded.text.charCodeAt(i) === 0xfffd) replacements += 1
  }
  return replacements / decoded.text.length <= 0.05
}

async function looksLikeEpub(
  entries: ZipEntry[],
  range: OpenNovelOptions['range'],
): Promise<boolean> {
  const normalizedName = (name: string): string =>
    name.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()

  const mimetype = entries.find((entry) => normalizedName(entry.name) === 'mimetype')
  if (mimetype !== undefined) {
    try {
      const bytes = await extractZipEntry(mimetype, range)
      const value = decodeText(bytes).text.trim().toLowerCase()
      if (value.includes('application/epub+zip')) return true
    } catch {
      // mimetype 损坏不代表不是 EPUB，继续看 container.xml
    }
  }
  return entries.some((entry) => normalizedName(entry.name) === 'meta-inf/container.xml')
}

async function openNovelChecked(options: OpenNovelOptions): Promise<NovelSource> {
  const { name, size, range } = options
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error('文件为空，无法阅读')
  }

  // 一次读 78 字节：PDF / ZIP / MOBI 的魔数都落在这段里，避免为了认格式读两趟
  const head = await range(0, Math.min(78, size))
  const extension = extensionOf(name)
  if (isPdfMagic(head)) {
    throw new Error('PDF 不是文本容器，请用 PDF 阅读器打开')
  }

  // B11：按扩展名 / 魔数进入专用容器解析
  const title = titleFromName(name)
  if (extension === 'pptx' || extension === 'pptm') {
    return openPptxNovel({ name, size, range, fallbackTitle: title })
  }
  if (extension === 'rtf' || startsWithAscii(head, '{\\rtf')) {
    return openRtfNovel(await wholeFile(range, size, 64 * 1024 * 1024, 'RTF'), title)
  }
  if (extension === 'mhtml' || extension === 'mht' || startsWithAscii(head, 'MIME-Version:')) {
    return openMhtmlNovel(await wholeFile(range, size, 128 * 1024 * 1024, 'MHTML'), title)
  }
  if (extension === 'umd' || (head[0] === 0x89 && head[1] === 0x9b && head[2] === 0x9a && head[3] === 0xde)) {
    return openUmdNovel(await wholeFile(range, size, 128 * 1024 * 1024, 'UMD'), title)
  }

  // 扩展名明确的格式先走专用解析器：DOCX 也是 ZIP，不能落到通用「ZIP 文本包」。
  if (extension === 'docx') return createDocxNovelSource({ name, size, range })
  if (extension === 'fb2') return createFb2NovelSource({ name, size, range })
  if (extension === 'html' || extension === 'htm' || extension === 'xhtml') {
    return createHtmlNovelSource({ name, size, range })
  }

  // MOBI 的魔数在 offset 60（PalmDB 的 type+creator），不在文件开头，
  // 所以必须单独判一次，不能靠扩展名（改名的 .mobi 也要能读）。
  if (isMobiMagic(head)) {
    return createMobiNovelSource({ name, size, range })
  }

  // 纯 PalmDOC（TEXtREAd）：老式 `.prc` 没有 MOBI 头，正文是「记录 1..N」的
  // PalmDOC 压缩。扩展名是 prc 且 ident 不是 BOOKMOBI 时也走这条，避免把
  // 改名的 PDB 直接判死。
  if (isPalmDocIdent(palmIdentOf(head)) || (extensionOf(name) === 'prc' && !isMobiMagic(head))) {
    return createPalmDocNovelSource({ name, size, range })
  }

  if (isZipMagic(head)) {
    const entries = await readZipDirectory(size, range)
    if (entries.length === 0) throw new Error('压缩包是空的')
    if (entries.some((entry) => entry.name.replace(/\\/g, '/').toLowerCase() === 'word/document.xml')) {
      return createDocxNovelSource({ name, size, range })
    }
    if (entries.some((entry) => entry.name.replace(/\\/g, '/').toLowerCase() === 'ppt/presentation.xml')) {
      return openPptxNovel({ name, size, range, entries, fallbackTitle: title })
    }
    if (await looksLikeEpub(entries, range)) {
      return createEpubNovelSource({ name, entries, range })
    }
    if (zipTextEntryCount(entries) === 0) {
      throw new Error('这个压缩包内没有可阅读的文本')
    }
    return createZipTextNovelSource({ name, entries, range })
  }

  if (extension === 'mobi' || extension === 'azw' || extension === 'azw3') {
    // 走到这里说明魔数不是 BOOKMOBI：改坏的文件 / 加密过的包装，明确拒绝
    throw new Error('这不是有效的 MOBI 文件：缺少 BOOKMOBI 文件标识')
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return createTextNovelSource({ name, size, range, chapterPattern: options.chapterPattern })
  }

  const probe = await range(0, Math.min(PROBE_BYTES, size))
  if (!looksLikeText(probe)) {
    throw new Error('无法识别为文本文件')
  }
  return createTextNovelSource({ name, size, range, chapterPattern: options.chapterPattern })
}

export async function openNovel(options: OpenNovelOptions): Promise<NovelSource> {
  try {
    return await openNovelChecked(options)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    // 内核里抛出的错误已经是中文可读文案；英文的（第三方库 / 运行时）统一收口
    if (/[\u4e00-\u9fff]/.test(message)) throw new Error(message)
    throw new Error('打开失败：文件结构异常或已损坏')
  }
}
