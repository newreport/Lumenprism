/**
 * B11 格式长尾验收：TAR/CBT、PPTX、RTF、MHTML、UMD、CHM、DjVu。
 *
 * 样本全部在内存里现造（DjVu 用仓库外的公开小样本，可选），
 * 不依赖 Electron / 数据库 / 正式 data 目录。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { deflateSync } from 'node:zlib'
import { strToU8, zipSync } from 'fflate'
import { CHMKit } from 'chmkit'
import {
  classifyBook,
  createTarPageSource,
  createUmdPageSource,
  openNovel
} from '@reader/core'
import { openChmNovel } from '../apps/desktop/src/main/library/chmNovel'
import { createDjvuPageSource } from '../apps/desktop/src/main/library/djvuPageSource'
import { encodePng } from '../apps/desktop/src/main/library/pngEncode'

const root = path.resolve('.tmp/verify-b11')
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

const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=',
    'base64'
  )
)

function readerOf(bytes: Uint8Array): (offset: number, length: number) => Promise<Uint8Array> {
  return async (offset, length) => bytes.subarray(offset, offset + length)
}

function tarHeader(name: string, size: number): Uint8Array {
  const header = new Uint8Array(512)
  const put = (value: string, offset: number): void => {
    for (let i = 0; i < value.length; i += 1) header[offset + i] = value.charCodeAt(i)
  }
  put(name, 0)
  put('0000644', 100)
  put('0000000', 108)
  put('0000000', 116)
  put(`${size.toString(8).padStart(11, '0')}\0`, 124)
  put('00000000000\0', 136)
  for (let i = 148; i < 156; i += 1) header[i] = 0x20
  header[156] = 0x30
  put('ustar\0', 257)
  put('00', 263)
  put('user', 265)
  put('group', 297)
  let sum = 0
  for (const byte of header) sum += byte
  put(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return header
}

function makeTar(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const chunks: Uint8Array[] = []
  for (const file of files) {
    chunks.push(tarHeader(file.name, file.data.length), file.data)
    const padding = (512 - (file.data.length % 512)) % 512
    if (padding > 0) chunks.push(new Uint8Array(padding))
  }
  chunks.push(new Uint8Array(1024))
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function slideXml(title: string, body: string, imageRel?: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
<p:cSld><p:spTree>
<p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:t>${title}</a:t></a:r></a:p><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:txBody></p:sp>
${imageRel === undefined ? '' : `<p:pic><p:blipFill><a:blip r:embed="${imageRel}"/></p:blipFill></p:pic>`}
</p:spTree></p:cSld></p:sld>`
}

function makePptx(): Uint8Array {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    'ppt/presentation.xml': strToU8(
      '<?xml version="1.0"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>'
    ),
    'ppt/_rels/presentation.xml.rels': strToU8(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>'
    ),
    'ppt/slides/slide1.xml': strToU8(slideXml('第一页标题', '第一页正文', 'rId2')),
    'ppt/slides/_rels/slide1.xml.rels': strToU8(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Target="../media/image1.png"/></Relationships>'
    ),
    'ppt/slides/slide2.xml': strToU8(slideXml('第二页标题', '第二页正文')),
    'ppt/slides/_rels/slide2.xml.rels': strToU8(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    ),
    'ppt/media/image1.png': PNG_1X1,
    'docProps/core.xml': strToU8(
      '<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>演示标题</dc:title><dc:creator>作者甲</dc:creator></cp:coreProperties>'
    )
  }
  return zipSync(files)
}

function makeMhtml(): Uint8Array {
  const main = '<html><head><title>MHT 标题</title></head><body><h1>第一章</h1><p>MHTML 正文</p><img src="img/pixel.png"></body></html>'
  const boundary = 'b11-boundary'
  const text = [
    'MIME-Version: 1.0',
    `Content-Type: multipart/related; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: quoted-printable',
    'Content-Location: https://example.test/index.html',
    '',
    main,
    `--${boundary}`,
    'Content-Type: image/png',
    'Content-Transfer-Encoding: base64',
    'Content-Location: https://example.test/img/pixel.png',
    '',
    Buffer.from(PNG_1X1).toString('base64'),
    `--${boundary}--`,
    ''
  ].join('\r\n')
  return new TextEncoder().encode(text)
}

function makeUmd(): Uint8Array {
  const text = Buffer.from('第一章\n内容一\n第二章\n内容二', 'utf16le')
  const second = Buffer.from('第一章\n内容一\n', 'utf16le').length
  const titles = Buffer.concat([
    Buffer.from([Buffer.byteLength('第一章', 'utf16le')]),
    Buffer.from('第一章', 'utf16le'),
    Buffer.from([Buffer.byteLength('第二章', 'utf16le')]),
    Buffer.from('第二章', 'utf16le')
  ])
  const chunks: Uint8Array[] = []
  const section = (type: number, payload: Uint8Array): void => {
    const head = Buffer.alloc(5)
    head[0] = 0x23
    head.writeUInt16LE(type, 1)
    head[3] = 0
    head[4] = 5 + payload.length
    chunks.push(head, payload)
  }
  const data = (checkValue: number, payload: Uint8Array): void => {
    const head = Buffer.alloc(9)
    head[0] = 0x24
    head.writeUInt32LE(checkValue, 1)
    head.writeUInt32LE(9 + payload.length, 5)
    chunks.push(head, payload)
  }
  const offsets = Buffer.alloc(8)
  offsets.writeUInt32LE(0, 0)
  offsets.writeUInt32LE(second, 4)
  const contentLength = Buffer.alloc(4)
  contentLength.writeUInt32LE(text.length, 0)

  chunks.push(Buffer.from([0x89, 0x9b, 0x9a, 0xde]))
  section(0x01, Buffer.from([1]))
  section(0x02, Buffer.from('UMD 测试书', 'utf16le'))
  section(0x0b, contentLength)
  section(0x83, Buffer.from([1, 0, 0, 0]))
  data(0x1234, offsets)
  section(0x84, Buffer.from([0x34, 0x12, 0, 0]))
  data(0x1234, titles)
  data(0x22, deflateSync(text))
  return Buffer.concat(chunks)
}

function makeUmdComic(): Uint8Array {
  const chunks: Uint8Array[] = []
  const section = (type: number, payload: Uint8Array): void => {
    const head = Buffer.alloc(5)
    head[0] = 0x23
    head.writeUInt16LE(type, 1)
    head[3] = 0
    head[4] = 5 + payload.length
    chunks.push(head, payload)
  }
  const data = (checkValue: number, payload: Uint8Array): void => {
    const head = Buffer.alloc(9)
    head[0] = 0x24
    head.writeUInt32LE(checkValue, 1)
    head.writeUInt32LE(9 + payload.length, 5)
    chunks.push(head, payload)
  }
  chunks.push(Buffer.from([0x89, 0x9b, 0x9a, 0xde]))
  section(0x01, Buffer.from([2]))
  section(0x02, Buffer.from('UMD 漫画', 'utf16le'))
  section(0x0e, new Uint8Array())
  data(0x1111, PNG_1X1)
  data(0x2222, PNG_1X1)
  return Buffer.concat(chunks)
}

function makeRtf(): Uint8Array {
  const source = '{\\rtf1\\ansi\\ansicpg936 \\b Hello\\b0 \\par \\\'d6\\\'d0\\\'ce\\\'c4}'
  return Uint8Array.from(Buffer.from(source, 'latin1'))
}

async function main(): Promise<void> {
  await fsp.mkdir(root, { recursive: true })
  console.log('B11 格式长尾')

  // TAR / CBT
  const tar = makeTar([
    { name: '001.png', data: PNG_1X1 },
    { name: '002.png', data: PNG_1X1 }
  ])
  const tarClass = await classifyBook({ name: '合集.cbt', size: tar.length, range: readerOf(tar) })
  equal('TAR 分类格式', tarClass.format, 'cbt')
  equal('TAR 分类类型', tarClass.kind, 'comic')
  equal('TAR 页数', tarClass.pageCount, 2)
  const tarSource = await createTarPageSource({ size: tar.length, range: readerOf(tar) })
  equal('TAR 页源页数', tarSource.pageCount, 2)
  const tarPage = await tarSource.getPage(1)
  check('TAR 第二页是 PNG', tarPage.mediaType === 'image/png' && tarPage.data.length === PNG_1X1.length)
  await tarSource.close()

  // ★ 扩展名与文件头冲突：`.cbt` 的真身是 ZIP（网络上的 CBT 大多是 ZIP）
  {
    const zipCbt = zipSync({
      '001.png': PNG_1X1,
      '002.png': PNG_1X1,
      '003.png': PNG_1X1
    })
    const zipCbtClass = await classifyBook({ name: '伪装的.cbt', size: zipCbt.length, range: readerOf(zipCbt) })
    check(
      '★ .cbt 但文件头是 ZIP → 按 ZIP 漫画识别（不再被扩展名拖去 TAR）',
      zipCbtClass.format === 'zip' || zipCbtClass.format === 'cbz',
      `format=${zipCbtClass.format} kind=${zipCbtClass.kind}`
    )
    check('★ .cbt 但文件头是 ZIP → 归类为漫画而不是不支持', zipCbtClass.kind === 'comic', `kind=${zipCbtClass.kind}`)
  }

  // PPTX
  const pptx = makePptx()
  const pptxClass = await classifyBook({ name: '演示.pptx', size: pptx.length, range: readerOf(pptx) })
  equal('PPTX 分类格式', pptxClass.format, 'pptx')
  equal('PPTX 分类类型', pptxClass.kind, 'novel')
  const pptxNovel = await openNovel({ name: '演示.pptx', size: pptx.length, range: readerOf(pptx) })
  equal('PPTX 标题', pptxNovel.meta.title, '演示标题')
  equal('PPTX 作者', pptxNovel.meta.author, '作者甲')
  equal('PPTX 章节数', pptxNovel.meta.chapters.length, 2)
  const pptxChapter = await pptxNovel.readChapter(0)
  check('PPTX 第一页文字', pptxChapter.blocks.some((block) => block.text.includes('第一页正文')))
  const pptxImage = await pptxNovel.readResource('ppt/media/image1.png')
  check('PPTX 图片资源', pptxImage !== null && pptxImage.data.length === PNG_1X1.length)
  await pptxNovel.close()

  // RTF
  const rtfClass = await classifyBook({ name: '文档.rtf', size: makeRtf().length, range: readerOf(makeRtf()) })
  equal('RTF 分类', rtfClass.format, 'rtf')
  const rtfNovel = await openNovel({ name: '文档.rtf', size: makeRtf().length, range: readerOf(makeRtf()) })
  const rtfChapter = await rtfNovel.readChapter(0)
  check('RTF 正文中文', rtfChapter.blocks.some((block) => block.text.includes('中文')))
  check(
    'RTF 粗体 run',
    rtfChapter.blocks.some((block) => block.runs?.some((run) => run.bold === true && run.text.includes('Hello')) === true)
  )
  await rtfNovel.close()
  let rtfBadMessage = ''
  try {
    await openNovel({ name: '坏.rtf', size: 8, range: readerOf(new TextEncoder().encode('{\\rtf1')) })
  } catch (error) {
    rtfBadMessage = error instanceof Error ? error.message : ''
  }
  check('坏 RTF 给中文错误', rtfBadMessage.includes('RTF') || rtfBadMessage.includes('正文'))

  // MHTML
  const mhtml = makeMhtml()
  const mhtmlClass = await classifyBook({ name: '网页.mhtml', size: mhtml.length, range: readerOf(mhtml) })
  equal('MHTML 分类', mhtmlClass.format, 'mhtml')
  const mhtmlNovel = await openNovel({ name: '网页.mhtml', size: mhtml.length, range: readerOf(mhtml) })
  equal('MHTML 标题', mhtmlNovel.meta.title, 'MHT 标题')
  const mhtmlChapter = await mhtmlNovel.readChapter(0)
  check('MHTML 正文', mhtmlChapter.blocks.some((block) => block.text.includes('MHTML 正文')))
  const mhtmlImageBlock = mhtmlChapter.blocks.find((block) => block.type === 'image')
  check('MHTML 内联图片块', mhtmlImageBlock?.resource !== undefined)
  const mhtmlImage = mhtmlImageBlock?.resource === undefined ? null : await mhtmlNovel.readResource(mhtmlImageBlock.resource)
  check('MHTML 图片资源', mhtmlImage !== null && mhtmlImage.data.length === PNG_1X1.length)
  await mhtmlNovel.close()

  // UMD
  const umd = makeUmd()
  const umdClass = await classifyBook({ name: '小说.umd', size: umd.length, range: readerOf(umd) })
  equal('UMD 分类', umdClass.format, 'umd')
  equal('UMD 类型', umdClass.kind, 'novel')
  const umdNovel = await openNovel({ name: '小说.umd', size: umd.length, range: readerOf(umd) })
  equal('UMD 章节数', umdNovel.meta.chapters.length, 2)
  const umdChapter = await umdNovel.readChapter(1)
  check('UMD 第二章正文', umdChapter.blocks.some((block) => block.text.includes('内容二')))
  await umdNovel.close()

  const umdComicBytes = makeUmdComic()
  const umdComicClass = await classifyBook({
    name: '漫画.umd',
    size: umdComicBytes.length,
    range: readerOf(umdComicBytes)
  })
  equal('UMD 漫画分类', umdComicClass.format, 'umd')
  equal('UMD 漫画类型', umdComicClass.kind, 'comic')
  const umdComic = await createUmdPageSource({ size: umdComicBytes.length, range: readerOf(umdComicBytes) })
  equal('UMD 漫画页数', umdComic.pageCount, 2)
  const umdPage = await umdComic.getPage(0)
  check('UMD 漫画第一页是 PNG', umdPage.mediaType === 'image/png' && umdPage.data.length === PNG_1X1.length)
  await umdComic.close()

  // CHM
  const chmFiles = new Map<string, Uint8Array>([
    ['index.html', new TextEncoder().encode('<html><body><h1>CHM 首页</h1><p>CHM 正文一</p><img src="pixel.png"></body></html>')],
    ['page2.html', new TextEncoder().encode('<html><body><h1>CHM 第二页</h1><p>CHM 正文二</p></body></html>')],
    ['pixel.png', PNG_1X1]
  ])
  const chmBytes = CHMKit.packFiles(chmFiles, { compression: false, title: 'CHM 测试' })
  const chmNovel = await openChmNovel({ bytes: chmBytes, fallbackTitle: 'CHM 测试' })
  equal('CHM 标题', chmNovel.meta.title, 'CHM 测试')
  check('CHM 章节数', chmNovel.meta.chapters.length >= 1)
  const chmChapter = await chmNovel.readChapter(0)
  check('CHM 正文', chmChapter.blocks.some((block) => block.text.includes('CHM 正文')))
  const chmCover = chmNovel.coverResource
  check('CHM 封面资源', chmCover !== null)
  if (chmCover !== null) {
    const blob = await chmNovel.readResource(chmCover)
    check('CHM 图片资源', blob !== null && blob.data.length === PNG_1X1.length)
  }
  await chmNovel.close()

  // DjVu（可选样本）
  const djvuPath = path.join(root, 'boy.djvu')
  const fixturePath = path.resolve('.tmp/b11-fixtures/boy.djvu')
  let djvuBytes: Uint8Array | null = null
  try {
    djvuBytes = await fsp.readFile(fixturePath)
  } catch {
    console.log('  SKIP  DjVu 真实样本（未找到 .tmp/b11-fixtures/boy.djvu）')
  }
  if (djvuBytes !== null) {
    const djvuClass = await classifyBook({ name: 'boy.djvu', size: djvuBytes.length, range: readerOf(djvuBytes) })
    equal('DjVu 分类', djvuClass.format, 'djvu')
    const djvuSource = await createDjvuPageSource({ size: djvuBytes.length, range: readerOf(djvuBytes) })
    check('DjVu 有页面', djvuSource.pageCount > 0)
    const page = await djvuSource.getPage(0)
    check('DjVu 渲染为 PNG', page.mediaType === 'image/png' && page.data[0] === 0x89 && page.data[1] === 0x50)
    await djvuSource.close()
    await fsp.writeFile(djvuPath, djvuBytes)
  }

  const png = encodePng(2, 2, new Uint8Array(16).fill(255))
  check('PNG 编码签名', png[0] === 0x89 && png.toString('ascii', 1, 4) === 'PNG')

  console.log(`\nB11: ${pass} passed, ${fail} failed`)
  if (fail > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
