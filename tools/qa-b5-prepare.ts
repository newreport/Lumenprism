/**
 * B5 验收沙箱：生成 PDF / 跨页漫画 / GIF / 动态 WebP，并用真实 Scanner 落库。
 *
 * 跑法（必须用 Electron，better-sqlite3 是 Electron ABI）：
 *   npx esbuild tools/qa-b5-prepare.ts --bundle --platform=node --format=cjs \
 *     --outfile=.tmp/qa-b5-prepare.cjs --external:electron --external:better-sqlite3
 *   electron .tmp/qa-b5-prepare.cjs
 *
 * 只写 .tmp/qa-b5-src、.tmp/qa-b5-data、.tmp/qa-b5-manifest.json。
 */

import { app } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import * as https from 'node:https'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { LibraryStore, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { Scanner } from '../apps/desktop/src/main/library/scanner'

const REPO = process.cwd()
const SRC = path.join(REPO, '.tmp', 'qa-b5-src')
const DATA = path.join(REPO, '.tmp', 'qa-b5-data')
const MANIFEST = path.join(REPO, '.tmp', 'qa-b5-manifest.json')
const ASSETS = path.join(REPO, '.tmp', 'qa-b5-assets')

/* ───────────────────────── PNG（合法真彩，尺寸可控） ───────────────────────── */

const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[n] = value >>> 0
  }
  return table
})()

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 0xff] as number)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, checksum])
}

function makePng(width: number, height: number, seed: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((width * 3 + 1) * height)
  let cursor = 0
  for (let y = 0; y < height; y += 1) {
    raw[cursor] = 0
    cursor += 1
    for (let x = 0; x < width; x += 1) {
      raw[cursor] = (x * 37 + seed * 11) & 0xff
      raw[cursor + 1] = (y * 53 + seed * 7) & 0xff
      raw[cursor + 2] = (x * y + seed * 29) & 0xff
      cursor += 3
    }
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/* ───────────────────────── 两帧 GIF（2×2，黑/白交替） ───────────────────────── */

function lzwPack(codes: number[], minCodeSize: number): Buffer {
  const width = minCodeSize + 1
  const bytes: number[] = []
  let buffer = 0
  let bits = 0
  for (const code of codes) {
    buffer |= code << bits
    bits += width
    while (bits >= 8) {
      bytes.push(buffer & 0xff)
      buffer >>>= 8
      bits -= 8
    }
  }
  if (bits > 0) bytes.push(buffer & 0xff)
  return Buffer.from(bytes)
}

function gifFrame(colorIndex: number, delayCentiseconds: number): Buffer {
  const gce = Buffer.from([0x21, 0xf9, 0x04, 0x04, delayCentiseconds & 0xff, (delayCentiseconds >> 8) & 0xff, 0x00, 0x00])
  const descriptor = Buffer.from([0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00])
  const minCode = Buffer.from([0x02])
  const data = lzwPack([4, colorIndex, colorIndex, colorIndex, colorIndex, 5], 2)
  const block = Buffer.concat([Buffer.from([data.length]), data, Buffer.from([0x00])])
  return Buffer.concat([gce, descriptor, minCode, block])
}

function makeAnimatedGif(): Buffer {
  const header = Buffer.from('GIF89a', 'ascii')
  const screen = Buffer.from([0x02, 0x00, 0x02, 0x00, 0x80, 0x00, 0x00])
  const palette = Buffer.from([0x00, 0x00, 0x00, 0xff, 0xff, 0xff])
  const loop = Buffer.concat([
    Buffer.from([0x21, 0xff, 0x0b]),
    Buffer.from('NETSCAPE2.0', 'ascii'),
    Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00])
  ])
  return Buffer.concat([header, screen, palette, loop, gifFrame(0, 30), gifFrame(1, 30), Buffer.from([0x3b])])
}

/* ───────────────────────── PDF ───────────────────────── */

async function makePdf(title: string, pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.setTitle(title)
  for (let index = 1; index <= pages; index += 1) {
    const page = doc.addPage([400, 600])
    page.drawText(`${title} - page ${index}`, { x: 40, y: 540, size: 18, font, color: rgb(0.1, 0.1, 0.1) })
    page.drawRectangle({ x: 40, y: 80, width: 320, height: 400, borderColor: rgb(0.4, 0.4, 0.4), borderWidth: 1 })
  }
  return Buffer.from(await doc.save())
}

function download(url: string, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(target)
    const request = https.get(url, { timeout: 20000 }, (response) => {
      if (response.statusCode !== 200) {
        file.close()
        reject(new Error(`HTTP ${response.statusCode ?? 0}`))
        return
      }
      response.pipe(file)
      file.on('finish', () => file.close(() => resolve()))
    })
    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', (error) => {
      file.close()
      reject(error)
    })
  })
}

function reset(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

async function main(): Promise<void> {
  reset(SRC)
  reset(DATA)
  fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })
  fs.mkdirSync(ASSETS, { recursive: true })

  const pdfDir = path.join(SRC, 'pdf')
  fs.mkdirSync(pdfDir, { recursive: true })
  fs.writeFileSync(path.join(pdfDir, 'alpha.pdf'), await makePdf('Alpha', 4))
  fs.writeFileSync(path.join(pdfDir, 'beta.pdf'), await makePdf('Beta', 3))

  const spreadDir = path.join(SRC, 'comic', '跨页样本')
  fs.mkdirSync(spreadDir, { recursive: true })
  fs.writeFileSync(path.join(spreadDir, '001.png'), makePng(1200, 750, 1))
  fs.writeFileSync(path.join(spreadDir, '002.gif'), makeAnimatedGif())
  fs.writeFileSync(path.join(spreadDir, '003.png'), makePng(600, 900, 3))

  const animatedDir = path.join(SRC, 'comic', '动图样本')
  fs.mkdirSync(animatedDir, { recursive: true })
  fs.writeFileSync(path.join(animatedDir, '001.gif'), makeAnimatedGif())
  const webpTarget = path.join(animatedDir, '002.webp')
  const cachedWebp = path.join(ASSETS, 'animated.webp')
  if (!fs.existsSync(cachedWebp) || fs.statSync(cachedWebp).size < 1024) {
    console.log('  下载官方动态 WebP 样本…')
    await download('https://www.gstatic.com/webp/animated/1.webp', cachedWebp)
  }
  fs.copyFileSync(cachedWebp, webpTarget)
  fs.writeFileSync(path.join(animatedDir, '003.png'), makePng(600, 900, 5))

  const providers = new Map<string, ReturnType<typeof createLocalProvider>>()
  const getProvider = (source: { uri: string }): ReturnType<typeof createLocalProvider> => {
    let provider = providers.get(source.uri)
    if (provider === undefined) {
      provider = createLocalProvider(source.uri)
      providers.set(source.uri, provider)
    }
    return provider
  }
  const coverStub = {
    pathOf: async (): Promise<string | null> => null,
    ensure: async (): Promise<boolean> => false,
    remove: async (): Promise<void> => undefined,
    ingest: async (): Promise<string | null> => null,
    stats: async (): Promise<{ count: number; bytes: number }> => ({ count: 0, bytes: 0 })
  }

  const store = new LibraryStore(DATA)
  const scanner = new Scanner({ store, getProvider, coverService: coverStub as never, emit: () => undefined })
  const sourceId = sourceIdFor('local', SRC)
  store.addSource({ id: sourceId, kind: 'local', label: 'B5 沙箱', uri: SRC, createdAt: Date.now() })
  const result = await scanner.scan(sourceId)
  store.flush()
  console.log(`  扫描：${result.scanned} 项 / comic ${result.comic} / novel ${result.novel}`)
  for (const warning of result.warnings) console.log(`  ⚠ ${warning}`)
  const books = store.listBooksOfSource(sourceId)
  const manifest = {
    generatedBy: 'tools/qa-b5-prepare.ts',
    srcDir: SRC,
    dataDir: DATA,
    sourceId,
    books: books.map((book) => ({
      id: book.id,
      relPath: book.relPath,
      title: book.title,
      format: book.format,
      kind: book.kind,
      pageCount: book.pageCount
    }))
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2), 'utf8')
  console.log(`  manifest: ${MANIFEST}（${books.length} 本）`)
  for (const book of books) console.log(`    ${book.relPath} → ${book.id} ${book.format} ${book.kind}`)
  store.close()
}

void app.whenReady().then(async () => {
  try {
    await main()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
