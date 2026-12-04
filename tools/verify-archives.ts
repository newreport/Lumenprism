/**
 * B4-T40 RAR / CBR / 7z 验收。
 *
 * 两个样本都以 base64 内嵌，不依赖本机装了 WinRAR / 7-Zip：
 *   - CBR：GitHub `ssokolow/rar-test-files` 的 RAR5 小样（含 jpg + png）；
 *   - 7z：同一组图片用 7-Zip 压出的最小包。
 *
 * 覆盖「识别 → 解包 → 排序 → 页源 → 坏包人话」整条链路。
 * 运行：npm run verify:archives
 */

import { classifyBook, type RangeReader } from '@reader/core'
import { createArchivePageSource, readArchiveImages } from '../apps/desktop/src/main/library/archiveLoader'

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

const CBR_BASE64 =
  'UmFyIRoHAQAzkrXlCgEFBgAFAQGAgAD0HZqmIgIC1gEG3AG2gwLQDlA6bLFw2oAFAQx0ZXN0ZmlsZS5qcGfFTNMmZEUy9lA12dPGdnOSIQEQfCUEEQaFIC1LaxGhBraEEGiWvg7U3PhaCC+AISAx6AW1qbGzgKOyVPjG9Jpm5ubvk/5obhmGBh//X94ueU/gC3YLkAIIAAxNQ/ULQJIztPVL7JkT+apCKEWVXXGVll2XGV2G2BtaM024UpiiE686V6a8p9wMKgiLivmFTgFGdX+VZhaZRGUEn/iE4eUedQHYfoJJ8FkKkT/Hb7U7xYn2O1cmetrlwyRxyedm/TCSxywY6uilmhyah/QZVE7d6+Yz3o/M4lDcHCICAtcABtcAtoMC0A5QOmKssK+AAAEMdGVzdGZpbGUucG5niVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAMAAABFaP0WAAAABlBMVEUAAAD///+l2Z/dAAAADElEQVR4AWNgYARCAAAMAAM54HcDAAAAAElFTkSuQmCCHXdWUQMFBAA='

const SEVEN_Z_BASE64 =
  'N3q8ryccAASBQFAHfwEAAAAAAAAjAAAAAAAAAMSAnazgATIA9l0Af7Yb7fCEQFjjkd4QJ1aKHI7SNmcaCCKrpYtfRyLSnoQ9/7OTp+kYb6WPGgpr+vG0Nhxhj+jy9KXh6OHfHCOZ3GFoq1r57DFikqQ4p+DMTD641jrIZkUdQEngkEg9J3mILm/hWq2q7fCHp0/bJTOAZO5Ti2i3281eSxFppFSxIgdv+aWt0t+XI3tMGQY6VUIGa8d6rUAaeCTfSaqpEwDcs3Hv5G/5gx+asYMqnZvkhBci3Tb5Qvff5OsnfdDoxgxHINEwwykbBpS8bWOhhMFPkOwsl6dMufkJUoBqkmaiZ50XwVVcIXryH67hx4iXOCcfhdqNRrQAAAAAgTMHrg/VMnI6dyVHVwXTHKNYIiSonDlGu3QraSNMY90X0makiwYujo1lUxNa+kxrtHUgF3N1V3BsRsUEGBbOpsDcgUVYKjYnGAXEuSHjiBOXWRD3298MD0Jmw9SJozS20681B4Xj80zjb+tqn6w+ksvvJ+E8kn/rTUFjZ5wntRcGgP4BCYCBAAcLAQABIwMBAQVdABAAAAyAxgoBizAjUAAA'

const cbr = new Uint8Array(Buffer.from(CBR_BASE64, 'base64'))
const sevenZ = new Uint8Array(Buffer.from(SEVEN_Z_BASE64, 'base64'))

async function main(): Promise<void> {
  section('A 分类识别')
  const cbrClass = await classifyBook({ name: '样例.cbr', size: cbr.length, range: bytesReader(cbr) })
  check('A-1 .cbr + RAR 魔数判为漫画', cbrClass.kind === 'comic' && cbrClass.format === 'cbr', `kind=${cbrClass.kind} format=${cbrClass.format}`)

  const rarClass = await classifyBook({ name: '样例.rar', size: cbr.length, range: bytesReader(cbr) })
  check('A-2 .rar 判为漫画', rarClass.kind === 'comic' && rarClass.format === 'rar', `kind=${rarClass.kind} format=${rarClass.format}`)

  const sevenClass = await classifyBook({ name: '样例.7z', size: sevenZ.length, range: bytesReader(sevenZ) })
  check('A-3 .7z + 7z 魔数判为漫画', sevenClass.kind === 'comic' && sevenClass.format === '7z', `kind=${sevenClass.kind} format=${sevenClass.format}`)

  const renamed = await classifyBook({ name: '无扩展名包', size: sevenZ.length, range: bytesReader(sevenZ) })
  check('A-4 无扩展名靠 7z 魔数识别', renamed.kind === 'comic' && renamed.format === '7z', `kind=${renamed.kind} format=${renamed.format}`)

  section('B CBR 解包')
  const cbrResult = await readArchiveImages({ format: 'cbr', size: cbr.length, range: bytesReader(cbr) })
  check('B-1 读出两张图', cbrResult.images.length === 2, `images=${cbrResult.images.length}`)
  check('B-2 自然序（jpg 在 png 前）', cbrResult.images.map((item) => item.name).join(',') === 'testfile.jpg,testfile.png', cbrResult.images.map((item) => item.name).join(','))
  const jpg = cbrResult.images[0]?.data ?? new Uint8Array()
  const png = cbrResult.images[1]?.data ?? new Uint8Array()
  check('B-3 jpg 字节头正确', jpg[0] === 0xff && jpg[1] === 0xd8, `${jpg[0]},${jpg[1]}`)
  check('B-4 png 字节头正确', png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47, `${png[0]},${png[1]},${png[2]},${png[3]}`)

  section('C 7z 解包')
  const sevenResult = await readArchiveImages({ format: '7z', size: sevenZ.length, range: bytesReader(sevenZ) })
  check('C-1 读出两张图', sevenResult.images.length === 2, `images=${sevenResult.images.length}`)
  check('C-2 jpg/png 都在', sevenResult.images.some((item) => item.name.endsWith('.jpg')) && sevenResult.images.some((item) => item.name.endsWith('.png')), sevenResult.images.map((item) => item.name).join(','))
  check('C-3 图片数据非空', sevenResult.images.every((item) => item.data.length > 0), sevenResult.images.map((item) => `${item.name}:${item.data.length}`).join(','))

  section('D PageSource 契约')
  const source = await createArchivePageSource({ format: 'cbr', size: cbr.length, range: bytesReader(cbr) })
  check('D-1 pageCount=2', source.pageCount === 2, String(source.pageCount))
  check('D-2 format=cbr', source.format === 'cbr', String(source.format))
  const page0 = await source.getPage(0)
  check('D-3 第 1 页 MIME=image/jpeg', page0.mediaType === 'image/jpeg', String(page0.mediaType))
  const page1 = await source.getPage(1)
  check('D-4 第 2 页 MIME=image/png', page1.mediaType === 'image/png', String(page1.mediaType))

  let rangeFailed = false
  try {
    await source.getPage(2)
  } catch {
    rangeFailed = true
  }
  check('D-5 越界页抛错', rangeFailed)
  await source.close()

  section('E 坏包人话')
  let wrongFormatMessage = ''
  try {
    await readArchiveImages({ format: 'rar', size: sevenZ.length, range: bytesReader(sevenZ) })
  } catch (error) {
    wrongFormatMessage = error instanceof Error ? error.message : String(error)
  }
  check('E-1 把 7z 当 RAR 解有中文错误', wrongFormatMessage.includes('RAR'), wrongFormatMessage)

  let truncatedMessage = ''
  try {
    await readArchiveImages({ format: 'cbr', size: 32, range: bytesReader(cbr.subarray(0, 32)) })
  } catch (error) {
    truncatedMessage = error instanceof Error ? error.message : String(error)
  }
  check('E-2 截断包不静默成功', truncatedMessage.length > 0, truncatedMessage)

  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— 压缩包链路不能算完成。')
    process.exitCode = 1
  }
}

void main().catch((error) => {
  console.error('verify:archives 崩溃：', error)
  process.exitCode = 1
})
