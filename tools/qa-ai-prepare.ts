/**
 * B6 验收沙箱：生成 TXT 小说、PDF、StarDict 词典，并用真实 Scanner 落库。
 *
 * 跑法（必须用 Electron，better-sqlite3 是 Electron ABI）：
 *   npx esbuild tools/qa-ai-prepare.ts --bundle --platform=node --format=cjs \
 *     --outfile=.tmp/qa-ai-prepare.cjs --external:electron --external:better-sqlite3
 *   electron .tmp/qa-ai-prepare.cjs
 *
 * 只写 .tmp/qa-ai-*。
 */

import { app } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { LibraryStore, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { Scanner } from '../apps/desktop/src/main/library/scanner'

const REPO = process.cwd()
const SRC = path.join(REPO, '.tmp', 'qa-ai-src')
const DATA = path.join(REPO, '.tmp', 'qa-ai-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-ai-userdata')
const DICTS = path.join(REPO, '.tmp', 'qa-ai-dicts')
const MANIFEST = path.join(REPO, '.tmp', 'qa-ai-manifest.json')

function reset(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

async function makePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.setTitle('B6 QA PDF')
  for (let index = 1; index <= 3; index += 1) {
    const page = doc.addPage([400, 600])
    page.drawText(`B6 PDF page ${index} marker`, {
      x: 40,
      y: 540,
      size: 14,
      font,
      color: rgb(0.1, 0.1, 0.1)
    })
  }
  return Buffer.from(await doc.save())
}

function u32(value: number): Buffer {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(value, 0)
  return out
}

function makeStarDict(): void {
  const entries = [
    { word: 'alpha', text: '<b>Alpha</b><br>first entry' },
    { word: 'beta', text: 'Beta second entry' }
  ]
  const dict = Buffer.concat(entries.map((entry) => Buffer.from(entry.text, 'utf8')))
  const idxParts: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const text = Buffer.from(entry.text, 'utf8')
    idxParts.push(Buffer.from(entry.word, 'utf8'), Buffer.from([0]), u32(offset), u32(text.length))
    offset += text.length
  }
  const ifo = [
    "StarDict's dict ifo file",
    'version=2.4.2',
    'bookname=QA Dictionary',
    'author=QA',
    'wordcount=2',
    'idxoffsetbits=32',
    'sametypesequence=m',
    ''
  ].join('\n')
  fs.writeFileSync(path.join(DICTS, 'qa-dictionary.ifo'), ifo, 'utf8')
  fs.writeFileSync(path.join(DICTS, 'qa-dictionary.idx'), Buffer.concat(idxParts))
  fs.writeFileSync(path.join(DICTS, 'qa-dictionary.dict'), dict)
}

async function main(): Promise<void> {
  reset(SRC)
  reset(DATA)
  reset(USERDATA)
  reset(DICTS)
  fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })

  const novelDir = path.join(SRC, 'novel')
  fs.mkdirSync(novelDir, { recursive: true })
  fs.writeFileSync(
    path.join(novelDir, 'story.txt'),
    [
      '第一章 起点',
      '',
      '这是第一章的正文，用来验证划词翻译只发送选中的文字。',
      '第二段继续讲主人公走进旧城。',
      '',
      '第二章 转折',
      '',
      '第二章标记词：月光落在旧城墙上。',
      '这一章用来验证全书问答能读到后面的章节。',
      '',
      '第三章 结尾',
      '',
      '这是第三章的结尾。',
      ''
    ].join('\n'),
    'utf8'
  )

  const pdfDir = path.join(SRC, 'pdf')
  fs.mkdirSync(pdfDir, { recursive: true })
  fs.writeFileSync(path.join(pdfDir, 'qa.pdf'), await makePdf())

  makeStarDict()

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
  store.addSource({ id: sourceId, kind: 'local', label: 'B6 沙箱', uri: SRC, createdAt: Date.now() })
  const result = await scanner.scan(sourceId)
  store.flush()
  console.log(`  扫描：${result.scanned} 项 / comic ${result.comic} / novel ${result.novel}`)
  for (const warning of result.warnings) console.log(`  ⚠ ${warning}`)
  const books = store.listBooksOfSource(sourceId)
  const manifest = {
    generatedBy: 'tools/qa-ai-prepare.ts',
    srcDir: SRC,
    dataDir: DATA,
    userData: USERDATA,
    dictionaryDir: DICTS,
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
  fs.writeFileSync(
    path.join(DATA, 'settings.json'),
    JSON.stringify({ version: 2, locale: 'zh-Hans', dictionaryDir: DICTS }, null, 2),
    'utf8'
  )
  console.log(`  manifest: ${MANIFEST}（${books.length} 本）`)
  for (const book of books) console.log(`    ${book.relPath} → ${book.id} ${book.format} ${book.kind}`)
  store.close()
}

app.setPath('userData', USERDATA)
app.disableHardwareAcceleration()
process.env.LUMENPRISM_DATA_DIR = DATA

void app.whenReady().then(async () => {
  try {
    await main()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
