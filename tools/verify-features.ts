/**
 * 第一批「书库智能整理」的独立复核：
 *  1. ComicInfo.xml / EPUB OPF 元数据解析；
 *  2. 重复分组（同名同作者 / 同名同签名 / 同系列同卷）；
 *  3. 缺文件、元数据缺口、不支持项与空文件的统计口径。
 *
 * 纯内存断言，不依赖 fixtures，也不碰真实数据目录。
 */
import type { BookItem } from '@reader/core'
import { buildLibraryHealth, findDuplicateGroups, parseComicInfoXml, parseEpubMetadata } from '@reader/core'

let passed = 0
let failed = 0

function expect(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1
    console.log(`  PASS ${name}`)
  } else {
    failed += 1
    console.error(`  FAIL ${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
  }
}

function eq<T>(name: string, actual: T, expected: T): void {
  expect(name, Object.is(actual, expected), `actual=${String(actual)} expected=${String(expected)}`)
}

const comicXml = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo>
  <Title>星海 &amp; 归途</Title>
  <Series>星海纪事</Series>
  <Number>3</Number>
  <Writer>林川, 苏禾</Writer>
  <Penciller>另一人</Penciller>
  <Summary>不应被读取的简介</Summary>
</ComicInfo>`

function book(patch: Partial<BookItem> & Pick<BookItem, 'id' | 'title'>): BookItem {
  return {
    id: patch.id,
    title: patch.title,
    sourceId: patch.sourceId ?? 'local',
    uri: patch.uri ?? `file:///${patch.id}.cbz`,
    relPath: patch.relPath ?? `${patch.id}.cbz`,
    format: patch.format ?? 'cbz',
    kind: patch.kind ?? 'comic',
    confidence: 0.9,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    sizeBytes: patch.sizeBytes ?? 1000,
    mtime: 0,
    groupPath: '',
    tags: [],
    tagIds: [],
    author: 'author' in patch ? patch.author ?? null : null,
    series: 'series' in patch ? patch.series ?? null : null,
    seriesIndex: 'seriesIndex' in patch ? patch.seriesIndex ?? null : null,
    pageCount: patch.pageCount ?? 10,
    coverPath: 'coverPath' in patch ? patch.coverPath ?? null : '/covers/a.jpg',
    addedAt: 0,
    progress: null,
  }
}

console.log('[A] ComicInfo.xml')
const comic = parseComicInfoXml(comicXml)
eq('A1 书名解码实体', comic?.title, '星海 & 归途')
eq('A2 系列', comic?.series, '星海纪事')
eq('A3 卷号', comic?.seriesIndex, 3)
eq('A4 作者合并', comic?.author, '林川 / 苏禾')
const numberOnly = parseComicInfoXml('<ComicInfo><Series>某系列</Series><Number>第 12 卷</Number></ComicInfo>')
eq('A5 无 Title 时用系列 + 卷号补书名', numberOnly?.title, '某系列 12')
eq('A6 非法卷号不落库', parseComicInfoXml('<ComicInfo><Series>S</Series><Number>abc</Number></ComicInfo>')?.seriesIndex, null)
eq('A7 完全空文件返回 null', parseComicInfoXml('<ComicInfo></ComicInfo>'), null)

console.log('[B] EPUB OPF')
const calibre = parseEpubMetadata(`
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>测试书名</dc:title>
  <dc:creator>作者甲</dc:creator>
  <dc:language>zh-CN</dc:language>
  <meta name="calibre:series" content="测试系列"/>
  <meta name="calibre:series_index" content="2.5"/>
</metadata>`)
eq('B1 dc:title', calibre.title, '测试书名')
eq('B2 dc:creator', calibre.author, '作者甲')
eq('B3 calibre:series', calibre.series, '测试系列')
eq('B4 calibre:series_index', calibre.seriesIndex, 2.5)

const epub3 = parseEpubMetadata(`
<metadata>
  <dc:title>第三卷</dc:title>
  <meta property="belongs-to-collection" id="c01">合集名</meta>
  <meta refines="#c01" property="group-position">3</meta>
</metadata>`)
eq('B5 EPUB3 belongs-to-collection', epub3.series, '合集名')
eq('B6 EPUB3 group-position', epub3.seriesIndex, 3)
eq('B7 无系列为 null', parseEpubMetadata('<metadata><dc:title>单本</dc:title></metadata>').series, null)

console.log('[C] 重复分组')
const duplicateBooks = [
  book({ id: 'a', title: '星海 第01话', author: '林川', sizeBytes: 100, pageCount: 20 }),
  book({ id: 'b', title: '星海 第01话 (1)', author: '林川', sizeBytes: 120, pageCount: 20 }),
  book({ id: 'c', title: '另一本', author: '苏禾', series: '星海纪事', seriesIndex: 1, sizeBytes: 300 }),
  book({ id: 'd', title: '另一本 副本', author: '苏禾', series: '星海纪事', seriesIndex: 1, sizeBytes: 300 }),
  book({ id: 'e', title: '第01话', sizeBytes: 500, pageCount: 12 }),
  book({ id: 'f', title: '第01话', sizeBytes: 900, pageCount: 12 }),
  book({ id: 'g', title: '[作者]星海 [第1卷]', author: '林川', series: '星海', seriesIndex: 1 }),
  book({ id: 'h', title: '[作者]星海 [第2卷]', author: '林川', series: '星海', seriesIndex: 2 }),
]
const groups = findDuplicateGroups(duplicateBooks)
eq('C1 只出同名组 + 同系列组', groups.length, 2)
eq('C2 同名同作者成组', groups.find((g) => g.reason === 'same-title')?.books.length, 2)
eq('C3 同系列同卷成组', groups.find((g) => g.reason === 'same-series')?.books.length, 2)
expect('C4 无作者的「第01话」不同体积不误报', !groups.some((g) => g.books.some((b) => b.id === 'e' || b.id === 'f')))
expect(
  'C5 支持项不出现在不支持里',
  !groups.some((group) => group.books.some((entry) => entry.kind === 'unsupported')),
)
expect('C6 同系列不同卷不误报', !groups.some((group) => group.books.some((entry) => entry.id === 'g' || entry.id === 'h')))

console.log('[D] 体检汇总')
const report = buildLibraryHealth(
  [
    book({ id: 'x1', title: '缺封面', coverPath: null, author: 'A', series: 'S' }),
    book({ id: 'x2', title: '缺作者', author: null, series: 'S' }),
    book({ id: 'x3', title: '不支持', kind: 'unsupported', format: 'unknown', sizeBytes: 0, coverPath: null }),
    book({ id: 'x4', title: '空文件', sizeBytes: 0, coverPath: null }),
  ],
  new Set(['x4']),
  7,
)
eq('D1 总数', report.summary.total, 4)
eq('D2 缺文件', report.summary.missingFiles, 1)
eq('D3 缺封面', report.summary.missingCover, 2)
eq('D4 缺作者', report.summary.missingAuthor, 2)
eq('D5 缺系列', report.summary.missingSeries, 1)
eq('D6 不支持', report.summary.unsupported, 1)
eq('D7 空文件', report.summary.emptyFiles, 2)
eq('D8 远程未检查', report.summary.remoteSkipped, 7)
eq('D9 缺文件列表只含本地 stat 失败项', report.missingFiles[0]?.id, 'x4')

console.log(`\n结果：${passed} passed, ${failed} failed`)
if (failed > 0) process.exitCode = 1
