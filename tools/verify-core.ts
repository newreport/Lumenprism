/**
 * 独立复核脚本：用真实 fixtures 验证 @reader/core 的判定与页序。
 * 不属于产品代码，运行方式：
 *   npx esbuild tools/verify-core.ts --bundle --platform=node --format=esm --outfile=.tmp/verify-core.mjs && node .tmp/verify-core.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { zipSync } from 'fflate'
import {
  buildRemoteUri,
  classifyBook,
  createZipPageSource,
  imageEntries,
  normalizeRemoteAddress,
  parseFolderName,
  parseMobiImageRefs,
  parseRemoteAddress,
  readZipDirectory
} from '@reader/core'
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

  // 目录名解析：状态 / 多作者 / 书名，书名默认兼作合集名
  const sampleName = '[连载][作者甲][作者乙]样例书名 副标题'
  const samplePattern =
    '^\\[(?<status>[^\\]]+)\\](?:\\[(?<author1>[^\\]]+)\\])?(?:\\[(?<author2>[^\\]]+)\\])?\\s*(?<title>.+)$'
  const parsedName = parseFolderName(sampleName, samplePattern)
  if (
    parsedName === null ||
    parsedName.status !== '连载' ||
    parsedName.authors.join('/') !== '作者甲/作者乙' ||
    parsedName.title !== '样例书名 副标题' ||
    parsedName.series !== parsedName.title
  ) {
    throw new Error(`目录名解析不符：${JSON.stringify(parsedName)}`)
  }
  if (parseFolderName(sampleName, '[') !== null) {
    throw new Error('非法正则必须返回 null，不能抛异常')
  }
  console.log(`[name] ${parsedName.status} / ${parsedName.authors.join(' / ')} / ${parsedName.title}`)

  // 远程地址：SMB 只填主机 + 共享名 + 目录，URI 由格式化函数生成
  const smb = normalizeRemoteAddress('smb', {
    host: '192.168.1.10',
    share: 'share',
    path: '/books/漫画 第1卷/'
  })
  if (
    smb.host !== '192.168.1.10' ||
    smb.share !== 'share' ||
    smb.path !== 'books/漫画 第1卷' ||
    buildRemoteUri('smb', smb, false) !==
      'smb://192.168.1.10/share/books/%E6%BC%AB%E7%94%BB%20%E7%AC%AC1%E5%8D%B7'
  ) {
    throw new Error(`SMB 地址格式化不符：${JSON.stringify(smb)}`)
  }
  const smbPasted = parseRemoteAddress('smb', 'smb://192.168.1.10/share/books/%E6%BC%AB%E7%94%BB')
  if (smbPasted.share !== 'share' || smbPasted.path !== 'books/漫画') {
    throw new Error(`SMB 完整地址拆分不符：${JSON.stringify(smbPasted)}`)
  }
  const smbUnc = normalizeRemoteAddress('smb', {
    host: String.raw`\\192.168.1.10\share\books`,
    path: ''
  })
  if (smbUnc.share !== 'share' || smbUnc.path !== 'books') {
    throw new Error(`SMB UNC 粘贴拆分不符：${JSON.stringify(smbUnc)}`)
  }
  // 共享名（目录名）留空 = 整台服务器：地址只到主机，share 必须是 null
  const smbServerRoot = normalizeRemoteAddress('smb', { host: '192.168.1.10', share: '', path: '' })
  if (smbServerRoot.share !== null || smbServerRoot.path !== '') {
    throw new Error(`SMB 共享名留空必须是服务器根：${JSON.stringify(smbServerRoot)}`)
  }
  const smbServerUri = buildRemoteUri('smb', smbServerRoot, false)
  if (smbServerUri !== 'smb://192.168.1.10') {
    throw new Error(`SMB 服务器根地址不符：${smbServerUri}`)
  }
  // 回读同一地址：不能把主机当共享名
  const smbServerRoundTrip = parseRemoteAddress('smb', 'smb://192.168.1.10:4445')
  if (
    smbServerRoundTrip.share !== null ||
    smbServerRoundTrip.host !== '192.168.1.10' ||
    smbServerRoundTrip.port !== 4445 ||
    smbServerRoundTrip.path !== ''
  ) {
    throw new Error(`SMB 服务器根地址回读不符：${JSON.stringify(smbServerRoundTrip)}`)
  }

  // 共享名选填：路径第一段作共享名，URI 只出现一次共享名
  const smbPathOnly = normalizeRemoteAddress('smb', {
    host: '192.168.1.10',
    share: '',
    path: 'sync/benzi'
  })
  if (
    smbPathOnly.share !== 'sync' ||
    smbPathOnly.path !== 'benzi' ||
    buildRemoteUri('smb', smbPathOnly, false) !== 'smb://192.168.1.10/sync/benzi'
  ) {
    throw new Error(`SMB 路径推断共享名不符：${JSON.stringify(smbPathOnly)}`)
  }
  // 共享名又写进路径时要去重，不能拼成 sync/sync/benzi
  const smbNoDuplicate = normalizeRemoteAddress('smb', {
    host: '192.168.1.10',
    share: 'sync',
    path: 'sync/benzi'
  })
  if (
    smbNoDuplicate.path !== 'benzi' ||
    buildRemoteUri('smb', smbNoDuplicate, false) !== 'smb://192.168.1.10/sync/benzi'
  ) {
    throw new Error(`SMB 共享名去重不符：${JSON.stringify(smbNoDuplicate)}`)
  }

  // FTP / WebDAV：同一套字段，不同 scheme 与默认端口
  const ftp = normalizeRemoteAddress('ftp', { host: 'files.local', port: 2121, path: 'books/漫画' })
  if (buildRemoteUri('ftp', ftp, false) !== 'ftp://files.local:2121/books/%E6%BC%AB%E7%94%BB') {
    throw new Error(`FTP 地址格式化不符：${JSON.stringify(ftp)}`)
  }
  const dav = normalizeRemoteAddress('webdav', {
    host: 'dav.local',
    path: 'remote.php/dav/files/用户/漫画'
  })
  const davUri = buildRemoteUri('webdav', dav, true)
  if (davUri !== 'https://dav.local/remote.php/dav/files/%E7%94%A8%E6%88%B7/%E6%BC%AB%E7%94%BB') {
    throw new Error(`WebDAV 地址格式化不符：${davUri}`)
  }
  if (parseRemoteAddress('webdav', davUri).path !== 'remote.php/dav/files/用户/漫画') {
    throw new Error('WebDAV 中文路径必须能解码回原文')
  }
  let rejectedTraversal = false
  try {
    normalizeRemoteAddress('ftp', { host: 'files.local', path: '../etc' })
  } catch {
    rejectedTraversal = true
  }
  if (!rejectedTraversal) throw new Error('远程目录必须拒绝 .. 穿越')
  console.log(`[remote] ${buildRemoteUri('smb', smb, false)} / ${davUri}`)
}

main().catch((err) => {
  console.error('VERIFY FAILED:', err)
  process.exit(1)
})
