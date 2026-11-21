/**
 * 生成「多章长篇」EPUB fixture —— 给**小说侧 GUI 冒烟**用。
 *
 * ── 为什么需要它 ────────────────────────────────────────────────────────
 * 现有 `fixtures/小说/测试小说.epub` 只有 **2 章**（ch1/ch2，各约 2 KB），
 * 于是：
 *   1. **滚不了一屏** ⇒ 小说自动阅读的「0.9 屏滚动」根本触发不了；
 *   2. **章数不够** ⇒ 「滚到章末 ⇒ 接下一章」这条路径也几乎走不到；
 *   3. ⇒ 「接章停滞熔断」这个新逻辑**完全无法被 GUI 验证**。
 *
 * 本脚本生成一本 **8 章**、每章 **足够长（可滚动数屏）** 的小说，
 * 让上面三条都能被真实验到。
 *
 * ── 为什么是脚本而不是静态文件 ──────────────────────────────────────────
 * 章节数、每章段落数都是**可调参数**：
 *  · 调小 → 跑得快（冒烟用）
 *  · 调大 → 压测「窗口最多挂 24 章」的裁剪逻辑
 * 静态文件一旦生成就固定了，改需求就得重新造文件 —— 而造文件的过程本身
 * 又不可复现（谁知道当初填了什么）。
 *
 * ── 用法 ────────────────────────────────────────────────────────────────
 * ```
 * node tools/gen-novel-fixture.mjs                       # 默认 8 章
 * node tools/gen-novel-fixture.mjs --chapters 12 --paras 120
 * ```
 * 产物：`fixtures/小说/测试小说 多章.epub`
 *
 * ★ 只写 `fixtures/` 目录，**不碰** `.tmp/`（沙箱素材由 qa6-prepare 复制）。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.join(HERE, '..')
const OUT_DIR = path.join(REPO, 'fixtures', '小说')
const OUT_FILE = path.join(OUT_DIR, '测试小说 多章.epub')

/* ─────────────────────────── 参数 ─────────────────────────── */

/** 章节数。≥ 4 才能覆盖「接章」路径；8 是「够滚又不至于太慢」的折中。 */
const DEFAULT_CHAPTERS = 8
/** 每章段落数。每段一行，行高按 16px 算 ⇒ 120 段 ≈ 1920px ≈ 2–3 屏。 */
const DEFAULT_PARAS = 120
/** 每段的句子数。 */
const SENTENCES_PER_PARA = 4

const args = process.argv.slice(2)
function argOf(name, fallback) {
  const i = args.indexOf(`--${name}`)
  if (i < 0 || i + 1 >= args.length) return fallback
  const n = Number(args[i + 1])
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

const CHAPTERS = argOf('chapters', DEFAULT_CHAPTERS)
const PARAS = argOf('paras', DEFAULT_PARAS)

/* ─────────────────────────── 文本内容 ─────────────────────────── */

/** 章节标题：第一章 / 第二章 / …（中文数字，与项目既有风格一致） */
const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
function cnNumber(n) {
  if (n <= 10) return n === 10 ? '十' : CN_DIGITS[n]
  if (n < 20) return `十${CN_DIGITS[n - 10]}`
  if (n < 100) {
    const tens = Math.floor(n / 10)
    const ones = n % 10
    return `${CN_DIGITS[tens]}十${ones === 0 ? '' : CN_DIGITS[ones]}`
  }
  return String(n)
}

const CHAPTER_TITLES = [
  '起风',
  '旧钟',
  '南墙',
  '雨季',
  '灯下',
  '远行',
  '归途',
  '尾声',
]

/** 句子素材。刻意用**不同**的句式，避免所有段落长得一模一样（那会让「滚动了几屏」看起来没动）。 */
const SENTENCES = [
  '棱光穿过书架，落在纸页的边缘。',
  '窗外的雨声停了，又重新开始。',
  '他把书翻过一页，指尖留下浅浅的痕。',
  '远处的灯一盏盏亮起来，像撒开的盐。',
  '风从门缝里挤进来，带着旧木头的气味。',
  '时间在这里变得很慢，慢到能听见纸的呼吸。',
  '她没有说话，只是把窗推开了一半。',
  '脚步声在楼梯上停住，然后又响起来。',
  '桌上的茶早就凉了，谁也没有去动。',
  '那年冬天特别长，长到以为春天不会来了。',
  '他忽然明白，有些话一旦说出口就再也收不回来。',
  '街角的灯坏了三个月，终于在一个雨夜亮起来。',
  '信纸折了又展开，展了又折，最后还是塞回了抽屉。',
  '窗外有人在练习小号，吹得断断续续。',
  '日子像书架上的书，一本一本地矮下去。',
]

function paragraph(paraIndex) {
  const parts = []
  for (let i = 0; i < SENTENCES_PER_PARA; i += 1) {
    parts.push(SENTENCES[(paraIndex * SENTENCES_PER_PARA + i) % SENTENCES.length])
  }
  return parts.join('')
}

function chapterXhtml(index) {
  const title = CHAPTER_TITLES[index % CHAPTER_TITLES.length]
  const label = `第${cnNumber(index + 1)}章 ${title}`
  const paras = []
  for (let p = 0; p < PARAS; p += 1) {
    paras.push(`    <p>${paragraph(index * PARAS + p)}</p>`)
  }
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    `  <head><title>${label}</title></head>`,
    '  <body>',
    `    <h1>${label}</h1>`,
    ...paras,
    '  </body>',
    '</html>',
    ''
  ].join('\n')
}

function navXhtml() {
  const items = []
  for (let i = 0; i < CHAPTERS; i += 1) {
    const title = CHAPTER_TITLES[i % CHAPTER_TITLES.length]
    items.push(`      <li><a href="ch${i + 1}.xhtml">第${cnNumber(i + 1)}章 ${title}</a></li>`)
  }
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">',
    '  <head><title>目录</title></head>',
    '  <body>',
    '    <nav epub:type="toc" id="toc">',
    '      <h1>目录</h1>',
    '      <ol>',
    ...items,
    '      </ol>',
    '    </nav>',
    '  </body>',
    '</html>',
    ''
  ].join('\n')
}

function contentOpf() {
  const items = []
  const spine = []
  for (let i = 0; i < CHAPTERS; i += 1) {
    items.push(
      `    <item id="c${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`
    )
    spine.push(`    <itemref idref="c${i + 1}"/>`)
  }
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">',
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '    <dc:identifier id="bookid">urn:uuid:lumenprism-test-multichapter</dc:identifier>',
    '    <dc:title>测试小说 多章</dc:title><dc:language>zh-CN</dc:language>',
    '  </metadata>',
    '  <manifest>',
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    ...items,
    '  </manifest>',
    '  <spine>',
    ...spine,
    '  </spine>',
    '</package>',
    ''
  ].join('\n')
}

const CONTAINER_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
  '  <rootfiles>',
  '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
  '  </rootfiles>',
  '</container>',
  ''
].join('\n')

/* ─────────────────────────── 打包 ─────────────────────────── */

/**
 * 最小 ZIP 写入器。
 *
 * 为什么不用 `fflate`（core 已依赖）：这个脚本是**一次性工具**，跑在 node 里，
 * 用 node 自带的 `zlib` 就够 ⇒ 不引入任何新依赖，也不用管 ESM/CJS 的加载问题。
 *
 * EPUB 的 ZIP 有两条硬要求：
 *  1. `mimetype` 必须是**第一个条目**，且**不压缩**（STORE）—— OCF 规范要求；
 *  2. 其余条目用 DEFLATE 即可。
 */
function crc32(buf) {
  let c
  const table = crc32.table ?? (crc32.table = (() => {
    const t = new Int32Array(256)
    for (let n = 0; n < 256; n += 1) {
      c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[n] = c
    }
    return t
  })())
  let crc = -1
  for (let i = 0; i < buf.length; i += 1) {
    crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff]
  }
  return (crc ^ -1) >>> 0
}

function buildZip(entries) {
  const chunks = []
  const central = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const raw = Buffer.from(entry.data, 'utf8')
    const deflated = entry.store ? raw : deflateRawSync(raw, { level: 9 })
    const useDeflate = !entry.store
    const crc = crc32(raw)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // flags: UTF-8 name
    local.writeUInt16LE(useDeflate ? 8 : 0, 8) // method
    local.writeUInt16LE(0, 10) // time
    local.writeUInt16LE(0x21, 12) // date (1996-01-01, 固定值 ⇒ 产物可复现)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(deflated.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    chunks.push(local, nameBuf, deflated)

    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(20, 4) // version made by
    cen.writeUInt16LE(20, 6) // version needed
    cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(useDeflate ? 8 : 0, 10)
    cen.writeUInt16LE(0, 12)
    cen.writeUInt16LE(0x21, 14)
    cen.writeUInt32LE(crc, 16)
    cen.writeUInt32LE(deflated.length, 20)
    cen.writeUInt32LE(raw.length, 24)
    cen.writeUInt16LE(nameBuf.length, 28)
    cen.writeUInt16LE(0, 30) // extra
    cen.writeUInt16LE(0, 32) // comment
    cen.writeUInt16LE(0, 34) // disk
    cen.writeUInt16LE(0, 36) // internal attrs
    cen.writeUInt32LE(0, 38) // external attrs
    cen.writeUInt32LE(offset, 42)
    central.push(cen, nameBuf)

    offset += local.length + nameBuf.length + deflated.length
  }

  const centralBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...chunks, centralBuf, end])
}

/* ─────────────────────────── 主流程 ─────────────────────────── */

const entries = [
  // ★ mimetype 必须是第一个条目且不压缩（OCF 规范硬要求）
  { name: 'mimetype', data: 'application/epub+zip', store: true },
  { name: 'META-INF/container.xml', data: CONTAINER_XML },
  { name: 'OEBPS/content.opf', data: contentOpf() },
  { name: 'OEBPS/nav.xhtml', data: navXhtml() }
]
for (let i = 0; i < CHAPTERS; i += 1) {
  entries.push({ name: `OEBPS/ch${i + 1}.xhtml`, data: chapterXhtml(i) })
}

const zip = buildZip(entries)
fs.mkdirSync(OUT_DIR, { recursive: true })
fs.writeFileSync(OUT_FILE, zip)

console.log(`已生成：${path.relative(REPO, OUT_FILE)}`)
console.log(`  章节数：${CHAPTERS}（每章 ${PARAS} 段）`)
console.log(`  体积：${zip.length} 字节`)
