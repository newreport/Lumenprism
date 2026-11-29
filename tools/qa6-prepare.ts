/**
 * QA6 沙箱准备：造一套**字节精确可控**的目录结构，供 M2（目录视图 / 目录统计 /
 * 多级目录 / 分组折叠）的 UI 冒烟与断言使用。
 *
 * ── 为什么不像 qa5 那样直接复制 fixtures ──────────────────────────────
 * M2 的核心断言是「目录卡上的 `N 本` / `X GB` 与该目录下全部书的实际书数 /
 * sizeBytes 之和**字节级相等**」（PRD REQ-03.3 / REQ-03.4）。要验这个，
 * fixture 的每个字节都必须是我们自己写下去的 —— 复制现成素材只能得到
 * 「跟素材一样」，得不到可手算的期望值。
 *
 * 更要紧的是**假绿**：如果清单里的期望值是从 store 读回来的，那 store 算错时
 * 清单会跟着错，断言就永远绿。所以本脚本用**两套独立实现**算同一件事：
 *   ① 磁盘口径：自己 walk 目录树、自己 stat 求和（不经过 Scanner / Store）
 *   ② store 口径：真跑 Scanner 落库后从 LibraryStore 读
 * 两者不一致 → FAIL 并非零退出。这份清单才是可当「真值」用的清单。
 *
 * ── 结构（relPath 以 `/` 分隔；`→` 后为该书在 store 里的预期形态） ─────
 *   .tmp/qa6-src/
 *   ├── 单行本/
 *   │   ├── 卷01/                6 张 PNG  → 目录型漫画（format=folder）
 *   │   └── 卷02/                4 张 PNG  → 目录型漫画（format=folder）
 *   ├── 少年漫/
 *   │   ├── 作品A/
 *   │   │   ├── 001.cbz                     → 漫画
 *   │   │   └── 番外/
 *   │   │       └── 002.cbz                 → 漫画（第 3 级目录）
 *   │   └── 作品B.epub                      → **小说**（与漫画同目录混放）
 *   ├── 成年漫/
 *   │   └── 作品C.cbz                       → 漫画
 *   ├── 长篇/                                ← 专供小说侧自动阅读冒烟（REQ-21）
 *   │   └── 测试小说 多章.epub                → 小说（8 章 × 120 段，能滚好几屏）
 *   ├── 根目录直接放着的书.cbz               → 漫画（groupPath 为空串）
 *   ├── 也有小说.txt                         → 小说（groupPath 为空串）
 *   └── 未识别.bin                          → unsupported（≥1KB 才进书架）
 *
 * ── 为什么「长篇」必须是**独立的一级目录** ───────────────────────────
 * 现有断言里有三条硬编码数量，动了就假红：
 *   ① `harness` 的 `level2Books === 3`（「少年漫」子树 3 本）
 *   ② `level3Books === 2`（「少年漫/作品A」子树 2 本）
 *   ③ `setQuery('作品')` → 2 张卡 → 切漫画 → 1 张卡（标题含「作品」的恰好 2 本）
 * 所以新小说既不能塞进「少年漫」，书名也不能含「作品」。
 * 放进独立一级目录还有一个**白得的**反面用例：该目录里只有小说、没有漫画，
 * 文件夹卡必须 0 张封面（REQ-20.1 / PRD §5 Q4「组内无漫画就无图」）。
 *
 * ── 为什么必须是「多章 + 长正文」 ─────────────────────────────────────
 * 既有的 `fixtures/小说/测试小说.epub` 只有 2 章、每章 ~2KB —— **滚不满一屏**，
 * 于是「自动滚动一屏」「下滚接章」「上滚回插」「接章失败熔断」四条路径
 * 在 GUI 上一条都走不到（滚不动 = 什么都没发生 = 断言只能写成假绿）。
 * `测试小说 多章.epub`（tools/gen-novel-fixture.mjs 生成）8 章 × 120 段，
 * 每章正文 ~27KB，肉眼可滚、且能滚到章节边界。
 *
 * ── 覆盖 M2 必需的六种形态 ───────────────────────────────────────────
 *   1. 多级目录（3 级：少年漫 / 作品A / 番外）—— REQ-02 多级目录
 *   2. 根目录直接挂的书（groupPath === ''）—— 验证它不被目录卡吞掉
 *   3. 目录型漫画（图片夹）—— sizeBytes = 内部图片字节和，**不能按 0 算**
 *   4. 漫画与小说混放（同一目录下两种 kind）—— REQ-03.5 切类型筛选的前提
 *   5. 未识别文件（unsupported）—— 目录统计要不要计入它，得有实测数据
 *   6. 同名形态分散在不同目录（001/002/作品C 都是 .cbz）—— 验证聚合不串目录
 *
 * ── 跑法（与 verify 脚本同构，不需要 tsx） ───────────────────────────
 *   npx esbuild tools/qa6-prepare.ts --bundle --platform=node --format=esm \
 *     --outfile=.tmp/qa6-prepare.mjs --external:electron && node .tmp/qa6-prepare.mjs
 *
 * ── 沙箱纪律（铁律） ────────────────────────────────────────────────
 *   只写 `.tmp/qa6-src`、`.tmp/qa6-data`、`.tmp/qa6-manifest.json`。
 *   绝不触碰 `G:\sync` 真实书库，也绝不触碰仓库根的 `data/`。
 *   每次先删再建，可重复执行，起点恒定。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { isImageName } from '@reader/core'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { LibraryStore, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { Scanner } from '../apps/desktop/src/main/library/scanner'
import { formatBytes } from '../apps/desktop/src/renderer/src/lib/format'

const REPO = process.cwd()
const SRC = path.join(REPO, '.tmp', 'qa6-src')
const DATA = path.join(REPO, '.tmp', 'qa6-data')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-manifest.json')

/* ────────────────────────────── 磁盘口径的判定常量 ──────────────────────────────
 * 与 `apps/desktop/src/main/library/scanner.ts:57-71` 保持一致。
 * 这里是**故意的第二份**：一旦 scanner 改了识别规则而没同步这里，
 * 下面「磁盘口径 vs store 口径」的对照会立刻炸出来 —— 这正是我们要的。
 * 图片判定没有复刻扩展名表，直接用 core 的 `isImageName`（那是规格，不是实现）。
 */
const CONTAINER_EXTENSIONS = new Set(['zip', 'cbz', 'pdf', 'epub'])
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown'])
const GARBAGE_EXTENSIONS = new Set(['exe', 'dll', 'sys', 'tmp', 'log', 'part', 'crdownload'])
/** 比这还小的未知文件多半是 .nfo / .cue，scanner 会静默丢弃 */
const MIN_UNSUPPORTED_FILE_SIZE = 1024

/* ────────────────────────────── 合法 PNG 生成 ──────────────────────────────
 * 为什么要真造 PNG 而不是随便写几个字节：
 *   - 目录型漫画的 `sizeBytes` 是内部图片字节之和，需要图片**大小各不相同**
 *     才能分辨「求和」和「张数 × 常数」两种实现；
 *   - 后面 UI 若真要渲染缩略图，坏图会让冒烟结果不可信。
 * 内容是纯色渐变噪声，deflate 后长度随尺寸单调变化，天然满足「各不相同」。
 */
const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[n] = value >>> 0
  }
  return table
})()

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 0xff] as number)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, checksum])
}

/** 生成一张合法的 8bit 真彩 PNG；`seed` 让同一尺寸也能有不同的字节数。 */
function makePng(width: number, height: number, seed: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type 2 = truecolor(RGB)
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const raw = Buffer.alloc((width * 3 + 1) * height)
  let cursor = 0
  for (let y = 0; y < height; y += 1) {
    raw[cursor] = 0 // 每行开头是 filter type，0 = None
    cursor += 1
    for (let x = 0; x < width; x += 1) {
      raw[cursor] = (x * 37 + seed * 11) & 0xff
      raw[cursor + 1] = (y * 53 + seed * 7) & 0xff
      raw[cursor + 2] = (x * y + seed * 29) & 0xff
      cursor += 3
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/* ────────────────────────────── 路径小工具 ────────────────────────────── */

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

/** relPath 的父目录；根层返回空串（与 scanner 的 groupPathOf 同义）。 */
function parentOf(relPath: string): string {
  const slash = relPath.lastIndexOf('/')
  return slash <= 0 ? '' : relPath.slice(0, slash)
}

function joinRel(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

/** 某目录节点的全部祖先（含自身），用于把 prefix 摊平成节点集合。 */
function ancestorsOf(relPath: string): string[] {
  const out: string[] = []
  if (relPath === '') return out
  const parts = relPath.split('/')
  for (let i = 1; i <= parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'))
  }
  return out
}

function toPosix(relPath: string): string {
  return relPath.replace(/\\/g, '/')
}

/* ────────────────────────────── 磁盘口径：独立 walk ────────────────────────────── */

interface DiskBook {
  /** 相对挂载根的路径（`/` 分隔） */
  relPath: string
  /** 目录型书（整个目录是一本）还是普通文件 */
  shape: 'folder' | 'file'
  /** 这本书贡献的字节数：文件取其大小；目录型取内部图片之和 */
  bytes: number
  /** 挂载到哪个目录节点（根层为空串） */
  groupPath: string
}

/**
 * 自己复刻 scanner 的遍历规则，产出「磁盘上应该有几本书、各多大」。
 *
 * 规则（scanner.ts:243-310）：
 *  - 目录内「除图片外什么都没有」且不在挂载根 → 整个目录算一本，不再深入；
 *  - 混装目录里的散图不算书（属于章节内容）；
 *  - 候选扩展名（zip/cbz/pdf/epub/txt/md/markdown/图片）进书架；
 *  - 其余扩展名若 >= 1KB 且不是系统垃圾，记为 unsupported 条目，也算一本。
 */
function collectDiskBooks(absDir: string, relDir: string, depth: number, out: DiskBook[]): void {
  const entries = fs.readdirSync(absDir, { withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile())
  const dirs = entries.filter((entry) => entry.isDirectory())

  const images = files.filter((file) => isImageName(file.name))
  const others = files.filter((file) => !isImageName(file.name))

  // 目录即一本书：必须「除图片外什么都没有」，且不能是挂载根
  if (depth > 0 && images.length >= 1 && others.length === 0) {
    const bytes = images.reduce(
      (sum, file) => sum + fs.statSync(path.join(absDir, file.name)).size,
      0
    )
    out.push({ relPath: relDir, shape: 'folder', bytes, groupPath: parentOf(relDir) })
    return
  }

  const mixedImageDir = images.length > 0
  for (const file of files) {
    const isImage = isImageName(file.name)
    // 混装目录里的散图属于章节内容，不是独立的书
    if (mixedImageDir && isImage) continue

    const extension = extensionOf(file.name)
    const size = fs.statSync(path.join(absDir, file.name)).size
    const isCandidate =
      extension !== '' &&
      (CONTAINER_EXTENSIONS.has(extension) || TEXT_EXTENSIONS.has(extension) || isImage)

    if (isCandidate) {
      out.push({ relPath: joinRel(relDir, file.name), shape: 'file', bytes: size, groupPath: relDir })
      continue
    }
    if (
      extension !== '' &&
      size >= MIN_UNSUPPORTED_FILE_SIZE &&
      !GARBAGE_EXTENSIONS.has(extension)
    ) {
      out.push({ relPath: joinRel(relDir, file.name), shape: 'file', bytes: size, groupPath: relDir })
    }
  }

  for (const dir of dirs) {
    collectDiskBooks(path.join(absDir, dir.name), joinRel(relDir, dir.name), depth + 1, out)
  }
}

/* ────────────────────────────── 聚合 ────────────────────────────── */

interface DirStat {
  /** 目录节点路径（`/` 分隔，'' 表示挂载根） */
  path: string
  /** 直接挂在这个目录下的书数 */
  directCount: number
  directBytes: number
  /** 含所有子目录的递归书数 */
  recursiveCount: number
  recursiveBytes: number
}

/**
 * 按目录节点聚合。
 *
 * 注意「直接 / 递归」两个口径都算：PRD REQ-03.3 只说「该目录在当前源下的
 * **全部书**」，没写清是否含子目录。本脚本两个都给，断言按哪个口径由
 * team-lead 拍板 —— 猜口径写死断言是假红的常见来源。
 */
function aggregate(books: DiskBook[]): DirStat[] {
  const nodes = new Set<string>()
  for (const book of books) {
    // 书挂在 groupPath 上，该路径及其所有祖先都要有统计
    for (const node of ancestorsOf(book.groupPath)) nodes.add(node)
  }

  return [...nodes]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((node) => {
      const direct = books.filter((book) => book.groupPath === node)
      const recursive = books.filter(
        (book) => book.groupPath === node || book.groupPath.startsWith(`${node}/`)
      )
      return {
        path: node,
        directCount: direct.length,
        directBytes: direct.reduce((sum, book) => sum + book.bytes, 0),
        recursiveCount: recursive.length,
        recursiveBytes: recursive.reduce((sum, book) => sum + book.bytes, 0)
      }
    })
}

/**
 * `aggregate()` 的**镜像实现**：完全不用 `book.groupPath`，改成按 `relPath`
 * 的目录前缀归属来累加。
 *
 * 为什么需要它：`aggregate(diskBooks)` 与 `aggregate(storeBooks)` 用的是
 * **同一个函数**，只能验证「store 的 sizeBytes/groupPath 与磁盘一致」，
 * 验不了聚合逻辑本身 —— 把 `aggregate` 的递归条件写坏，两边会一起退化，
 * 对照仍旧全绿（实测变异 M3 就是这样逃掉的，假绿）。
 *
 * 这条镜像复算把「书的归属」从 `groupPath` 字段换成 `relPath` 前缀，
 * 两者不一致就能同时抓住两类 bug：
 *   ① 聚合的递归/直接口径写错；
 *   ② Scanner 的 `groupPathOf` 算错（例如根层算成 '/' 而不是 ''，
 *      或把目录型书的 groupPath 算成了它自己）。
 *
 * ⚠️ 这条是「变异有效性的两个边界」的**前提**那一半（完整版见
 * `tools/verify-v6.ts` 头部）：变异必须只影响被测那一侧。两侧共用同一实现时，
 * 一次变异会同时改坏基准和被测对象，对照仍然全绿 —— 那不是「断言有效」，
 * 是这次变异白做了。另两个边界（变异太粗 / 太细）也在同一处。
 */
function aggregateByRelPath(books: DiskBook[]): Map<string, { count: number; bytes: number }> {
  const result = new Map<string, { count: number; bytes: number }>()
  for (const book of books) {
    // 一本书归属它的父目录；目录型书同理（它自己是一本书，不是目录节点）
    for (const node of ancestorsOf(parentOf(book.relPath))) {
      const current = result.get(node) ?? { count: 0, bytes: 0 }
      current.count += 1
      current.bytes += book.bytes
      result.set(node, current)
    }
  }
  return result
}

/* ────────────────────────────── 造 fixture ────────────────────────────── */

/** 把一个 fixtures 素材复制到目标位置；返回落到磁盘的字节数。 */
function copyFixture(fromRel: string, toAbs: string): number {
  const from = path.join(REPO, 'fixtures', fromRel)
  if (!fs.existsSync(from)) {
    throw new Error(`缺少种子素材：${from}（fixtures 是否完整？）`)
  }
  fs.mkdirSync(path.dirname(toAbs), { recursive: true })
  fs.copyFileSync(from, toAbs)
  return fs.statSync(toAbs).size
}

/** 造一个图片夹：`pages` 张尺寸递增的合法 PNG。 */
function makeImageFolder(dirAbs: string, pages: number, baseWidth: number): number {
  fs.mkdirSync(dirAbs, { recursive: true })
  let total = 0
  for (let index = 0; index < pages; index += 1) {
    const png = makePng(baseWidth + index, 12 + index * 2, index + 1)
    fs.writeFileSync(path.join(dirAbs, `${String(index + 1).padStart(3, '0')}.png`), png)
    total += png.length
  }
  return total
}

/**
 * 设计意图：每个 relPath 预期被判成什么。
 *
 * 这张表是**独立预期**，不是从 Scanner 读回来的 —— 一旦分类器回归
 * （例如 EPUB 抽样判据改坏，把小说判成漫画），这里会立刻红。
 */
const EXPECTED_KIND: Record<string, 'comic' | 'novel' | 'unsupported'> = {
  '单行本/卷01': 'comic',
  '单行本/卷02': 'comic',
  '少年漫/作品A/001.cbz': 'comic',
  '少年漫/作品A/番外/002.cbz': 'comic',
  '少年漫/作品B.epub': 'novel',
  '成年漫/作品C.cbz': 'comic',
  // 小说侧自动阅读冒烟专用：8 章 × 120 段，能滚好几屏、能滚到章节边界。
  // 独立一级目录 —— 既不污染「少年漫」子树数量断言，又天然提供
  // 「组内无漫画 ⇒ 文件夹卡 0 张封面」的反面用例。
  '长篇/测试小说 多章.epub': 'novel',
  '根目录直接放着的书.cbz': 'comic',
  '也有小说.txt': 'novel',
  '未识别.bin': 'unsupported'
}

/* ────────────────────────────── 主流程 ────────────────────────────── */

let failures = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

/**
 * 把上一次的夹具目录挪开，保证这次从零重建。
 *
 * 先试删；删不掉就**改名让路**而不是中断：
 * 受控环境里 `rmSync` 会被安全删除层接管（整目录送回收站），文件一多就超时，
 * 而这里并不在乎「旧目录有没有真的消失」，只在乎「重建时它是空的」。
 * 改名留下的 `*.stale-*` 目录在 `.tmp/` 里，随时可以整体清掉。
 */
function resetDir(dir: string): void {
  if (!fs.existsSync(dir)) return
  try {
    fs.rmSync(dir, { recursive: true, force: true })
    return
  } catch {
    /* 删不掉：改名让路 */
  }
  fs.renameSync(dir, `${dir}.stale-${Date.now()}`)
}

async function main(): Promise<void> {
  // 每次都重建，保证起点一致（可重复执行）
  resetDir(SRC)
  resetDir(DATA)
  fs.mkdirSync(SRC, { recursive: true })
  fs.mkdirSync(DATA, { recursive: true })
  fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })

  section('造 fixture')
  const folder01 = makeImageFolder(path.join(SRC, '单行本', '卷01'), 6, 9)
  const folder02 = makeImageFolder(path.join(SRC, '单行本', '卷02'), 4, 13)
  console.log(`  单行本/卷01    6 张 PNG，合计 ${folder01} 字节`)
  console.log(`  单行本/卷02    4 张 PNG，合计 ${folder02} 字节`)

  // 少年漫：作品A 里既有 .cbz 又有子目录（因此不是图片夹），作品B 是 EPUB 小说
  const cbzBytes = copyFixture('漫画/测试漫画 第02话 - 短篇.cbz', path.join(SRC, '少年漫', '作品A', '001.cbz'))
  const deepBytes = copyFixture('漫画/测试漫画 第01话.zip', path.join(SRC, '少年漫', '作品A', '番外', '002.cbz'))
  const epubBytes = copyFixture('小说/测试小说.epub', path.join(SRC, '少年漫', '作品B.epub'))
  console.log(`  少年漫/作品A/001.cbz            ${cbzBytes} 字节（漫画）`)
  console.log(`  少年漫/作品A/番外/002.cbz        ${deepBytes} 字节（漫画，第 3 级）`)
  console.log(`  少年漫/作品B.epub               ${epubBytes} 字节（小说，与漫画混放）`)

  const cBytes = copyFixture('漫画/测试漫画 第02话 - 短篇.cbz', path.join(SRC, '成年漫', '作品C.cbz'))
  console.log(`  成年漫/作品C.cbz                ${cBytes} 字节（漫画）`)

  // 长篇：小说侧自动阅读冒烟专用（REQ-21）。
  // 独立一级目录 + 8 章长正文 —— 见文件头「为什么必须是独立的一级目录」。
  const longNovelBytes = copyFixture(
    '小说/测试小说 多章.epub',
    path.join(SRC, '长篇', '测试小说 多章.epub')
  )
  console.log(`  长篇/测试小说 多章.epub         ${longNovelBytes} 字节（小说，8 章 × 120 段，供自动滚动冒烟）`)

  // 根目录直接挂的三本：漫画 / 小说 / 未识别
  const rootComic = copyFixture('漫画/测试漫画 第01话.zip', path.join(SRC, '根目录直接放着的书.cbz'))
  const rootNovel = copyFixture('小说/测试小说 UTF8.txt', path.join(SRC, '也有小说.txt'))
  const rootUnknown = copyFixture('杂项/unknown.bin', path.join(SRC, '未识别.bin'))
  console.log(`  根目录直接放着的书.cbz           ${rootComic} 字节（漫画，groupPath 为空）`)
  console.log(`  也有小说.txt                    ${rootNovel} 字节（小说，groupPath 为空）`)
  console.log(`  未识别.bin                      ${rootUnknown} 字节（unsupported）`)

  // ── 磁盘口径：完全独立于 Scanner 算一遍 ─────────────────────────────
  section('磁盘口径（独立 walk，不经 Scanner / Store）')
  const diskBooks: DiskBook[] = []
  collectDiskBooks(SRC, '', 0, diskBooks)
  diskBooks.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0))

  for (const book of diskBooks) {
    const shape = book.shape === 'folder' ? '目录型' : '文件'
    console.log(
      `  ${book.relPath.padEnd(30, ' ')} ${shape}  ${String(book.bytes).padStart(7, ' ')} B  groupPath=${book.groupPath === '' ? '(根)' : book.groupPath}`
    )
  }
  const diskTotalBytes = diskBooks.reduce((sum, book) => sum + book.bytes, 0)
  console.log(`  合计 ${diskBooks.length} 本 / ${diskTotalBytes} 字节 / ${formatBytes(diskTotalBytes)}`)

  const diskStats = aggregate(diskBooks)
  section('磁盘口径 · 按目录聚合（直接口径 | 递归口径）')
  console.log('  目录                          直接           递归')
  for (const stat of diskStats) {
    console.log(
      `  ${stat.path.padEnd(28, ' ')} ${String(stat.directCount).padStart(3, ' ')} 本 ${String(stat.directBytes).padStart(6, ' ')} B  |  ${String(stat.recursiveCount).padStart(3, ' ')} 本 ${String(stat.recursiveBytes).padStart(6, ' ')} B`
    )
  }

  // ── store 口径：真跑 Scanner ────────────────────────────────────────
  section('store 口径（真跑 Scanner 落库）')
  /*
   * 封面不是恒空的 stub，而是**真的写出文件**（REQ-18 / REQ-20 的验收前提）。
   *
   * 为什么不能继续用「永远返回 null / false」的空壳：
   *  - `data-lp-bookcard-aspect` 只在「比例已知」时才有值，比例来自封面抽取
   *    ⇒ 空壳会让「按第一页大小」那条断言**永远红**（看起来像实现没做）；
   *  - 更糟的是反面：文件夹卡封面断言写的是「img 数 ∈ [0,3] 且等于钩子数」，
   *    0 张 / 0 个钩子**天然满足** ⇒ 空壳下那条断言是**假绿**，
   *    实现哪怕完全没写也会通过。
   * 只有让 fixture 真的有封面文件，「有图 / 无图」两种结论才都可观测。
   *
   * 每本书用**不同的宽高比**（而不是统一 2:3）：统一比例下
   * 「按第一页大小」与「统一大小」的渲染结果一样，断言区分不出来。
   */
  const coverAspects = new Map<string, number>()
  const coverStub = {
    pathOf: async (bookId: string): Promise<string | null> => {
      const file = path.join(DATA, 'covers', `${bookId}.png`)
      return fs.existsSync(file) ? file : null
    },
    ensure: async (book: { id: string }): Promise<boolean> => {
      // 每本书一个**互不相同**的比例：宽 60..78、高固定 100 ⇒ aspect ≈ 0.60..0.78
      const index = coverAspects.size
      const width = 60 + (index % 10) * 2
      const height = 100
      const png = makePng(width, height, index + 1)
      fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })
      fs.writeFileSync(path.join(DATA, 'covers', `${book.id}.png`), png)
      coverAspects.set(book.id, width / height)
      return true
    },
    remove: async (): Promise<void> => undefined,
    ingest: async (): Promise<string | null> => null,
    stats: async (): Promise<{ count: number; bytes: number }> => ({ count: 0, bytes: 0 })
  }
  const providers = new Map<string, ReturnType<typeof createLocalProvider>>()
  const getProvider = (source: { uri: string }): ReturnType<typeof createLocalProvider> => {
    let provider = providers.get(source.uri)
    if (provider === undefined) {
      provider = createLocalProvider(source.uri)
      providers.set(source.uri, provider)
    }
    return provider
  }

  const store = new LibraryStore(DATA)
  const scanner = new Scanner({ store, getProvider, coverService: coverStub as never, emit: () => undefined })
  const sourceId = sourceIdFor('local', SRC)
  store.addSource({ id: sourceId, kind: 'local', label: 'QA6 沙箱', uri: SRC, createdAt: Date.now() })

  const result = await scanner.scan(sourceId)
  store.flush()
  console.log(
    `  扫描结果：scanned=${result.scanned} comic=${result.comic} novel=${result.novel} unsupported=${result.unsupported} warnings=${result.warnings.length}`
  )
  for (const warning of result.warnings) console.log(`    ⚠ ${warning}`)

  let storeBooks = store.listBooksOfSource(sourceId)
  let storeByRel = new Map(storeBooks.map((book) => [book.relPath, book]))
  for (const book of storeBooks) {
    console.log(
      `  ${book.relPath.padEnd(30, ' ')} ${book.kind.padEnd(11, ' ')} ${book.format.padEnd(6, ' ')} ${String(book.sizeBytes).padStart(7, ' ')} B  pages=${book.pageCount ?? '-'}  groupPath=${book.groupPath === '' ? '(根)' : book.groupPath}`
    )
  }

  // ── 预置标签与合集：为 REQ-03.8 的反向对照准备数据 ────────────────────
  // REQ-03.5 验「目录口径**不**随筛选变」，REQ-03.8 验「标签/合集口径**随**筛选变」。
  // 后者要求分组里**同时有漫画和小说**：否则切「只看漫画」时数量不变，
  // 「用 sourceBooks」和「用 visibleBooks」两种实现都会通过 —— 典型假绿。
  // 这里各挂 1 漫 1 小，切到只看漫画后应变成 1 本，与目录口径的不变形成对照。
  const mixedTag = store.createTag('QA6 混放标签', null)
  const comicForMixed = storeBooks.find((book) => book.relPath === '成年漫/作品C.cbz')
  const novelForMixed = storeBooks.find((book) => book.relPath === '少年漫/作品B.epub')
  if (mixedTag !== null) {
    if (comicForMixed !== undefined) store.updateMeta(comicForMixed.id, { tagIds: [mixedTag.id] })
    if (novelForMixed !== undefined) store.updateMeta(novelForMixed.id, { tagIds: [mixedTag.id] })
  }
  const mixedCollection =
    comicForMixed !== undefined && novelForMixed !== undefined
      ? store.createCollection(
          'QA6 混放合集',
          [comicForMixed.id, novelForMixed.id],
          null,
          '1 漫 1 小，验标签/合集口径随筛选变化'
        )
      : null
  store.flush()
  console.log(
    `  预置标签：${mixedTag?.name ?? '(创建失败)'}（挂 1 漫画 + 1 小说） · 预置手动合集：${mixedCollection?.name ?? '(创建失败)'}`
  )

  // 挂了标签之后书的引用变了，重新取一次再用于对照
  storeBooks = store.listBooksOfSource(sourceId)
  storeByRel = new Map(storeBooks.map((book) => [book.relPath, book]))

  /* ── 给每本书写一张真封面 + 已知比例（REQ-18 / REQ-20 的验收前提）──────
   *
   * 为什么必须在 fixture 里做，而不是「让 UI 自己懒抽」：
   *  - `data-lp-bookcard-aspect` 只在比例已知时才有值。zip/cbz 的封面是
   *    **懒抽**的（进视口才抽），断言跑在刚切到平铺视图的那一刻，
   *    十有八九还没抽完 ⇒ 读到空串 ⇒ 看起来像「实现没做」（实际是时机）。
   *  - 文件夹卡的封面断言写的是「img 数 ∈ [0,3] 且等于钩子数」，
   *    **0 张 / 0 钩子天然满足** ⇒ 没有封面文件时那条断言是**假绿**。
   *
   * 每本书刻意给**互不相同**的宽高比：统一 2:3 的话，
   * 「按第一页大小」与「统一大小」的渲染结果一模一样，断言区分不出来。
   * 比例写进 store（`updateBookCoverAspect`），manifest 记一份期望值。
   */
  fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })
  const expectedAspects = new Map<string, number>()
  let coverSeq = 0
  for (const book of storeBooks) {
    // 宽 60..78 / 高固定 100 ⇒ aspect ∈ [0.60, 0.78]，每本不同
    const width = 60 + (coverSeq % 10) * 2
    const height = 100
    const png = makePng(width, height, coverSeq + 1)
    const file = path.join(DATA, 'covers', `${book.id}.png`)
    fs.writeFileSync(file, png)
    store.updateBookCover(book.id, file)
    store.updateBookCoverAspect(book.id, width / height)
    expectedAspects.set(book.relPath, width / height)
    coverSeq += 1
  }
  store.flush()
  console.log(`  封面：已为 ${String(expectedAspects.size)} 本各写一张 PNG（比例 0.60–0.78 各不同）`)

  // 重新取一次（封面路径与比例刚被写进去）
  storeBooks = store.listBooksOfSource(sourceId)
  storeByRel = new Map(storeBooks.map((book) => [book.relPath, book]))

  // ── 对照：书集合 / 字节 / 判定 ───────────────────────────────────────
  section('对照（磁盘口径 vs store 口径）')
  const diskRels = diskBooks.map((book) => book.relPath)
  const storeRels = storeBooks.map((book) => book.relPath)
  check(
    '书集合完全一致（无漏扫、无多扫）',
    diskRels.length === storeRels.length && diskRels.every((rel) => storeByRel.has(rel)),
    `磁盘 ${diskRels.length} 本 / store ${storeRels.length} 本` +
      (diskRels.every((rel) => storeByRel.has(rel)) ? '' : `；缺：${diskRels.filter((r) => !storeByRel.has(r)).join(', ')}`)
  )

  for (const book of diskBooks) {
    const stored = storeByRel.get(book.relPath)
    const expectedKind = EXPECTED_KIND[book.relPath]
    if (expectedKind === undefined) {
      check(`书「${book.relPath}」在 EXPECTED_KIND 里有预期`, false, '新增了 fixture 却忘了登记预期 kind')
      continue
    }
    if (stored === undefined) {
      check(`书「${book.relPath}」已落库`, false, 'store 里找不到')
      continue
    }
    check(
      `字节相等：${book.relPath}`,
      stored.sizeBytes === book.bytes,
      `磁盘 ${book.bytes} vs store ${stored.sizeBytes}`
    )
    check(
      `判定符合设计：${book.relPath}`,
      stored.kind === expectedKind,
      `预期 ${expectedKind}，实际 ${stored.kind}（${stored.format}）`
    )
  }

  // 目录型漫画的体积必须是内部图片之和，不是 0 —— REQ-03.4 的明文要求
  for (const book of diskBooks.filter((item) => item.shape === 'folder')) {
    check(
      `目录型书体积非 0：${book.relPath}`,
      book.bytes > 0 && storeByRel.get(book.relPath)?.sizeBytes === book.bytes,
      `磁盘 ${book.bytes} B`
    )
  }

  // store 口径的目录聚合必须与磁盘口径逐字节相等
  const storeAsDisk: DiskBook[] = storeBooks.map((book) => ({
    relPath: book.relPath,
    shape: book.format === 'folder' ? 'folder' : 'file',
    bytes: book.sizeBytes,
    groupPath: book.groupPath
  }))
  const storeStats = aggregate(storeAsDisk)
  for (const stat of diskStats) {
    const other = storeStats.find((item) => item.path === stat.path)
    check(
      `目录聚合一致：${stat.path === '' ? '(根)' : stat.path}`,
      other !== undefined &&
        other.directCount === stat.directCount &&
        other.directBytes === stat.directBytes &&
        other.recursiveCount === stat.recursiveCount &&
        other.recursiveBytes === stat.recursiveBytes,
      other === undefined
        ? 'store 侧没有该目录节点'
        : `磁盘〔直接 ${stat.directCount} 本/${stat.directBytes} B · 递归 ${stat.recursiveCount} 本/${stat.recursiveBytes} B〕` +
          ` vs store〔直接 ${other.directCount} 本/${other.directBytes} B · 递归 ${other.recursiveCount} 本/${other.recursiveBytes} B〕`
    )
  }

  // 镜像复算：聚合口径必须与 `groupPath` 归属自洽。
  // 两边取 key 的并集来比 —— 否则「groupPath 少算了一层」这类错误会因为
  // 该节点只存在于一边而被静默跳过。
  const byGroupPath = new Map(
    diskStats.map((stat) => [stat.path, { count: stat.recursiveCount, bytes: stat.recursiveBytes }])
  )
  const byRelPath = aggregateByRelPath(diskBooks)
  const allNodes = [...new Set([...byGroupPath.keys(), ...byRelPath.keys()])].sort()
  for (const node of allNodes) {
    const left = byGroupPath.get(node)
    const right = byRelPath.get(node)
    check(
      `聚合镜像自洽：${node}`,
      left !== undefined &&
        right !== undefined &&
        left.count === right.count &&
        left.bytes === right.bytes,
      left === undefined
        ? '只在 relPath 口径里出现（groupPath 少算了一层？）'
        : right === undefined
          ? '只在 groupPath 口径里出现（relPath 里没有这个前缀）'
          : `groupPath 口径 ${left.count} 本/${left.bytes} B vs relPath 口径 ${right.count} 本/${right.bytes} B`
    )
  }

  // 预置标签/合集的组成必须是「1 漫画 + 1 小说」—— 否则 REQ-03.8 的
  // 反向对照会退化成「切筛选后数量本来就不变」，两种实现都能通过（假绿）。
  const tagMembers =
    mixedTag === null ? [] : storeBooks.filter((book) => book.tagIds.includes(mixedTag.id))
  check(
    '预置标签装的是「1 漫画 + 1 小说」',
    tagMembers.filter((book) => book.kind === 'comic').length === 1 &&
      tagMembers.filter((book) => book.kind === 'novel').length === 1,
    tagMembers.length === 0 ? '(空)' : tagMembers.map((book) => `${book.title}:${book.kind}`).join(', ')
  )
  const collectionKinds = (mixedCollection?.bookIds ?? []).map(
    (id) => storeBooks.find((book) => book.id === id)?.kind ?? 'unknown'
  )
  check(
    '预置合集成分为「1 漫画 + 1 小说」',
    collectionKinds.filter((kind) => kind === 'comic').length === 1 &&
      collectionKinds.filter((kind) => kind === 'novel').length === 1,
    collectionKinds.length === 0 ? '(空)' : collectionKinds.join(', ')
  )

  // ── manifest ───────────────────────────────────────────────────────
  section('写 manifest')
  const manifest = {
    generatedBy: 'tools/qa6-prepare.ts',
    srcDir: SRC,
    dataDir: DATA,
    sourceId,
    /** 断言基准：字节与聚合值都来自磁盘口径，不是 store 回读 */
    totals: {
      count: diskBooks.length,
      bytes: diskTotalBytes,
      label: formatBytes(diskTotalBytes)
    },
    books: diskBooks.map((book) => {
      const stored = storeByRel.get(book.relPath)
      return {
        relPath: book.relPath,
        shape: book.shape,
        groupPath: book.groupPath,
        sizeBytes: book.bytes,
        sizeLabel: formatBytes(book.bytes),
        expectedKind: EXPECTED_KIND[book.relPath] ?? null,
        id: stored?.id ?? null,
        format: stored?.format ?? null,
        pageCount: stored?.pageCount ?? null,
        /**
         * 列表行五列的期望值（REQ-02.5）。
         *
         * `title` / `author` 必须来自 **store 回读**，不是从文件名猜的 ——
         * 断言要比的是「渲染出来的值 == 库里存的值」，两者同源才成立。
         * `author` 为 null 时 UI 显示 U+2014，`authorEmpty` 标记这一点，
         * 免得断言去解析文案（M4 换语种后就废了）。
         */
        title: stored?.title ?? null,
        author: stored?.author ?? null,
        authorEmpty: stored?.author === null || stored?.author === undefined,
        /**
         * 封面期望值（REQ-18 / REQ-20 断言用）。
         *
         * `coverAspect` 是本脚本**主动写进去**的（不是从渲染层量出来的），
         * 所以它是**独立预期**：UI 若把比例读错/丢错，对照立刻红。
         * `coverable` = 「组内可出图」的判据与渲染层一致：漫画 + 有封面文件。
         */
        coverAspect: expectedAspects.get(book.relPath) ?? null,
        coverable:
          (EXPECTED_KIND[book.relPath] ?? stored?.kind) === 'comic' &&
          expectedAspects.has(book.relPath)
      }
    }),
    /**
     * 目录节点聚合。`direct*` = 只算直接挂在该目录下的书；
     * `recursive*` = 含所有子目录。REQ-03.3 的「全部书」口径待拍板，
     * 两个都给，断言按定下来的那个取。
     */
    dirs: diskStats.map((stat) => ({
      path: stat.path,
      directCount: stat.directCount,
      directBytes: stat.directBytes,
      directLabel: formatBytes(stat.directBytes),
      recursiveCount: stat.recursiveCount,
      recursiveBytes: stat.recursiveBytes,
      recursiveLabel: formatBytes(stat.recursiveBytes)
    })),
    /**
     * 预置的标签与合集。用途只有一个：REQ-03.8 的反向对照 ——
     * 切「只看漫画」后，`QA6 混放标签` 分组应从 2 本掉到 1 本，
     * 而目录卡的 `folder-count` 必须纹丝不动。两者一对比，
     * 「口径用错（visibleBooks / sourceBooks）」就无处可藏。
     */
    tags: store.listTags().map((tag) => ({ id: tag.id, name: tag.name })),
    collections: store.listCollections().map((item) => ({
      id: item.id,
      name: item.name,
      rule: item.rule,
      bookIds: item.bookIds
    })),
    /**
     * 小说侧自动阅读冒烟（REQ-21）专用书。
     *
     * 为什么要单列一段而不是让 harness 去 `manifest.books` 里 `find()`：
     *   harness 需要三个**不能从 store 反查**的期望值 —— 章数、每章段数、
     *   「这本书必须滚得动」的前提。章数从 store 拿不到（`BookItem` 没有
     *   `chapterCount` 字段），只能由**造 fixture 的一方**（本脚本，它知道
     *   `gen-novel-fixture.mjs` 传了什么参数）写下来。
     *   若将来 fixture 参数改了（比如降到 3 章），这里不改就立刻对不上 ——
     *   正是我们要的：期望值必须与造数据同源，不能从被测对象读回来。
     */
    longNovel: ((): {
      relPath: string
      id: string | null
      sizeBytes: number
      groupPath: string
      chapters: number
      parasPerChapter: number
    } | null => {
      const rel = '长篇/测试小说 多章.epub'
      const disk = diskBooks.find((book) => book.relPath === rel)
      if (disk === undefined) return null
      return {
        relPath: rel,
        id: storeByRel.get(rel)?.id ?? null,
        sizeBytes: disk.bytes,
        groupPath: disk.groupPath,
        // 与 tools/gen-novel-fixture.mjs 的 `--chapters` / `--paras` 默认值一致
        chapters: 8,
        parasPerChapter: 120
      }
    })(),
    /**
     * 根目录桶：`groupPath === ''` 的书。
     *
     * UI 会把它渲染成**一张目录卡**，卡名是硬编码的「根目录直接放着的书」
     * （`lib/directoryStats.ts:171`）。口径是「只含直接放在根下的书」，
     * 不是 `startsWith('')` —— 那样整个书库都会被算进这个桶。
     */
    rootBucket: ((): { count: number; bytes: number; label: string; bookPaths: string[] } => {
      const rootBooks = diskBooks.filter((book) => book.groupPath === '')
      const bytes = rootBooks.reduce((sum, book) => sum + book.bytes, 0)
      return {
        count: rootBooks.length,
        bytes,
        label: formatBytes(bytes),
        bookPaths: rootBooks.map((book) => book.relPath)
      }
    })()
  }
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`  ${MANIFEST}`)

  section('结果')
  console.log(`  QA6_SRC  = ${SRC}`)
  console.log(`  QA6_DATA = ${DATA}`)
  console.log(
    `  书 ${diskBooks.length} 本 / ${diskTotalBytes} 字节；漫画 ${result.comic} / 小说 ${result.novel} / 不支持 ${result.unsupported}`
  )
  console.log(failures === 0 ? 'RESULT 全部通过' : `RESULT ${failures} 项失败`)
  if (failures !== 0) process.exitCode = 1
}

void main()
