/**
 * 独立复核脚本：验证小说链路（TXT 编码探测与切章、文本 ZIP、EPUB 章节、超长章分页数据）。
 * 不属于产品代码，运行方式：
 *   npx esbuild tools/verify-novel.ts --bundle --platform=node --format=esm --outfile=.tmp/verify-novel.mjs && node .tmp/verify-novel.mjs
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { openNovel } from '@reader/core'

function readerFor(file: string) {
  const fd = fs.openSync(file, 'r')
  const size = fs.fstatSync(fd).size
  const range = async (offset: number, length: number): Promise<Uint8Array> => {
    const buf = Buffer.alloc(Math.max(0, Math.min(length, size - offset)))
    const read = fs.readSync(fd, buf, 0, buf.length, offset)
    return new Uint8Array(buf.subarray(0, read))
  }
  return { size, range, close: () => fs.closeSync(fd) }
}

const dir = path.resolve('fixtures/小说')
const files = [
  path.join(dir, '测试小说 GBK.txt'),
  path.join(dir, '测试小说 UTF8.txt'),
  path.join(dir, '测试小说 长篇.txt'),
  'G:/sync/xs/[完结][岩井恭平][LLO]虫之歌/00虫之歌.epub',
  'G:/sync/xs/[完结][岩井恭平][LLO]虫之歌/01虫之歌bug.epub',
  'G:/sync/xs/[完结][乃木坂春香的秘密/01乃木坂春香的秘密.epub'
]

for (const file of files) {
  if (!fs.existsSync(file)) {
    console.log('MISSING', path.basename(file))
    continue
  }
  const r = readerFor(file)
  const t0 = Date.now()
  try {
    const src = await openNovel({ name: path.basename(file), size: r.size, range: r.range })
    const meta = src.meta
    const ch = await src.readChapter(0)
    const mid = meta.chapters.length > 2 ? await src.readChapter(meta.chapters.length - 1) : null
    const text = ch.blocks.filter((b) => b.type === 'paragraph').map((b) => b.text).join(' ')
    console.log(
      JSON.stringify({
        file: path.basename(file).slice(0, 30),
        size: r.size,
        format: meta.format,
        encoding: meta.encoding ?? meta.encodingSuspicious ?? null,
        suspicious: (meta as unknown as { encodingSuspicious?: boolean }).encodingSuspicious ?? null,
        title: meta.title.slice(0, 20),
        chapters: meta.chapters.length,
        ch0: meta.chapters[0]?.title,
        lastCh: meta.chapters[meta.chapters.length - 1]?.title,
        blocks0: ch.blocks.length,
        chars0: ch.charCount,
        charsLast: mid?.charCount ?? null,
        ms: Date.now() - t0,
        badChar: /\uFFFD/.test(text),
        tagLeft: /<[a-z/]/.test(text),
        sample: text.slice(0, 70)
      })
    )
    await src.close()
  } catch (e) {
    console.log('FAIL', path.basename(file), (e as Error).message)
  } finally {
    r.close()
  }
}
