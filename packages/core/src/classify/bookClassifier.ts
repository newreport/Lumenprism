/**
 * 内容分类器：判断一个文件/目录到底是漫画、小说还是不支持。
 *
 * 原则：一切结论都写进 evidence（中文短句），UI 详情页直接展示给用户；
 * 判定只依赖「魔数 + 中央目录统计」这类廉价证据，绝不整包解压。
 * 任何异常都不得冒泡到扫描循环 —— 扫描几千个文件时一个坏包不能中断整轮。
 */

import type { BookFormat, Classification } from '../types'
import type { RangeReader } from '../provider'
import { extractZipEntry, isImageName, isTextName, readZipDirectory } from '../archive/zipDirectory'
import { readTarDirectory, tarImageEntries } from '../archive/tarDirectory'
import { extensionOf } from '../internal/media'
import { readMobiHeader, readMobiSections } from '../mobi/header'
import { isHuffCompression } from '../mobi/header'
import { decodeMobiBytes } from '../mobi/decode'
import { MOBI_COMPRESSION_HUFF_CDIC } from '../mobi/types'
import { readPalmDocHeader, readPalmDocSections, readPalmDocText } from '../mobi/palmDocContainer'
import { decodeMobiText, parseMobiImageRefs, readMobiText, sniffMobiKind } from '../mobi/text'
import { readEpubPackage, sampleEpubSpinePages } from '../novel/epubPackage'
import { probeUmd } from '../novel/umd'
import { decodeText } from '../novel/encoding'
import { readComicInfoMetadata } from './comicInfo'

export interface ClassifyInput {
  name: string
  size: number
  range: RangeReader
  isDirectory?: boolean
  folderImageCount?: number
  /**
   * 目录内「图片以外」的有效文件数（不算 Thumbs.db / .DS_Store 这类垃圾）。
   * 只有它为 0 时目录才算漫画 —— 混着 txt/nfo 的目录多半是章节夹，
   * 当成一本书会把整章内容吞掉。
   */
  folderOtherCount?: number
}

type Magic =
  | 'zip'
  | 'pdf'
  | 'rar'
  | '7z'
  | 'gzip'
  | 'image'
  | 'mobi'
  | 'palmdoc'
  | 'tar'
  | 'djvu'
  | 'chm'
  | 'umd'
  | 'rtf'
  | 'mhtml'
  | 'ole'
  | 'none'

const CONTAINER_EXTENSIONS = new Set(['cbz', 'cbr', 'zip', 'rar', '7z', 'docx'])
const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'mdown',
  'mkd',
  'text',
  'html',
  'htm',
  'xhtml',
  'fb2'
])
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'gif', 'avif', 'bmp', 'jxl'])
const EPUB_MIMETYPE = 'application/epub+zip'
const CONFLICT_PENALTY = 0.15
/**
 * 首屏抽样字节数。必须 ≥ 68：MOBI 的 ident（BOOKMOBI）在 offset 60；
 * B11 的 TAR 还需读到 offset 257 的 ustar 魔数，因此下限改为 512。
 */
const HEAD_SNIFF_BYTES = 512
const MOBI_IDENT_OFFSET = 60
const PDF_HEAD_SAMPLE = 256 * 1024
const PDF_TAIL_SAMPLE = 64 * 1024

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return Math.round(value * 1000) / 1000
}

function bytesAt(bytes: Uint8Array, index: number): number {
  return bytes[index] ?? -1
}

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false
  for (let i = 0; i < text.length; i += 1) {
    if (bytesAt(bytes, i) !== text.charCodeAt(i)) return false
  }
  return true
}

function sniffMagic(head: Uint8Array): Magic {
  // PK\x03\x04（普通）、PK\x05\x06（空包）、PK\x07\x08（流式）
  if (bytesAt(head, 0) === 0x50 && bytesAt(head, 1) === 0x4b) {
    const third = bytesAt(head, 2)
    const fourth = bytesAt(head, 3)
    if (
      (third === 0x03 && fourth === 0x04) ||
      (third === 0x05 && fourth === 0x06) ||
      (third === 0x07 && fourth === 0x08)
    ) {
      return 'zip'
    }
  }
  if (startsWithAscii(head, '%PDF-')) return 'pdf'
  if (
    bytesAt(head, 0) === 0x52 &&
    bytesAt(head, 1) === 0x61 &&
    bytesAt(head, 2) === 0x72 &&
    bytesAt(head, 3) === 0x21 &&
    bytesAt(head, 4) === 0x1a &&
    bytesAt(head, 5) === 0x07
  ) {
    return 'rar'
  }
  if (
    bytesAt(head, 0) === 0x37 &&
    bytesAt(head, 1) === 0x7a &&
    bytesAt(head, 2) === 0xbc &&
    bytesAt(head, 3) === 0xaf &&
    bytesAt(head, 4) === 0x27 &&
    bytesAt(head, 5) === 0x1c
  ) {
    return '7z'
  }
  if (bytesAt(head, 0) === 0x1f && bytesAt(head, 1) === 0x8b) return 'gzip'
  if (bytesAt(head, 0) === 0x89 && startsWithAscii(head.subarray(1), 'PNG')) return 'image'
  if (bytesAt(head, 0) === 0xff && bytesAt(head, 1) === 0xd8 && bytesAt(head, 2) === 0xff) return 'image'
  if (startsWithAscii(head, 'GIF8')) return 'image'
  if (startsWithAscii(head, 'BM')) return 'image'
  if (startsWithAscii(head, 'RIFF') && startsWithAscii(head.subarray(8), 'WEBP')) return 'image'
  // ISOBMFF 容器：offset 4 起为 'ftyp'，avif / heic 都归为图片
  if (startsWithAscii(head.subarray(4), 'ftyp')) return 'image'
  // MOBI 的魔数在 PalmDB 头的 ident 位置（offset 60），不在文件开头
  if (head.length >= MOBI_IDENT_OFFSET + 8) {
    const ident = asciiOf(head.subarray(MOBI_IDENT_OFFSET, MOBI_IDENT_OFFSET + 8))
    if (ident === 'BOOKMOBI') return 'mobi'
    // 纯 PalmDOC（老式 .prc / .pdb）：type+creator 是 TEXtREAd，没有 MOBI 头
    if (ident === 'TEXtREAd') return 'palmdoc'
  }
  // TAR 的 ustar 魔数在 offset 257；CBT 就是「装图片的 TAR」
  if (head.length >= 262 && asciiOf(head.subarray(257, 262)) === 'ustar') return 'tar'
  // DjVu：AT&TFORM + DJVU / DJVM
  if (startsWithAscii(head, 'AT&TFORM')) {
    const form = asciiOf(head.subarray(12, 16))
    if (form === 'DJVU' || form === 'DJVM' || form === 'DJVI') return 'djvu'
  }
  if (startsWithAscii(head, 'ITSF')) return 'chm'
  if (bytesAt(head, 0) === 0x89 && bytesAt(head, 1) === 0x9b && bytesAt(head, 2) === 0x9a && bytesAt(head, 3) === 0xde) {
    return 'umd'
  }
  if (startsWithAscii(head, '{\\rtf')) return 'rtf'
  // MHTML 没有统一魔数，只认最常见的 MIME 头；不把普通 HTML 误判成 MHTML
  if (
    startsWithAscii(head, 'MIME-Version:') ||
    startsWithAscii(head, 'Content-Type: multipart/related') ||
    startsWithAscii(head, 'From:')
  ) {
    return 'mhtml'
  }
  // OLE 复合文档：旧版 PPT / DOC / XLS 共用，只有扩展名 .ppt 才走旧版 PPT
  if (
    bytesAt(head, 0) === 0xd0 &&
    bytesAt(head, 1) === 0xcf &&
    bytesAt(head, 2) === 0x11 &&
    bytesAt(head, 3) === 0xe0 &&
    bytesAt(head, 4) === 0xa1 &&
    bytesAt(head, 5) === 0xb1 &&
    bytesAt(head, 6) === 0x1a &&
    bytesAt(head, 7) === 0xe1
  ) {
    return 'ole'
  }
  return 'none'
}

function extFamily(
  extension: string,
): 'zip' | 'pdf' | 'text' | 'image' | 'epub' | 'mobi' | 'other' {
  if (CONTAINER_EXTENSIONS.has(extension)) return 'zip'
  if (extension === 'pdf') return 'pdf'
  if (TEXT_EXTENSIONS.has(extension)) return 'text'
  if (IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (extension === 'epub') return 'epub'
  // AZW / AZW3 与 MOBI 同为 PalmDB + BOOKMOBI 容器，只是正文是 KF8；
  // PRC 大多数是纯 PalmDOC（TEXtREAd），少数是 BOOKMOBI，两者都归这个家族
  if (
    extension === 'mobi' ||
    extension === 'azw' ||
    extension === 'azw3' ||
    extension === 'prc' ||
    extension === 'pdb'
  ) {
    return 'mobi'
  }
  return 'other'
}

function magicFamily(magic: Magic): 'zip' | 'pdf' | 'image' | 'mobi' | 'other' {
  if (magic === 'zip') return 'zip'
  if (magic === 'pdf') return 'pdf'
  if (magic === 'image') return 'image'
  if (magic === 'mobi' || magic === 'palmdoc') return 'mobi'
  return 'other'
}

/** 扩展名与魔数分属不同家族才算冲突（.zip 里放 EPUB 不算，那正是 EPUB 的正常形态）。 */
function isConflict(extension: string, magic: Magic): boolean {
  const ext = extFamily(extension)
  const magicKind = magicFamily(magic)
  if (ext === 'other' || magicKind === 'other') return false
  if (ext === 'epub') return magicKind !== 'zip'
  return ext !== magicKind
}

function asciiOf(bytes: Uint8Array): string {
  let out = ''
  const limit = Math.min(bytes.length, 4096)
  for (let i = 0; i < limit; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0)
  }
  return out
}

function latin1Of(bytes: Uint8Array): string {
  const chunk = 8192
  let out = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length))
    out += String.fromCharCode(...slice)
  }
  return out
}

/** PDF 页数估算：抽样头部 256KB + 尾部 64KB 数 `/Type /Page`，只在 evidence 里标「估算」。 */
async function estimatePdfPages(size: number, range: RangeReader): Promise<number | null> {
  const headLength = Math.min(size, PDF_HEAD_SAMPLE)
  const chunks: Uint8Array[] = []
  if (headLength > 0) chunks.push(await range(0, headLength))
  const tailStart = Math.max(headLength, size - PDF_TAIL_SAMPLE)
  if (size - tailStart > 0) chunks.push(await range(tailStart, size - tailStart))
  let text = ''
  for (const chunk of chunks) text += latin1Of(chunk)
  const matches = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)
  const count = matches === null ? 0 : matches.length
  return count > 0 ? count : null
}

async function classifyZip(
  input: ClassifyInput,
  extension: string,
  evidence: string[],
  penalty: number,
): Promise<Classification> {
  const entries = await readZipDirectory(input.size, input.range)
  let imageCount = 0
  let textCount = 0
  let htmlCount = 0
  let hasOpf = false
  let mimetypeEntryName: string | null = null
  for (const entry of entries) {
    if (isImageName(entry.name)) imageCount += 1
    if (isTextName(entry.name)) textCount += 1
    if (/\.x?html?$/i.test(entry.name)) htmlCount += 1
    if (entry.name.toLowerCase().endsWith('.opf')) hasOpf = true
    if (entry.name.toLowerCase() === 'mimetype') mimetypeEntryName = entry.name
  }
  evidence.push(`ZIP 中央目录内 ${imageCount} 张图片 / ${textCount} 个文本文件`)

  // PPTX 也是 ZIP：先认 `ppt/presentation.xml`，否则会被当成图片/文本混合包。
  const pptxPresentation = entries.find(
    (entry) => entry.name.replace(/\\/g, '/').toLowerCase() === 'ppt/presentation.xml'
  )
  if (pptxPresentation !== undefined) {
    evidence.push('包含 ppt/presentation.xml（PPTX 结构），按幻灯片页提取文字与图片')
    return {
      kind: 'novel',
      format: 'pptx',
      confidence: clampConfidence(0.94 - penalty),
      evidence,
      pageCount: null,
      title: null,
      author: null,
      series: null,
      seriesIndex: null
    }
  }

  // DOCX 也是 ZIP；先认 `word/document.xml`，否则会被当成「纯文本压缩包」。
  const docxDocument = entries.find(
    (entry) => entry.name.replace(/\\/g, '/').toLowerCase() === 'word/document.xml'
  )
  if (docxDocument !== undefined) {
    evidence.push('包含 word/document.xml（DOCX 结构）')
    return {
      kind: 'novel',
      format: 'docx',
      confidence: clampConfidence(0.94 - penalty),
      evidence,
      pageCount: null,
      title: null,
      author: null,
      series: null,
      seriesIndex: null
    }
  }

  let epubDeclared = false
  if (mimetypeEntryName !== null) {
    const mimetypeEntry = entries.find((entry) => entry.name === mimetypeEntryName)
    if (mimetypeEntry !== undefined) {
      try {
        const bytes = await extractZipEntry(mimetypeEntry, input.range)
        epubDeclared = asciiOf(bytes).trim().includes(EPUB_MIMETYPE)
      } catch {
        // mimetype 读取失败不影响后续按图片/文本统计判断
      }
    }
  }

  if (epubDeclared || hasOpf) {
    evidence.push(epubDeclared ? 'mimetype 声明 application/epub+zip' : '包含 OPF 包描述文件（EPUB 结构）')
    return await classifyEpub(input, entries, evidence, penalty)
  }

  if (imageCount >= 3 && imageCount >= textCount * 3) {
    evidence.push(`图片占据绝对多数（${imageCount} 图 / ${textCount} 文本），按漫画逐页阅读`)
    const comicInfo = await readComicInfoMetadata(entries, input.range)
    if (comicInfo !== null) {
      const parts: string[] = []
      if (comicInfo.series !== null) {
        parts.push(comicInfo.seriesIndex !== null ? `${comicInfo.series} #${comicInfo.seriesIndex}` : comicInfo.series)
      }
      if (comicInfo.author !== null) parts.push(comicInfo.author)
      evidence.push(`ComicInfo.xml 元数据${parts.length > 0 ? `：${parts.join(' / ')}` : ''}`)
    }
    return {
      kind: 'comic',
      format: extension === 'cbz' ? 'cbz' : 'zip',
      confidence: clampConfidence(0.8 + Math.min(0.15, imageCount / 2000) - penalty),
      evidence,
      pageCount: imageCount,
      title: comicInfo?.title ?? null,
      author: comicInfo?.author ?? null,
      series: comicInfo?.series ?? null,
      seriesIndex: comicInfo?.seriesIndex ?? null,
    }
  }

  if (textCount > 0 && imageCount <= 2) {
    evidence.push(`容器内以文本为主（${textCount} 个文本文件），按小说读取`)
    return {
      kind: 'novel',
      format: 'txt',
      confidence: clampConfidence(0.7 - penalty),
      evidence,
      pageCount: null,
    }
  }

  evidence.push('容器内既无成组图片也无文本，无法归类')
  return {
    kind: 'unsupported',
    format: extension === 'cbz' ? 'cbz' : 'zip',
    confidence: clampConfidence(0.4 - penalty),
    evidence,
    pageCount: null,
  }
}

/**
 * EPUB 的两种形态必须分开处理：
 *  - 文字书（轻小说 / txt 转制）：spine 是章节，按小说读；
 *  - 图片书（vol.moe / Kmoe 导出的漫画）：spine 是页，每页一张图。
 *
 * 判据分两层：
 *  1) 数量层：图片数 ≈ XHTML 页数（几乎所有文字书都有封面图，只看「有没有图」
 *     会把所有书判成漫画，但「每页一图」的计数关系对带插图的小说仍然过宽）；
 *  2) 内容层：spine 均匀抽样最多 5 页，必须 80% 以上是「页内有 <img> 且
 *     可见文字 ≤240 字符」——vol.moe 漫画页是 600 字节的纯 <img> 包装，
 *     而小说章节（哪怕每章配图）正文动辄上千字，文字量是最可靠的分界。
 *     抽样不足 3 页（损坏 / 加密）时退回数量层判定。
 */
async function classifyEpub(
  input: ClassifyInput,
  entries: Awaited<ReturnType<typeof readZipDirectory>>,
  evidence: string[],
  penalty: number,
): Promise<Classification> {
  const pkg = await readEpubPackage(entries, input.range)
  const spineCount = pkg?.spine.length ?? 0
  const imageCount = pkg?.imageCount ?? 0
  const xhtmlCount = pkg?.xhtmlCount ?? 0
  const meta = pkg === null
    ? { title: null, author: null, series: null, seriesIndex: null }
    : { title: pkg.title, author: pkg.author, series: pkg.series, seriesIndex: pkg.seriesIndex }
  if (meta.series !== null) {
    evidence.push(`OPF 系列：${meta.series}${meta.seriesIndex !== null ? ` #${meta.seriesIndex}` : ''}`)
  }

  if (pkg !== null && spineCount > 0) {
    evidence.push(`spine ${spineCount} 页 / 容器内 ${imageCount} 张图片 / ${xhtmlCount} 个 XHTML`)
  }

  const imageMajority = imageCount >= 6 && imageCount >= xhtmlCount * 0.8
  if (imageMajority && pkg !== null && pkg.spine.length > 0) {
    const sample = await sampleEpubSpinePages(entries, input.range, pkg.spine)
    // 抽样判据（两个维度缺一不可）：
    //  1) 图片页占比 < 0.8 → 有两成以上的页是文字页，是小说；
    //  2) 平均文字量 > 480 字符/页 → 就算每页都配图（某轻小说这种卷首插画
    //     + 正文同页的轻小说），正文体量摆在那，也是小说。
    //     vol.moe 漫画的 avgChars 实测 6~7，两者相距两个数量级。
    // 特例：spine 只有 1~2 页（整卷合并成一个大 XHTML 的转制书）时
    // sampled < 3，只要抽到的页 0 图且正文超长，同样铁定是小说。
    const sampleSaysNovel =
      sample.sampled >= 1 &&
      ((sample.sampled >= 3 && (sample.imagePageRatio < 0.8 || sample.avgChars > 480)) ||
        (sample.imagePageRatio === 0 && sample.avgChars > 2000))
    if (sampleSaysNovel) {
      evidence.push(
        `抽样 ${sample.sampled} 页平均 ${sample.avgChars} 字符正文，虽有插图仍以文字为主，按小说读取`
      )
      return {
        kind: 'novel',
        format: 'epub',
        confidence: clampConfidence(0.95 - penalty),
        evidence,
        pageCount: spineCount > 0 ? spineCount : null,
        ...meta,
      }
    }
    if (sample.sampled > 0) {
      evidence.push(
        `抽样 ${sample.sampled} 页中 ${Math.round(sample.imagePageRatio * 100)}% 为整页图片（平均 ${sample.avgChars} 字符/页）`
      )
    }
    evidence.push('每页 XHTML 基本都内嵌一张图，按漫画逐页阅读')
    return {
      kind: 'comic',
      format: 'epub',
      confidence: clampConfidence(sample.sampled > 0 ? 0.9 - penalty : 0.75 - penalty),
      evidence,
      pageCount: spineCount > 0 ? spineCount : imageCount,
      ...meta,
    }
  }

  evidence.push('spine 以文字章节为主，按小说读取')
  return {
    kind: 'novel',
    format: 'epub',
    confidence: clampConfidence(0.95 - penalty),
    evidence,
    pageCount: spineCount > 0 ? spineCount : null,
    ...meta,
  }
}

async function classifyPdf(
  input: ClassifyInput,
  evidence: string[],
  penalty: number,
  headerVerified: boolean,
): Promise<Classification> {
  evidence.push('PDF 容器，按页面图像阅读')
  if (!headerVerified) evidence.push('未见 %PDF- 文件头，仅凭扩展名识别')
  const estimated = await estimatePdfPages(input.size, input.range)
  if (estimated !== null) evidence.push(`抽样估算约 ${estimated} 页（估算值，未全文解析）`)
  else evidence.push('未能从抽样区间统计到页数（可能使用对象流压缩）')
  return {
    kind: 'comic',
    format: 'pdf',
    confidence: clampConfidence(0.8 - penalty),
    evidence,
    pageCount: estimated,
  }
}

function unsupported(format: BookFormat, confidence: number, evidence: string[]): Classification {
  return { kind: 'unsupported', format, confidence: clampConfidence(confidence), evidence, pageCount: null }
}

function stripXmlTags(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

async function classifyFb2(input: ClassifyInput, evidence: string[], penalty: number): Promise<Classification> {
  const sampleLength = Math.min(input.size, 256 * 1024)
  const sample = decodeText(await input.range(0, sampleLength), { partial: true }).text
  if (!/<FictionBook\b/i.test(sample)) {
    evidence.push('扩展名 .fb2 但文件头没有 FictionBook 根元素')
    return unsupported('fb2', 0.45 - penalty, evidence)
  }
  const titleMatch = /<book-title\b[^>]*>([\s\S]*?)<\/book-title>/i.exec(sample)
  const title = titleMatch === null ? null : stripXmlTags(titleMatch[1] ?? '') || null
  evidence.push('FictionBook XML 容器，按章节小说读取')
  if (title !== null) evidence.push(`FB2 书名：${title}`)
  return {
    kind: 'novel',
    format: 'fb2',
    confidence: clampConfidence(0.94 - penalty),
    evidence,
    pageCount: null,
    title
  }
}

async function classifyHtml(input: ClassifyInput, evidence: string[], penalty: number): Promise<Classification> {
  const sampleLength = Math.min(input.size, 256 * 1024)
  const sample = decodeText(await input.range(0, sampleLength), { partial: true }).text
  if (!/<(?:!doctype\s+html|html|body)\b/i.test(sample)) {
    evidence.push(`扩展名 .${extensionOf(input.name) || 'html'} 但内容不像 HTML`)
    return unsupported('html', 0.35 - penalty, evidence)
  }
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(sample)
  const title = titleMatch === null ? null : stripXmlTags(titleMatch[1] ?? '') || null
  evidence.push('单文件 HTML，按标题切章阅读')
  if (title !== null) evidence.push(`HTML 标题：${title}`)
  return {
    kind: 'novel',
    format: 'html',
    confidence: clampConfidence(0.88 - penalty),
    evidence,
    pageCount: null,
    title
  }
}

async function classifyTar(
  input: ClassifyInput,
  extension: string,
  evidence: string[],
  penalty: number
): Promise<Classification> {
  const entries = await readTarDirectory(input.size, input.range)
  const images = tarImageEntries(entries)
  const textCount = entries.filter((entry) => !entry.isDirectory && isTextName(entry.name)).length
  evidence.push(`TAR 目录内 ${images.length} 张图片 / ${textCount} 个文本文件`)
  if (images.length > 0 && images.length >= textCount * 3) {
    evidence.push(`图片占据多数（${images.length} 图 / ${textCount} 文本），按 CBT 漫画逐页阅读`)
    return {
      kind: 'comic',
      format: extension === 'cbt' ? 'cbt' : 'tar',
      confidence: clampConfidence(0.82 + Math.min(0.12, images.length / 2000) - penalty),
      evidence,
      pageCount: images.length,
      title: null,
      author: null,
      series: null,
      seriesIndex: null
    }
  }
  evidence.push('TAR 内没有足以按漫画读取的图片组')
  return unsupported(extension === 'cbt' ? 'cbt' : 'tar', 0.45 - penalty, evidence)
}

async function classifyUmd(input: ClassifyInput, evidence: string[], penalty: number): Promise<Classification> {
  const sampleLength = Math.min(input.size, 256 * 1024)
  const probe = probeUmd(await input.range(0, sampleLength))
  if (probe === null) {
    evidence.push('UMD 魔数或版本段缺失')
    return unsupported('umd', 0.4 - penalty, evidence)
  }
  evidence.push(`UMD 版本段 rawType=${probe.kind === 'comic' ? 2 : 1}，按${probe.kind === 'comic' ? '漫画' : '小说'}读取`)
  return {
    kind: probe.kind,
    format: 'umd',
    confidence: clampConfidence(0.9 - penalty),
    evidence,
    pageCount: null,
    title: probe.title.length > 0 ? probe.title : null,
    author: null,
    series: null,
    seriesIndex: null
  }
}

async function classifyMhtml(input: ClassifyInput, evidence: string[], penalty: number): Promise<Classification> {
  const sampleLength = Math.min(input.size, 256 * 1024)
  const sample = decodeText(await input.range(0, sampleLength), { partial: true }).text
  if (!/<(?:!doctype\s+html|html|body)\b/i.test(sample)) {
    evidence.push('MHTML 内没有找到 HTML 主文档')
    return unsupported('mhtml', 0.4 - penalty, evidence)
  }
  evidence.push('MHTML multipart 容器，取主 HTML 与内联图片按小说读取')
  return {
    kind: 'novel',
    format: 'mhtml',
    confidence: clampConfidence(0.88 - penalty),
    evidence,
    pageCount: null,
    title: null
  }
}

function classifyRtf(input: ClassifyInput, evidence: string[], penalty: number): Classification {
  const format: BookFormat = 'rtf'
  void input
  evidence.push('RTF 文本容器，保留粗体 / 斜体 / 下划线，按小说读取')
  return {
    kind: 'novel',
    format,
    confidence: clampConfidence(0.9 - penalty),
    evidence,
    pageCount: null
  }
}

function classifyLegacyPpt(evidence: string[], penalty: number): Classification {
  evidence.push('OLE 复合文档且扩展名为 .ppt，按旧版 PowerPoint 提取文本')
  return {
    kind: 'novel',
    format: 'ppt',
    confidence: clampConfidence(0.86 - penalty),
    evidence,
    pageCount: null
  }
}

function classifyChm(evidence: string[], penalty: number): Classification {
  evidence.push('ITSF CHM 帮助文档，按章节读取 HTML 与内联图片')
  return {
    kind: 'novel',
    format: 'chm',
    confidence: clampConfidence(0.9 - penalty),
    evidence,
    pageCount: null
  }
}

function classifyDjvu(evidence: string[], penalty: number): Classification {
  evidence.push('DjVu 文档（AT&TFORM），用 WASM 逐页渲染为图片阅读')
  return {
    kind: 'comic',
    format: 'djvu',
    confidence: clampConfidence(0.88 - penalty),
    evidence,
    pageCount: null
  }
}

/**
 * MOBI 的判定顺序：EXTH（廉价且强）→ 正文结构（章节 vs 图片）。
 *
 * 扫描期只解压**文本记录**（几十 KB～几百 KB），绝不碰图片区：
 * S2 那个 43.5 MB 的样本正文只有 6 条记录、24 KB，而 229 张图占掉了其余全部体积。
 */
/**
 * 纯 PalmDOC（TEXtREAd）的判定。
 *
 * 没有 MOBI 头就没有 EXTH / book-type，能判断「小说 vs 漫画」的只有正文本身：
 * 解压后按「图片标签」与「可读文本长度」二选一。文本量断层明显，不需要复杂启发式。
 */
async function classifyPalmDoc(
  input: ClassifyInput,
  evidence: string[],
  penalty: number
): Promise<Classification> {
  const sections = await readPalmDocSections(input.range, input.size)
  const header = await readPalmDocHeader(input.range, sections)
  evidence.push(`PalmDOC 头：压缩方式 ${header.compression}，${header.textRecordCount} 条正文记录`)

  if (header.encryption !== 0) {
    evidence.push('文件带加密标记，正文无法解密')
    return unsupported('mobi', 0.9, evidence)
  }
  if (header.compression === MOBI_COMPRESSION_HUFF_CDIC) {
    evidence.push('正文使用 HUFF/CDIC 压缩，当前版本暂不支持')
    return unsupported('mobi', 0.6, evidence)
  }

  let textBytes: Uint8Array
  try {
    textBytes = await readPalmDocText(input.range, sections, header)
  } catch (error) {
    const message = error instanceof Error ? error.message : '正文解压失败'
    evidence.push(message)
    return unsupported('mobi', 0.5, evidence)
  }

  const text = decodeMobiBytes(textBytes, 65001)
  const imageCount = new Set(text.match(/<img\b[^>]*>/gi) ?? []).size
  const plainLength = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().length

  evidence.push(`解压正文约 ${plainLength} 字${imageCount > 0 ? `，含 ${imageCount} 张图片` : ''}`)
  // 纯 PalmDOC 没有可寻址的图片记录表（图片是正文里的私有标签），
  // 漫画路径（mobiPageSource）只认 BOOKMOBI，硬判 comic 会打开即失败。
  // 所以这里统一按小说读：文字能读出来，图片留在正文块里由渲染端忽略。
  if (plainLength < 200 && imageCount >= 3) {
    evidence.push('正文极短而图片占多数，仍按小说读取（PalmDOC 无图片记录表）')
  }
  return {
    kind: 'novel',
    format: 'mobi',
    confidence: clampConfidence(0.92 - penalty),
    evidence,
    pageCount: null
  }
}

async function classifyMobi(
  input: ClassifyInput,
  evidence: string[],
  penalty: number,
  extension: string,
): Promise<Classification> {
  const header = await readMobiHeader(input.range, input.size)
  const compressionName =
    header.compression === 1
      ? '未压缩'
      : header.compression === 2
        ? 'PalmDOC 压缩'
        : `压缩方式 ${header.compression}`
  evidence.push(`MOBI 头：${compressionName}，${header.textRecordCount} 条文本记录`)

  if (header.drmEncrypted) {
    evidence.push('文件带 DRM 加密标记，正文无法解密，需要先用 Kindle 或 Calibre 解除保护')
    return unsupported('mobi', 0.9, evidence)
  }
  if (isHuffCompression(header)) {
    evidence.push('正文使用 HUFF/CDIC 压缩（compression=17480），当前版本暂不支持，请用 Calibre 转为 EPUB')
    return unsupported('mobi', 0.6, evidence)
  }

  const sections = await readMobiSections(input.range, input.size)
  const raw = await readMobiText({ read: input.range, sections, header })
  const html = decodeMobiText(raw, header)
  const imageCount = new Set(parseMobiImageRefs(html)).size
  const sniff = sniffMobiKind({
    html,
    imageCount,
    bookType: header.bookType,
    fixedLayout: header.fixedLayout,
  })
  evidence.push(...sniff.evidence)

  const format: BookFormat =
    extension === 'azw3' || header.mobiVersion >= 8 ? 'azw3' : 'mobi'
  if (format === 'azw3') {
    evidence.push('KF8 / AZW3 容器（MOBI 版本 ≥ 8）')
  }
  return {
    kind: sniff.kind,
    format,
    confidence: clampConfidence(sniff.confidence - penalty),
    evidence,
    pageCount: sniff.kind === 'comic' ? imageCount : null,
  }
}

export async function classifyBook(input: ClassifyInput): Promise<Classification> {
  const evidence: string[] = []
  const extension = extensionOf(input.name)

  try {
    if (input.isDirectory === true) {
      const imageCount = input.folderImageCount ?? 0
      const otherCount = input.folderOtherCount ?? 0
      // 只有「除了图片什么都没有」的目录才是漫画。
      // 混入 txt / nfo / 压缩包的目录多半是章节夹，交给扫描器继续往下走。
      if (imageCount >= 1 && otherCount === 0) {
        evidence.push(`目录内 ${imageCount} 张图片，且没有其它文件`)
        return {
          kind: 'comic',
          format: 'folder',
          confidence: imageCount >= 3 ? 0.99 : 0.78,
          evidence,
          pageCount: imageCount,
        }
      }
      if (imageCount >= 1) {
        evidence.push(`目录内 ${imageCount} 张图片，但同时有 ${otherCount} 个非图片文件，不按整本漫画处理`)
        return unsupported('folder', 0.4, evidence)
      }
      evidence.push('目录内未发现图片文件')
      return unsupported('folder', 0.55, evidence)
    }

    if (input.size <= 0) {
      evidence.push('文件为空（0 字节）')
      return unsupported('unknown', 0.3, evidence)
    }

    // 扩展名先验只用于补充证据与冲突判定，不单独下结论
    const family = extFamily(extension)
    if (family === 'zip') evidence.push(`扩展名 .${extension} 提示压缩容器`)
    else if (family === 'pdf') evidence.push('扩展名 .pdf 提示 PDF 文档')
    else if (family === 'text') evidence.push(`扩展名 .${extension} 提示纯文本`)
    else if (family === 'image') evidence.push(`扩展名 .${extension} 提示单张图片`)
    else if (family === 'epub') evidence.push('扩展名 .epub 提示 EPUB 电子书')
    else if (family === 'mobi') evidence.push(`扩展名 .${extension} 提示 Kindle 电子书（MOBI / AZW3）`)

    const headLength = Math.min(HEAD_SNIFF_BYTES, input.size)
    const head = await input.range(0, headLength)
    const magic = sniffMagic(head)

    const conflict = isConflict(extension, magic)
    const penalty = conflict ? CONFLICT_PENALTY : 0
    if (conflict) {
      evidence.push(`扩展名 .${extension} 与文件头（${magic}）冲突，以文件头为准，置信度下调`)
    }

    // B11 格式长尾：先处理有专属容器的格式，再进入 ZIP / PDF 等旧分支。
    // ★ 扩展名只在**文件头看不出东西**（magic === 'none'）时才有归属权：
    //   以前 `.cbt`（真身多为 ZIP）、`.rtf`（实为 PDF）会被扩展名硬拽到 tar /
    //   RTF 分支，把好好的书判成「不支持」。冲突留给下面的魔数分支，
    //   penalty 已在上面按 `conflict` 记过。
    if (magic === 'tar' || (extension === 'tar' && magic === 'none')) {
      return await classifyTar(input, extension, evidence, penalty)
    }
    if (magic === 'djvu' || ((extension === 'djvu' || extension === 'djv') && magic === 'none')) {
      return classifyDjvu(evidence, penalty)
    }
    if (magic === 'chm' || (extension === 'chm' && magic === 'none')) {
      return classifyChm(evidence, penalty)
    }
    if (magic === 'umd' || (extension === 'umd' && magic === 'none')) {
      return await classifyUmd(input, evidence, penalty)
    }
    if (magic === 'rtf' || (extension === 'rtf' && magic === 'none')) {
      return classifyRtf(input, evidence, penalty)
    }
    if (magic === 'mhtml' && (extension === 'mhtml' || extension === 'mht' || extension === 'eml')) {
      return await classifyMhtml(input, evidence, penalty)
    }
    if (extension === 'mhtml' || extension === 'mht') {
      return await classifyMhtml(input, evidence, penalty)
    }
    if (extension === 'ppt' && magic === 'ole') {
      return classifyLegacyPpt(evidence, penalty)
    }
    if (extension === 'ppt') {
      evidence.push('扩展名 .ppt 但文件头不是 OLE 复合文档')
      return unsupported('ppt', 0.4 - penalty, evidence)
    }
    if (extension === 'pptx' || extension === 'pptm') {
      if (magic === 'zip') return await classifyZip(input, extension, evidence, penalty)
      evidence.push('扩展名提示 PPTX，但文件头不是 ZIP（PPTX 本质是 ZIP）')
      return unsupported('pptx', 0.35 - penalty, evidence)
    }

    if (magic === 'zip') {
      return await classifyZip(input, extension, evidence, penalty)
    }
    if (extension === 'fb2') {
      return await classifyFb2(input, evidence, penalty)
    }
    if (extension === 'html' || extension === 'htm' || extension === 'xhtml') {
      return await classifyHtml(input, evidence, penalty)
    }
    if (magic === 'palmdoc') {
      return await classifyPalmDoc(input, evidence, penalty)
    }
    if (magic === 'mobi' || family === 'mobi') {
      return await classifyMobi(input, evidence, penalty, extension)
    }
    if (magic === 'pdf') {
      return await classifyPdf(input, evidence, penalty, true)
    }
    if (magic === 'rar') {
      const format: BookFormat = extension === 'cbr' ? 'cbr' : 'rar'
      evidence.push('RAR 容器（Rar! 文件头），按漫画逐页解包读取；文本 RAR 可在详情里改判为小说')
      return {
        kind: 'comic',
        format,
        confidence: clampConfidence(0.8 - penalty),
        evidence,
        pageCount: null
      }
    }
    if (magic === '7z') {
      evidence.push('7z 容器（37 7A BC AF 27 1C 文件头），按漫画逐页解包读取')
      return {
        kind: 'comic',
        format: '7z',
        confidence: clampConfidence(0.78 - penalty),
        evidence,
        pageCount: null
      }
    }
    if (magic === 'gzip') {
      evidence.push('gzip 压缩流（1F 8B），S0 暂不支持')
      return unsupported('unknown', 0.4 - penalty, evidence)
    }
    if (magic === 'image') {
      evidence.push('文件头为图片，按单张图片漫画打开')
      return {
        kind: 'comic',
        format: 'image',
        confidence: clampConfidence(0.95 - penalty),
        evidence,
        pageCount: 1,
      }
    }

    // 魔数无法识别：只能靠扩展名兜底，置信度相应降低
    if (family === 'pdf') {
      return await classifyPdf(input, evidence, 0.15, false)
    }
    if (family === 'text') {
      evidence.push('按扩展名识别为纯文本，作为小说读取')
      const format: BookFormat = extension === 'md' || extension === 'markdown' || extension === 'mdown' || extension === 'mkd'
        ? 'markdown'
        : 'txt'
      return {
        kind: 'novel',
        format,
        confidence: 0.92,
        evidence,
        pageCount: null,
      }
    }
    if (family === 'image') {
      evidence.push('未见可识别的图片文件头，按扩展名单张图片打开')
      return {
        kind: 'comic',
        format: 'image',
        confidence: 0.8,
        evidence,
        pageCount: 1,
      }
    }
    if (family === 'zip') {
      evidence.push('扩展名提示压缩容器，但文件头无法识别（可能损坏或分卷）')
      return unsupported('unknown', 0.3, evidence)
    }
    if (family === 'epub') {
      evidence.push('扩展名提示 EPUB，但文件头不是 ZIP（EPUB 本质是 ZIP）')
      return unsupported('unknown', 0.3, evidence)
    }

    evidence.push('文件头与扩展名均无法识别')
    return unsupported('unknown', 0.2, evidence)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    evidence.push(`解析失败：${message}`)
    return unsupported('unknown', 0.1, evidence)
  }
}
