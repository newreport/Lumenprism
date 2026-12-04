/**
 * OPDS 解析复核：OPDS 1 Atom / OPDS 2 JSON / 相对链接 / 搜索模板 / 下载格式选择。
 * 纯函数，不发网络请求。
 */

import {
  opdsFileName,
  parseOpdsFeed,
  parseOpenSearchTemplate,
  pickOpdsFormat,
  normalizeCatalogUrl,
  sanitizeCatalogUrl
} from '@reader/core'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

const BASE = 'https://example.com/opds/'

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>urn:test:root</id>
  <title>测试书库</title>
  <updated>2026-12-03T00:00:00Z</updated>
  <link rel="self" href="/opds/" type="application/atom+xml"/>
  <link rel="next" href="page2" type="application/atom+xml"/>
  <link rel="previous" href="/opds/page0" type="application/atom+xml"/>
  <link rel="search" href="/opds/search.xml" type="application/opensearchdescription+xml"/>
  <entry>
    <id>urn:test:series-a</id>
    <title>系列 A</title>
    <updated>2026-12-01T00:00:00Z</updated>
    <link rel="subsection" href="/opds/series/a" type="application/atom+xml;profile=opds-catalog"/>
  </entry>
  <entry>
    <id>urn:test:book-1</id>
    <title>第一本</title>
    <author><name>Alice</name></author>
    <summary>一本测试书</summary>
    <category label="漫画" term="comic"/>
    <link rel="http://opds-spec.org/image" href="covers/1.jpg" type="image/jpeg"/>
    <link rel="http://opds-spec.org/image/thumbnail" href="covers/1-thumb.jpg" type="image/jpeg"/>
    <link rel="http://opds-spec.org/acquisition/open-access" href="files/1.epub" type="application/epub+zip" length="1234"/>
    <link rel="http://opds-spec.org/acquisition" href="files/1.pdf" type="application/pdf"/>
  </entry>
</feed>`

const JSON_FEED = JSON.stringify({
  metadata: { title: 'JSON 书库', identifier: 'urn:json:root', modified: '2026-12-03T00:00:00Z' },
  links: [
    { rel: 'next', href: '?page=2', type: 'application/opds+json' },
    { rel: 'search', href: '/opds/search.json', type: 'application/opensearchdescription+xml' }
  ],
  navigation: [{ href: '/opds/nav', title: '分类', type: 'application/opds+json' }],
  publications: [
    {
      metadata: {
        title: 'JSON 书',
        identifier: 'urn:json:book',
        author: 'Bob',
        description: 'JSON 描述'
      },
      links: [
        { rel: 'http://opds-spec.org/acquisition', href: '/files/b.pdf', type: 'application/pdf' }
      ],
      images: [{ href: '/covers/b.jpg', type: 'image/jpeg' }]
    }
  ]
})

function main(): void {
  const atom = parseOpdsFeed(ATOM, 'application/atom+xml', BASE)
  check('E1 Atom 标题/条目数', atom.title === '测试书库' && atom.entries.length === 2)
  check(
    'E2 Atom 相对链接按 feed 地址解析',
    atom.nextUrl === 'https://example.com/opds/page2' &&
      atom.prevUrl === 'https://example.com/opds/page0' &&
      atom.searchUrl === 'https://example.com/opds/search.xml',
    JSON.stringify({ next: atom.nextUrl, prev: atom.prevUrl, search: atom.searchUrl })
  )
  const nav = atom.entries[0]
  const book = atom.entries[1]
  check('E3 导航条目与书目条目分开', nav?.navigation === true && book?.navigation === false)
  check(
    'E4 书目作者/摘要/分类/封面',
    book?.author === 'Alice' &&
      book.summary === '一本测试书' &&
      book.categories[0] === '漫画' &&
      book.coverUrl === 'https://example.com/opds/covers/1.jpg' &&
      book.thumbnailUrl === 'https://example.com/opds/covers/1-thumb.jpg'
  )
  const picked = book === undefined ? null : pickOpdsFormat(book)
  check(
    'E5 多格式优先 EPUB 且保留大小',
    picked?.extension === 'epub' &&
      picked.format.size === 1234 &&
      picked.format.href === 'https://example.com/opds/files/1.epub',
    JSON.stringify(picked)
  )
  check('E6 文件名清洗非法字符', opdsFileName('A/B:C*?', 'epub') === 'A B C.epub', opdsFileName('A/B:C*?', 'epub'))

  const json = parseOpdsFeed(JSON_FEED, 'application/opds+json', BASE)
  check('E7 JSON 导航/出版物解析', json.entries.length === 2 && json.entries[0]?.navigation === true)
  check(
    'E8 JSON 分页与条目字段',
    json.nextUrl === 'https://example.com/opds/?page=2' &&
      json.entries[1]?.author === 'Bob' &&
      json.entries[1]?.formats[0]?.href === 'https://example.com/files/b.pdf' &&
      json.entries[1]?.coverUrl === 'https://example.com/covers/b.jpg',
    JSON.stringify({ next: json.nextUrl, entries: json.entries })
  )

  const os = `<?xml version="1.0"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <Url type="application/atom+xml" template="https://example.com/opds/search?q={searchTerms}&amp;page={startPage?}"/>
</OpenSearchDescription>`
  const template = parseOpenSearchTemplate(os, BASE)
  check(
    'E9 OpenSearch 模板保留 {searchTerms}',
    template !== null && template.includes('{searchTerms}') && template.startsWith('https://example.com/opds/search'),
    String(template)
  )

  check(
    'E10 URL 清洗拒绝 file: 并去掉 userinfo/fragment',
    sanitizeCatalogUrl('http://user:pass@example.com/a#x') === 'http://example.com/a' &&
      sanitizeCatalogUrl('file:///etc/passwd') === null
  )

  let rejected = false
  try {
    parseOpdsFeed('<html><body>no feed</body></html>', 'text/html', BASE)
  } catch {
    rejected = true
  }
  check('E11 非 OPDS 文档明确报错', rejected)

  const lanraragi = normalizeCatalogUrl('lanraragi', 'http://user:pass@192.168.1.9:3000/?key=abc123#x')
  check(
    'E12 LANraragi 补 /api/opds 并提取 ?key=',
    lanraragi !== null &&
      lanraragi.url === 'http://192.168.1.9:3000/api/opds' &&
      lanraragi.apiKey === 'abc123',
    JSON.stringify(lanraragi)
  )
  const lanraragiExisting = normalizeCatalogUrl('lanraragi', 'https://lan.example/api/opds/')
  check(
    'E13 已带 /api/opds 不重复拼接',
    lanraragiExisting !== null &&
      lanraragiExisting.url === 'https://lan.example/api/opds' &&
      lanraragiExisting.apiKey === null,
    JSON.stringify(lanraragiExisting)
  )
  const suwayomi = normalizeCatalogUrl('suwayomi', 'http://192.168.1.9:4567')
  check(
    'E14 Suwayomi 补 /api/opds/v1.2',
    suwayomi !== null && suwayomi.url === 'http://192.168.1.9:4567/api/opds/v1.2',
    JSON.stringify(suwayomi)
  )
  const generic = normalizeCatalogUrl('opds', 'https://books.example/opds')
  check(
    'E15 通用 OPDS 地址保持原样',
    generic !== null && generic.url === 'https://books.example/opds' && generic.apiKey === null,
    JSON.stringify(generic)
  )

  console.log(process.exitCode === 1 ? '\n═══ 有失败 ═══' : '\n═══ verify:opds 全部通过 ═══')
}

main()
