/**
 * B12 听书与互操作验收：EPUB3 Media Overlays、本地音轨、Edge/OpenAI TTS、
 * 只读 OPDS 服务端、笔记导出。
 *
 * 不依赖 Electron；需要真实网络/HTTP 的部分全部在本机起临时服务。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { strToU8, zipSync } from 'fflate'
import {
  ANNOTATION_EXPORT_FORMATS,
  exportAnnotations,
  openNovel,
  type Annotation,
  type AnnotationExportEntry,
  type BookItem,
  type FileSystemProvider,
  type SourceRecord
} from '@reader/core'
import { AudioTrackService } from '../apps/desktop/src/main/audio/audioTrackService'
import { TtsService } from '../apps/desktop/src/main/tts/ttsService'
import { OpdsServer } from '../apps/desktop/src/main/opds/opdsServer'
import type { OpdsServerSettings } from '../apps/desktop/src/main/opds/opdsServer'
import { NotesExportService } from '../apps/desktop/src/main/notes/notesExportService'

let pass = 0
let fail = 0

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    pass += 1
    console.log(`  PASS  ${label}`)
  } else {
    fail += 1
    console.error(`  FAIL  ${label}${detail.length > 0 ? ` — ${detail}` : ''}`)
  }
}

function equal<T>(label: string, actual: T, expected: T): void {
  check(label, Object.is(actual, expected), `期望 ${String(expected)}，实际 ${String(actual)}`)
}

function section(title: string): void {
  console.log(`\n${title}`)
}

function readerOf(bytes: Uint8Array): (offset: number, length: number) => Promise<Uint8Array> {
  return async (offset, length) => bytes.subarray(offset, offset + length)
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function listen(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<{
  port: number
  close(): Promise<void>
}> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler)
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        port,
        close: () => new Promise<void>((done) => server.close(() => done()))
      })
    })
  })
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

/* ───────────── EPUB3 fixture ───────────── */

function makeEpub(): Uint8Array {
  const files: Record<string, Uint8Array> = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    ),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>有声测试书</dc:title><dc:creator>测试作者</dc:creator><dc:language>zh-CN</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="smil1" href="ch1.smil" media-type="application/smil+xml"/>
    <item id="smil2" href="ch2.smil" media-type="application/smil+xml"/>
    <item id="audio1" href="audio/ch1.mp3" media-type="audio/mpeg"/>
    <item id="audio2" href="audio/missing.mp3" media-type="audio/mpeg"/>
  </manifest>
  <spine>
    <itemref idref="ch1" media-overlay="smil1"/>
    <itemref idref="ch2" media-overlay="smil2"/>
  </spine>
</package>`),
    'OEBPS/ch1.xhtml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第一章</h1><p id="p1">第一句。</p><p id="p2">第二句。</p></body></html>'
    ),
    'OEBPS/ch2.xhtml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第二章</h1><p id="p3">音频缺失。</p></body></html>'
    ),
    'OEBPS/ch1.smil': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><seq>
  <par><text src="ch1.xhtml#p1"/><audio src="audio/ch1.mp3" clipBegin="0:00:01.500" clipEnd="2.25s"/></par>
  <par><text src="ch1.xhtml#p2"/><audio src="audio/ch1.mp3" clipBegin="3s" clipEnd="00:00:05.250"/></par>
</seq></body></smil>`),
    'OEBPS/ch2.smil': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><seq>
  <par><text src="ch2.xhtml#p3"/><audio src="audio/missing.mp3" clipBegin="0s" clipEnd="1s"/></par>
</seq></body></smil>`),
    'OEBPS/audio/ch1.mp3': Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00])
  }
  return zipSync(files)
}

/* ───────────── 轻量 store / provider ───────────── */

class FakeStore {
  books = new Map<string, BookItem>()
  sources = new Map<string, SourceRecord>()
  annotations: Annotation[] = []
  listBooks(): BookItem[] {
    return [...this.books.values()]
  }
  getBook(id: string): BookItem | null {
    return this.books.get(id) ?? null
  }
  getSource(id: string): SourceRecord | null {
    return this.sources.get(id) ?? null
  }
  listAnnotations(bookId: string): Annotation[] {
    return this.annotations.filter((item) => item.bookId === bookId)
  }
  listAllAnnotations(): Annotation[] {
    return [...this.annotations]
  }
}

function bookOf(id: string, title: string, overrides: Partial<BookItem> = {}): BookItem {
  return {
    id,
    sourceId: 'src',
    uri: 'books/a.epub',
    relPath: 'a.epub',
    title,
    format: 'epub',
    kind: 'novel',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    sizeBytes: 3000,
    mtime: 0,
    groupPath: '',
    tags: [],
    tagIds: [],
    author: '测试作者',
    series: null,
    seriesIndex: null,
    pageCount: null,
    addedAt: 1000,
    progress: null,
    ...overrides
  } as BookItem
}

function providerOf(bytes: Uint8Array): FileSystemProvider {
  return {
    kind: 'local',
    rootUri: 'lp://local',
    stat: async (uri: string) => ({ uri, relPath: 'a.epub', name: 'a.epub', size: bytes.length, mtime: 0, isDir: false }),
    readRange: async (_uri: string, offset: number, length: number) => bytes.subarray(offset, offset + length)
  } as unknown as FileSystemProvider
}

function annotationOf(id: string, bookId: string, overrides: Partial<Annotation> = {}): Annotation {
  return {
    id,
    bookId,
    bookSyncKey: 'sync-key',
    kind: 'highlight',
    color: 'yellow',
    pageIndex: null,
    chapterId: 'ch1',
    chapterIndex: 0,
    chapterTitle: '第一章',
    startOffset: 0,
    endOffset: 3,
    quote: '引用 <b>文字</b>',
    note: '我的笔记',
    rects: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    deletedAt: null,
    deviceId: 'dev',
    ...overrides
  }
}

/* ───────────── 主流程 ───────────── */

async function main(): Promise<void> {
  const root = path.resolve('.tmp/verify-b12')
  await fsp.rm(root, { recursive: true, force: true })
  await fsp.mkdir(root, { recursive: true })

  /* A. EPUB3 Media Overlays */
  section('A · EPUB3 Media Overlays')
  const epubBytes = makeEpub()
  const novel = await openNovel({ name: 'audio.epub', size: epubBytes.length, range: readerOf(epubBytes) })
  equal('A-1 识别有声章', JSON.stringify(novel.meta.overlayChapters), '[0]')
  const chapter = await novel.readChapter(0)
  equal('A-2 cue 数', chapter.overlay?.length ?? -1, 2)
  equal('A-3 从 XHTML id 提取文字', chapter.overlay?.[0]?.text ?? '', '第一句。')
  equal('A-4 hh:mm:ss 时钟', chapter.overlay?.[0]?.clipBegin ?? -1, 1.5)
  equal('A-5 秒单位时钟', chapter.overlay?.[0]?.clipEnd ?? -1, 2.25)
  equal('A-6 mm:ss 时钟', chapter.overlay?.[1]?.clipEnd ?? -1, 5.25)
  equal('A-7 cue 音频资源', chapter.overlay?.[0]?.audio ?? '', 'OEBPS/audio/ch1.mp3')
  const missing = await novel.readChapter(1)
  check('A-8 音频缺失的章降级为纯文本', missing.overlay === undefined)
  await novel.close()

  /* B. 标注 HTML / PDF */
  section('B · 标注导出 HTML / PDF')
  check('B-1 导出格式含 html / pdf', ANNOTATION_EXPORT_FORMATS.includes('html') && ANNOTATION_EXPORT_FORMATS.includes('pdf'))
  const entries: AnnotationExportEntry[] = [
    { annotation: annotationOf('a1', 'b1'), bookTitle: '测试书 & 名字' }
  ]
  const html = exportAnnotations(entries, 'html', { title: '导出测试' }) as string
  check('B-2 HTML 完整文档', html.startsWith('<!doctype html>') && html.includes('</html>'))
  check('B-3 HTML 转义引用文字', html.includes('&lt;b&gt;文字&lt;/b&gt;') && !html.includes('<b>文字</b>'))
  check('B-4 HTML 含书名与笔记', html.includes('测试书 &amp; 名字') && html.includes('我的笔记'))
  let pdfError = ''
  try {
    exportAnnotations(entries, 'pdf')
  } catch (error) {
    pdfError = error instanceof Error ? error.message : String(error)
  }
  check('B-5 PDF 交给主进程排版', pdfError.includes('主进程'))

  /* C. 本地音轨侧车 */
  section('C · 本地音轨')
  const audioDir = path.join(root, 'audio')
  await fsp.mkdir(audioDir, { recursive: true })
  const audioFile = path.join(audioDir, 'chapter-01.mp3')
  await fsp.writeFile(audioFile, Buffer.from('fake-mp3-bytes'))
  const service = new AudioTrackService(root)
  const added = service.add('book-1', [audioFile, audioFile])
  equal('C-1 重复路径去重', added.length, 1)
  equal('C-2 MIME 推断', added[0]?.mediaType ?? '', 'audio/mpeg')
  check('C-3 只暴露 lpaudio URL', added[0]?.url.startsWith('lpaudio://track/book-1/') === true)
  check('C-4 绝对路径不外泄', !JSON.stringify(added).includes(audioDir))
  let badExt = ''
  try {
    await fsp.writeFile(path.join(audioDir, 'not-audio.txt'), 'x')
    service.add('book-1', [path.join(audioDir, 'not-audio.txt')])
  } catch (error) {
    badExt = error instanceof Error ? error.message : String(error)
  }
  check('C-5 拒绝非音频扩展名', badExt.includes('不支持的音频格式'))
  await fsp.rm(audioFile)
  equal('C-6 文件消失后 list 过滤', service.list('book-1').length, 0)
  await fsp.writeFile(audioFile, Buffer.from('fake-mp3-bytes'))
  const reAdded = service.add('book-1', [audioFile])
  service.remove('book-1', reAdded[0]?.id ?? '')
  check('C-7 remove 只删元数据、不删用户文件', (await fsp.stat(audioFile)).isFile())

  /* D. TTS OpenAI 兼容 */
  section('E · TTS OpenAI 兼容')
  let ttsAuth = ''
  let ttsBody: Record<string, unknown> | null = null
  const ttsServer = await listen(async (request, response) => {
    ttsAuth = request.headers.authorization ?? ''
    ttsBody = JSON.parse(await readBody(request)) as Record<string, unknown>
    if (request.method !== 'POST' || request.url !== '/v1/audio/speech') {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'Content-Type': 'audio/mpeg' }).end(Buffer.from('ID3fake'))
  })
  let key: string | null = null
  const tts = new TtsService({
    settings: () => ({
      engine: 'openai',
      edgeVoice: 'zh-CN-XiaoxiaoNeural',
      openAiBaseUrl: `http://127.0.0.1:${ttsServer.port}/v1`,
      openAiModel: 'tts-1',
      openAiVoice: 'alloy'
    }),
    getKey: () => key
  })
  check('E-1 未保存 key 时状态不可用', !tts.status().configured && tts.status().message.includes('key'))
  let noKey = ''
  try {
    await tts.synthesize('你好')
  } catch (error) {
    noKey = error instanceof Error ? error.message : String(error)
  }
  check('E-2 未保存 key 时拒绝合成', noKey.includes('key'))
  key = 'sk-test'
  const synthesized = await tts.synthesize('  你好，世界。  ', 'openai')
  check('E-3 返回 data URL 音频', synthesized.audio.startsWith('data:audio/mpeg;base64,') && synthesized.mime === 'audio/mpeg')
  const ttsPayload = ttsBody as Record<string, unknown> | null
  equal('E-4 合成前压缩空白', ttsPayload?.input ?? '', '你好，世界。')
  equal('E-5 使用 Bearer key', ttsAuth, 'Bearer sk-test')
  equal('E-6 模型与音色', `${String(ttsPayload?.model)}/${String(ttsPayload?.voice)}`, 'tts-1/alloy')
  let emptyError = ''
  try {
    await tts.synthesize('   ')
  } catch (error) {
    emptyError = error instanceof Error ? error.message : String(error)
  }
  check('E-7 空文本拒绝合成', emptyError.includes('没有可朗读'))
  await ttsServer.close()

  /* F. OPDS 服务端 */
  section('F · 只读 OPDS 服务端')
  const opdsBytes = Uint8Array.from({ length: 4096 }, (_, index) => index % 256)
  const opdsStore = new FakeStore()
  opdsStore.sources.set('src', { id: 'src', kind: 'local', label: 'test', rootUri: 'lp://local' } as unknown as SourceRecord)
  opdsStore.books.set('ob1', bookOf('ob1', 'OPDS 测试书', { sizeBytes: opdsBytes.length, format: 'epub' }))
  opdsStore.books.set('ob2', bookOf('ob2', '已归档', { archived: true }))
  let opdsSettings: OpdsServerSettings = {
    enabled: true,
    bind: '0.0.0.0',
    port: 0,
    requireAuth: false,
    user: 'lumen'
  }
  let opdsPassword: string | null = null
  const covers = {
    customPathOf: async () => null,
    pathOf: async () => null,
    ensure: async () => false
  } as never
  const opds = new OpdsServer({
    store: opdsStore as never,
    covers,
    getProvider: () => providerOf(opdsBytes),
    settings: () => opdsSettings,
    password: () => opdsPassword
  })
  let bindError = ''
  try {
    await opds.start()
  } catch (error) {
    bindError = error instanceof Error ? error.message : String(error)
  }
  check('F-1 绑定 0.0.0.0 无口令拒绝启动', bindError.includes('必须启用口令'))
  opdsSettings = { enabled: true, bind: '127.0.0.1', port: await freePort(), requireAuth: false, user: 'lumen' }
  const started = await opds.start()
  check('F-2 本机启动', started.running && started.port > 0)
  const base = `http://127.0.0.1:${started.port}`
  const nav = await fetch(`${base}/opds`)
  const navText = await nav.text()
  check('F-3 导航 feed', nav.status === 200 && navText.includes('kind=navigation'))
  const all = await fetch(`${base}/opds/all`)
  const allText = await all.text()
  check('F-4 acquisition feed 含未归档书', allText.includes('OPDS 测试书') && !allText.includes('已归档'))
  check('F-5 acquisition 链接与类型', allText.includes('/opds/book/ob1') && allText.includes('application/epub+zip'))
  const ranged = await fetch(`${base}/opds/book/ob1`, { headers: { Range: 'bytes=100-199' } })
  const rangedBytes = new Uint8Array(await ranged.arrayBuffer())
  check('F-6 Range 返回 206', ranged.status === 206 && rangedBytes.length === 100 && rangedBytes[0] === 100)
  equal('F-7 Content-Range', ranged.headers.get('content-range') ?? '', `bytes 100-199/${opdsBytes.length}`)
  await opds.stop()
  opdsPassword = 'opds-secret'
  opdsSettings = { enabled: true, bind: '127.0.0.1', port: await freePort(), requireAuth: true, user: 'lumen' }
  const secured = await opds.start()
  const unauthorized = await fetch(`http://127.0.0.1:${secured.port}/opds`)
  check('F-8 启用口令后未认证 401', unauthorized.status === 401)
  const authorized = await fetch(`http://127.0.0.1:${secured.port}/opds`, {
    headers: { Authorization: `Basic ${Buffer.from('lumen:opds-secret').toString('base64')}` }
  })
  equal('F-9 正确口令可访问', authorized.status, 200)
  await opds.stop()

  /* G. 笔记导出 */
  section('G · 笔记导出')
  const obsidianDir = path.join(root, 'vault')
  await fsp.mkdir(obsidianDir, { recursive: true })
  const notesStore = new FakeStore()
  notesStore.books.set('b1', bookOf('b1', '笔记书'))
  notesStore.annotations = [
    annotationOf('n1', 'b1'),
    annotationOf('n2', 'b1', { id: 'n2', quote: '第二段', note: '' })
  ]
  let notionToken: string | null = null
  let notesSettings = { obsidianDir, notionEnabled: true, notionParentId: 'parent-1' }
  const notes = new NotesExportService({
    store: notesStore as never,
    settings: () => notesSettings,
    notionToken: () => notionToken
  })
  const obsidianResult = await notes.exportObsidian()
  const mdPath = path.join(obsidianDir, 'Lumenprism', '笔记书.md')
  const md = await fsp.readFile(mdPath, 'utf8')
  check('G-1 Obsidian 写入 Lumenprism/书名.md', obsidianResult.count === 2 && md.includes('source: Lumenprism'))
  check('G-2 Obsidian 含引用与笔记', md.includes('引用') && md.includes('我的笔记'))
  notesSettings = { ...notesSettings, notionEnabled: false }
  let disabled = ''
  try {
    await notes.exportNotion()
  } catch (error) {
    disabled = error instanceof Error ? error.message : String(error)
  }
  check('G-3 Notion 未启用拒绝导出', disabled.includes('未启用'))
  notesSettings = { ...notesSettings, notionEnabled: true }
  let noToken = ''
  try {
    await notes.exportNotion()
  } catch (error) {
    noToken = error instanceof Error ? error.message : String(error)
  }
  check('G-4 Notion 无 token 拒绝导出', noToken.includes('token'))
  notionToken = 'secret_test'
  const notionCalls: Array<{ method: string; url: string; body: Record<string, unknown> }> = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    notionCalls.push({ method: init?.method ?? 'GET', url: String(input), body })
    return new Response(JSON.stringify({ id: 'page-1', url: 'https://www.notion.so/page-1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  }) as typeof fetch
  try {
    const notionResult = await notes.exportNotion()
    check('G-5 Notion 创建页面', notionResult.count === 2 && notionCalls[0]?.method === 'POST' && notionCalls[0]?.url.endsWith('/pages'))
    const children = (notionCalls[0]?.body.children as unknown[] | undefined) ?? []
    check('G-6 Notion 生成标题 / 引用 / 笔记块', children.length >= 4)
    check('G-7 Notion token 不进 URL', notionCalls.every((call) => !call.url.includes('secret_test')))
  } finally {
    globalThis.fetch = originalFetch
  }

  console.log(`\nB12: ${pass} passed, ${fail} failed`)
  if (fail > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
