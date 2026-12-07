/**
 * B10 PDF 工作流验收：纯函数 + PdfToolService 的四个落盘能力。
 *
 * 不依赖 Electron / 数据库；PDF 由 pdf-lib 现造，provider 只回内存字节。
 * 覆盖 T65 图片会话、T66 Markdown、T67 插入、T69 保守重写。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import {
  buildPdfMarkdown,
  parsePdfPageRange,
  pdfSizeDelta,
  stripRepeatedPdfLines
} from '@reader/core'
import { PdfToolService } from '../apps/desktop/src/main/library/pdfTools'

const root = path.resolve('.tmp/verify-pdf-workflow')
const dataDir = path.join(root, 'data')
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

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII='

async function makePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.setTitle('B10 workflow')
  for (let index = 1; index <= 4; index += 1) {
    const page = doc.addPage([400, 600])
    page.drawText('BOOK HEADER', { x: 40, y: 560, size: 10, font, color: rgb(0.4, 0.4, 0.4) })
    page.drawText(`Page ${index} body text`, { x: 40, y: 500, size: 20, font, color: rgb(0.1, 0.1, 0.1) })
  }
  return doc.save()
}

async function writeInsertPdf(target: string): Promise<void> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let index = 1; index <= 2; index += 1) {
    const page = doc.addPage([300, 400])
    page.drawText(`Inserted ${index}`, { x: 30, y: 350, size: 18, font })
  }
  await fsp.writeFile(target, await doc.save())
}

async function main(): Promise<void> {
  await fsp.rm(root, { recursive: true, force: true })
  await fsp.mkdir(dataDir, { recursive: true })

  console.log('\n[1] 页码范围与 Markdown 纯函数')
  equal('1-3,5 解析', JSON.stringify(parsePdfPageRange('1-3,5', 10).pages), JSON.stringify([0, 1, 2, 4]))
  equal('中文逗号 / 倒序区间', JSON.stringify(parsePdfPageRange('5，2-3', 10).pages), JSON.stringify([1, 2, 4]))
  equal('全部', parsePdfPageRange('全部', 3).pages.length, 3)
  equal('all 大小写', parsePdfPageRange('ALL', 2).pages.length, 2)
  check('越界拒绝', parsePdfPageRange('1-11', 10).error !== null)
  check('非法写法拒绝', parsePdfPageRange('abc', 10).error !== null)
  // ★ 页数未知（NaN）时必须报错，不能把「1-3」静默解析成第 1 页
  check(
    '★ 页数为 NaN 时拒绝解析而不是静默导出首页',
    parsePdfPageRange('1-3', Number.NaN).error !== null &&
      parsePdfPageRange('全部', Number.NaN).pages.length === 0,
    JSON.stringify(parsePdfPageRange('1-3', Number.NaN))
  )
  const delta = pdfSizeDelta(1000, 800)
  equal('节省字节', delta.savedBytes, 200)
  equal('节省百分比', delta.savedPercent, 20)
  equal('体积增大为负', pdfSizeDelta(1000, 1200).savedBytes, -200)
  const stripped = stripRepeatedPdfLines([
    { index: 0, text: 'BOOK HEADER\nPage 1 body\n1' },
    { index: 1, text: 'BOOK HEADER\nPage 2 body\n2' },
    { index: 2, text: 'BOOK HEADER\nPage 3 body\n3' }
  ])
  check('重复页眉被去掉', stripped.every((page) => !page.text.includes('BOOK HEADER')))
  check('正文保留', stripped[1]?.text.includes('Page 2 body') === true)
  check('不同页码不被误删', stripped[1]?.text.includes('2') === true)
  const markdown = buildPdfMarkdown('测试书', [{ index: 0, text: '正文' }], new Date(2026, 11, 3))
  check('Markdown 标题', markdown.startsWith('# 测试书'))
  check('Markdown 页标题', markdown.includes('## 第 1 页'))
  check('Markdown 日期确定', markdown.includes('2026-12-03'))

  console.log('\n[2] PdfToolService 导出')
  const original = await makePdf()
  const book = {
    id: 'bookA',
    title: '工作流测试',
    format: 'pdf',
    sourceId: 'sourceA',
    uri: 'memory://bookA.pdf',
    sizeBytes: original.length
  }
  const provider = { readAll: async (): Promise<Uint8Array> => original }
  const reader = { getFile: async (): Promise<Uint8Array> => original }
  const store = {
    getBook: (id: string) => (id === 'bookA' ? book : null),
    getSource: (id: string) => (id === 'sourceA' ? { id: 'sourceA' } : null)
  }
  const service = new PdfToolService(reader as never, store as never, dataDir, (() => provider) as never)

  const textExport = await service.exportMarkdown('bookA', [0, 1])
  check('Markdown 文件存在', await fsp.stat(textExport.path).then(() => true, () => false))
  equal('Markdown 页数', textExport.pageCount, 2)
  check('Markdown 文件名 .md', textExport.fileName.endsWith('.md'))
  const markdownOnDisk = await fsp.readFile(textExport.path, 'utf8')
  check('只导出选中页', markdownOnDisk.includes('## 第 2 页') && !markdownOnDisk.includes('## 第 3 页'))
  check('Markdown 去掉重复页眉', !markdownOnDisk.includes('BOOK HEADER'))
  check('Markdown 含正文', markdownOnDisk.includes('Page 1 body text'))

  const optimized = await service.optimize('bookA')
  check('压缩副本存在', await fsp.stat(optimized.path).then(() => true, () => false))
  equal('压缩页数', optimized.pageCount, 4)
  equal('linearized 如实为 false', optimized.linearized, false)
  equal('原始体积一致', optimized.originalBytes, original.length)
  equal('节省字节计算', optimized.savedBytes, original.length - optimized.sizeBytes)
  check('重写后可再次解析', (await PDFDocument.load(await fsp.readFile(optimized.path))).getPageCount() === 4)

  const started = await service.beginImageExport('bookA', 'png')
  await service.writeImageExport(started.token, 0, PNG_1X1)
  await service.writeImageExport(started.token, 1, `data:image/png;base64,${PNG_1X1}`)
  const finished = await service.finishImageExport(started.token)
  equal('图片导出页数', finished.pageCount, 2)
  equal('图片文件数', finished.files.length, 2)
  check(
    '图片落盘有 PNG magic',
    (await fsp.readFile(finished.files[0]!)).subarray(0, 4).toString('hex') === '89504e47'
  )
  check('图片文件名按页补零', path.basename(finished.files[0]!) === 'page-0001.png')
  let wrongFormatRejected = false
  const junk = await service.beginImageExport('bookA', 'jpg')
  try {
    await service.writeImageExport(junk.token, 0, PNG_1X1)
  } catch {
    wrongFormatRejected = true
  }
  check('JPEG 会话拒绝 PNG', wrongFormatRejected)
  await service.abortImageExport(junk.token)
  check('中止后目录被清理', !(await fsp.stat(junk.dir).then(() => true, () => false)))

  const insertPdfPath = path.join(root, 'insert.pdf')
  await writeInsertPdf(insertPdfPath)
  const pickPdf = await service.registerInsertFile(insertPdfPath)
  equal('插入 PDF 页数', pickPdf.pageCount, 2)
  const insertedPdf = await service.insertFile('bookA', 1, pickPdf.token)
  equal('插入 PDF 后总页数', insertedPdf.pageCount, 6)
  equal('插入页数', insertedPdf.insertedPages, 2)
  equal('插入后副本真实页数', (await PDFDocument.load(await fsp.readFile(insertedPdf.path))).getPageCount(), 6)
  let reuseRejected = false
  try {
    await service.insertFile('bookA', 1, pickPdf.token)
  } catch {
    reuseRejected = true
  }
  check('插入 token 一次性', reuseRejected)

  const imagePath = path.join(root, 'insert.png')
  await fsp.writeFile(imagePath, Buffer.from(PNG_1X1, 'base64'))
  const pickImage = await service.registerInsertFile(imagePath)
  equal('插入图片 kind', pickImage.kind, 'image')
  const insertedImage = await service.insertFile('bookA', 0, pickImage.token)
  equal('插入图片后总页数', insertedImage.pageCount, 5)
  equal('插入图片页数', insertedImage.insertedPages, 1)
  let badPositionRejected = false
  try {
    await service.insertFile('bookA', 99, (await service.registerInsertFile(imagePath)).token)
  } catch {
    badPositionRejected = true
  }
  check('插入位置越界拒绝', badPositionRejected)

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exitCode = 1
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
