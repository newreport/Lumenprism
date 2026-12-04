/**
 * 小说内核契约（@reader/core 公共类型）。
 *
 * 容器解析与章节切分只有这一份实现，渲染由 apps/desktop 的 React 层负责，
 * 但「容器怎么解、章怎么切、段落是什么」必须只有一份实现。
 *
 * 设计原则与 PageSource 对齐：
 *  - 打开一次返回句柄，按章惰性读取，不整包解压进内存；
 *  - 只输出结构化块，不输出 HTML，避免把清洗责任漏给每个渲染端；
 *  - 图片以「资源名」引用，由宿主通过 readResource 取字节。
 */

import type { PageBlob } from '../types'
import type { RangeReader } from '../provider'

export type NovelBlockType = 'paragraph' | 'heading' | 'quote' | 'image' | 'divider' | 'pre'

/** 一段保留样式的行内文字（`<span style>` / `<font>` / `<b>` 等）。 */
export interface NovelRunStyle {
  color?: string
  background?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  fontFamily?: string
  fontSize?: string
}

export interface NovelRun extends NovelRunStyle {
  text: string
}

export interface NovelBlock {
  type: NovelBlockType
  /** 纯文本；image 块里为替代文本，可能为空 */
  text: string
  /** heading 的层级 1..6 */
  level?: number
  /** image 块：容器内资源相对路径，渲染端用 readResource 取字节 */
  resource?: string
  /** pre 块：Markdown 围栏后的语言标记（js / ts / python / json / html / css / bash） */
  language?: string
  /**
   * 行内样式切片。可选：纯文本章节 / TXT 没有样式；有样式时文字仍以
   * `text` 为准（搜索、进度、TTS 都读 `text`，`runs` 只影响绘制）。
   */
  runs?: NovelRun[]
}

export interface NovelChapterMeta {
  index: number
  title: string
  /** 容器内定位串。EPUB 为 href，TXT/纯文本包为 'txt:<offset>' */
  id: string
}

/**
 * EPUB3 Media Overlays 的一条对齐单元（SMIL `<par>`）。
 *
 * `audio` 是容器内音频资源名，由宿主注册成可播放 URL；`clipBegin/clipEnd`
 * 是相对音频文件起点的秒数。`text` 是从 XHTML 对应 id 元素提取的纯文本，
 * 只用于渲染端「按文字找段落」，不是锚点真值（锚点仍是 XHTML id）。
 */
export interface NovelOverlayCue {
  id: string
  text: string
  audio: string
  clipBegin: number
  clipEnd: number
}

export type NovelContainerFormat =
  | 'epub'
  | 'txt'
  | 'markdown'
  | 'html'
  | 'fb2'
  | 'docx'
  | 'zip'
  | 'mobi'
  | 'pptx'
  | 'ppt'
  | 'rtf'
  | 'mhtml'
  | 'umd'
  | 'chm'
  | 'unknown'

export interface NovelBookMeta {
  format: NovelContainerFormat
  title: string
  author: string | null
  language: string | null
  chapters: NovelChapterMeta[]
  /** 全书字符数（估算，用于总进度换算）；未知为 null */
  charCount: number | null
  /** TXT 探测到的编码名（UTF-8 / GBK / UTF-16LE …），EPUB 为 null */
  encoding: string | null
  /** 有可用 Media Overlays 的章节号（音频文件缺失的章不在此列，按纯文本降级） */
  overlayChapters?: number[]
}

export interface NovelChapterContent {
  index: number
  title: string
  blocks: NovelBlock[]
  charCount: number
  /** EPUB3 Media Overlays；没有时省略，渲染端按普通文本处理 */
  overlay?: NovelOverlayCue[]
}

/** 打开后可反复读取的容器句柄。close 之后不得再调用 readChapter。 */
export interface NovelSource {
  readonly meta: NovelBookMeta
  /** 封面资源名（EPUB 容器内路径）；没有封面为 null */
  readonly coverResource: string | null
  readChapter(index: number): Promise<NovelChapterContent>
  /** 读取容器内资源（章节内嵌图片），不存在返回 null */
  readResource(name: string): Promise<PageBlob | null>
  close(): Promise<void>
}

export interface OpenNovelOptions {
  /** 文件名（含扩展名）：用于判定容器类型与封面扩展名推断 */
  name: string
  size: number
  range: RangeReader
  /** TXT / Markdown 的自定义章节标题正则（空 = 内置规则） */
  chapterPattern?: string
}
