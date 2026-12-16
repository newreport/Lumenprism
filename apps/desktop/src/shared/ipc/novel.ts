import type { BookFormat, NovelBlock, NovelChapterMeta, NovelOverlayCue } from '@reader/core'

/** 小说打开结果：只带目录与元信息，章节正文按需再取。 */
export interface NovelOpenResult {
  bookId: string
  format: BookFormat
  title: string
  author: string | null
  chapters: NovelChapterMeta[]
  charCount: number | null
  encoding: string | null
  /** EPUB3 Media Overlays：有可播音频的章节号 */
  overlayChapters?: number[]
}

export interface NovelChapterResult {
  index: number
  title: string
  blocks: NovelBlock[]
  charCount: number
  /** EPUB3 Media Overlays；没有时省略，按纯文本阅读 */
  overlay?: NovelOverlayCue[]
}

/** 全书文本（B6 全书问答）：可能按上限截断，UI 必须在确认框里说明。 */
export interface NovelBookTextResult {
  text: string
  charCount: number
  chapters: number
  totalChapters: number
  truncated: boolean
}

/** 全书搜索命中的一处；offset 是章节扁平文本偏移，与标注锚点同口径。 */
export interface NovelSearchHit {
  chapterIndex: number
  chapterId: string
  chapterTitle: string
  offset: number
  length: number
  snippet: string
}

export interface NovelSearchResult {  query: string
  hits: NovelSearchHit[]
  /** 超过上限被截断时 true；UI 提示用户缩小关键词 */
  truncated: boolean
  /** 超过时间预算提前返回时 true；结果是部分的，UI 要明确提示 */
  timedOut: boolean
  /** 本次实际扫描的章节数 / 全书章节数 */
  scannedChapters: number
  totalChapters: number
  elapsedMs: number
}

/** 搜索进度（主进程 → 发起搜索的 webContents） */
export interface NovelSearchProgress {
  requestId: string
  scanned: number
  total: number
  hits: number
}
