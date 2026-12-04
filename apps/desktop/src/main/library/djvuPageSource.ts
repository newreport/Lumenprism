/**
 * DjVu 页源：djvu-rs（MIT，纯 Rust WASM）按页渲染成 PNG。
 *
 * 为什么不引入原生依赖：
 *  - djvu-rs 是 WebAssembly，Node/Electron 主进程可直接加载；
 *  - WASM 返回 RGBA，由本目录的 pngEncode 手写最小 PNG；
 *  - 打开用 WasmLazyDocument 的 Range 回调，远程大文件只拉当前页；
 *  - 渲染失败只影响当前页，close() 释放 WASM 文档与页缓存。
 */

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PageSource, RangeReader } from '@reader/core'
import type { PageBlob } from '@reader/core'
import { encodePng } from './pngEncode'

export interface DjvuPageSourceOptions {
  size: number
  range: RangeReader
}

interface DjvuPixmap {
  width(): number
  height(): number
  to_bytes(): Uint8ClampedArray
  free(): void
}

interface DjvuLazyDocument {
  page_count(): number
  page_info(index: number): Promise<Uint32Array>
  render_page(index: number, dpi: number): Promise<DjvuPixmap>
  free(): void
}

interface DjvuPage {
  width_at(dpi: number): number
  height_at(dpi: number): number
  render(dpi: number): Uint8ClampedArray
  free(): void
}

interface DjvuDocument {
  page_count(): number
  page(index: number): DjvuPage
  free(): void
}

interface DjvuModule {
  default(input?: string | URL | Uint8Array): Promise<unknown>
  wasmSimd128Supported(): boolean
  WasmLazyDocument?: { open(size: number, fetch: (offset: number, length: number) => Promise<Uint8Array>): Promise<DjvuLazyDocument> }
  WasmDocument?: { from_bytes(bytes: Uint8Array): DjvuDocument }
}

let modulePromise: Promise<DjvuModule> | null = null

const SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
  0x03, 0x02, 0x01, 0x00,
  0x0a, 0x16, 0x01, 0x14, 0x00, 0xfd, 0x0c,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x0b
])

function simdSupported(): boolean {
  try {
    const wasm = (globalThis as unknown as {
      WebAssembly?: { validate(bytes: Uint8Array): boolean }
    }).WebAssembly
    return wasm !== undefined && wasm.validate(SIMD_PROBE)
  } catch {
    return false
  }
}

function packageEntry(): string {
  const require = createRequire(__filename)
  const entry = require.resolve('djvu-rs')
  // 打包后整个 djvu-rs 在 app.asar.unpacked：ESM 的 import() 不认 asar 虚拟路径，
  // 统一换成真实文件 URL，避免「开发能跑、安装包白屏」。
  return entry.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

function wasmPath(variant: 'simd128' | 'scalar'): string {
  const path = join(dirname(packageEntry()), variant, 'djvu_rs_bg.wasm')
  const unpacked = path.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
  return existsSync(unpacked) ? unpacked : path
}

async function loadDjvuModule(): Promise<DjvuModule> {
  if (modulePromise === null) {
    modulePromise = (async () => {
      const module = (await import(pathToFileURL(packageEntry()).href)) as unknown as DjvuModule
      const variant = simdSupported() ? 'simd128' : 'scalar'
      // 传字节而不是路径：Node 的 fetch 不认 Windows 文件路径，wasm-bindgen
      // 只有在拿到 BufferSource 时才会直接走 WebAssembly.instantiate。
      await module.default(readFileSync(wasmPath(variant)))
      if (module.WasmLazyDocument === undefined && module.WasmDocument === undefined) {
        throw new Error('DjVu 解码器初始化失败：WASM 导出为空')
      }
      return module
    })()
  }
  return modulePromise
}

async function readExact(range: RangeReader, offset: number, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length)
  let filled = 0
  while (filled < length) {
    const chunk = await range(offset + filled, length - filled)
    if (chunk.length === 0) throw new Error(`DjVu 读取中断（需要 ${length} 字节，只读到 ${filled}）`)
    out.set(chunk.subarray(0, Math.min(chunk.length, length - filled)), filled)
    filled += Math.min(chunk.length, length - filled)
  }
  return out
}

const TARGET_DPI = 150
const MAX_CACHE_PAGES = 4

export async function createDjvuPageSource(options: DjvuPageSourceOptions): Promise<PageSource> {
  if (!Number.isFinite(options.size) || options.size <= 0) throw new Error('DjVu 文件为空')
  const module = await loadDjvuModule()
  let lazy: DjvuLazyDocument | null = null
  let eager: DjvuDocument | null = null
  let total = 0
  let closed = false

  if (module.WasmLazyDocument !== undefined) {
    try {
      lazy = await module.WasmLazyDocument.open(options.size, (offset, length) => readExact(options.range, offset, length))
      total = lazy.page_count()
    } catch {
      lazy = null
    }
  }
  if (lazy === null) {
    // 远程 Range 失败 / 旧版本导出缺失时退回整包解码，仍是 WASM，不引入原生依赖。
    if (module.WasmDocument === undefined) throw new Error('DjVu 解码器不可用')
    const bytes = await readExact(options.range, 0, options.size)
    eager = module.WasmDocument.from_bytes(bytes)
    total = eager.page_count()
  }
  if (total <= 0) throw new Error('DjVu 文档没有页面')

  const cache = new Map<number, PageBlob>()

  const renderLazy = async (index: number): Promise<PageBlob> => {
    if (lazy === null) throw new Error('DjVu 惰性解码器未打开')
    const info = await lazy.page_info(index)
    void info
    const pixmap = await lazy.render_page(index, TARGET_DPI)
    try {
      const width = pixmap.width()
      const height = pixmap.height()
      const data = Buffer.from(pixmap.to_bytes())
      return { data: encodePng(width, height, data), mediaType: 'image/png' }
    } finally {
      pixmap.free()
    }
  }

  const renderEager = async (index: number): Promise<PageBlob> => {
    if (eager === null) throw new Error('DjVu 文档未打开')
    const page = eager.page(index)
    try {
      const width = page.width_at(TARGET_DPI)
      const height = page.height_at(TARGET_DPI)
      const rgba = page.render(TARGET_DPI)
      return { data: encodePng(width, height, new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)), mediaType: 'image/png' }
    } finally {
      page.free()
    }
  }

  async function loadPage(index: number): Promise<PageBlob> {
    if (closed) throw new Error('DjVu 文档已关闭')
    if (!Number.isInteger(index) || index < 0 || index >= total) {
      throw new RangeError(`页码 ${index} 越界（共 ${total} 页）`)
    }
    const cached = cache.get(index)
    if (cached !== undefined) {
      cache.delete(index)
      cache.set(index, cached)
      return cached
    }
    const blob = lazy !== null ? await renderLazy(index) : await renderEager(index)
    cache.set(index, blob)
    while (cache.size > MAX_CACHE_PAGES) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
    return blob
  }

  return {
    pageCount: total,
    format: 'djvu',
    getPage: loadPage,
    async getPageSize(index: number): Promise<{ width: number; height: number } | null> {
      if (closed) return null
      if (!Number.isInteger(index) || index < 0 || index >= total) return null
      if (lazy !== null) {
        const info = await lazy.page_info(index)
        const width = Number(info[0] ?? 0)
        const height = Number(info[1] ?? 0)
        return width > 0 && height > 0 ? { width, height } : null
      }
      if (eager === null) return null
      const page = eager.page(index)
      try {
        return { width: page.width_at(TARGET_DPI), height: page.height_at(TARGET_DPI) }
      } finally {
        page.free()
      }
    },
    async warmup(count: number): Promise<void> {
      const limit = Math.min(Math.max(0, Math.trunc(count)), total)
      for (let index = 0; index < limit; index += 1) {
        try {
          await loadPage(index)
        } catch {
          // 单页解码失败不阻断打开，翻到该页时再报错
        }
      }
    },
    async close(): Promise<void> {
      if (closed) return
      closed = true
      cache.clear()
      lazy?.free()
      eager?.free()
      lazy = null
      eager = null
    }
  }
}
