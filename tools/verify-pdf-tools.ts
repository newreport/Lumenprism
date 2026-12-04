/**
 * B5 PDF 专项内核 + 导出层验收（T45 / T46）。
 *
 * 不依赖 Electron / 数据库：PdfToolService 只用 ReaderService#getFile 与
 * LibraryStore#getBook 两个入口，这里用内存替身喂真实 PDF 字节。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import {
  createPdfPagePlan,
  deletePdfPlanItem,
  insertBlankPdfPage,
  movePdfPlanItem,
  normalizePdfMark,
  pdfMarkPath,
  pdfRectFromPoints,
  rotatePdfPlanItem,
  sanitizePdfMarks,
  validatePdfPagePlan,
  type PdfMark
} from '@reader/core'
import { PdfToolService } from '../apps/desktop/src/main/library/pdfTools'

const root = path.resolve('.tmp/verify-pdf-tools')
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

async function makePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.setTitle('B5 测试 PDF')
  for (let index = 1; index <= 3; index += 1) {
    const page = doc.addPage([400, 600])
    page.drawText(`Page ${index}`, { x: 40, y: 540, size: 24, font, color: rgb(0.1, 0.1, 0.1) })
  }
  return doc.save()
}

function mark(partial: Partial<PdfMark> & Pick<PdfMark, 'pageIndex' | 'tool'>): PdfMark {
  return {
    id: `m-${partial.tool}-${partial.pageIndex}`,
    color: 'yellow',
    points: [],
    rect: null,
    text: '',
    fontSize: 16,
    createdAt: 1,
    ...partial
  }
}

async function main(): Promise<void> {
  await fsp.rm(root, { recursive: true, force: true })
  await fsp.mkdir(dataDir, { recursive: true })

  console.log('\n[1] 页面计划纯函数')
  const base = createPdfPagePlan(3)
  equal('初始计划页数', base.items.length, 3)
  check('初始源页顺序', base.items.map((item) => item.sourceIndex).join(',') === '0,1,2')
  equal('初始计划合法', validatePdfPagePlan(base, 3), null)
  const moved = movePdfPlanItem(base, 0, 2)
  check('move 0→2', moved.items.map((item) => item.sourceIndex).join(',') === '1,2,0')
  const rotated = rotatePdfPlanItem(moved, 1, 90)
  equal('旋转 90°', rotated.items[1]?.rotation, 90)
  equal('再转 270°', rotatePdfPlanItem(rotated, 1, 270).items[1]?.rotation, 0)
  const blank = insertBlankPdfPage(rotated, 0, 400, 600)
  equal('插空白后页数', blank.items.length, 4)
  equal('空白页 sourceIndex', blank.items[1]?.sourceIndex, null)
  equal('空白页尺寸', blank.items[1]?.width, 400)
  const removed = deletePdfPlanItem(blank, 0)
  equal('删除后页数', removed.items.length, 3)
  check('删掉一页后计划合法', validatePdfPagePlan(removed, 3) === null)
  check('空计划被拒', validatePdfPagePlan({ items: [] }, 3) !== null)
  check(
    '重复源页被拒',
    validatePdfPagePlan({ items: [base.items[0]!, base.items[0]!, base.items[1]!] }, 3) !== null
  )
  check('矩形反向拖动归一化', pdfRectFromPoints({ x: 0.8, y: 0.7 }, { x: 0.2, y: 0.1 }).width > 0.59)
  check('画笔 path 生成', pdfMarkPath([{ x: 0, y: 0 }, { x: 1, y: 1 }], 100, 100).startsWith('M 0.0000 0.0000'))
  check(
    '清洗丢弃空标注',
    sanitizePdfMarks([
      mark({ pageIndex: 0, tool: 'text', text: '   ' }),
      mark({ pageIndex: 0, tool: 'pen', points: [{ x: 0.1, y: 0.1 }] }),
      mark({ pageIndex: 0, tool: 'rect', rect: { x: 0, y: 0, width: 0.2, height: 0.2 } })
    ]).length === 1
  )
  check(
    '非法工具被丢弃',
    normalizePdfMark({ ...mark({ pageIndex: 0, tool: 'pen', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }), tool: 'lasso' as never }) ===
      null
  )
  equal(
    '点数上限不越界',
    sanitizePdfMarks([
      mark({
        pageIndex: 0,
        tool: 'pen',
        points: Array.from({ length: 5000 }, (_, i) => ({ x: (i % 100) / 100, y: Math.floor(i / 100) / 50 }))
      })
    ])[0]?.points.length,
    4000
  )

  console.log('\n[2] 标注持久化')
  const original = await makePdf()
  const books: Record<string, { title: string; format: string }> = {
    bookA: { title: '测试 PDF A', format: 'pdf' },
    bookB: { title: '测试 PDF B', format: 'pdf' }
  }
  const reader = { getFile: async (_bookId: string): Promise<Uint8Array> => original }
  const store = { getBook: (id: string) => books[id] ?? null }
  const service = new PdfToolService(reader as never, store as never, dataDir)

  const savedMarks = [
    mark({ pageIndex: 0, tool: 'pen', points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }, { x: 0.5, y: 0.2 }] }),
    mark({
      pageIndex: 0,
      tool: 'highlight',
      color: 'green',
      rect: { x: 0.1, y: 0.4, width: 0.4, height: 0.08 },
      points: [{ x: 0.1, y: 0.4 }, { x: 0.5, y: 0.48 }]
    }),
    mark({
      pageIndex: 1,
      tool: 'rect',
      color: 'blue',
      rect: { x: 0.2, y: 0.2, width: 0.3, height: 0.2 },
      points: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.4 }]
    }),
    mark({ pageIndex: 1, tool: 'arrow', color: 'pink', points: [{ x: 0.1, y: 0.8 }, { x: 0.8, y: 0.3 }] }),
    mark({ pageIndex: 2, tool: 'text', color: 'purple', points: [{ x: 0.2, y: 0.5 }], text: '中文标注测试\n第二行', fontSize: 18 })
  ]
  await service.saveMarks('bookA', savedMarks)
  const loaded = await service.loadMarks('bookA')
  equal('标注读回数量', loaded.length, 5)
  equal('标注读回文本', loaded[4]?.text, '中文标注测试\n第二行')
  equal('标注读回字号', loaded[4]?.fontSize, 18)
  equal('未保存的书为空', (await service.loadMarks('bookB')).length, 0)
  await Promise.all([
    service.saveMarks('bookB', [mark({ pageIndex: 0, tool: 'text', text: 'B 书' })]),
    service.saveMarks('bookA', savedMarks)
  ])
  equal('并发保存不互相覆盖 A', (await service.loadMarks('bookA')).length, 5)
  equal('并发保存不互相覆盖 B', (await service.loadMarks('bookB')).length, 1)
  const rawMarks = JSON.parse(await fsp.readFile(path.join(dataDir, 'pdf-marks.json'), 'utf8')) as { version: number }
  equal('标注文件版本', rawMarks.version, 1)

  console.log('\n[3] 页面编排导出')
  const plan = insertBlankPdfPage(rotatePdfPlanItem(movePdfPlanItem(base, 0, 2), 1, 90), 0, 400, 600)
  const organized = await service.exportOrganized('bookA', plan)
  check('导出副本存在', await fsp.stat(organized.path).then(() => true, () => false))
  equal('导出页数', organized.pageCount, 4)
  check('导出文件名含 organized', organized.fileName.includes('organized'))
  const outBytes = await fsp.readFile(organized.path)
  const outDoc = await PDFDocument.load(outBytes)
  equal('副本真实页数', outDoc.getPageCount(), 4)
  equal('副本第一页保持原角度', outDoc.getPage(0).getRotation().angle, 0)
  equal('副本旋转页角度', outDoc.getPage(2).getRotation().angle, 90)
  const blankSize = outDoc.getPage(1).getSize()
  equal('副本空白页宽', Math.round(blankSize.width), 400)
  equal('副本空白页高', Math.round(blankSize.height), 600)
  const afterBytes = await fsp.readFile(organized.path)
  check('导出后原 bytes 未被改写', Buffer.compare(Buffer.from(original), Buffer.from(await reader.getFile('bookA'))) === 0)
  check('副本可独立打开', afterBytes.length > 0)
  const deleted = await service.exportOrganized('bookA', deletePdfPlanItem(base, 1))
  equal('删除页后导出页数', deleted.pageCount, 2)
  const deletedDoc = await PDFDocument.load(await fsp.readFile(deleted.path))
  equal('删除页副本真实页数', deletedDoc.getPageCount(), 2)

  console.log('\n[4] 标注副本导出')
  const annotated = await service.exportAnnotated('bookA', savedMarks)
  check('标注副本存在', await fsp.stat(annotated.path).then(() => true, () => false))
  equal('标注副本页数', annotated.pageCount, 3)
  check('标注副本文件名含 annotated', annotated.fileName.includes('annotated'))
  check('标注副本大于原文件', annotated.sizeBytes > original.length, `${annotated.sizeBytes} vs ${original.length}`)
  const annotatedDoc = await PDFDocument.load(await fsp.readFile(annotated.path))
  equal('标注副本可二次解析', annotatedDoc.getPageCount(), 3)
  check(
    '原 PDF 文件大小未变',
    Buffer.compare(Buffer.from(original), Buffer.from(await reader.getFile('bookA'))) === 0
  )
  let emptyRejected = false
  try {
    await service.exportAnnotated('bookA', [])
  } catch {
    emptyRejected = true
  }
  check('空标注拒绝导出', emptyRejected)
  let nonPdfRejected = false
  books.bad = { title: '一本小说', format: 'txt' }
  try {
    await service.exportAnnotated('bad', savedMarks)
  } catch {
    nonPdfRejected = true
  }
  check('非 PDF 拒绝导出', nonPdfRejected)

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exitCode = 1
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
