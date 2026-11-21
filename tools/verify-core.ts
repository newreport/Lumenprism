/**
 * 独立复核脚本：用真实 fixtures 验证 @reader/core 的判定与页序。
 * 不属于产品代码，运行方式：
 *   npx esbuild tools/verify-core.ts --bundle --platform=node --format=esm --outfile=.tmp/verify-core.mjs && node .tmp/verify-core.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { zipSync } from 'fflate'
import { classifyBook, createZipPageSource, imageEntries, parseMobiImageRefs, readZipDirectory } from '@reader/core'
import type { RangeReader } from '@reader/core'

const ROOT = path.resolve('fixtures')

function nodeRange(absPath: string): RangeReader {
  return async (offset, length) => {
    const fh = await fs.promises.open(absPath, 'r')
    try {
      const buf = Buffer.alloc(Math.max(0, Math.min(length, 64 * 1024 * 1024)))
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset)
      return new Uint8Array(buf.subarray(0, bytesRead))
    } finally {
      await fh.close()
    }
  }
}

async function checkFile(rel: string): Promise<void> {
  const abs = path.join(ROOT, rel)
  const st = await fs.promises.stat(abs)
  const result = await classifyBook({ name: path.basename(abs), size: st.size, range: nodeRange(abs) })
  console.log(
    `[file] ${rel.padEnd(34)} kind=${result.kind.padEnd(11)} fmt=${result.format.padEnd(7)} ` +
      `conf=${result.confidence.toFixed(2)} pages=${String(result.pageCount).padEnd(4)} | ${result.evidence.join(' / ')}`
  )
}

async function main(): Promise<void> {
  await checkFile('漫画/测试漫画 第01话.zip')
  await checkFile('漫画/测试漫画 第02话 - 短篇.cbz')
  await checkFile('小说/测试小说.epub')
  await checkFile('小说/测试小说 UTF8.txt')
  await checkFile('文档/测试文档.pdf')
  await checkFile('杂项/unknown.bin')

  const folder = path.join(ROOT, '漫画', '长条漫画 测试卷')
  const entries = fs.readdirSync(folder).map((name) => ({ name, uri: path.join(folder, name) }))
  const dirResult = await classifyBook({
    name: path.basename(folder),
    size: 0,
    isDirectory: true,
    folderImageCount: entries.filter((e) => /\.(png|jpe?g|webp)$/i.test(e.name)).length,
    range: nodeRange(path.join(folder, entries[0]!.name))
  })
  console.log(
    `[dir ] 长条漫画 测试卷           kind=${dirResult.kind.padEnd(11)} fmt=${dirResult.format.padEnd(7)} ` +
      `conf=${dirResult.confidence.toFixed(2)} | ${dirResult.evidence.join(' / ')}`
  )

  // 页序与逐页可读性
  const zipAbs = path.join(ROOT, '漫画', '测试漫画 第01话.zip')
  const stat = fs.statSync(zipAbs)
  const range = nodeRange(zipAbs)
  const dir = await readZipDirectory(stat.size, range)
  const imgs = imageEntries(dir)
  console.log(`[zip ] 中央目录条目 ${dir.length}，图片 ${imgs.length}，页序 ${imgs.map((e) => e.name).join(',')}`)

  const source = await createZipPageSource({ size: stat.size, range })
  let totalBytes = 0
  for (let i = 0; i < source.pageCount; i += 1) {
    const page = await source.getPage(i)
    totalBytes += page.data.length
    if (page.data.length < 100) throw new Error(`第 ${i} 页数据异常，仅 ${page.data.length} 字节`)
  }
  console.log(`[zip ] pageCount=${source.pageCount} 全部可解码，累计 ${(totalBytes / 1024).toFixed(1)} KB`)

  const pdfRange = nodeRange(path.join(ROOT, '文档', '测试文档.pdf'))
  const head = await pdfRange(0, 1024)
  const magic = Buffer.from(head.subarray(0, 5)).toString('latin1')
  console.log(`[pdf ] 魔数=${JSON.stringify(magic)} 前 1KB 可读，长度 ${head.length}`)

  // EOCD 之后带尾随字节的 ZIP（实测 EPUB 真实存在的形态）
  const zipBytes = zipSync({ 'a.txt': new Uint8Array([65, 66, 67]) })
  const trailing = new Uint8Array([0x0d, 0x0a, 0x2d, 0x2d])
  const padded = new Uint8Array(zipBytes.length + trailing.length)
  padded.set(zipBytes, 0)
  padded.set(trailing, zipBytes.length)
  const paddedRange: RangeReader = async (offset, length) =>
    padded.subarray(offset, Math.min(padded.length, offset + length))
  const paddedEntries = await readZipDirectory(padded.length, paddedRange)
  if (paddedEntries.length !== 1) {
    throw new Error(`尾随字节 ZIP 解析失败：期望 1 个条目，实际 ${paddedEntries.length}`)
  }
  console.log(`[zip ] EOCD 后带 ${trailing.length} 字节尾随数据仍可解析（条目 ${paddedEntries.length}）`)

  // KF8(AZW3) 的页序引用是 `kindle:embed:000A`（十六进制），不是 MOBI 6 的 recindex
  const kf8Html =
    '<img src="kindle:embed:0001?mime=image/jpg"/><img src="kindle:embed:000A?mime=image/jpg"/>' +
    '<p recindex="0003">legacy</p>'
  const kf8Refs = parseMobiImageRefs(kf8Html)
  const expectedRefs = [1, 10, 3]
  if (kf8Refs.length !== expectedRefs.length || kf8Refs.some((value, i) => value !== expectedRefs[i])) {
    throw new Error(`MOBI 图片引用解析不符：期望 ${expectedRefs.join(',')}，实际 ${kf8Refs.join(',')}`)
  }
  console.log(`[mobi] KF8 kindle:embed 与 recindex 均按出现顺序解析：${kf8Refs.join(',')}`)
}

main().catch((err) => {
  console.error('VERIFY FAILED:', err)
  process.exit(1)
})
