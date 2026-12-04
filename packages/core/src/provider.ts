import type { MountKind, PageBlob, ProviderEntry } from './types'
import type { ImageSize } from './comic/imageSize'

/**
 * 宿主能力 Port。每端各写一个 Adapter：
 *  - 桌面：Node fs（local）/ smb2 / basic-ftp / webdav
 *  - 移动：RN 原生模块（SMB/FTP）/ fetch（webdav）/ SAF（local）
 *
 * 契约要求：
 *  1. 所有 uri 必须是本 Provider 能再次解析的字符串，不得依赖进程内状态。
 *  2. readRange 必须支持任意 offset，远程源靠它做 Range 抽样，禁止整包下载。
 *  3. 出错一律 throw Error，message 面向用户可读；由调用方决定是否降级。
 *  4. uri 的含义由实现自己定（local 用 lp://local/<encoded>），但同一 Provider
 *     内必须自洽：uriFor(relPath) 与 relPathOf(uri) 互为逆运算。
 */
export interface FileSystemProvider {
  readonly id: string
  readonly kind: MountKind
  /**
   * 是否支持写操作（删除 / 重命名 / 移动）。
   * local 与三种网络协议都支持；只读挂载的实现把它置 false，
   * UI 据此隐藏「删除 / 重命名 / 移动」入口，而不是点了才报错。
   */
  readonly writable: boolean
  /** 挂载根自身的 uri。列目录、算「移动到根目录」都要用它。 */
  readonly rootUri: string
  /** relPath → uri（与 relPathOf 互为逆运算） */
  uriFor(relPath: string): string
  /** uri → relPath（`/` 分隔，根为空串） */
  relPathOf(uri: string): string
  /** 列出目录（不递归）。调用方负责递归与深度限制。 */
  list(dirUri: string): Promise<ProviderEntry[]>
  /** 不存在返回 null，而不是 throw —— 文件被删是常态。 */
  stat(uri: string): Promise<ProviderEntry | null>
  /** 读取指定区间；越界时返回实际可用长度，短读由调用方判断。 */
  readRange(uri: string, offset: number, length: number): Promise<Uint8Array>
  /** 一次性读完（仅用于小文件 / 文本）。大文件必须走 readRange。 */
  readAll(uri: string): Promise<Uint8Array>
  /** 删除文件或整个目录。不可用时 throw。 */
  delete?(uri: string): Promise<void>
  /** 同级重命名：只改最后一段名字，返回新 uri。 */
  rename?(uri: string, newName: string): Promise<string>
  /** 移到同挂载点的另一个目录，返回新 uri。 */
  move?(uri: string, destDirUri: string): Promise<string>
}

/** 从某个字节偏移读取的一段数据。ZIP/PDF 解析都基于它工作。 */
export type RangeReader = (offset: number, length: number) => Promise<Uint8Array>

/**
 * 统一页源：把 ZIP/CBZ、图片目录、PDF、EPUB 全部归一成
 * 「有 pageCount，能按序号取一张图/一段文字」。
 * 渲染内核只认这个接口，不关心底层容器。
 */
export interface PageSource {
  readonly pageCount: number
  /** 容器格式，UI 据此决定翻页动效 */
  readonly format: string
  getPage(index: number): Promise<PageBlob>
  /**
   * 只读一页图片的头部（最多 maxBytes），供后台解析宽高比。
   *
   * 不实现时调用方回落到 `getPage`；实现了就应该在压缩包里“膨胀到够读文件头就停”，
   * 不要把整页解压出来。
   */
  getPageHeader?(index: number, maxBytes: number): Promise<Uint8Array>
  /**
   * 页源自己已经知道像素尺寸时直接给（目前是 DjVu 的 page_info）。
   * 返回 null 表示未知，调用方继续用图片头 / `<img>` 解码。
   */
  getPageSize?(index: number): Promise<ImageSize | null>
  /** 预热：打开时批量取前 N 页，避免首屏白屏 */
  warmup?(count: number): Promise<void>
  close(): Promise<void>
}
