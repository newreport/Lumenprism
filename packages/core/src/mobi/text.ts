/**
 * 正文提取、`<guide>` 目录解析、类型嗅探。
 *
 * 三个函数都刻意保持「纯逻辑」：不读文件、不碰 DOM，
 * 这样 node 验收脚本可以直接拿解压后的字节喂进来做对照。
 */

import type { RangeReader } from '../provider'
import { decodeMobiBytes } from './decode'
import { readMobiSection } from './header'
import { decompressPalmDoc, trimTrailingEntries } from './palmdoc'
import {
  MOBI_COMPRESSION_HUFF_CDIC,
  MOBI_COMPRESSION_NONE,
  MOBI_COMPRESSION_PALMDOC,
  type MobiHeader,
  type MobiSection,
  type MobiSniffResult,
} from './types'

/** 解压并拼出整段正文（已裁尾、已按 compression 处理）。 */
export async function readMobiText(opts: {
  read: RangeReader
  sections: MobiSection[]
  header: MobiHeader
}): Promise<Uint8Array> {
  const { read, sections, header } = opts

  // DRM 必须挡在这里：继续解压只会得到一堆随机字节，用户看到「满屏乱码」
  // 却以为是软件坏了，比直接报错糟糕得多。
  if (header.drmEncrypted) {
    throw new Error('这本 MOBI 受 DRM 保护，无法读取正文（请先用 Kindle 设备或 Calibre 解除保护）')
  }
  if (header.compression === MOBI_COMPRESSION_HUFF_CDIC) {
    throw new Error('这本 MOBI 使用 HUFF/CDIC 压缩，当前版本暂不支持，请先用 Calibre 转为 EPUB')
  }
  if (header.compression !== MOBI_COMPRESSION_NONE && header.compression !== MOBI_COMPRESSION_PALMDOC) {
    throw new Error(`这本 MOBI 使用了未知的压缩方式（${header.compression}），无法解析`)
  }

  // calibre 只在「头够长 + MOBI5 以上」时裁尾；老文件没有 extraFlags 段，
  // 硬裁会把正文最后一截切掉。
  const shouldTrim = header.headerLength >= 0xe4 && header.mobiVersion >= 5

  const parts: Uint8Array[] = []
  let total = 0
  for (let i = 1; i <= header.textRecordCount; i += 1) {
    const raw = await readMobiSection(read, sections, i)
    if (raw === null) break
    const trimmed = shouldTrim ? trimTrailingEntries(raw, header.extraFlags) : raw
    const plain = header.compression === MOBI_COMPRESSION_PALMDOC ? decompressPalmDoc(trimmed) : trimmed
    parts.push(plain)
    total += plain.length
  }

  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  if (out.length === 0) {
    throw new Error('这本 MOBI 没有可读的正文（文本记录为空），文件可能已损坏')
  }
  return out
}

/** 按 codepage 把正文解码成字符串（供章节切分 / 嗅探使用）。 */
export function decodeMobiText(bytes: Uint8Array, header: MobiHeader): string {
  return decodeMobiBytes(bytes, header.codepage)
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(input: string): string {
  return input.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.charCodeAt(0) === 0x23) {
      const hex = body[1] === 'x' || body[1] === 'X'
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}

interface GuideReference {
  title: string
  type: string
  filepos: number
}

/**
 * `<guide>` 里的 reference 列表。
 *
 * 只看 `<guide>` 段：正文里也可能出现 `<reference>`（脚注、索引），
 * 整篇扫描会把它们混进目录。真没有 guide 段时退回「文件开头 8 KB」，
 * 因为 MOBI 的目录一定在正文最前面。
 */
function parseGuideReferences(html: string): GuideReference[] {
  let scope = html
  const guideStart = html.search(/<guide\b/i)
  if (guideStart >= 0) {
    const guideEnd = html.search(/<\/guide\s*>/i)
    scope = guideEnd > guideStart ? html.slice(guideStart, guideEnd) : html.slice(guideStart, guideStart + 16384)
  } else {
    scope = html.slice(0, 8192)
  }

  const out: GuideReference[] = []
  const re = /<reference\b([^>]*)>/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(scope)) !== null) {
    const attrs = match[1] ?? ''
    const title = /\btitle\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? /\btitle\s*=\s*'([^']*)'/i.exec(attrs)?.[1]
    const type = /\btype\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? /\btype\s*=\s*'([^']*)'/i.exec(attrs)?.[1]
    // filepos 可能带引号也可能不带（kindlegen 产出的是无引号数字串）
    const fileposRaw =
      /\bfilepos\s*=\s*"(\d+)"/i.exec(attrs)?.[1] ??
      /\bfilepos\s*=\s*'(\d+)'/i.exec(attrs)?.[1] ??
      /\bfilepos\s*=\s*(\d+)/i.exec(attrs)?.[1]
    if (fileposRaw === undefined) continue
    out.push({
      title: decodeEntities((title ?? '').trim()),
      type: (type ?? '').trim().toLowerCase(),
      filepos: Number(fileposRaw),
    })
  }
  return out
}

/**
 * 小说型 MOBI 的目录 = `<guide>` 里 `type="text"` 的条目。
 *
 * 漫画型 MOBI 的 guide 通常只有一条 `type="start"`，因此这里返回空数组 ——
 * 上游（novel/mobiNovel）据此回退成「单章」，page source 据此走逐页模式。
 */
export function parseGuideToc(html: string): Array<{ title: string; filepos: number }> {
  return parseGuideReferences(html)
    .filter((entry) => entry.type === 'text' && entry.title.length > 0)
    .map((entry) => ({ title: entry.title, filepos: entry.filepos }))
}

/**
 * 正文里按出现顺序排列的图片引用。
 *
 * 两种写法都要认，否则 KF8（AZW3）漫画会「有图但零引用」：
 *  - MOBI 6：`recindex="0001"`（相对资源区的 1 基序号）
 *  - KF8：`src="kindle:embed:0001?mime=image/jpg"`（同样是相对资源区的 1 基序号，十六进制）
 * 两者语义一致，调用方统一按 `firstResourceIndex + 序号 - 1` 换算绝对记录。
 */
export function parseMobiImageRefs(html: string): number[] {
  const refs: number[] = []
  const re = /recindex\s*=\s*"(\d+)"|kindle:embed:([0-9a-f]+)/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    const raw = match[1] ?? match[2]
    if (raw === undefined) continue
    const value = match[1] !== undefined ? Number(raw) : Number.parseInt(raw, 16)
    if (Number.isFinite(value) && value > 0) refs.push(value)
  }
  return refs
}

export interface MobiSniffInput {
  html: string
  imageCount: number
  /**
   * EXTH 123 `book-type`。正常情况下是 'comic' / 'novel'，
   * 但不同生产者写法不一，故接受 number（0 视为未知）。
   */
  bookType: string | number | null
  /** EXTH 122 `fixed-layout`。容忍 boolean / 0|1 / 'true' 三种表示。 */
  fixedLayout: boolean | number | string | null
}

/** 去掉标签后的可见字数（只用于「文字量 vs 图片量」的粗比较，不要求精确）。 */
function visibleCharCount(html: string): number {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-zA-Z#0-9]+;/g, ' ')
    .replace(/\s+/g, '').length
}

/**
 * 类型嗅探：以内容为准，不预设「这个文件应该是漫画」。
 *
 * 顺序即证据强度：EXTH 声明 > 目录结构 > 图片/文字量比例。
 * 每一档都把依据写进 evidence，界面上用户能看到「为什么这么判」。
 */
export function sniffMobiKind(input: MobiSniffInput): MobiSniffResult {
  const evidence: string[] = []
  const imageCount = Number.isFinite(input.imageCount) ? Math.max(0, input.imageCount) : 0

  const bookType =
    typeof input.bookType === 'string'
      ? input.bookType.trim().toLowerCase()
      : typeof input.bookType === 'number' && input.bookType > 0
        ? String(input.bookType)
        : ''
  const fixedLayout =
    input.fixedLayout === true ||
    input.fixedLayout === 1 ||
    (typeof input.fixedLayout === 'string' && input.fixedLayout.trim().toLowerCase() === 'true')

  if (bookType === 'comic') {
    evidence.push('元数据声明该书的类型为漫画（book-type=comic）')
    if (fixedLayout) evidence.push('元数据声明为固定版式（fixed-layout），每页即一张图')
    return { kind: 'comic', confidence: 0.97, evidence }
  }
  if (bookType === 'novel' || bookType === 'book') {
    evidence.push('元数据声明该书的类型为文字书，按小说排版阅读')
    return { kind: 'novel', confidence: 0.94, evidence }
  }
  if (fixedLayout) {
    evidence.push('元数据声明为固定版式（fixed-layout），文字书不会这样排版')
    return { kind: 'comic', confidence: 0.93, evidence }
  }

  const chapters = parseGuideToc(input.html).length
  const chars = visibleCharCount(input.html)

  if (chapters >= 2) {
    evidence.push(`正文目录（guide）解析出 ${chapters} 个章节，具有小说结构`)
    if (imageCount > 0) evidence.push(`正文另有 ${imageCount} 张插图，数量远少于章节文字量`)
    return { kind: 'novel', confidence: 0.93, evidence }
  }
  if (chapters === 1 && chars >= 2000) {
    evidence.push(`目录只有 1 个起始标记，但正文约 ${chars} 字，按小说排版阅读`)
    return { kind: 'novel', confidence: 0.82, evidence }
  }
  if (imageCount >= 50) {
    evidence.push(`正文引用 ${imageCount} 张图片且没有章节结构，按逐页漫画阅读`)
    return { kind: 'comic', confidence: 0.86, evidence }
  }
  if (imageCount >= 3 && chars < imageCount * 200) {
    evidence.push(`正文 ${imageCount} 张图片、仅 ${chars} 字，图片是主要内容`)
    return { kind: 'comic', confidence: 0.78, evidence }
  }
  evidence.push(`正文约 ${chars} 字、${imageCount} 张图片，以文字为主，按小说排版阅读`)
  return { kind: 'novel', confidence: 0.72, evidence }
}
