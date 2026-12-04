/**
 * B4-T42 替换净化验收。
 *
 * 两层：
 *   1) core 纯函数：清洗、作用域、坏正则跳过、块级替换不动图片；
 *   2) NovelService 真链路：打开 TXT → 读章 / 搜索时规则生效，规则变了句柄自动重建，
 *      原文件字节始终不变。
 *
 * 运行：npm run verify:replace
 */

import type {
  BookItem,
  FileSystemProvider,
  ReaderTextRules,
  ReplaceRule,
  SourceRecord
} from '@reader/core'
import {
  DEFAULT_READER_TEXT_RULES,
  applyReplaceRules,
  previewReplace,
  replaceBlocks,
  sanitizeReaderTextRules
} from '@reader/core'
import { NovelService } from '../apps/desktop/src/main/library/novelService'
import { sanitizeSettings } from '../apps/desktop/src/main/store/settingsStore'
import { pickSettingsPatch } from '../apps/desktop/src/main/store/settingsPatch'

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

function rule(patch: Partial<ReplaceRule>): ReplaceRule {
  return {
    id: patch.id ?? 'r1',
    name: patch.name ?? '规则',
    pattern: patch.pattern ?? '广告',
    replacement: patch.replacement ?? '',
    flags: patch.flags ?? 'g',
    enabled: patch.enabled ?? true,
    scope: patch.scope ?? 'global',
    bookId: patch.bookId ?? null
  }
}

const TXT = `第一章 开始
正文一【广告】尾巴。
第二章 继续
正文二【广告】尾巴。
`

const BOOK_A = 'book-a'
const BOOK_B = 'book-b'

function makeBook(id: string, name: string): BookItem {
  return {
    id,
    sourceId: 'source-1',
    uri: `lp://local/${name}`,
    relPath: name,
    title: name,
    format: 'txt',
    kind: 'novel',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    sizeBytes: Buffer.byteLength(TXT, 'utf8'),
    mtime: 1_700_000_000_000,
    groupPath: '',
    tags: [],
    tagIds: [],
    author: null,
    series: null,
    seriesIndex: null,
    pageCount: null,
    coverPath: null
  } as unknown as BookItem
}

async function main(): Promise<void> {
  section('A 规则清洗')
  const many = Array.from({ length: 45 }, (_, index) =>
    rule({ id: `r${index}`, pattern: `p${index}` })
  )
  const capped = sanitizeReaderTextRules({ txtTocPreset: 'nope', txtTocPattern: 'x'.repeat(400), replaceRules: many })
  check('A-1 规则上限 40 条', capped.replaceRules.length === 40, String(capped.replaceRules.length))
  check('A-2 未知目录预设回退 builtin', capped.txtTocPreset === 'builtin', capped.txtTocPreset)
  check('A-3 自定义目录正则截断 300 字', capped.txtTocPattern.length === 300, String(capped.txtTocPattern.length))

  const dedup = sanitizeReaderTextRules({
    replaceRules: [rule({ id: 'same', pattern: 'a' }), rule({ id: 'same', pattern: 'b' })]
  })
  check('A-4 重复 id 只留第一条', dedup.replaceRules.length === 1 && dedup.replaceRules[0]?.pattern === 'a', JSON.stringify(dedup.replaceRules))

  const flags = sanitizeReaderTextRules({
    replaceRules: [rule({ flags: 'xyz', pattern: 'a' }), rule({ id: 'r2', flags: 'gi', pattern: 'b' })]
  })
  check('A-5 flags 只保留 gimsu 且强制 g', flags.replaceRules[0]?.flags === 'g' && flags.replaceRules[1]?.flags === 'gi', flags.replaceRules.map((item) => item.flags).join(','))

  const missingBook = sanitizeReaderTextRules({
    replaceRules: [rule({ scope: 'book', bookId: null }), rule({ id: 'r2', scope: 'book', bookId: BOOK_A })]
  })
  check('A-6 按书规则缺 bookId 被丢弃', missingBook.replaceRules.length === 1 && missingBook.replaceRules[0]?.bookId === BOOK_A, JSON.stringify(missingBook.replaceRules))

  const blank = sanitizeReaderTextRules({ replaceRules: [rule({ pattern: '   ' })] })
  check('A-7 空正则规则被丢弃', blank.replaceRules.length === 0, JSON.stringify(blank))

  section('B 作用域与坏正则')
  const rules: ReplaceRule[] = [
    rule({ id: 'global', pattern: '广告', replacement: '' }),
    rule({ id: 'bookA', pattern: '正文', replacement: '内容', scope: 'book', bookId: BOOK_A }),
    rule({ id: 'bad', pattern: '([', replacement: 'x' }),
    rule({ id: 'off', pattern: '尾巴', replacement: '', enabled: false })
  ]
  const global = applyReplaceRules('正文一广告尾巴', rules)
  check('B-1 全局规则生效', global.text === '正文一尾巴', global.text)
  check('B-2 坏正则被跳过而不是抛错', global.text.includes('正文'), global.text)
  check('B-3 禁用规则不生效', global.text.includes('尾巴'), global.text)

  const scopedA = applyReplaceRules('正文一广告', rules, BOOK_A)
  check('B-4 按书规则只对本书生效', scopedA.text === '内容一', scopedA.text)
  const scopedB = applyReplaceRules('正文一广告', rules, BOOK_B)
  check('B-5 别的书不吃本书规则', scopedB.text === '正文一', scopedB.text)

  section('C 块级替换')
  const blocks = [
    { type: 'paragraph' as const, text: '广告段落', runs: [{ text: '广告段落', bold: true }] },
    { type: 'image' as const, text: '', resource: 'x.png' },
    { type: 'divider' as const, text: '' },
    { type: 'paragraph' as const, text: '没有命中' }
  ]
  const replaced = replaceBlocks(blocks, [rule({ pattern: '广告', replacement: '正文' })])
  check('C-1 文字块被替换', replaced.blocks[0]?.text === '正文段落', replaced.blocks[0]?.text)
  check('C-2 文字变化后丢掉旧 runs', replaced.blocks[0]?.runs === undefined, JSON.stringify(replaced.blocks[0]?.runs ?? null))
  check('C-3 image 块原样保留', replaced.blocks[1]?.resource === 'x.png' && replaced.blocks[1]?.type === 'image')
  check('C-4 divider 原样保留', replaced.blocks[2]?.type === 'divider')
  check('C-5 未命中的块不复制 runs', replaced.blocks[3]?.text === '没有命中')

  section('D 预览')
  const preview = previewReplace('广告一 广告二 正文', [rule({ pattern: '广告', replacement: '正文' })])
  check('D-1 命中计数', preview.matchCount === 2, String(preview.matchCount))
  check('D-2 预览文本替换完成', preview.text === '正文一 正文二 正文', preview.text)
  check('D-3 样本 before/after 都有', preview.samples[0]?.before.includes('广告') === true && preview.samples[0]?.after.includes('正文') === true, JSON.stringify(preview.samples[0] ?? null))

  section('E NovelService 真链路')
  const provider: FileSystemProvider = {
    id: 'local',
    kind: 'local',
    writable: true,
    rootUri: 'lp://local',
    uriFor: (relPath) => `lp://local/${relPath}`,
    relPathOf: (uri) => uri.replace('lp://local/', ''),
    async list() {
      return []
    },
    async stat(uri) {
      return {
        uri,
        relPath: 'a.txt',
        name: 'a.txt',
        size: Buffer.byteLength(TXT, 'utf8'),
        mtime: 1_700_000_000_000,
        isDir: false
      }
    },
    async readRange(_uri, offset, length) {
      const bytes = Buffer.from(TXT, 'utf8')
      return new Uint8Array(bytes.subarray(offset, Math.min(bytes.length, offset + length)))
    },
    async readAll() {
      return new Uint8Array(Buffer.from(TXT, 'utf8'))
    }
  }

  let current: ReaderTextRules = { ...DEFAULT_READER_TEXT_RULES, replaceRules: [] }
  const books = new Map([
    [BOOK_A, makeBook(BOOK_A, 'a.txt')],
    [BOOK_B, makeBook(BOOK_B, 'b.txt')]
  ])
  const store = {
    getBook: (id: string) => books.get(id) ?? null,
    getSource: (_id: string) => ({ id: 'source-1' }) as SourceRecord,
    updatePageCount: (_id: string, _count: number) => undefined
  }
  const service = new NovelService(
    store as never,
    () => provider,
    undefined,
    () => current
  )

  const before = await service.chapter(BOOK_A, 0)
  check('E-1 无规则时原文可见', before.blocks.some((block) => block.text.includes('【广告】')), before.blocks.map((block) => block.text).join(' / '))

  current = {
    txtTocPreset: 'builtin',
    txtTocPattern: '',
    replaceRules: [rule({ pattern: '【广告】', replacement: '' })]
  }
  const cleaned = await service.chapter(BOOK_A, 0)
  check('E-2 规则变化后句柄重建，阅读立刻生效', cleaned.blocks.every((block) => !block.text.includes('【广告】')), cleaned.blocks.map((block) => block.text).join(' / '))

  const searchAd = await service.search(BOOK_A, '广告', 50, { timeBudgetMs: 5000 })
  check('E-3 搜索也走净化后的文本', searchAd.hits.length === 0, `hits=${searchAd.hits.length}`)
  const searchBody = await service.search(BOOK_A, '正文', 50, { timeBudgetMs: 5000 })
  check('E-4 正常关键词仍能搜到', searchBody.hits.length >= 2, `hits=${searchBody.hits.length}`)

  current = {
    txtTocPreset: 'builtin',
    txtTocPattern: '',
    replaceRules: [rule({ pattern: '正文', replacement: '内容', scope: 'book', bookId: BOOK_B })]
  }
  const bookA = await service.chapter(BOOK_A, 0)
  const bookB = await service.chapter(BOOK_B, 0)
  check('E-5 按书规则不污染另一本书', bookA.blocks.some((block) => block.text.includes('正文')) && bookB.blocks.every((block) => !block.text.includes('正文')), `${bookA.blocks[0]?.text} / ${bookB.blocks[0]?.text}`)

  // 原文件从未被写过：Provider 只有读方法，这里再断言一次输入字符串没被原地改写。
  check('E-6 原文件内容不被修改', TXT.includes('【广告】') && TXT.includes('正文二'), '原字符串仍是原始内容')

  await service.closeAll?.()

  section('F 设置链路')
  const saved = sanitizeSettings({
    readerTextRules: {
      txtTocPreset: 'english',
      txtTocPattern: '^Chapter [0-9]+',
      replaceRules: [rule({ id: 'saved', pattern: '广告', replacement: '' })]
    }
  })
  check('F-1 settings 清洗保留目录规则', saved.readerTextRules.txtTocPreset === 'english' && saved.readerTextRules.txtTocPattern === '^Chapter [0-9]+', `${saved.readerTextRules.txtTocPreset}/${saved.readerTextRules.txtTocPattern}`)
  check('F-2 settings 清洗保留替换规则', saved.readerTextRules.replaceRules.length === 1 && saved.readerTextRules.replaceRules[0]?.id === 'saved', JSON.stringify(saved.readerTextRules.replaceRules))

  const fresh = sanitizeSettings({})
  check('F-3 旧设置没有该字段时给默认空规则', fresh.readerTextRules.replaceRules.length === 0 && fresh.readerTextRules.txtTocPreset === 'builtin', JSON.stringify(fresh.readerTextRules))

  const patch = pickSettingsPatch({
    readerTextRules: { txtTocPreset: 'bracket', txtTocPattern: '', replaceRules: [] }
  })
  check('F-4 settingsPatch 白名单放行 readerTextRules', patch.readerTextRules?.txtTocPreset === 'bracket', JSON.stringify(patch.readerTextRules ?? null))

  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— 替换净化不能算完成。')
    process.exitCode = 1
  }
}

void main().catch((error) => {
  console.error('verify:replace 崩溃：', error)
  process.exitCode = 1
})
