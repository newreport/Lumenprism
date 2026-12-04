/**
 * B4-T37 FB2 验收。
 *
 * 覆盖 FictionBook 2 的四个关键面：
 *   1) description/title-info 的元数据；
 *   2) body/section 递归切章 + 标题层级；
 *   3) binary 的 base64 图片与 coverpage 资源名；
 *   4) 行内注音 ruby、注脚链接与 strong/emphasis 样式。
 *
 * 样本全部在内存里拼，不依赖本机书库；运行：npm run verify:fb2
 */

import { classifyBook, openNovel, type RangeReader } from '@reader/core'

let failures = 0
let passes = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

function bytesReader(bytes: Uint8Array): RangeReader {
  return async (offset, length) => bytes.subarray(offset, Math.min(bytes.length, offset + length))
}

/** 1×1 PNG，作为 binary 的合法 base64 内容。 */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const SAMPLE = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description>
    <title-info>
      <genre>fantasy</genre>
      <author>
        <first-name>三</first-name>
        <middle-name>无</middle-name>
        <last-name>作者</last-name>
        <nickname>笔名甲</nickname>
      </author>
      <book-title>样例之书</book-title>
      <lang>zh-CN</lang>
      <coverpage><image l:href="#cover.png"/></coverpage>
    </title-info>
  </description>
  <body>
    <section>
      <title><p>第一章 起风</p></title>
      <p>他<strong>抬头</strong>看天，<emphasis>心里一紧</emphasis>。</p>
      <p><ruby><rb>漢字</rb><rt>かんじ</rt></ruby>的注音。</p>
      <p>正文里的注脚<a l:type="note" l:href="#n1">1</a>。</p>
      <empty-line/>
      <image l:href="#pic.png"/>
      <section>
        <title><p>第一节 小节</p></title>
        <p>嵌套小节的正文。</p>
      </section>
    </section>
    <section>
      <title><p>第二章 落雨</p></title>
      <p>第二章正文。</p>
      <subtitle>副标题一</subtitle>
      <cite><p>引用的一句话。</p></cite>
      <poem><stanza><v>诗行甲</v><v>诗行乙</v></stanza></poem>
    </section>
  </body>
  <binary id="cover.png" content-type="image/png">${PNG_BASE64}</binary>
  <binary id="pic.png" content-type="image/png">${PNG_BASE64}</binary>
</FictionBook>`

async function main(): Promise<void> {
  const bytes = new Uint8Array(Buffer.from(SAMPLE, 'utf8'))
  const name = '样例之书.fb2'

  section('A 分类')
  const cls = await classifyBook({ name, size: bytes.length, range: bytesReader(bytes) })
  check('A-1 扩展名 fb2 判为小说', cls.kind === 'novel' && cls.format === 'fb2', `kind=${cls.kind} format=${cls.format}`)
  check('A-2 分类标题取自 book-title', cls.title === '样例之书', String(cls.title))

  section('B 元数据')
  const novel = await openNovel({ name, size: bytes.length, range: bytesReader(bytes) })
  check('B-1 format=fb2', novel.meta.format === 'fb2', novel.meta.format)
  check('B-2 书名', novel.meta.title === '样例之书', novel.meta.title)
  check(
    'B-3 作者按 first/middle/last 拼接',
    novel.meta.author === '三 无 作者',
    String(novel.meta.author)
  )
  check('B-4 语言', novel.meta.language === 'zh-CN', String(novel.meta.language))
  check('B-5 封面资源名为 fb2:<id>', novel.coverResource === 'fb2:cover.png', String(novel.coverResource))
  check('B-6 顶层两节切成两章', novel.meta.chapters.length === 2, `chapters=${novel.meta.chapters.length}`)
  check('B-7 章标题取 title/p', novel.meta.chapters[0]?.title === '第一章 起风', String(novel.meta.chapters[0]?.title))

  section('C 块结构')
  const first = await novel.readChapter(0)
  const kinds = first.blocks.map((block) => block.type)
  check('C-1 首章含 heading', kinds.includes('heading'), kinds.join(','))
  check('C-2 empty-line → divider', kinds.includes('divider'), kinds.join(','))
  check('C-3 image 块带 fb2: 资源名', first.blocks.some((block) => block.type === 'image' && block.resource === 'fb2:pic.png'), first.blocks.map((block) => block.resource ?? '').join(','))
  check('C-4 嵌套 section 标题降级为 level 2', first.blocks.some((block) => block.type === 'heading' && block.level === 2 && block.text === '第一节 小节'), first.blocks.filter((block) => block.type === 'heading').map((block) => `${block.level}:${block.text}`).join(' / '))
  check('C-5 嵌套 section 正文进入首章', first.blocks.some((block) => block.text.includes('嵌套小节的正文')), first.blocks.map((block) => block.text).join(' / ').slice(0, 80))

  const strong = first.blocks.flatMap((block) => block.runs ?? []).find((run) => run.bold === true)
  check('C-6 strong → bold run', strong?.text === '抬头', String(strong?.text))
  const emphasis = first.blocks.flatMap((block) => block.runs ?? []).find((run) => run.italic === true)
  check('C-7 emphasis → italic run', emphasis?.text === '心里一紧', String(emphasis?.text))

  section('D 行内注音与注脚')
  const plain = first.blocks.map((block) => block.text).join('\n')
  check('D-1 ruby 输出 漢字（かんじ）', plain.includes('漢字（かんじ）'), plain.slice(0, 80))
  check('D-2 note 链接追加 [注]', plain.includes('[注]'), plain.slice(0, 80))

  section('E 资源读取')
  const cover = await novel.readResource('fb2:cover.png')
  check('E-1 封面二进制可读', cover !== null && cover.data.length > 50, `bytes=${cover?.data.length ?? 0}`)
  check('E-2 封面 mediaType', cover?.mediaType === 'image/png', String(cover?.mediaType))
  const missing = await novel.readResource('fb2:missing.png')
  check('E-3 不存在的资源返回 null', missing === null, String(missing))

  section('F 第二章')
  const second = await novel.readChapter(1)
  check('F-1 subtitle → heading 2', second.blocks.some((block) => block.type === 'heading' && block.level === 2 && block.text === '副标题一'), second.blocks.map((block) => `${block.type}:${block.text}`).join(' / ').slice(0, 120))
  check('F-2 cite → quote', second.blocks.some((block) => block.type === 'quote' && block.text.includes('引用的一句话')), second.blocks.map((block) => block.type).join(','))
  check('F-3 poem/v 进入正文', second.blocks.some((block) => block.text.includes('诗行甲')), second.blocks.map((block) => block.text).join(' / ').slice(0, 120))

  await novel.close()

  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— FB2 链路不能算完成。')
    process.exitCode = 1
  }
}

void main().catch((error) => {
  console.error('verify:fb2 崩溃：', error)
  process.exitCode = 1
})
