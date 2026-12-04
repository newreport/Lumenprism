/**
 * B4-T38 DOCX 验收。
 *
 * 用内存 zip 拼一份最小但真实的 docx：
 *   - `word/document.xml` + Heading1/2 样式；
 *   - `word/_rels/document.xml.rels` 图片关系；
 *   - `docProps/core.xml` 元数据；
 *   - 表格、行内样式、无样式「第 N 章」兜底。
 *
 * 运行：npm run verify:docx
 */

import { zipSync, strToU8 } from 'fflate'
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

const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
)

const DOCUMENT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 起风</w:t></w:r></w:p>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>粗体</w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>斜体</w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>下划线</w:t></w:r>
      <w:r><w:rPr><w:color w:val="FF0000"/><w:sz w:val="28"/><w:rFonts w:ascii="Georgia"/></w:rPr><w:t>样式</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>正文带图：</w:t></w:r>
      <w:r><w:drawing><wp:inline><a:graphic><a:graphicData><a:blip r:embed="rId1"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
    </w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>乙</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>丙</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>丁</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
    <w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:r><w:t>第二章 落雨</w:t></w:r></w:p>
    <w:p><w:r><w:t>第二章正文。</w:t></w:r></w:p>
    <w:p><w:r><w:t>第三章 没有样式但确实是标题</w:t></w:r></w:p>
    <w:p><w:r><w:t>第三章正文。</w:t></w:r></w:p>
  </w:body>
</w:document>`

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/pic.png"/>
</Relationships>`

const CORE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>样例文档</dc:title>
  <dc:creator>作者乙</dc:creator>
  <dc:language>zh-CN</dc:language>
</cp:coreProperties>`

function buildDocx(): Uint8Array {
  return zipSync(
    {
      '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      'word/document.xml': strToU8(DOCUMENT),
      'word/_rels/document.xml.rels': strToU8(RELS),
      'docProps/core.xml': strToU8(CORE),
      'word/media/pic.png': PNG
    },
    { level: 6 }
  )
}

async function main(): Promise<void> {
  const bytes = buildDocx()
  const name = '样例文档.docx'

  section('A 分类')
  const cls = await classifyBook({ name, size: bytes.length, range: bytesReader(bytes) })
  check('A-1 docx 判为小说', cls.kind === 'novel' && cls.format === 'docx', `kind=${cls.kind} format=${cls.format}`)
  check('A-2 分类不臆造标题，交给打开阶段读 core.xml', cls.title === null, String(cls.title))

  section('B 元数据')
  const novel = await openNovel({ name, size: bytes.length, range: bytesReader(bytes) })
  check('B-1 format=docx', novel.meta.format === 'docx', novel.meta.format)
  check('B-2 书名', novel.meta.title === '样例文档', novel.meta.title)
  check('B-3 作者', novel.meta.author === '作者乙', String(novel.meta.author))
  check('B-4 语言', novel.meta.language === 'zh-CN', String(novel.meta.language))
  check('B-5 封面取第一张 media', novel.coverResource === 'docx:word/media/pic.png', String(novel.coverResource))
  check('B-6 三个标题切成三章', novel.meta.chapters.length === 3, `chapters=${novel.meta.chapters.length}`)
  check('B-7 章标题', novel.meta.chapters[0]?.title === '第一章 起风', String(novel.meta.chapters[0]?.title))

  section('C 行内样式')
  const first = await novel.readChapter(0)
  const runs = first.blocks.flatMap((block) => block.runs ?? [])
  check('C-1 粗体 run', runs.some((run) => run.bold === true && run.text === '粗体'), runs.map((run) => `${run.text}:${run.bold ? 'b' : ''}`).join(','))
  check('C-2 斜体 run', runs.some((run) => run.italic === true && run.text === '斜体'), runs.map((run) => run.text).join(','))
  check('C-3 下划线 run', runs.some((run) => run.underline === true && run.text === '下划线'), runs.map((run) => run.text).join(','))
  const styled = runs.find((run) => run.text === '样式')
  check('C-4 颜色 / 字号 / 字体', styled?.color === '#ff0000' && styled?.fontSize === '14pt' && styled?.fontFamily === 'Georgia', JSON.stringify(styled ?? null))

  section('D 图片与表格')
  const image = first.blocks.find((block) => block.type === 'image')
  check('D-1 图片关系解析成 docx: 路径', image?.resource === 'docx:word/media/pic.png', String(image?.resource))
  const blob = await novel.readResource('docx:word/media/pic.png')
  check('D-2 图片字节可读', blob !== null && blob.data.length === PNG.length, `bytes=${blob?.data.length ?? 0}`)
  check('D-3 图片 mediaType', blob?.mediaType === 'image/png', String(blob?.mediaType))
  const tableRows = first.blocks.filter((block) => block.text.includes('|')).map((block) => block.text)
  check('D-4 表格按行拍平', tableRows.includes('甲 | 乙') && tableRows.includes('丙 | 丁'), tableRows.join(' / '))

  section('E 无样式兜底与错误输入')
  check('E-1 无样式「第 N 章」也切章', (novel.meta.chapters[2]?.title ?? '').includes('第三章'), String(novel.meta.chapters[2]?.title))
  const prose = await novel.readChapter(1)
  check('E-2 句末带标点的正文不误判标题', prose.blocks.every((block) => block.type !== 'heading' || !block.text.includes('。')), prose.blocks.map((block) => `${block.type}:${block.text}`).join(' / '))

  let threw = false
  try {
    await openNovel({
      name: '坏文件.docx',
      size: bytes.length,
      range: bytesReader(new Uint8Array([1, 2, 3, 4]))
    })
  } catch {
    threw = true
  }
  check('E-3 非 zip 的 docx 明确报错', threw)

  await novel.close()

  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— DOCX 链路不能算完成。')
    process.exitCode = 1
  }
}

void main().catch((error) => {
  console.error('verify:docx 崩溃：', error)
  process.exitCode = 1
})
