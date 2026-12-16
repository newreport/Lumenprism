import { IPC } from './channels'

/** B12：本地音频协议。track = 用户挂到书上的音轨；epub = EPUB 内嵌 Media Overlays 音频。 */
export const LPAUDIO_SCHEME = 'lpaudio'

export function audioTrackUrl(bookId: string, trackId: string): string {
  return `${LPAUDIO_SCHEME}://track/${encodeURIComponent(bookId)}/${encodeURIComponent(trackId)}`
}

export function epubAudioUrl(bookId: string, resource: string): string {
  return `${LPAUDIO_SCHEME}://epub/${encodeURIComponent(bookId)}/${encodeURIComponent(resource)}`
}

/**
 * B18：漫画页只读协议。
 *
 * 渲染层只拿 bookId + 页号，由主进程用 `ReaderService.getPage` 解析；
 * 磁盘路径、压缩包条目名、远程地址都不进入 URL。协议响应带主进程嗅探出的
 * Content-Type，`<img>` 可以直接加载，避免每次取图都走 IPC 拷一份字节。
 */
export const LPCOMIC_SCHEME = 'lpcomic'

/**
 * 书文件身份（体积 + mtime + 页数）。
 *
 * 只用来做缓存键，不参与取图：文件被替换后身份变化，`lpcomic://` 地址
 * 跟着换一代，渲染层的原图缓存和页尺寸缓存都必须作废。mtime 取整，
 * 避免不同文件系统小数位差异把同一文件算成两代。
 */
export function comicRevision(
  sizeBytes: number,
  mtime: number,
  pageCount: number | null | undefined
): string {
  return `${Math.max(0, Math.trunc(sizeBytes))}-${Math.max(0, Math.trunc(mtime))}-${Math.max(0, Math.trunc(pageCount ?? 0))}`
}

export function comicPageUrl(bookId: string, index: number, revision: string): string {
  return `${LPCOMIC_SCHEME}://page/${encodeURIComponent(bookId)}/${index}?v=${encodeURIComponent(revision)}`
}

/** B12：书籍级本地音轨。绝对路径不下发渲染层，播放走 lpaudio:// 协议。 */
export interface AudioTrack {
  id: string
  bookId: string
  name: string
  mediaType: string
  size: number
  addedAt: number
  /** 渲染层探测后回填的秒数；0 = 未知 */
  duration: number
  /** 直接塞给 <audio src> 的地址 */
  url: string
}

export interface TtsStatus {
  engine: 'system' | 'edge' | 'openai'
  /** 当前引擎是否具备可用条件（系统语音恒 true；edge 需要依赖；openai 需要地址 + key） */
  configured: boolean
  hasOpenAiKey: boolean
  message: string
}

/** 主进程合成结果：小段音频直接给 data URL，避免把文件写到用户目录。 */
export interface TtsSynthesisResult {
  audio: string
  mime: string
  chars: number
}
