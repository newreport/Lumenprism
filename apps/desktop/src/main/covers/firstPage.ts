/**
 * 取一本书的「第一页」。
 *
 * 封面与远程首页缓存共用这一份逻辑：两者要的是同一个东西
 * （一本漫画的第一张图 / 一个 EPUB 的封面 / 一张单图），
 * 差别只在「取到之后存到哪儿」——封面进 covers/，远程首页进 remote/。
 *
 * 抽出来的原因：远程源的首页缓存必须走完全相同的解析路径，
 * 否则会出现「本地能出封面、远程出不来」这种两套逻辑各自漂移的问题。
 */

import * as path from 'node:path'
import {
  extractZipEntry,
  imageEntries,
  isImageName,
  natCompare,
  openNovel,
  readMobiCover,
  readZipDirectory,
} from '@reader/core'
import type { BookItem, FileSystemProvider } from '@reader/core'

export interface FirstPage {
  bytes: Uint8Array
  /** 原始文件名，用于推断扩展名与 MIME */
  name: string
}

/**
 * 按书籍格式取出第一页的图片字节。
 *
 *  - folder：目录里按自然序的第一张图
 *  - image：单图本身就是第一页
 *  - zip / cbz：中央目录里的第一张图（不解整个包，只解这一个 entry）
 *  - epub：OPF 里声明的封面资源
 *  - pdf：首页要靠渲染器出图，这里取不到，返回 null
 */
export async function extractFirstPage(
  book: BookItem,
  provider: FileSystemProvider
): Promise<FirstPage | null> {
  if (book.format === 'epub') return extractEpubCover(book, provider)
  if (book.format === 'mobi' || book.format === 'azw3') return extractMobiCover(book, provider)
  if (book.format === 'zip' || book.format === 'cbz') return extractZipFirstImage(book, provider)
  if (book.format === 'folder') {
    const children = await provider.list(book.uri)
    // 用 core 的 `natCompare` 而不是 localeCompare：
    // 目录里的图就是**页序**，文件名常写成「第一页/第二页/第十页」，
    // localeCompare 走拼音会把「第十页」排到「第一页」前面 → 抽出来的封面是第十页。
    const first = children
      .filter((child) => !child.isDir && isImageName(child.name))
      .sort((a, b) => natCompare(a.name, b.name))[0]
    if (first === undefined) return null
    const bytes = await provider.readAll(first.uri)
    return { bytes, name: first.name }
  }
  if (book.format === 'image') {
    const bytes = await provider.readAll(book.uri)
    return { bytes, name: path.basename(book.relPath) }
  }
  // pdf 封面由渲染进程首屏渲染后回存；txt / unknown 无从抽起
  return null
}

async function extractEpubCover(
  book: BookItem,
  provider: FileSystemProvider
): Promise<FirstPage | null> {
  const stats = await provider.stat(book.uri)
  if (stats === null) return null
  const novel = await openNovel({
    name: path.basename(book.relPath),
    size: stats.size,
    range: (offset, length) => provider.readRange(book.uri, offset, length),
  })
  try {
    const resource = novel.coverResource
    if (resource === null) return null
    const blob = await novel.readResource(resource)
    if (blob === null) return null
    return { bytes: blob.data, name: resource }
  } finally {
    await novel.close().catch(() => undefined)
  }
}

async function extractMobiCover(
  book: BookItem,
  provider: FileSystemProvider
): Promise<FirstPage | null> {
  const stats = await provider.stat(book.uri)
  if (stats === null) return null
  const bytes = await readMobiCover(
    (offset, length) => provider.readRange(book.uri, offset, length),
    stats.size
  )
  if (bytes === null) return null
  return { bytes, name: 'cover.jpg' }
}

async function extractZipFirstImage(
  book: BookItem,
  provider: FileSystemProvider
): Promise<FirstPage | null> {
  const stats = await provider.stat(book.uri)
  if (stats === null) return null
  const range = (offset: number, length: number): Promise<Uint8Array> =>
    provider.readRange(book.uri, offset, length)
  const entries = await readZipDirectory(stats.size, range)
  const first = imageEntries(entries)[0]
  if (first === undefined) return null
  const bytes = await extractZipEntry(first, range)
  return { bytes, name: first.name }
}
