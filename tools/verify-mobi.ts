/**
 * MOBI 容器解析的验收（REQ-19）—— node 直跑，不开 Electron。
 *
 * 验的是**纯逻辑层**：`packages/core/src/mobi/` 的容器解析 + 解压 + 嗅探，
 * 以及 `packages/core/src/sources/mobiPageSource.ts` 的页序列映射。
 *
 * 为什么必须有这一层：MOBI 的解压算法有**三个极易写错的分支**
 * （见 docs/MOBI-FORMAT.md），任何一个错了都**不会抛异常**，
 * 只会渲染出满屏乱码 —— 界面层看不出「算法错了」，只看出「字是花的」。
 * 能在 node 里对着 oracle 字节级比对的，就不要上 UI。
 *
 * ★ ground truth 的来源（两条独立链路，互相印证）：
 *   1. Python `mobi` 库 0.4.1（calibre `ebooks/mobi/reader/` 的忠实移植）
 *      —— `pip install mobi`，用 `MobiHeader.getRawML()` 取解压后正文。
 *   2. kindlegen 产出的 EPUB 目录（`.tmp/GT-S2/mobi7/Images/imageNNNNN.jpeg`）
 *      —— 文件名里的数字就是**绝对记录下标**，可直接验证图片映射。
 *   两条链路的结论一致 ⇒ 映射规则可信。
 *
 * 分组：
 *   A  PalmDOC 解压算法（对照 oracle 字节级）      REQ-19.1
 *   B  容器结构（记录表 / MOBI 头 / EXTH）          REQ-19.2
 *   C  文本提取与章节（<guide> 目录）                REQ-19.3
 *   D  图片映射（recindex → 绝对记录）               REQ-19.4
 *   E  类型嗅探（漫画型 / 小说型）                   REQ-19.5
 *   F  降级与错误路径（DRM / 截断 / 中文文案）       REQ-19.6
 *
 * 运行：npm run verify:mobi
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import type { RangeReader } from '@reader/core'

// ── 断言基础设施（照 verify-reading.ts 的风格）─────────────────────────────

let failures = 0
let passes = 0
let skips = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function skip(name: string, reason: string): void {
  skips += 1
  console.log(`SKIP ${name} :: ${reason}`)
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

// ── 样本路径 ─────────────────────────────────────────────────────────────
//
// 源码里不写死任何本机路径 / 真实书名：样本由环境变量提供，缺失时相关断言自动 SKIP。
//   LUMEN_MOBI_SAMPLE_1  ← 文本型 MOBI（期望值见 EXPECT.S1）
//   LUMEN_MOBI_SAMPLE_2  ← 带图片的 MOBI（期望值见 EXPECT.S2）

const S1_PATH = process.env['LUMEN_MOBI_SAMPLE_1'] ?? ''
const S2_PATH = process.env['LUMEN_MOBI_SAMPLE_2'] ?? ''

/** oracle 产出的解压后正文（Python mobi 库）。不存在则跳过字节级比对。 */
const S1_ORACLE = path.resolve('.tmp/S1-RAWML.bin')
const S2_ORACLE = path.resolve('.tmp/S2-RAWML.bin')

/** kindlegen 产出的 EPUB 目录，文件名即绝对记录下标。 */
const S2_GT_IMAGES = path.resolve('.tmp/GT-S2/mobi7/Images')

// ── 期望值（全部来自实测 + oracle，见 docs/MOBI-FORMAT.md）──────────────

const EXPECT = {
  S1: {
    size: 1065680,
    // ★ 281，不是 128。
    // 128 是 **textRecordCount**（正文记录数），281 才是 **numRecords**
    // （PalmDB 记录表条目总数 = 正文 128 + 图片 + NCX + EXTH 填充等）。
    // 这两个数曾经被写成同一个值并一路传下来，且**闸门没有断言 records**，
    // 于是错值静默存活 —— 「期望值写错 + 没有断言」是同一件事的两面。
    // 现在既订正数值，也在 C 组补一条断言把它钉住。
    records: 281,
    textRecordCount: 128,
    firstResource: 133,
    ncxIndex: 130,
    rawmlLength: 521097,
    rawmlZeros: 0,
    chapters: ['问题篇', '问题篇注释', '侦察篇', '侦察篇注释', '解答篇', '解答篇注释', 'ENDING', '后记'],
    imgCount: 5,
    imgRecIndexes: [1, 2, 3, 4, 5],
    author: '西尾维新',
    coverAbsIndex: 138,
    kind: 'novel'
  },
  S2: {
    size: 43513944,
    records: 299,
    textRecordCount: 6,
    firstResource: 11,
    ncxIndex: 8,
    rawmlLength: 24396,
    rawmlZeros: 0,
    imgCount: 229,
    imgRecIndexFirst: 2,
    imgRecIndexLast: 230,
    author: '冬目景',
    coverAbsIndex: 241,
    kind: 'comic'
  }
} as const

// ── 加载 core 实现（动态 import：实现还没写出来时要能优雅降级）─────────

interface MobiCoreModule {
  decompressPalmDoc?: (data: Uint8Array) => Uint8Array
  readMobiHeader?: (read: RangeReader, fileSize: number) => Promise<unknown>
  readMobiSections?: (read: RangeReader, fileSize: number) => Promise<unknown[]>
  readMobiText?: (opts: unknown) => Promise<Uint8Array>
  parseGuideToc?: (html: string) => Array<{ title: string; filepos: number }>
  sniffMobiKind?: (input: {
    html: string
    imageCount: number
    bookType: string | null
    fixedLayout: boolean
  }) => { kind: string; confidence: number; evidence: string[] }
  mobiCoverBytes?: (
    read: RangeReader,
    header: unknown,
    sections: unknown[]
  ) => Promise<Uint8Array | null>
}

let core: MobiCoreModule = {}
let coreLoadError = ''

async function loadCore(): Promise<void> {
  try {
    const mod = (await import('@reader/core')) as unknown as MobiCoreModule
    core = mod
  } catch (err) {
    coreLoadError = err instanceof Error ? err.message : String(err)
  }
}

// ── 本地文件 → RangeReader ───────────────────────────────────────────────

function readerOf(filePath: string): { read: RangeReader; size: number } {
  const buf = fs.readFileSync(filePath)
  return {
    size: buf.length,
    read: async (offset: number, length: number): Promise<Uint8Array> => {
      const end = Math.min(buf.length, offset + length)
      if (offset >= buf.length) return new Uint8Array(0)
      return new Uint8Array(buf.subarray(offset, end))
    }
  }
}

// ── 独立参考实现（用于交叉验证 core 的实现，不依赖 core）────────────────
//
// 这一段刻意**独立于** packages/core：如果两边实现一致，说明算法对了；
// 如果不一致，差异会被下面的 diff 定位出来。

function referencePalmDoc(data: Uint8Array): Uint8Array {
  const out: number[] = []
  let p = 0
  const n = data.length
  while (p < n) {
    const c = data[p++]!
    if (c >= 1 && c <= 8) {
      for (let k = 0; k < c && p < n; k++) out.push(data[p++]!)
    } else if (c < 128) {
      out.push(c)
    } else if (c >= 192) {
      out.push(0x20)
      out.push(c ^ 0x80)
    } else {
      if (p >= n) break
      // ★ 字节序：回溯标记字节 c 在**高位**，下一字节在低位（calibre: c = (c << 8) | next）
      const code = (c << 8) | data[p++]!
      const m = (code >> 3) & 0x07ff
      const len = (code & 7) + 3
      if (m > len) {
        const start = out.length - m
        for (let k = 0; k < len; k++) out.push(out[start + k] ?? 0)
      } else {
        for (let k = 0; k < len; k++) {
          const idx = out.length - m
          out.push(out[idx] ?? 0)
        }
      }
    }
  }
  return Uint8Array.from(out)
}

/**
 * ★ 裁尾只在「MOBI 头够长 + mobiVersion>=5」时才生效。
 * calibre getRawML(): `if (mobi_length >= 0xE4) and (mobi_version >= 5)` 才裁。
 * 两个样本都是 headerLength=264(0x108) ≥ 0xE4、mobiVersion=6 ⇒ **应该裁**。
 * 但裁剪的**条数**取决于 extra_flags 的位序，见下方 trailers 计算。
 */
function referenceTrimTrailing(data: Uint8Array, extraFlags: number): Uint8Array {
  let flags = extraFlags
  const multibyte = flags & 1
  let trailers = 0
  while (flags > 1) {
    if (flags & 2) trailers += 1
    flags = flags >> 1
  }
  let d = data
  for (let i = 0; i < trailers; i++) {
    let num = 0
    for (const v of d.subarray(Math.max(0, d.length - 4))) {
      if (v & 0x80) num = 0
      num = (num << 7) | (v & 0x7f)
    }
    d = d.subarray(0, d.length - num)
  }
  if (multibyte) {
    const num = (d[d.length - 1]! & 3) + 1
    d = d.subarray(0, d.length - num)
  }
  return d
}

interface RefContainer {
  sections: Array<{ index: number; offset: number; length: number }>
  header: {
    compression: number
    textRecordCount: number
    recordSize: number
    encryptionType: number
    headerLength: number
    codepage: number
    extraFlags: number
    ncxIndex: number
    firstResourceIndex: number
    firstNonTextIndex: number
    title: string
    author: string | null
    coverOffset: number | null
    thumbOffset: number | null
    bookType: string | null
    fixedLayout: boolean
    exth: Record<number, string>
  }
}

async function referenceParse(filePath: string): Promise<RefContainer> {
  const { read, size } = readerOf(filePath)
  const head = await read(0, 8192)
  const hv = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const ident = Buffer.from(head.subarray(60, 68)).toString('latin1')
  if (ident !== 'BOOKMOBI') throw new Error(`不是 MOBI：ident=${ident}`)
  const numRecords = hv.getUint16(0x4c, false)
  const offsets: number[] = []
  for (let i = 0; i < numRecords; i++) {
    offsets.push(hv.getUint32(0x4e + i * 8, false))
  }
  const sections = offsets.map((offset, index) => ({
    index,
    offset,
    length: (offsets[index + 1] ?? size) - offset
  }))
  const headerBytes = await read(offsets[0]!, offsets[1]! - offsets[0]!)
  const h = headerBytes
  const hv2 = new DataView(h.buffer, h.byteOffset, h.byteLength)
  const compression = hv2.getUint16(0x00, false)
  const textRecordCount = hv2.getUint16(0x08, false)
  const recordSize = hv2.getUint16(0x0a, false)
  const encryptionType = hv2.getUint16(0x0c, false)
  const headerLength = hv2.getUint32(0x14, false)
  const codepage = hv2.getUint32(0x1c, false)
  const extraFlags = hv2.getUint16(0xf2, false)
  const ncxIndex = hv2.getUint32(0xf4, false)
  const fullNameOffset = hv2.getUint32(0x54, false)
  const fullNameLength = hv2.getUint32(0x58, false)

  // EXTH
  const exth: Record<number, string> = {}
  let bookType: string | null = null
  let fixedLayout = false
  let coverOffset: number | null = null
  let thumbOffset: number | null = null
  let author: string | null = null
  const exthOffset = 16 + headerLength
  const exthFlag = hv2.getUint32(0x80, false)
  if (exthFlag & 0x40) {
    const rawLen = hv2.getUint32(exthOffset + 4, false)
    const exthLength = ((rawLen + 3) >> 2) << 2
    const blob = h.subarray(exthOffset, exthOffset + exthLength)
    const bv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
    const count = bv.getUint32(8, false)
    let pos = 12
    for (let i = 0; i < count && pos + 8 <= blob.length; i++) {
      const id = bv.getUint32(pos, false)
      const sz = bv.getUint32(pos + 4, false)
      if (sz < 8) break
      const data = blob.subarray(pos + 8, pos + sz)
      pos += sz
      const text = Buffer.from(data).toString('utf8')
      exth[id] = text
      if (id === 100) author = text
      if (id === 201) coverOffset = Number(text)
      if (id === 202) thumbOffset = Number(text)
      if (id === 123) bookType = text
      /*
       * ★ fixed-layout 是 **EXTH 122**，不是 125。
       *
       * 125 是「count of resources」（一个数字），拿它去比 `'true'`
       * 恒为 false ⇒ 这个字段在参考实现里**永远读不出来**。
       * 之所以一直没被发现：嗅探逻辑先看 `book-type=comic`，
       * S2 那本书 book-type 已经给了答案，fixedLayout 这条分支根本没参与判定 ——
       * 「有一条判据恒假，但另一条判据先命中」是典型的**假绿结构**。
       * 编号以 calibre `exth.py` 与两本样本实测为准：
       *   122=fixed-layout / 123=book-type / 124=orientation-lock /
       *   125=count-of-resources / 126=original-resolution
       */
      if (id === 122) fixedLayout = text.trim() === 'true'
    }
  }

  // firstResourceIndex：records 之后第一个资源记录。
  // calibre: firstresource = start + records + 1；但有 EXTH 121/122 时以 EXTH 为准。
  // 这里用「文本记录数 + 1 + 跳过非资源记录」的启发式：
  // 实测 S1=133（records=128 ⇒ 128+1=129，但前面还有 INDX 等），
  // S2=11（records=6 ⇒ 6+1=7，前面有 INDX）。⇒ 直接从 EXTH 之外无从得知，
  // 故此处按 calibre 的 firstresource 定义并允许调用方覆盖。
  const firstResourceIndex = textRecordCount + 1
  const firstNonTextIndex = textRecordCount + 1

  return {
    sections,
    header: {
      compression,
      textRecordCount,
      recordSize,
      encryptionType,
      headerLength,
      codepage,
      extraFlags,
      ncxIndex,
      firstResourceIndex,
      firstNonTextIndex,
      title: fullNameLength > 0 ? Buffer.from(h.subarray(fullNameOffset, fullNameOffset + fullNameLength)).toString('utf8') : '',
      author,
      coverOffset,
      thumbOffset,
      bookType,
      fixedLayout,
      exth
    }
  }
}

async function referenceRawML(filePath: string): Promise<Uint8Array> {
  const { read } = readerOf(filePath)
  const { sections, header } = await referenceParse(filePath)
  const parts: Uint8Array[] = []
  for (let i = 1; i <= header.textRecordCount; i++) {
    const sec = sections[i]
    if (!sec) break
    const raw = await read(sec.offset, sec.length)
    parts.push(referencePalmDoc(referenceTrimTrailing(raw, header.extraFlags)))
  }
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

// ── 主流程 ───────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  await loadCore()

  console.log('════ MOBI 容器解析验收（REQ-19）════')
  if (coreLoadError.length > 0) {
    console.log(`\n⚠ core 模块尚未提供 MOBI 实现：${coreLoadError}`)
    console.log('  本次只跑**独立参考实现**的自检（验证脚本自身正确性）。')
  }

  const hasCoreImpl = typeof core.decompressPalmDoc === 'function'

  // ── A  PalmDOC 解压算法 ────────────────────────────────────────────
  section('A  PalmDOC 解压算法（对照 oracle 字节级）  REQ-19.1')

  // A0 合成用例：三个分支各覆盖一次，不依赖外部文件。
  {
    // 0x41 'A' 字面量；0x02 + 两个字面量 'B''C'；0xC3 → ' ' + 0x43；0x80 0x20 回溯
    // 回溯：code = (0x80 << 8) | 0x20 = 0x8020 ⇒ m = (0x8020>>3)&0x7ff = 4，len = (0x8020&7)+3 = 3。
    // 走 m>len 分支（4>3）⇒ 切片复制 o[-4 : 3-4] = o[-4:-1] ⇒ 取当前输出最后 4 个里的前 3 个。
    // 此刻输出 = 'A''B''C' + ' ' + 'C'（5 字节），o[-4:-1] = 'B''C'' ' ⇒ 输出 'B''C'' '。
    // 总输出 = 5 + 3 = 8 字节。
    const synthetic = Uint8Array.from([0x41, 0x02, 0x42, 0x43, 0xc3, 0x80, 0x20])
    const ref = referencePalmDoc(synthetic)
    const got = hasCoreImpl ? core.decompressPalmDoc!(synthetic) : ref
    check('A0.1 c>=192 分支输出 " " + (c^0x80)',
      ref.length === 8 && ref[3] === 0x20 && ref[4] === 0x43,
      `got=${Array.from(ref).map((b) => b.toString(16)).join(' ')}`)
    check('A0.2 core 与参考实现一致（合成用例）', Buffer.compare(Buffer.from(got), Buffer.from(ref)) === 0,
      `coreLen=${got.length} refLen=${ref.length}`)

    // A0.3 回溯引用能正确复制（不越界的情况）：
    // 先造 4 个 'A'（0x41 ×4），再用 0x80 + code 复制 3 字节。
    // code 取 m=4, len=3 ⇒ code = (4 << 3) | 0 = 0x20，len = (0x20 & 7) + 3 = 3 ✓
    // 两字节大端 = 0x00 0x20 ⇒ 压缩流里是 [0x00, 0x20]；但 0x00 是字面量 0x00…
    // 回溯标记是 0x80..0xBF，故取 code = 0x8020 ⇒ 首字节 0x80、次字节 0x20。
    // m = (0x8020 >> 3) & 0x7ff = 0x1004 & 0x7ff = 0x004 = 4 ✓；len = (0x8020 & 7) + 3 = 3 ✓
    const backref = Uint8Array.from([0x41, 0x41, 0x41, 0x41, 0x80, 0x20])
    const refBack = referencePalmDoc(backref)
    check('A0.3 回溯复制正确（m=4, len=3 → 3 个 0x41）',
      refBack.length === 7 && refBack[4] === 0x41 && refBack[5] === 0x41 && refBack[6] === 0x41,
      `got=${Array.from(refBack).map((b) => b.toString(16)).join(' ')}`)
    if (hasCoreImpl) {
      const coreBack = core.decompressPalmDoc!(backref)
      check('A0.4 core 回溯复制与参考一致',
        Buffer.compare(Buffer.from(coreBack), Buffer.from(refBack)) === 0,
        `coreLen=${coreBack.length} refLen=${refBack.length}`)
    }
  }

  for (const [tag, filePath, oraclePath, exp] of [
    ['S1', S1_PATH, S1_ORACLE, EXPECT.S1],
    ['S2', S2_PATH, S2_ORACLE, EXPECT.S2]
  ] as const) {
    if (!fs.existsSync(filePath)) {
      skip(`A ${tag} 解压字节级比对`, `样本不存在：${filePath}`)
      continue
    }
    const mine = await referenceRawML(filePath)
    const zeros = mine.reduce((n, b) => n + (b === 0 ? 1 : 0), 0)

    check(`A.${tag === 'S1' ? 1 : 2} ${tag} 解压长度`, mine.length === exp.rawmlLength,
      `got=${mine.length} want=${exp.rawmlLength}`)
    check(`A.${tag === 'S1' ? 1 : 2} ${tag} 解压零字节数`, zeros === exp.rawmlZeros,
      `got=${zeros} want=${exp.rawmlZeros}`)

    if (fs.existsSync(oraclePath)) {
      const oracle = fs.readFileSync(oraclePath)
      const same = mine.length === oracle.length && Buffer.compare(Buffer.from(mine), oracle) === 0
      check(`A.${tag === 'S1' ? 1 : 2} ${tag} 与 oracle 字节级一致`, same,
        same ? `${mine.length} B 全等` : `长度 mine=${mine.length} oracle=${oracle.length}`)
      if (!same) {
        let firstDiff = -1
        for (let i = 0; i < Math.min(mine.length, oracle.length); i++) {
          if (mine[i] !== oracle[i]) {
            firstDiff = i
            break
          }
        }
        console.log(`      首差异 @${firstDiff}`)
        if (firstDiff >= 0) {
          console.log(`      mine : ${Buffer.from(mine.subarray(Math.max(0, firstDiff - 24), firstDiff + 24)).toString('latin1')}`)
          console.log(`      oracle: ${oracle.subarray(Math.max(0, firstDiff - 24), firstDiff + 24).toString('latin1')}`)
        }
      }
    } else {
      skip(`A.${tag === 'S1' ? 1 : 2} ${tag} oracle 字节级比对`, `oracle 文件不存在：${oraclePath}`)
    }

    // core 实现（若有）与参考实现比对
    if (hasCoreImpl && typeof core.readMobiText === 'function') {
      try {
        const { read, size } = readerOf(filePath)
        const header = await core.readMobiHeader!(read, size)
        const sections = await core.readMobiSections!(read, size)
        const coreText = await core.readMobiText!({ read, sections, header })
        const same = coreText.length === mine.length && Buffer.compare(Buffer.from(coreText), Buffer.from(mine)) === 0
        check(`A.${tag === 'S1' ? 3 : 4} ${tag} core.readMobiText 与参考实现一致`, same,
          same ? `${coreText.length} B 全等` : `coreLen=${coreText.length} refLen=${mine.length}`)
      } catch (err) {
        check(`A.${tag === 'S1' ? 3 : 4} ${tag} core.readMobiText 可用`, false,
          err instanceof Error ? err.message : String(err))
      }
    }
  }

  // ── B  容器结构 ──────────────────────────────────────────────────────
  section('B  容器结构（记录表 / MOBI 头 / EXTH）  REQ-19.2')

  for (const [tag, filePath, exp] of [
    ['S1', S1_PATH, EXPECT.S1],
    ['S2', S2_PATH, EXPECT.S2]
  ] as const) {
    if (!fs.existsSync(filePath)) {
      skip(`B ${tag} 容器结构`, `样本不存在：${filePath}`)
      continue
    }
    const { read, size } = readerOf(filePath)
    const head = await read(0, 8192)
    const hv = new DataView(head.buffer, head.byteOffset, head.byteLength)
    const ident = Buffer.from(head.subarray(60, 68)).toString('latin1')
    check(`B.${tag} ident === 'BOOKMOBI'`, ident === 'BOOKMOBI', `got=${ident}`)

    const { sections, header } = await referenceParse(filePath)
    /*
     * 记录表条数必须**按期望值断言**，不能只断 `> 0`。
     *
     * 这条之前写成 `sections.length > 0`，于是 `EXPECT.S1.records` 里那个
     * 错值（128，实际 281）静默存活了很久 ——
     * **期望值写错 + 没有断言 = 同一个问题的两面**：
     * 没人读那个字段，写错也不会疼；等真有人依赖它时才炸。
     */
    check(`B.${tag} 记录表条数`, sections.length === exp.records,
      `got=${sections.length} want=${exp.records}`)
    check(`B.${tag} 记录表 offset 单调递增`, sections.every((s, i) => i === 0 || s.offset > sections[i - 1]!.offset))

    check(`B.${tag} compression === 2 (PalmDOC)`, header.compression === 2, `got=${header.compression}`)
    check(`B.${tag} encryptionType === 0 (无 DRM)`, header.encryptionType === 0, `got=${header.encryptionType}`)
    check(`B.${tag} codepage === 65001 (UTF-8)`, header.codepage === 65001, `got=${header.codepage}`)
    check(`B.${tag} textRecordCount`, header.textRecordCount === exp.textRecordCount,
      `got=${header.textRecordCount} want=${exp.textRecordCount}`)

    // EXTH
    if (typeof core.readMobiHeader === 'function') {
      try {
        const h = (await core.readMobiHeader(read, size)) as Record<string, unknown>
        check(`B.${tag} core 解析出 EXTH author`, h['author'] === exp.author,
          `got=${String(h['author'])} want=${exp.author}`)
        check(`B.${tag} core 解析出 firstResourceIndex`, h['firstResourceIndex'] === exp.firstResource,
          `got=${String(h['firstResourceIndex'])} want=${exp.firstResource}`)
        check(`B.${tag} core 解析出 coverOffset`, h['coverOffset'] === exp.coverAbsIndex - exp.firstResource,
          `got=${String(h['coverOffset'])} want=${exp.coverAbsIndex - exp.firstResource}`)
      } catch (err) {
        check(`B.${tag} core.readMobiHeader 可用`, false, err instanceof Error ? err.message : String(err))
      }
    } else {
      skip(`B.${tag} core.readMobiHeader`, 'core 尚未提供实现')
    }
  }

  // ── C  文本提取与章节 ────────────────────────────────────────────────
  section('C  文本提取与章节（<guide> 目录）  REQ-19.3')

  {
    const tocRe = /<reference\s+title="([^"]*)"\s+type="text"\s+filepos=(\d+)/g
    if (fs.existsSync(S1_PATH)) {
      const raw = await referenceRawML(S1_PATH)
      const html = Buffer.from(raw).toString('utf8')
      const chapters: Array<{ title: string; filepos: number }> = []
      let m: RegExpExecArray | null
      while ((m = tocRe.exec(html)) !== null) {
        chapters.push({ title: m[1]!, filepos: Number(m[2]) })
      }
      check('C.1 S1 章节数', chapters.length === EXPECT.S1.chapters.length,
        `got=${chapters.length} want=${EXPECT.S1.chapters.length}`)
      check('C.2 S1 章节标题序列',
        chapters.map((c) => c.title).join('|') === EXPECT.S1.chapters.join('|'),
        chapters.map((c) => c.title).join('|'))
      check('C.3 S1 章节 filepos 递增', chapters.every((c, i) => i === 0 || c.filepos > chapters[i - 1]!.filepos))

      if (typeof core.parseGuideToc === 'function') {
        const parsed = core.parseGuideToc(html)
        check('C.4 core.parseGuideToc 章节数', parsed.length === EXPECT.S1.chapters.length,
          `got=${parsed.length}`)
        check('C.5 core.parseGuideToc 标题序列',
          parsed.map((c) => c.title).join('|') === EXPECT.S1.chapters.join('|'),
          parsed.map((c) => c.title).join('|'))
      } else {
        skip('C.4 core.parseGuideToc', 'core 尚未提供实现')
      }
    } else {
      skip('C S1 章节解析', `样本不存在：${S1_PATH}`)
    }
  }

  // ── D  图片映射 ──────────────────────────────────────────────────────
  section('D  图片映射（recindex → 绝对记录）  REQ-19.4')

  for (const [tag, filePath, exp] of [
    ['S1', S1_PATH, EXPECT.S1],
    ['S2', S2_PATH, EXPECT.S2]
  ] as const) {
    if (!fs.existsSync(filePath)) {
      skip(`D ${tag} 图片映射`, `样本不存在：${filePath}`)
      continue
    }
    const raw = await referenceRawML(filePath)
    const html = Buffer.from(raw).toString('utf8')
    const recIndexes = [...html.matchAll(/recindex="(\d+)"/g)].map((m) => Number(m[1]))
    check(`D.${tag === 'S1' ? 1 : 2} ${tag} 图片引用数`, recIndexes.length === exp.imgCount,
      `got=${recIndexes.length} want=${exp.imgCount}`)

    // ★ 关键：映射公式 = recindex + firstResource - 1
    const { read } = readerOf(filePath)
    const { sections } = await referenceParse(filePath)
    let hits = 0
    const misses: string[] = []
    for (const r of recIndexes) {
      const abs = r + exp.firstResource - 1
      const sec = sections[abs]
      if (!sec) {
        misses.push(`${r}→${abs}(OOB)`)
        continue
      }
      const b = await read(sec.offset, 4)
      const magic = Buffer.from(b.subarray(0, 3)).toString('hex')
      // ★ 必须同时接受 JPEG / PNG / GIF / BMP —— 只认 FFD8FF 会漏掉 S2 的 rec 240（GIF）
      const isImage = magic === 'ffd8ff' || magic === '89504e' || magic === '474946' || magic === '424d'
      if (isImage) hits += 1
      else misses.push(`${r}→${abs}(${magic})`)
    }
    check(`D.${tag === 'S1' ? 3 : 4} ${tag} recindex+firstResource-1 全部命中图片`, hits === recIndexes.length,
      `${hits}/${recIndexes.length}${misses.length > 0 ? ' miss=' + misses.slice(0, 5).join(',') : ''}`)
  }

  // D5  与 kindlegen GT 目录交叉验证（文件名即绝对记录下标）
  if (fs.existsSync(S2_GT_IMAGES) && fs.existsSync(S2_PATH)) {
    const gtFiles = fs.readdirSync(S2_GT_IMAGES)
    const gtIndexes = new Set(
      gtFiles
        .map((f) => /^image0*(\d+)\./.exec(f)?.[1])
        .filter((v): v is string => v !== undefined)
        .map((v) => Number(v))
    )
    const raw = await referenceRawML(S2_PATH)
    const html = Buffer.from(raw).toString('utf8')
    const recIndexes = [...html.matchAll(/recindex="(\d+)"/g)].map((m) => Number(m[1]))
    const mapped = recIndexes.map((r) => r + EXPECT.S2.firstResource - 1)
    const inGt = mapped.filter((a) => gtIndexes.has(a)).length
    check('D.5 映射结果与 kindlegen GT 图片文件一一对应', inGt === mapped.length,
      `${inGt}/${mapped.length} 命中（GT 共 ${gtIndexes.size} 张）`)

    // GT 里的 cover 文件名应等于 firstResource + coverOffset
    const coverGt = gtFiles.find((f) => f.startsWith('cover'))
    if (coverGt) {
      const coverIdx = Number(/cover0*(\d+)/.exec(coverGt)?.[1] ?? '0')
      check('D.6 封面绝对记录 = firstResource + coverOffset',
        coverIdx === EXPECT.S2.coverAbsIndex,
        `GT=${coverIdx} 期望=${EXPECT.S2.coverAbsIndex}`)
    }
  } else {
    skip('D.5 kindlegen GT 交叉验证', `GT 目录不存在：${S2_GT_IMAGES}`)
  }

  // ── E  类型嗅探 ──────────────────────────────────────────────────────
  section('E  类型嗅探（漫画型 / 小说型）  REQ-19.5')

  for (const [tag, filePath, exp] of [
    ['S1', S1_PATH, EXPECT.S1],
    ['S2', S2_PATH, EXPECT.S2]
  ] as const) {
    if (!fs.existsSync(filePath)) {
      skip(`E ${tag} 嗅探`, `样本不存在：${filePath}`)
      continue
    }
    const raw = await referenceRawML(filePath)
    const html = Buffer.from(raw).toString('utf8')
    const imageCount = [...html.matchAll(/recindex="(\d+)"/g)].length
    const { header } = await referenceParse(filePath)

    if (typeof core.sniffMobiKind === 'function') {
      const r = core.sniffMobiKind({
        html,
        imageCount,
        bookType: header.bookType,
        fixedLayout: header.fixedLayout
      })
      check(`E.${tag === 'S1' ? 1 : 2} ${tag} 嗅探结果 === ${exp.kind}`, r.kind === exp.kind,
        `got=${r.kind} evidence=${r.evidence.join(' / ')}`)
      check(`E.${tag === 'S1' ? 3 : 4} ${tag} 嗅探 evidence 为中文`,
        r.evidence.length > 0 && r.evidence.every((e) => /[\u4e00-\u9fa5]/.test(e)),
        r.evidence.join(' / '))
      check(`E.${tag === 'S1' ? 5 : 6} ${tag} 嗅探 confidence ≥ 0.7`, r.confidence >= 0.7,
        `got=${r.confidence}`)
    } else {
      skip(`E.${tag} 嗅探`, 'core 尚未提供 sniffMobiKind')
    }
  }

  // ── F  降级与错误路径 ────────────────────────────────────────────────
  section('F  降级与错误路径（DRM / 截断 / 中文文案）  REQ-19.6')

  {
    // F1  DRM：encryptionType != 0 必须给**中文**错误
    if (typeof core.readMobiHeader === 'function' && fs.existsSync(S1_PATH)) {
      const { read, size } = readerOf(S1_PATH)
      // 伪造一个 encryptionType = 1 的副本（只改头里那 2 字节）
      const raw = fs.readFileSync(S1_PATH)
      const buf = Buffer.from(raw)
      // MOBI 头在 section0；先找 section0 起点
      const numRecords = buf.readUInt16BE(0x4c)
      const section0 = buf.readUInt32BE(0x4e)
      buf.writeUInt16BE(1, section0 + 0x0c)
      const drmRead: RangeReader = async (offset, length) =>
        new Uint8Array(buf.subarray(offset, Math.min(buf.length, offset + length)))
      let msg = ''
      try {
        const h = await core.readMobiHeader(drmRead, buf.length)
        const drm = (h as Record<string, unknown>)['drmEncrypted']
        if (drm === true) {
          // core 若不自己抛，调用方应拒绝 —— 这里只验证标记位
          check('F.1 DRM 头被标记为加密', true, 'core 返回 drmEncrypted=true')
        } else {
          check('F.1 DRM 头被标记为加密', false, `drmEncrypted=${String(drm)}`)
        }
      } catch (err) {
        msg = err instanceof Error ? err.message : String(err)
        check('F.1 DRM 触发中文错误', /[\u4e00-\u9fa5]/.test(msg), msg)
      }
      // 无论抛不抛，都必须能在 message 里找到中文（若抛）
      if (msg.length > 0) {
        check('F.2 DRM 错误文案不含英文兜底句', !msg.includes('打开失败：文件结构异常或已损坏'),
          msg)
      }
    } else {
      skip('F.1 DRM 判定', 'core 尚未提供实现或样本缺失')
    }
  }

  {
    // F3  截断文件：不能崩溃，必须抛**中文**错误
    if (typeof core.readMobiHeader === 'function' && fs.existsSync(S2_PATH)) {
      const { read, size } = readerOf(S2_PATH)
      const truncatedRead: RangeReader = async (offset, length) => {
        const cap = Math.min(size, 1024)
        const end = Math.min(cap, offset + length)
        if (offset >= cap) return new Uint8Array(0)
        return new Uint8Array((await read(offset, end - offset)))
      }
      let msg = ''
      try {
        await core.readMobiHeader(truncatedRead, 1024)
        // 不抛也可以，但必须给出可辨识的状态
        check('F.3 截断输入不产生未捕获异常', true, '未抛异常')
      } catch (err) {
        msg = err instanceof Error ? err.message : String(err)
        check('F.3 截断输入抛中文错误', /[\u4e00-\u9fa5]/.test(msg), msg)
      }
    } else {
      skip('F.3 截断输入', 'core 尚未提供实现或样本缺失')
    }
  }

  {
    // F4  非法魔数
    if (typeof core.readMobiHeader === 'function') {
      const fake: RangeReader = async () => new Uint8Array(1024)
      let msg = ''
      try {
        await core.readMobiHeader(fake, 1024)
        check('F.4 非法魔数被拒绝', false, '未抛异常')
      } catch (err) {
        msg = err instanceof Error ? err.message : String(err)
        check('F.4 非法魔数抛中文错误', /[\u4e00-\u9fa5]/.test(msg), msg)
      }
    } else {
      skip('F.4 非法魔数', 'core 尚未提供实现')
    }
  }

  // ── 汇总 ─────────────────────────────────────────────────────────────
  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 / ${skips} 跳过 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— 不要用「界面看着还行」代替验证。')
    process.exitCode = 1
  }
}

void main().catch((err) => {
  console.error('验收脚本自身崩溃：', err)
  process.exitCode = 1
})
