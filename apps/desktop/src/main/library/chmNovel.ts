/**
 * CHM 帮助文档阅读：chmkit（MIT，纯 TypeScript/JS）解包 HTML 与资源。
 *
 * CHM 的 LZX 解压是同步的，主进程里不能对超大文件无限制地做：
 *  - 文件超过 64MB 直接拒绝；
 *  - 目录优先用 getTOC() 的顺序，缺失时退回 HTML 文件名自然序；
 *  - 页面数上限 3000，单页 HTML 上限 8MB；
 *  - 只读 `chm:` 资源，图片按需从 archive.readFile 取，不整包展开到磁盘。
 */

import { CHMKit, type CHMArchive, type NavigationEntry } from 'chmkit'
import type { NovelBlock, NovelSource, PageBlob } from '@reader/core'
import { buildBlockNovelSource, htmlToBlocks } from '@reader/core'
import { natCompare } from '@reader/core'

const MAX_CHM_BYTES = 64 * 1024 * 1024
const MAX_PAGES = 3000
const MAX_PAGE_HTML = 8 * 1024 * 1024
const MAX_RESOURCE_BYTES = 64 * 1024 * 1024

export interface ChmOpenOptions {
  bytes: Uint8Array
  fallbackTitle: string
}

function normalizeArchivePath(path: string): string {
  const parts: string[] = []
  for (const segment of path.replace(/\\/g, '/').split('/')) {
    if (segment.length === 0 || segment === '.') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return parts.join('/')
}

function resolveArchivePath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return normalizeArchivePath(target)
  return normalizeArchivePath(`${baseDir}/${target}`)
}

function pagePathOf(local: string): string {
  const hash = local.indexOf('#')
  return normalizeArchivePath(hash >= 0 ? local.slice(0, hash) : local)
}

function isHtmlPath(path: string): boolean {
  return /\.(?:x?html?|htm)$/i.test(path)
}

function flattenToc(entries: readonly NavigationEntry[], out: Array<{ path: string; title: string }>): void {
  for (const entry of entries) {
    const path = pagePathOf(entry.local ?? '')
    if (path.length > 0 && isHtmlPath(path)) out.push({ path, title: entry.name?.trim() || path })
    if (entry.children !== undefined && entry.children.length > 0) flattenToc(entry.children, out)
  }
}

function coverFromBlocks(blocks: NovelBlock[]): string | null {
  for (const block of blocks) {
    if (block.type === 'image' && block.resource !== undefined) return block.resource
  }
  return null
}

function rewriteImages(html: string, pagePath: string): string {
  const slash = pagePath.lastIndexOf('/')
  const baseDir = slash >= 0 ? pagePath.slice(0, slash) : ''
  return html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*["'])([^"']+)(["'])/gi,
    (whole: string, before: string, src: string, after: string) => {
      const raw = src.trim()
      if (raw.length === 0 || /^(?:data:|https?:|file:)/i.test(raw)) return whole
      const clean = raw.split('#')[0]?.split('?')[0] ?? raw
      const resolved = resolveArchivePath(baseDir, clean)
      return `${before}chm:${resolved}${after}`
    }
  )
}

export async function openChmNovel(options: ChmOpenOptions): Promise<NovelSource> {
  if (options.bytes.length > MAX_CHM_BYTES) throw new Error('CHM 文件超过 64MB，无法打开')
  let archive: CHMArchive | null = null
  try {
    archive = CHMKit.from(options.bytes, { maxFileSize: MAX_PAGE_HTML, maxCacheBytes: 24 * 1024 * 1024 })
    const files = archive.listFiles()
    const fileSet = new Set(files.map((name) => normalizeArchivePath(name)))
    const toc: Array<{ path: string; title: string }> = []
    try {
      flattenToc(archive.getTOC(), toc)
    } catch {
      // 目录损坏时仍可按 HTML 文件名顺序读
    }

    const pageMap = new Map<string, string>()
    for (const item of toc) {
      if (!pageMap.has(item.path) && fileSet.has(item.path)) pageMap.set(item.path, item.title)
    }
    if (pageMap.size === 0) {
      const htmlFiles = files
        .map((name) => normalizeArchivePath(name))
        .filter((name) => fileSet.has(name) && isHtmlPath(name))
        .sort((left, right) => natCompare(left, right))
      for (const path of htmlFiles) pageMap.set(path, path)
    }
    const pages = [...pageMap.entries()].slice(0, MAX_PAGES)
    if (pages.length === 0) throw new Error('CHM 中没有可读取的 HTML 页面')

    const blocks: NovelBlock[] = []
    let cover: string | null = null
    for (const [path, title] of pages) {
      let html: string
      try {
        html = archive.readHTML(path)
      } catch {
        blocks.push({ type: 'heading', text: title.slice(0, 120), level: 2 })
        blocks.push({ type: 'paragraph', text: '（本页读取失败）' })
        continue
      }
      if (html.length > MAX_PAGE_HTML) {
        blocks.push({ type: 'heading', text: title.slice(0, 120), level: 2 })
        blocks.push({ type: 'paragraph', text: '（本页超过 8MB，已跳过）' })
        continue
      }
      const pageBlocks = htmlToBlocks(rewriteImages(html, path))
      // 页面自带 h1/h2 时不再额外插 TOC 标题：否则会多出一个只有标题的空章节。
      const hasHeading = pageBlocks.some((block) => block.type === 'heading' && (block.level ?? 2) <= 2)
      if (!hasHeading) blocks.push({ type: 'heading', text: title.slice(0, 120), level: 2 })
      if (cover === null) cover = coverFromBlocks(pageBlocks)
      blocks.push(...pageBlocks)
    }

    const metadataTitle = (() => {
      try {
        return (archive?.getMetadata().title ?? '').trim()
      } catch {
        return ''
      }
    })()
    const title = metadataTitle || options.fallbackTitle
    const opened = archive
    if (opened === null) throw new Error('CHM 文档未打开')
    const source = buildBlockNovelSource({
      format: 'chm',
      title,
      author: null,
      language: null,
      blocks,
      fallbackTitle: options.fallbackTitle,
      coverResource: cover,
      readResource: async (name: string): Promise<PageBlob | null> => {
        if (!name.startsWith('chm:')) return null
        const path = normalizeArchivePath(name.slice(4))
        if (path.length === 0 || !opened.exists(path)) return null
        const size = opened.getFileSize(path)
        if (size > MAX_RESOURCE_BYTES) throw new Error('CHM 内资源超过 64MB，拒绝读取')
        const data = opened.readFile(path)
        return { data: new Uint8Array(data), mediaType: opened.getMimeType(path) || 'application/octet-stream' }
      }
    })
    return {
      ...source,
      async close(): Promise<void> {
        await source.close()
        opened.close()
      }
    }
  } catch (error) {
    try {
      archive?.close()
    } catch {
      // 已关闭
    }
    throw error
  }
}
