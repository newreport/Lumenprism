/**
 * B5 T47 漫画纯函数验收：跨页判定 / 拆分高度 / GIF·动态 WebP·APNG 识别。
 */

import {
  COMIC_SPREAD_ASPECT_THRESHOLD,
  comicDisplayHeight,
  comicSplitAspect,
  comicSplitHalfHeight,
  createZipPageSource,
  detectComicMedia,
  isComicSpread
} from '@reader/core'
import yazl from 'yazl'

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

function bytesOf(...parts: Array<string | number[]>): Uint8Array {
  const out: number[] = []
  for (const part of parts) {
    if (typeof part === 'string') {
      for (let index = 0; index < part.length; index += 1) out.push(part.charCodeAt(index) & 0xff)
    } else {
      out.push(...part)
    }
  }
  return new Uint8Array(out)
}

function gif(withControl: boolean): Uint8Array {
  const control = withControl ? [0x21, 0xf9, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00] : []
  return bytesOf('GIF89a', [0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00], control, [0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b])
}

function animatedWebp(): Uint8Array {
  const data = bytesOf('RIFF', [0x1a, 0x00, 0x00, 0x00], 'WEBP', 'VP8X', [0x0a, 0x00, 0x00, 0x00], [0x02, 0x00, 0x00, 0x00], [0x00, 0x00, 0x00, 0x00])
  return data
}

function staticWebp(): Uint8Array {
  return bytesOf('RIFF', [0x0e, 0x00, 0x00, 0x00], 'WEBP', 'VP8 ', [0x02, 0x00, 0x00, 0x00], [0x00, 0x00])
}

function apng(): Uint8Array {
  return bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'acTL', [0x00, 0x00, 0x00, 0x00], 'IDAT', [0x00, 0x00, 0x00, 0x00])
}

function main(): void {
  console.log('\n[1] 跨页判定与拆分几何')
  equal('阈值', COMIC_SPREAD_ASPECT_THRESHOLD, 1.2)
  check('1.4 是跨页', isComicSpread(1.4))
  check('1.2 不是跨页（严格大于）', !isComicSpread(1.2))
  check('0.7 是单页', !isComicSpread(0.7))
  check('NaN 不是跨页', !isComicSpread(Number.NaN))
  equal('拆分后比例减半', comicSplitAspect(1.4), 0.7)
  equal('非法比例回落', comicSplitAspect(0), 0.5)
  equal('普通页高', comicDisplayHeight(720, 1.4, false, 1), 514)
  equal('拆分页总高', comicDisplayHeight(720, 1.4, true, 1), 2057)
  equal('拆分单半高', comicSplitHalfHeight(720, 1.4, 1), 1029)
  equal('拆分页总高 = 两半之和 ±1', Math.abs(comicDisplayHeight(720, 1.4, true, 1) - comicSplitHalfHeight(720, 1.4, 1) * 2) <= 1, true)
  equal('缩放 1.5 后页高', comicDisplayHeight(720, 1.4, false, 1.5), 771)
  equal('竖版页不拆分', comicDisplayHeight(720, 0.7, true, 1), 1029)

  console.log('\n[2] 动图识别')
  const animatedGif = detectComicMedia(gif(true), '')
  equal('GIF 类型', animatedGif.mediaType, 'image/gif')
  equal('GIF 有控制块 → 动图', animatedGif.animated, true)
  equal('GIF 无控制块 → 静态', detectComicMedia(gif(false), '').animated, false)
  const webp = detectComicMedia(animatedWebp(), '')
  equal('WebP 类型', webp.mediaType, 'image/webp')
  equal('VP8X animation 位 → 动图', webp.animated, true)
  equal('静态 WebP', detectComicMedia(staticWebp(), '').animated, false)
  const png = detectComicMedia(apng(), '')
  equal('APNG 类型', png.mediaType, 'image/png')
  equal('acTL 在 IDAT 前 → 动图', png.animated, true)
  const jpeg = detectComicMedia(bytesOf([0xff, 0xd8, 0xff, 0xe0, 0x00]), 'image/jpeg')
  equal('JPEG 静态', jpeg.animated, false)
  equal('JPEG 类型', jpeg.mediaType, 'image/jpeg')
  const unknown = detectComicMedia(bytesOf([0x01, 0x02]), 'image/gif')
  equal('未知字节但 mediaType 是 GIF → 按动图', unknown.animated, true)

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exitCode = 1
}

/**
 * ZIP / CBZ 里的 GIF 必须是**整页原样**的一页。
 *
 * 用户口径（2026-12）：「漫画要能读 zip 里的 gif，可以动」。
 * 动图能不能动取决于两件事，缺一不可：
 *  1. 页源把 `.gif` 列进页序（不是只认 jpg/png）；
 *  2. 交给 `<img>` 的字节与媒体类型是原始 GIF（不被转码成 JPEG/PNG，否则只剩首帧）。
 * 这里用真实的 ZIP 字节把两条都钉住。
 */
function zipGifCases(): void {
  console.log('\n[3] ZIP 里的 GIF 页')
  const gifBytes = gif(true)
  const pngBytes = bytesOf(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    [0x00, 0x00, 0x00, 0x0d],
    'IHDR',
    [0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00]
  )
  const zip = new yazl.ZipFile()
  zip.addBuffer(Buffer.from(pngBytes), '001.png')
  zip.addBuffer(Buffer.from(gifBytes), '002.GIF')
  zip.addBuffer(Buffer.from(pngBytes), '003.png')
  zip.end()
  const chunks: Buffer[] = []
  zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk))
  zip.outputStream.on('end', () => {
    const archive = Buffer.concat(chunks)
    void (async (): Promise<void> => {
      const source = await createZipPageSource({
        size: archive.length,
        range: async (offset: number, length: number) =>
          new Uint8Array(archive.subarray(offset, offset + length))
      })
      equal('ZIP 页数含 GIF（3 页）', source.pageCount, 3)
      const page = await source.getPage(1)
      equal('ZIP 里的 GIF 页 mediaType', page.mediaType, 'image/gif')
      const head = Buffer.from(page.data.subarray(0, 6)).toString('ascii')
      equal('字节是原始 GIF 头', head, 'GIF89a')
      equal('字节完整到结尾标记 0x3b', page.data[page.data.length - 1], 0x3b)
      equal('原始字节长度不变', page.data.byteLength, gifBytes.byteLength)
      equal('仍被判为动图', detectComicMedia(page.data, page.mediaType).animated, true)
      await source.close()
      console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
      if (fail > 0) process.exitCode = 1
    })()
  })
}

main()
zipGifCases()
