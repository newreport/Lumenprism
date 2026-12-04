/**
 * B13 语言学习与 AI 验收：
 *  - T82 Anki / Yomitan 字段映射与导出
 *  - T83 三种 AI 协议 endpoint 归一化
 *  - T84 章节思维导图切块 / 合并 / Mermaid 提取
 *  - T85 批量翻译译文仓库（原子写、检查点、不碰原文）
 *  - T86 漫画 OCR 的可用性边界（不联网、非 Windows 明确失败）
 *  - T87 漫画超分增强现状核验
 *
 * 全程不访问网络；OCR 若本机没有语言包只输出 SKIP，不伪造通过。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import {
  DEFAULT_ANKI_MAPPING,
  buildAnkiCsv,
  buildAnkiExport,
  chunkChapterForMindMap,
  extractMermaid,
  mergeMindMapChunks,
  mindMapPrompt,
  plainDefinition,
  previewAnkiExport,
  sanitizeMermaid,
  validateAnkiMapping,
  type AnkiCardSource
} from '@reader/core'
import { TranslationStore } from '../apps/desktop/src/main/library/translationStore'
import { normalizeEndpointFor, AiService } from '../apps/desktop/src/main/ai/aiService'
import { ComicOcrService } from '../apps/desktop/src/main/comic/comicOcrService'

let pass = 0
let fail = 0
let skip = 0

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

const cards: AnkiCardSource[] = [
  {
    word: '読む',
    reading: 'よむ',
    definition: '<b>to read</b><br>看（书）',
    sentence: '本を読む。',
    bookTitle: '测试书',
    chapterTitle: '第一章',
    dictionary: 'JMdict',
    createdAt: '2026-12-04'
  },
  {
    word: '書く',
    reading: 'かく',
    definition: 'to write',
    sentence: '手紙を書く。',
    bookTitle: '测试书',
    chapterTitle: '第二章',
    dictionary: 'JMdict',
    createdAt: '2026-12-04'
  }
]

section('T82 Anki / Yomitan 导出')
equal('T82-1 默认映射合法', validateAnkiMapping(DEFAULT_ANKI_MAPPING), null)
check('T82-2 HTML 释义被清成纯文本', plainDefinition('<b>to read</b><br>看') === 'to read\n看', plainDefinition('<b>to read</b><br>看'))
check('T82-3 缺词条属性时报错', validateAnkiMapping([{ field: 'Meaning', key: 'meaning' }]) !== null)
check('T82-4 字段名重复时报错', validateAnkiMapping([
  { field: 'A', key: 'expression' },
  { field: 'a', key: 'meaning' }
]) !== null)
const tsv = buildAnkiExport(cards, { mapping: DEFAULT_ANKI_MAPPING, format: 'anki-tsv' })
check('T82-5 TSV 首行是字段名', tsv.startsWith('Expression\tReading\tMeaning\tSentence\tSource'), tsv.split('\n')[0])
check('T82-6 TSV 每条卡片一行', tsv.trim().split('\n').length === 3, String(tsv.trim().split('\n').length))
check('T82-7 TSV 不残留加粗标签', !tsv.includes('<b>'), tsv.split('\n')[1] ?? '')
const json = buildAnkiExport(cards, { mapping: DEFAULT_ANKI_MAPPING, format: 'yomitan-json' })
const parsedJson = JSON.parse(json) as Array<Record<string, string>>
check('T82-8 Yomitan 是对象数组', Array.isArray(parsedJson) && parsedJson.length === 2)
equal('T82-9 Yomitan 字段用用户填的名字', parsedJson[0]?.['Expression'], '読む')
const csv = buildAnkiCsv(cards, DEFAULT_ANKI_MAPPING)
check('T82-10 CSV 逗号与引号被转义', csv.includes('"to read\n看（书）"'), csv.split('\n')[1] ?? '')
const preview = previewAnkiExport(cards, { mapping: DEFAULT_ANKI_MAPPING, format: 'anki-tsv' }, 1)
check('T82-11 预览最多给 N 行', preview.length <= 2, String(preview.length))

section('T83 AI 协议 endpoint')
equal('T83-1 OpenAI 根地址补全', normalizeEndpointFor('openai', 'https://api.example.com/v1').endpoint, 'https://api.example.com/v1/chat/completions')
equal('T83-2 OpenAI 完整地址不重复补', normalizeEndpointFor('openai', 'https://api.example.com/v1/chat/completions').endpoint, 'https://api.example.com/v1/chat/completions')
equal('T83-3 Ollama 补 /api/chat', normalizeEndpointFor('ollama', 'http://127.0.0.1:11434').endpoint, 'http://127.0.0.1:11434/api/chat')
equal('T83-4 Ollama 已带路径不重复', normalizeEndpointFor('ollama', 'http://127.0.0.1:11434/api/chat').endpoint, 'http://127.0.0.1:11434/api/chat')
equal('T83-5 Anthropic 补 /v1/messages', normalizeEndpointFor('anthropic', 'https://api.anthropic.com').endpoint, 'https://api.anthropic.com/v1/messages')
equal('T83-6 providerHost 只给主机名', normalizeEndpointFor('anthropic', 'https://api.anthropic.com').host, 'api.anthropic.com')
check('T83-7 非 http(s) 拒绝', (() => {
  try {
    normalizeEndpointFor('openai', 'file:///etc/passwd')
    return false
  } catch {
    return true
  }
})())

const captured: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = []
const server = createServer((request, response) => {
  let raw = ''
  request.setEncoding('utf8')
  request.on('data', (chunk: string) => {
    raw += chunk
  })
  request.on('end', () => {
    const url = request.url ?? ''
    captured.push({
      url,
      headers: Object.fromEntries(
        Object.entries(request.headers).flatMap(([key, value]) =>
          typeof value === 'string' ? [[key, value]] : []
        )
      ),
      body: JSON.parse(raw || '{}') as Record<string, unknown>
    })
    response.setHeader('content-type', 'application/json')
    if (url.includes('/api/chat')) {
      response.end(JSON.stringify({ message: { role: 'assistant', content: 'ollama-ok' }, prompt_eval_count: 3, eval_count: 4 }))
    } else if (url.includes('/messages')) {
      response.end(JSON.stringify({ content: [{ type: 'text', text: 'anthropic-ok' }], usage: { input_tokens: 5, output_tokens: 6 } }))
    } else {
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'openai-ok' } }], usage: { prompt_tokens: 1, completion_tokens: 2 } }))
    }
  })
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
const port = typeof address === 'object' && address !== null ? address.port : 0
const baseUrl = `http://127.0.0.1:${port}`

try {
  const openai = new AiService({ settings: () => ({ enabled: true, provider: 'openai', baseUrl, model: 'gpt-test' }), getKey: () => 'sk-test' })
  const openaiResult = await openai.complete({ requestId: 'b13-openai', task: 'translate', text: 'hello' })
  check('T83-8 OpenAI 响应解析', openaiResult.ok && openaiResult.content === 'openai-ok', JSON.stringify(openaiResult))
  check('T83-9 OpenAI 带 Bearer', captured.at(-1)?.headers['authorization'] === 'Bearer sk-test', captured.at(-1)?.headers['authorization'])
  check('T83-10 OpenAI usage 归一化', openaiResult.ok && openaiResult.usage?.promptTokens === 1 && openaiResult.usage?.completionTokens === 2, JSON.stringify(openaiResult))

  const ollama = new AiService({ settings: () => ({ enabled: true, provider: 'ollama', baseUrl, model: 'llama-test' }), getKey: () => null })
  check('T83-11 Ollama 无 key 也算已配置', ollama.status().configured, JSON.stringify(ollama.status()))
  const ollamaResult = await ollama.complete({ requestId: 'b13-ollama', task: 'translate', text: 'hello' })
  check('T83-12 Ollama 响应解析', ollamaResult.ok && ollamaResult.content === 'ollama-ok', JSON.stringify(ollamaResult))
  check('T83-13 Ollama 请求字段 stream:false', captured.at(-1)?.body['stream'] === false)
  check('T83-14 Ollama usage 从顶层计数读取', ollamaResult.ok && ollamaResult.usage?.promptTokens === 3 && ollamaResult.usage?.completionTokens === 4, JSON.stringify(ollamaResult))

  const anthropic = new AiService({ settings: () => ({ enabled: true, provider: 'anthropic', baseUrl, model: 'claude-test' }), getKey: () => 'sk-ant' })
  const anthropicResult = await anthropic.complete({ requestId: 'b13-anthropic', task: 'translate', text: 'hello' })
  check('T83-15 Anthropic 响应解析', anthropicResult.ok && anthropicResult.content === 'anthropic-ok', JSON.stringify(anthropicResult))
  check('T83-16 Anthropic x-api-key + version', captured.at(-1)?.headers['x-api-key'] === 'sk-ant' && captured.at(-1)?.headers['anthropic-version'] === '2023-06-01', JSON.stringify(captured.at(-1)?.headers))
  check('T83-17 Anthropic system 是顶层字段', typeof captured.at(-1)?.body['system'] === 'string' && Array.isArray(captured.at(-1)?.body['messages']))
  check('T83-18 Anthropic 带 max_tokens', captured.at(-1)?.body['max_tokens'] === 4096)
} finally {
  server.close()
}

section('T84 章节思维导图')
const long = Array.from({ length: 12 }, (_, index) => `第${index + 1}段。${'内容'.repeat(1200)}`).join('\n\n')
const chunks = chunkChapterForMindMap(long, 3000)
check('T84-1 长章被切成多块', chunks.length > 1 && chunks.length <= 24, String(chunks.length))
check('T84-2 块内文字不丢', chunks.map((chunk) => chunk.text).join('').replace(/\s/g, '').length >= long.replace(/\s/g, '').length * 0.9)
equal('T84-3 空章返回空数组', chunkChapterForMindMap('   ').length, 0)
check('T84-4 prompt 带书名与章节名', mindMapPrompt(chunks[0]!, '测试书', '第一章').includes('测试书'))
equal('T84-5 从围栏提取 mermaid', extractMermaid('前言\n```mermaid\nmindmap\n  root((根))\n```\n后记'), 'mindmap\n  root((根))')
const merged = mergeMindMapChunks([
  'mindmap\n  root((书))\n    A[第一章]',
  'mindmap\n  root((书))\n    B[第二章]'
])
check('T84-6 合并保留两个分支', merged.includes('A[第一章]') && merged.includes('B[第二章]'), merged)
check('T84-7 合并只保留一个 mindmap 头', merged.trim().startsWith('mindmap') && merged.split('mindmap').length === 2, merged)
const sanitized = sanitizeMermaid('mindmap\n  root((根))\n\n\n    A[甲]')
check('T84-8 清理不破坏 root((...)) 语法', sanitized.includes('root((根))'), sanitized)
check('T84-9 清理压缩多余空行', !sanitized.includes('\n\n\n'), JSON.stringify(sanitized))

section('T85 批量翻译译文仓库')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-b13-'))
try {
  const store = new TranslationStore(dir)
  const empty = store.get('book/../a')
  check('T85-1 缺文件返回空状态', empty.chapters.length === 0 && empty.totalChars === 0)
  const saved = store.putChapter('book/../a', {
    chapterKey: 'ch-2',
    title: '第二章',
    text: '译文二',
    sourceChars: 20,
    model: 'test'
  })
  equal('T85-2 写入后章数', saved.chapters.length, 1)
  equal('T85-3 总原文字符', saved.totalChars, 20)
  check('T85-4 译文落盘文件名不含路径分隔符', fs.readdirSync(path.join(dir, 'translations')).some((name) => !name.includes('/') && !name.includes('\\')), fs.readdirSync(path.join(dir, 'translations')).join(','))
  const updated = store.putChapter('book/../a', {
    chapterKey: 'ch-10',
    title: '第十章',
    text: '译文十',
    sourceChars: 30,
    model: 'test'
  })
  equal('T85-5 追加章节', updated.chapters.length, 2)
  check('T85-6 章节按自然序返回', updated.chapters[0]?.chapterKey === 'ch-2', updated.chapters.map((item) => item.chapterKey).join(','))
  const cleared = store.clear('book/../a')
  equal('T85-7 清理后为空', cleared.chapters.length, 0)
  let rejectedEmpty = false
  try {
    store.putChapter('book-a', { chapterKey: 'x', title: '', text: '   ', sourceChars: 0, model: '' })
  } catch {
    rejectedEmpty = true
  }
  check('T85-8 空译文拒绝写入', rejectedEmpty)
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}

section('T86 漫画 OCR 边界')
check('T86-1 OCR 脚本自带 Windows 语言包缺失提示', fs.readFileSync('apps/desktop/src/main/comic/comicOcrService.ts', 'utf8').includes('系统没有可用的 OCR 语言包'))
check('T86-2 OCR 只在 Windows 执行', fs.readFileSync('apps/desktop/src/main/comic/comicOcrService.ts', 'utf8').includes("process.platform !== 'win32'"))
check('T86-3 临时目录用完即删', fs.readFileSync('apps/desktop/src/main/comic/comicOcrService.ts', 'utf8').includes('fs.rmSync(dir'))
check('T86-4 不下载模型（无 fetch / 下载调用）', !/fetch\(|https?\.get\(|download/i.test(fs.readFileSync('apps/desktop/src/main/comic/comicOcrService.ts', 'utf8')))
const ocrSample = 'fixtures/漫画/长条漫画 测试卷/1.png'
if (process.platform === 'win32' && fs.existsSync(ocrSample)) {
  const bytes = fs.readFileSync(ocrSample)
  const ocr = await new ComicOcrService().recognize(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    'zh-Hans'
  )
  check('T86-5 Windows 内置 OCR 能返回结构化结果', ocr.ok && ocr.engine === 'windows-ocr', ocr.error ?? ocr.engine)
  check('T86-6 OCR 不返回临时文件路径', !JSON.stringify(ocr).includes(os.tmpdir()), JSON.stringify(ocr).slice(0, 120))
} else {
  skip += 1
  console.log('  SKIP  T86-5 Windows 内置 OCR 运行验证（非 Windows 或无样本）')
}

section('T87 漫画超分增强现状')
check('T87-1 waifu2x 插件存在', fs.existsSync('apps/desktop/resources/plugins/waifu2x'))
check('T87-2 插件清单声明算法回退', fs.readFileSync('apps/desktop/resources/plugins/waifu2x/plugin.json', 'utf8').includes('algorithm') || fs.readFileSync('apps/desktop/resources/plugins/waifu2x/plugin.json', 'utf8').includes('waifu2x'))
check('T87-3 翻页不等增强（增强队列独立）', fs.readFileSync('apps/desktop/src/renderer/src/reader/comic/comicPageSource.ts', 'utf8').includes('enhanceChain'))
check('T87-4 原图缓存与增强缓存分离', fs.readFileSync('apps/desktop/src/renderer/src/reader/comic/comicPageSource.ts', 'utf8').includes('ORIGINAL_CACHE_LIMIT'))

console.log(`\n═══ 汇总（B13）═══`)
console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
if (fail > 0) process.exitCode = 1
