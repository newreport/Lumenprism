/**
 * 格式扩展验收：PalmDOC / Markdown / KEPUB。
 *
 * 这组断言回答的是「Homura 能读的格式，我们是不是都能读」里真正缺的几项：
 *   1) 纯 PalmDOC（老式 `.prc` / `.pdb`，PalmDB ident = TEXtREAd）—— 此前只认 BOOKMOBI；
 *   2) Markdown 的块级渲染（标题 / 列表 / 引用 / 代码块 / 分隔线）与按标题切章；
 *   3) `.kepub.epub` 这种双扩展名文件名不能把 EPUB 判丢。
 *
 * 全部用内存构造的样本：不依赖本机书库，也不写死任何真实书名。
 *
 * 运行：npm run verify:formats
 */

import { zipSync } from 'fflate'
import { classifyBook, openNovel, type RangeReader } from '@reader/core'

let failures = 0
let passes = 0
let skips = 0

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

const ascii = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'latin1'))
const utf8 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'))

/**
 * 造一个最小 PalmDB + PalmDOC 文件。
 *
 * 结构：78 字节 PalmDB 头 → N 条记录表（每条 8 字节）→ 记录 0（16 字节 PalmDOC 头）→ 正文记录。
 * 记录表基址固定 0x4E，与 `mobi/types.ts` 的 PALM_DB_OFFSET 一致。
 */
function buildPalmDoc(
  text: string,
  options: { encryption?: number; compression?: number; creator?: string } = {}
): Uint8Array {
  const body = utf8(text)
  const recordSize = 4096
  const pieces: Uint8Array[] = []
  for (let offset = 0; offset < body.length; offset += recordSize) {
    pieces.push(body.subarray(offset, Math.min(body.length, offset + recordSize)))
  }
  if (pieces.length === 0) pieces.push(new Uint8Array(0))

  const compression = options.compression ?? 1
  const recordCount = pieces.length + 1
  const tableBytes = recordCount * 8
  const dataStart = 78 + tableBytes

  // 记录 0 = PalmDOC 16 字节头
  const record0 = new Uint8Array(16)
  const u16 = (offset: number, value: number): void => {
    record0[offset] = (value >> 8) & 0xff
    record0[offset + 1] = value & 0xff
  }
  u16(0x00, compression)
  record0[0x04] = (body.length >>> 24) & 0xff
  record0[0x05] = (body.length >>> 16) & 0xff
  record0[0x06] = (body.length >>> 8) & 0xff
  record0[0x07] = body.length & 0xff
  u16(0x08, pieces.length)
  u16(0x0a, recordSize)
  u16(0x0c, options.encryption ?? 0)

  // 记录 0 占 16 字节，正文记录从它后面紧跟开始
  const offsets: number[] = [dataStart, dataStart + 16]
  for (let i = 0; i < pieces.length - 1; i += 1) {
    offsets.push(offsets[offsets.length - 1]! + pieces[i]!.length)
  }

  const header = new Uint8Array(78 + tableBytes)
  // 数据库名（32 字节）留空；type/creator 在 0x3C / 0x40
  header.set(ascii('TEXt'), 0x3c)
  header.set(ascii(options.creator ?? 'REAd'), 0x40)
  header[0x4c] = (recordCount >> 8) & 0xff
  header[0x4d] = recordCount & 0xff

  for (let i = 0; i < recordCount; i += 1) {
    const base = 0x4e + i * 8
    const offset = offsets[i]!
    header[base] = (offset >>> 24) & 0xff
    header[base + 1] = (offset >>> 16) & 0xff
    header[base + 2] = (offset >>> 8) & 0xff
    header[base + 3] = offset & 0xff
  }

  const parts: Uint8Array[] = [header, record0, ...pieces]
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let cursor = 0
  for (const part of parts) {
    out.set(part, cursor)
    cursor += part.length
  }
  return out
}

/** 造一个两章的最小 EPUB，文件名可以带 `.kepub` 前缀。 */
function buildEpub(entryName: string): Uint8Array {
  const files: Record<string, Uint8Array> = {
    mimetype: utf8('application/epub+zip'),
    'META-INF/container.xml': utf8(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    ),
    'OEBPS/content.opf': utf8(
      '<?xml version="1.0"?><package><metadata><dc:title>样例书名</dc:title></metadata>' +
        '<manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>' +
        '<item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest>' +
        '<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>'
    ),
    'OEBPS/c1.xhtml': utf8('<html><body><h1>第一章</h1><p>第一段正文内容，足够长以便分类器认定这是文字书而不是图片书。</p></body></html>'),
    'OEBPS/c2.xhtml': utf8('<html><body><h1>第二章</h1><p>第二段正文内容，同样足够长，避免被判定成漫画型 EPUB。</p></body></html>')
  }
  void entryName
  return zipSync(files, { level: 0 })
}

const SAMPLE_TEXT =
  '第一回 试样\n正文第一段，用来验证切章。\n正文第二段。\n第二回 复核\n正文第三段。\n正文第四段。\n'

async function main(): Promise<void> {
  // ── A. 纯 PalmDOC（.prc）────────────────────────────────────────────
  section('A 纯 PalmDOC（.prc / TEXtREAd）')

  const prc = buildPalmDoc(SAMPLE_TEXT)
  const prcReader = bytesReader(prc)
  const prcClass = await classifyBook({ name: '样例书名.prc', size: prc.length, range: prcReader })
  check('A-1 纯 PalmDOC 被判为小说', prcClass.kind === 'novel', `kind=${prcClass.kind} conf=${prcClass.confidence}`)
  check(
    'A-2 依据里写明 PalmDOC 头',
    prcClass.evidence.some((line) => line.includes('PalmDOC 头')),
    prcClass.evidence.join(' | ')
  )
  check('A-3 格式沿用 mobi', prcClass.format === 'mobi', `format=${prcClass.format}`)

  const prcNovel = await openNovel({ name: '样例书名.prc', size: prc.length, range: prcReader })
  check('A-4 能打开并切出两章', prcNovel.meta.chapters.length === 2, `chapters=${prcNovel.meta.chapters.length}`)
  const prcChapter = await prcNovel.readChapter(0)
  const prcText = prcChapter.blocks.map((block) => block.text).join(' / ')
  check('A-5 正文内容正确', prcText.includes('正文第一段'), prcText.slice(0, 80))
  await prcNovel.close()

  // 多记录正文：验证「按记录解压再拼接」没丢数据
  const longText = `${SAMPLE_TEXT}${'补充段落。'.repeat(900)}`
  const longPrc = buildPalmDoc(longText)
  const longNovel = await openNovel({
    name: '长样本.prc',
    size: longPrc.length,
    range: bytesReader(longPrc)
  })
  const longChapter = await longNovel.readChapter(longNovel.meta.chapters.length - 1)
  const longPlain = longChapter.blocks.map((block) => block.text).join('')
  check('A-6 多记录正文完整（尾部没丢）', longPlain.includes('补充段落'), `chars=${longPlain.length}`)
  await longNovel.close()

  // 加密 / HUFF 必须明确拒绝，而不是解出乱码
  const encrypted = buildPalmDoc(SAMPLE_TEXT, { encryption: 2 })
  const encryptedClass = await classifyBook({
    name: '加密样本.prc',
    size: encrypted.length,
    range: bytesReader(encrypted)
  })
  check('A-7 加密 PalmDOC 判为不可读', encryptedClass.kind === 'unsupported', encryptedClass.evidence.join(' | '))

  const huff = buildPalmDoc(SAMPLE_TEXT, { compression: 0x4448 })
  const huffClass = await classifyBook({ name: 'huff样本.prc', size: huff.length, range: bytesReader(huff) })
  check('A-8 HUFF 压缩判为不可读', huffClass.kind === 'unsupported', huffClass.evidence.join(' | '))

  // ── B. Markdown ────────────────────────────────────────────────────
  section('B Markdown 块级渲染与切章')

  const markdown = [
    '# 第一章 起',
    '',
    '段落里有 **粗体** 和 *斜体*，还有 `行内代码` 与 [链接文字](https://example.com)。',
    '',
    '- 列表项一',
    '- 列表项二',
    '',
    '> 引用一行',
    '',
    '```js',
    'const a = 1',
    '```',
    '',
    '---',
    '',
    '## 第二章 承',
    '',
    '1. 有序一',
    '2. 有序二',
    ''
  ].join('\n')

  const mdBytes = utf8(markdown)
  const mdClass = await classifyBook({ name: '样例书.md', size: mdBytes.length, range: bytesReader(mdBytes) })
  check('B-1 .md 被判为小说', mdClass.kind === 'novel', `kind=${mdClass.kind}`)

  const mdNovel = await openNovel({ name: '样例书.md', size: mdBytes.length, range: bytesReader(mdBytes) })
  check('B-2 按 #/## 标题切成两章', mdNovel.meta.chapters.length === 2, `chapters=${mdNovel.meta.chapters.length}`)
  check('B-3 章标题取自标题行', mdNovel.meta.chapters[0]!.title.includes('第一章'), mdNovel.meta.chapters[0]!.title)

  const first = await mdNovel.readChapter(0)
  const kinds = first.blocks.map((block) => block.type)
  check('B-4 含 heading 块', kinds.includes('heading'), kinds.join(','))
  check('B-5 含 quote 块', kinds.includes('quote'), kinds.join(','))
  check('B-6 含 pre 代码块', kinds.includes('pre'), kinds.join(','))
  check('B-7 含 divider 分隔线', kinds.includes('divider'), kinds.join(','))

  const boldRun = first.blocks
    .flatMap((block) => block.runs ?? [])
    .find((run) => run.bold === true)
  check('B-8 粗体切成带 bold 的 run', boldRun !== undefined, boldRun?.text ?? 'none')

  const bulletBlock = first.blocks.find((block) => block.text.startsWith('· '))
  check('B-9 无序列表保留项目符号', bulletBlock !== undefined, bulletBlock?.text ?? 'none')

  const secondChapter = await mdNovel.readChapter(1)
  check(
    'B-10 有序列表保留序号',
    secondChapter.blocks.some((block) => /^1\./.test(block.text)),
    secondChapter.blocks.map((block) => block.text).join(' / ').slice(0, 60)
  )

  const mdPlain = first.blocks.map((block) => block.text).join(' ')
  check('B-11 正文里的 Markdown 标记已被清掉', !mdPlain.includes('**') && !mdPlain.includes('](http'), mdPlain.slice(0, 80))
  await mdNovel.close()

  // 没有 # 标题的 Markdown 退回「第 N 章」规则
  const plainMarkdown = '第一章 甲\n正文。\n第二章 乙\n正文。\n'
  const pmBytes = utf8(plainMarkdown)
  const pmNovel = await openNovel({ name: '无标题.md', size: pmBytes.length, range: bytesReader(pmBytes) })
  check('B-12 无 Markdown 标题时退回中文切章', pmNovel.meta.chapters.length === 2, `chapters=${pmNovel.meta.chapters.length}`)
  await pmNovel.close()

  // ── C. KEPUB ───────────────────────────────────────────────────────
  section('C .kepub.epub 双扩展名')

  const kepub = buildEpub('样例书名.kepub.epub')
  const kepubClass = await classifyBook({
    name: '样例书名.kepub.epub',
    size: kepub.length,
    range: bytesReader(kepub)
  })
  check('C-1 kepub 仍按 EPUB 判定', kepubClass.kind === 'novel' && kepubClass.format === 'epub', `kind=${kepubClass.kind} format=${kepubClass.format}`)

  const kepubNovel = await openNovel({
    name: '样例书名.kepub.epub',
    size: kepub.length,
    range: bytesReader(kepub)
  })
  check('C-2 kepub 能打开并读到两章', kepubNovel.meta.chapters.length === 2, `chapters=${kepubNovel.meta.chapters.length}`)
  await kepubNovel.close()

  // ── D. 单文件 HTML / XHTML ──────────────────────────────────────────
  section('D 单文件 HTML / XHTML')

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>网页样例</title>
  <meta name="author" content="作者丙">
</head>
<body>
  <h1>第一章 网页</h1>
  <p>正文<strong>加粗</strong>与<em>斜体</em>。</p>
  <blockquote>网页引用。</blockquote>
  <p><img src="cover.jpg" alt="插图"></p>
  <h2>第二章 链接</h2>
  <p>第二章正文。</p>
</body>
</html>`
  const htmlBytes = utf8(html)

  const htmlClass = await classifyBook({ name: '网页样例.html', size: htmlBytes.length, range: bytesReader(htmlBytes) })
  check('D-1 html 判为小说', htmlClass.kind === 'novel' && htmlClass.format === 'html', `kind=${htmlClass.kind} format=${htmlClass.format}`)
  check('D-2 分类标题取自 <title>', htmlClass.title === '网页样例', String(htmlClass.title))

  const htmlNovel = await openNovel({ name: '网页样例.html', size: htmlBytes.length, range: bytesReader(htmlBytes) })
  check('D-3 打开为 html', htmlNovel.meta.format === 'html', htmlNovel.meta.format)
  check('D-4 书名', htmlNovel.meta.title === '网页样例', htmlNovel.meta.title)
  check('D-5 作者取 meta[name=author]', htmlNovel.meta.author === '作者丙', String(htmlNovel.meta.author))
  check('D-6 语言取 html[lang]', htmlNovel.meta.language === 'zh-CN', String(htmlNovel.meta.language))
  check('D-7 h1/h2 切成两章', htmlNovel.meta.chapters.length === 2, `chapters=${htmlNovel.meta.chapters.length}`)
  const htmlFirst = await htmlNovel.readChapter(0)
  const htmlRuns = htmlFirst.blocks.flatMap((block) => block.runs ?? [])
  check('D-8 strong/em 保留行内样式', htmlRuns.some((run) => run.bold === true) && htmlRuns.some((run) => run.italic === true), htmlRuns.map((run) => run.text).join(','))
  check('D-9 blockquote → quote', htmlFirst.blocks.some((block) => block.type === 'quote' && block.text.includes('网页引用')), htmlFirst.blocks.map((block) => block.type).join(','))
  const htmlImage = htmlFirst.blocks.find((block) => block.type === 'image')
  const htmlImageBytes = htmlImage?.resource === undefined ? null : await htmlNovel.readResource(htmlImage.resource)
  check('D-10 单文件 HTML 图片不返回假字节', htmlImage === undefined || htmlImageBytes === null, String(htmlImage?.resource))
  check('D-11 单文件 HTML 没有封面资源', htmlNovel.coverResource === null, String(htmlNovel.coverResource))
  await htmlNovel.close()

  const xhtmlBytes = utf8(html.replace('<!doctype html>', '<?xml version="1.0"?>'))
  const xhtmlNovel = await openNovel({ name: '网页样例.xhtml', size: xhtmlBytes.length, range: bytesReader(xhtmlBytes) })
  check('D-12 xhtml 也能打开', xhtmlNovel.meta.chapters.length === 2, `chapters=${xhtmlNovel.meta.chapters.length}`)
  await xhtmlNovel.close()

  // Markdown 的 .markdown / .mdown 扩展名也走文本源，不能被判成未知二进制
  for (const ext of ['markdown', 'mdown', 'mkd']) {
    const mdClass = await classifyBook({ name: `样例.${ext}`, size: 16, range: bytesReader(utf8('# 第一章\n正文\n')) })
    check(`D-13 .${ext} 判为小说`, mdClass.kind === 'novel', `kind=${mdClass.kind} format=${mdClass.format}`)
  }

  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 / ${skips} 跳过 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— 不要用「界面看着还行」代替验证。')
    process.exitCode = 1
  }
}

void main().catch((error) => {
  console.error('验收脚本自身崩溃：', error)
  process.exitCode = 1
})
