/**
 * B6-T50 本地词典内核验收。
 *
 * 这里直接生成最小 StarDict / MDX 字节，喂给 `@reader/core` 的纯函数解析器。
 * 不依赖 Electron、数据库或网络：词典目录扫描与 gzip 解压属于主进程服务，
 * 由 `qa:ai` 用真实 Electron 覆盖；本脚本只守住格式边界与不可信输入。
 */

import { zlibSync } from 'fflate'
import {
  MdxDictionary,
  StarDictDictionary,
  cleanDictionaryText,
  parseStarDictIfo
} from '@reader/core'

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

function throws(label: string, run: () => unknown, expected: string): void {
  try {
    run()
    check(label, false, '没有抛错')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    check(label, message.includes(expected), `错误=${message}`)
  }
}

const encoder = new TextEncoder()

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value, false)
  return out
}

function u64(value: number | bigint): Uint8Array {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, BigInt(value), false)
  return out
}

function utf8(value: string): Uint8Array {
  return encoder.encode(value)
}

function utf16le(value: string): Uint8Array {
  const out = new Uint8Array(value.length * 2)
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    out[index * 2] = code & 0xff
    out[index * 2 + 1] = code >> 8
  }
  return out
}

/* ───────────────────────── StarDict ───────────────────────── */

interface StarDictFixture {
  ifo: string
  idx: Uint8Array
  dict: Uint8Array
  syn?: Uint8Array
}

function makeStarDict(options: { offsetBytes: 4 | 8; withSyn?: boolean }): StarDictFixture {
  const entries = [
    { word: 'alpha', text: '<b>Alpha</b><br>first &amp; one' },
    { word: 'beta', text: 'Beta\nsecond' }
  ]
  const dict = concat(entries.map((entry) => utf8(entry.text)))
  const indexParts: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const text = utf8(entry.text)
    indexParts.push(utf8(entry.word), new Uint8Array([0]))
    indexParts.push(options.offsetBytes === 8 ? u64(offset) : u32(offset))
    indexParts.push(u32(text.length))
    offset += text.length
  }
  const ifo = [
    "StarDict's dict ifo file",
    'version=2.4.2',
    'bookname=Fixture Dict',
    'author=Tester',
    'description=<p>fixture</p>',
    `wordcount=${entries.length}`,
    `idxoffsetbits=${options.offsetBytes * 8}`,
    'sametypesequence=m',
    ''
  ].join('\n')
  const syn = options.withSyn
    ? concat([utf8('hi'), new Uint8Array([0]), u32(0)])
    : undefined
  return { ifo, idx: concat(indexParts), dict, syn }
}

{
  const meta = parseStarDictIfo(
    "StarDict's dict ifo file\nversion=2.4.2\nbookname=Demo\nauthor=Me\nwordcount=12\nidxoffsetbits=64\nsametypesequence=g\n"
  )
  equal('StarDict ifo bookname', meta.bookName, 'Demo')
  equal('StarDict ifo wordcount', meta.wordCount, 12)
  equal('StarDict ifo 64 位 offset', meta.offsetBytes, 8)
  equal('StarDict ifo 类型序列', meta.sameTypeSequence, 'g')
  const fallback = parseStarDictIfo('bookname=Only\nwordcount=oops\nidxoffsetbits=17')
  equal('StarDict ifo 非法 wordcount 归零', fallback.wordCount, 0)
  equal('StarDict ifo 非 64 位按 32 位', fallback.offsetBytes, 4)
}

{
  const fixture = makeStarDict({ offsetBytes: 4, withSyn: true })
  const dictionary = StarDictDictionary.fromBuffers(fixture.ifo, fixture.idx, fixture.dict, fixture.syn)
  equal('StarDict 词典名', dictionary.info.name, 'Fixture Dict')
  equal('StarDict 格式', dictionary.info.format, 'stardict')
  equal('StarDict 词条数', dictionary.info.wordCount, 2)
  const alpha = dictionary.lookup('ALPHA')
  equal('StarDict 大小写不敏感命中', alpha.length, 1)
  equal('StarDict HTML 清洗为纯文本', alpha[0]?.definition, 'Alpha\nfirst & one')
  equal('StarDict 同义词重定向', dictionary.lookup('hi')[0]?.word, 'alpha')
  equal('StarDict 前缀建议', dictionary.suggest('be').join(','), 'beta')
  equal('StarDict 空查询', dictionary.lookup('   ').length, 0)
}

{
  const fixture = makeStarDict({ offsetBytes: 8 })
  const dictionary = StarDictDictionary.fromBuffers(fixture.ifo, fixture.idx, fixture.dict)
  equal('StarDict 64 位 offset 命中', dictionary.lookup('beta').length, 1)
  equal('StarDict 64 位正文', dictionary.lookup('beta')[0]?.definition, 'Beta\nsecond')
}

{
  const fixture = makeStarDict({ offsetBytes: 4 })
  const truncated = fixture.idx.subarray(0, fixture.idx.length - 3)
  throws('StarDict 截断索引报错', () => StarDictDictionary.fromBuffers(fixture.ifo, truncated, fixture.dict), '截断')
  const bad = new Uint8Array(fixture.idx)
  new DataView(bad.buffer).setUint32(6, 0xffff, false)
  throws(
    'StarDict 正文偏移越界报错',
    () => StarDictDictionary.fromBuffers(fixture.ifo, bad, fixture.dict),
    '偏移越界'
  )
  throws(
    'StarDict 空词条拒绝',
    () => StarDictDictionary.fromBuffers("bookname=Empty\nwordcount=0\n", new Uint8Array(), new Uint8Array()),
    '没有词条'
  )
}

{
  equal('HTML 清洗保留段落', cleanDictionaryText('<p>one</p><p>two</p>'), 'one\ntwo')
  equal('HTML 清洗解码实体', cleanDictionaryText('a &lt; b &amp;&amp; c &#65;'), 'a < b && c A')
  equal('HTML 清洗合并空行', cleanDictionaryText('a<br><br><br><br>b'), 'a\n\nb')
}

/* ───────────────────────── MDX ───────────────────────── */

interface MdxOptions {
  version?: 1.2 | 2.0
  encrypted?: string
  keyInfoCompression?: number
  recordCompression?: number
  entries?: Array<{ key: string; definition: string }>
}

function makeMdx(options: MdxOptions = {}): Uint8Array {
  const version = options.version ?? 2.0
  const width = version >= 2 ? 8 : 4
  const sizeWidth = version >= 2 ? 2 : 1
  const entries = options.entries ?? [
    { key: 'alpha', definition: '<b>Alpha</b><br>first' },
    { key: 'beta', definition: 'Beta &amp; second' }
  ]
  const keyInfoCompression = options.keyInfoCompression ?? 2
  const recordCompression = options.recordCompression ?? 0
  const number = (value: number): Uint8Array => (width === 8 ? u64(value) : u32(value))
  const keySize = (value: number): Uint8Array => {
    const out = new Uint8Array(sizeWidth)
    if (sizeWidth === 1) out[0] = value
    else new DataView(out.buffer).setUint16(0, value, false)
    return out
  }

  const recordParts = entries.map((entry) => utf8(entry.definition))
  const recordData = concat(recordParts)
  const recordOffsets: number[] = []
  let recordOffset = 0
  for (const part of recordParts) {
    recordOffsets.push(recordOffset)
    recordOffset += part.length
  }

  const keyData = concat(
    entries.flatMap((entry, index) => [number(recordOffsets[index]!), utf8(entry.key), new Uint8Array([0])])
  )
  const keyPayload = keyData
  const keyBlockRaw = concat([u32(0), u32(0), keyPayload])
  const firstKey = utf8(entries[0]!.key)
  const lastKey = utf8(entries[entries.length - 1]!.key)
  const keyBlockInfo = concat([
    number(entries.length),
    keySize(firstKey.length),
    firstKey,
    new Uint8Array([0]),
    keySize(lastKey.length),
    lastKey,
    new Uint8Array([0]),
    number(keyBlockRaw.length),
    number(keyPayload.length)
  ])

  let keyInfoBlock: Uint8Array
  let keyInfoDecompressedSize: number
  if (version >= 2) {
    const compressed = zlibSync(keyBlockInfo)
    keyInfoBlock = concat([u32(keyInfoCompression), u32(0), compressed])
    keyInfoDecompressedSize = keyBlockInfo.length
  } else {
    keyInfoBlock = keyBlockInfo
    keyInfoDecompressedSize = keyBlockInfo.length
  }

  const recordInfoBytes = concat([number(8 + recordData.length), number(recordData.length)])
  const recordBlock = concat([u32(recordCompression), u32(0), recordData])

  const headerText =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Dictionary GeneratedByEngineVersion="${version.toFixed(1)}" RequiredEngineVersion="${version.toFixed(1)}"` +
    ` Encrypted="${options.encrypted ?? 'No'}" Encoding="UTF-8" Title="Fixture MDX" Author="Tester"` +
    ` Description="fixture">` +
    `<KeyHeader/>` +
    `</Dictionary>`
  const headerBytes = utf16le(headerText)
  const header = concat([u32(headerBytes.length), headerBytes, u32(0)])

  const keyHeader = concat(
    version >= 2
      ? [
          number(1),
          number(entries.length),
          number(keyInfoDecompressedSize),
          number(keyInfoBlock.length),
          number(keyBlockRaw.length)
        ]
      : [number(1), number(entries.length), number(keyInfoBlock.length), number(keyBlockRaw.length)]
  )
  // v2 的 key header 后面有 4 字节 adler32；v1.2 没有
  const keyHeaderTail = version >= 2 ? new Uint8Array(4) : new Uint8Array(0)

  const recordHeader = concat([
    number(1),
    number(entries.length),
    number(recordInfoBytes.length),
    number(recordBlock.length)
  ])

  return concat([
    header,
    keyHeader,
    keyHeaderTail,
    keyInfoBlock,
    keyBlockRaw,
    recordHeader,
    recordInfoBytes,
    recordBlock
  ])
}

{
  const dictionary = MdxDictionary.fromBuffer(makeMdx())
  equal('MDX 词典名', dictionary.info.name, 'Fixture MDX')
  equal('MDX 格式', dictionary.info.format, 'mdx')
  equal('MDX 词条数', dictionary.info.wordCount, 2)
  const alpha = dictionary.lookup('ALPHA')
  equal('MDX 大小写不敏感命中', alpha.length, 1)
  equal('MDX HTML 清洗', alpha[0]?.definition, 'Alpha\nfirst')
  equal('MDX 实体解码', dictionary.lookup('beta')[0]?.definition, 'Beta & second')
  equal('MDX 前缀建议', dictionary.suggest('a').join(','), 'alpha')
  equal('MDX 第二词条建议', dictionary.suggest('b').join(','), 'beta')
  equal('MDX 未命中', dictionary.lookup('gamma').length, 0)
}

{
  const dictionary = MdxDictionary.fromBuffer(makeMdx({ version: 1.2 }))
  equal('MDX 1.2 可加载', dictionary.lookup('beta')[0]?.definition, 'Beta & second')
}

{
  const dictionary = MdxDictionary.fromBuffer(makeMdx({ version: 2.0, keyInfoCompression: 2 }))
  equal('MDX zlib key block 可加载', dictionary.lookup('alpha').length, 1)
}

{
  throws(
    'MDX 加密词典拒绝',
    () => MdxDictionary.fromBuffer(makeMdx({ encrypted: '1' })),
    '暂不支持加密'
  )
  throws(
    'MDX 未知 key block 压缩拒绝',
    () => MdxDictionary.fromBuffer(makeMdx({ keyInfoCompression: 3 })),
    '不支持的 MDX key block 压缩类型'
  )
  throws(
    'MDX 文件过短拒绝',
    () => MdxDictionary.fromBuffer(new Uint8Array(8)),
    'MDX 文件过短'
  )
  const lzo = MdxDictionary.fromBuffer(makeMdx({ recordCompression: 1 }))
  throws('MDX LZO 记录在查询时明确拒绝', () => lzo.lookup('alpha'), '暂不支持 LZO')
}

console.log(`\n═══ 汇总（dictionary）═══`)
console.log(`通过 ${pass} / 失败 ${fail}`)
if (fail > 0) {
  console.error(`\n${fail} 项未通过`)
  process.exit(1)
}
console.log('\n无失败')
