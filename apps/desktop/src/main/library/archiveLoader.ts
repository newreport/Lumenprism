/**
 * RAR / CBR / 7z 解包（wasm，不依赖系统装 WinRAR / 7-Zip）。
 *
 * 设计取舍：
 *  - 只把**图片条目**读进内存，读完整本漫画后按页返回；RAR 的固实压缩不适合
 *    随机跳页逐条解，先整体解出图片是最稳的做法。
 *  - 设 512MB 原包 / 1GB 解压后 / 5000 页上限，防止压缩炸弹把主进程打爆。
 *  - 解包失败必须给人话：加密、损坏、wasm 不可用分别提示，不把 emscripten
 *    的英文堆栈直接丢给用户。
 */

import { readFileSync } from 'node:fs'
import * as path from 'node:path'
import { createExtractorFromData } from 'node-unrar-js'
import SevenZip from '7z-wasm'
import type { PageBlob, PageSource, RangeReader } from '@reader/core'
import { isImageName, mediaTypeForName, natCompare } from '@reader/core'

const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024
const MAX_EXTRACTED_BYTES = 1024 * 1024 * 1024
const MAX_IMAGES = 5000
const MAX_IMAGE_BYTES = 64 * 1024 * 1024
const CHUNK = 1024 * 1024

export type ArchiveFormat = 'rar' | 'cbr' | '7z'

export interface ArchiveImage {
  name: string
  data: Uint8Array
}

export interface ArchiveExtractResult {
  format: ArchiveFormat
  images: ArchiveImage[]
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function readAll(size: number, range: RangeReader): Promise<Uint8Array> {
  if (size > MAX_ARCHIVE_BYTES) {
    throw new Error(`压缩包 ${(size / 1024 / 1024).toFixed(0)}MB 超过 512MB 上限，请先解压或拆分`)
  }
  const out = new Uint8Array(size)
  let offset = 0
  while (offset < size) {
    const length = Math.min(CHUNK, size - offset)
    const piece = await range(offset, length)
    if (piece.length === 0) break
    out.set(piece.subarray(0, Math.min(piece.length, size - offset)), offset)
    offset += piece.length
  }
  if (offset !== size) throw new Error(`压缩包读取不完整（${offset}/${size} 字节）`)
  return out
}

function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

async function extractRar(bytes: Uint8Array): Promise<ArchiveImage[]> {
  let extractor: Awaited<ReturnType<typeof createExtractorFromData>>
  try {
    extractor = await createExtractorFromData({ data: exactArrayBuffer(bytes) })
  } catch (error) {
    throw new Error(`RAR 解包器初始化失败：${messageOf(error)}`)
  }

  let names: string[]
  try {
    const list = extractor.getFileList()
    names = []
    for (const header of list.fileHeaders) {
      if (header.flags.directory || !isImageName(header.name)) continue
      names.push(header.name)
      if (names.length > MAX_IMAGES) {
        throw new Error(`压缩包内图片超过 ${MAX_IMAGES} 张，疑似异常文件`)
      }
    }
  } catch (error) {
    throw new Error(`RAR 目录读取失败（可能加密或损坏）：${messageOf(error)}`)
  }
  if (names.length === 0) throw new Error('RAR 里没有图片，无法按漫画打开')

  const images: ArchiveImage[] = []
  let total = 0
  try {
    const result = extractor.extract({ files: names })
    for (const file of result.files) {
      const data = file.extraction
      if (data === undefined) continue
      if (data.length > MAX_IMAGE_BYTES) {
        throw new Error(`图片「${file.fileHeader.name}」解压后超过 64MB，拒绝打开`)
      }
      total += data.length
      if (total > MAX_EXTRACTED_BYTES) throw new Error('解压后总大小超过 1GB，拒绝打开')
      images.push({ name: file.fileHeader.name, data })
    }
  } catch (error) {
    if (messageOf(error).includes('超过')) throw error
    throw new Error(`RAR 解包失败（可能加密或损坏）：${messageOf(error)}`)
  }
  if (images.length === 0) throw new Error('RAR 解包后没有可显示的图片')
  images.sort((left, right) => natCompare(left.name, right.name))
  return images
}

let sevenZipModulePromise: Promise<Awaited<ReturnType<typeof SevenZip>>> | null = null

function wasmBinaryPath(): string {
  const packageJson = require.resolve('7z-wasm/package.json')
  return path.join(path.dirname(packageJson), '7zz.wasm')
}

async function loadSevenZip(): Promise<Awaited<ReturnType<typeof SevenZip>>> {
  if (sevenZipModulePromise !== null) return sevenZipModulePromise
  sevenZipModulePromise = (async () => {
    const wasmBinary = readFileSync(wasmBinaryPath()).buffer
    return SevenZip({
      wasmBinary,
      noFSInit: false,
      noExitRuntime: true,
      print: () => undefined,
      printErr: () => undefined
    })
  })()
  try {
    return await sevenZipModulePromise
  } catch (error) {
    sevenZipModulePromise = null
    throw new Error(`7z wasm 加载失败：${messageOf(error)}`)
  }
}

function walkFs(module: Awaited<ReturnType<typeof SevenZip>>, dir: string, out: string[]): void {
  for (const name of module.FS.readdir(dir)) {
    if (name === '.' || name === '..') continue
    const full = `${dir}/${name}`
    const stat = module.FS.stat(full)
    if (module.FS.isDir(stat.mode)) walkFs(module, full, out)
    else out.push(full)
  }
}

async function extract7z(bytes: Uint8Array): Promise<ArchiveImage[]> {
  const module = await loadSevenZip()
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const archive = `/in-${stamp}.7z`
  const outDir = `/out-${stamp}`
  try {
    module.FS.writeFile(archive, bytes)
    module.FS.mkdir(outDir)
    module.callMain(['x', archive, `-o${outDir}`, '-y', '-bd'])
    const files: string[] = []
    walkFs(module, outDir, files)
    const images: ArchiveImage[] = []
    let total = 0
    for (const file of files) {
      if (!isImageName(file)) continue
      const stat = module.FS.stat(file)
      if (stat.size > MAX_IMAGE_BYTES) throw new Error(`图片「${file}」解压后超过 64MB，拒绝打开`)
      total += stat.size
      if (total > MAX_EXTRACTED_BYTES) throw new Error('解压后总大小超过 1GB，拒绝打开')
      const data = module.FS.readFile(file)
      images.push({ name: file.slice(outDir.length + 1), data: new Uint8Array(data) })
      if (images.length > MAX_IMAGES) throw new Error(`压缩包内图片超过 ${MAX_IMAGES} 张，疑似异常文件`)
    }
    if (images.length === 0) throw new Error('7z 里没有图片，无法按漫画打开')
    images.sort((left, right) => natCompare(left.name, right.name))
    return images
  } catch (error) {
    const message = messageOf(error)
    if (message.includes('超过') || message.includes('没有图片')) throw error
    throw new Error(`7z 解包失败（可能加密或损坏）：${message}`)
  } finally {
    try {
      module.FS.unlink(archive)
    } catch {
      // 清理失败不影响结果
    }
    try {
      module.FS.rmdir(outDir)
    } catch {
      // 目录里还有文件时 rmdir 会失败，交给下次进程回收
    }
  }
}

export async function readArchiveImages(args: {
  format: ArchiveFormat
  size: number
  range: RangeReader
}): Promise<ArchiveExtractResult> {
  const bytes = await readAll(args.size, args.range)
  const images = args.format === '7z' ? await extract7z(bytes) : await extractRar(bytes)
  return { format: args.format, images }
}

/** 把解包后的图片数组包成 PageSource；页面数据已在内存，getPage 只做边界检查。 */
export async function createArchivePageSource(args: {
  format: ArchiveFormat
  size: number
  range: RangeReader
}): Promise<PageSource> {
  const { images } = await readArchiveImages(args)
  return {
    pageCount: images.length,
    format: args.format,
    async getPage(index: number): Promise<PageBlob> {
      const image = images[index]
      if (image === undefined) throw new RangeError(`页码 ${index} 越界（共 ${images.length} 页）`)
      return { data: image.data, mediaType: mediaTypeForName(image.name) }
    },
    async close(): Promise<void> {
      images.length = 0
    }
  }
}
