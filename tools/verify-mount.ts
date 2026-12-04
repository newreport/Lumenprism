/**
 * 挂载源生命周期验收（REQ：远程挂载能够落库、能扫描、能移除）。
 *
 * ── 这条脚本为什么必须存在 ───────────────────────────────────────────────
 * 现场故障：挂载 SMB（非默认端口）后点「确定」，侧栏出现了源，但
 *   · 扫描失败 → 书架空，提示「点右上角『重新扫描』再试一次」
 *   · 重新扫描 → 还是空（主进程遍历的源列表里没有它）
 *   · 设置页「移除」→「这个挂载源已经不存在了」，永远删不掉
 *   · 重启后源消失，凭据却留在 credentials.json 里
 * 根因：`mountRemote()` 只做了「探测 + 存凭据」，**没有把 source 写进 store**。
 * 所以「挂载成功的判据」不是「能 list 根目录」，而是「store 里有这条记录」。
 * 这条脚本用**真实的 WebDAV 客户端 + 真实 HTTP 服务端**跑完整链路
 * （挂载 → 落库 → 扫描 → 从磁盘重载 → 移除 → 再重载），
 * 而不是只断言几个纯函数 —— 纯函数测试抓不到「调用点漏了」这种漏。
 *
 * ── 为什么用 WebDAV 而不是 SMB ───────────────────────────────────────────
 * 三种远程协议共用同一条 IPC / store / scanner 链路，差异只在 Provider。
 * SMB 需要一台真 NAS 才能跑，WebDAV 可以在本机起一个最小服务端（PROPFIND + GET），
 * 于是这条链路在 CI 里也能复现，不依赖任何外部设备。
 *
 * 跑法：`npm run verify:mount`
 */

import * as fs from 'node:fs'
import * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import * as path from 'node:path'
import { readIpcSource, readStoreSource } from './lib/sourceText'
import type {
  BookItem,
  FileSystemProvider,
  ProviderEntry,
  ScanProgress,
  ScanResult,
  SourceRecord
} from '@reader/core'
import { buildRemoteUri, normalizeRemoteAddress, parseRemoteAddress } from '@reader/core'
import { parseNetViewShares } from '../apps/desktop/src/main/providers/remote/smbShares'
import type { CoverService } from '../apps/desktop/src/main/covers/coverService'
import { Scanner } from '../apps/desktop/src/main/library/scanner'
import { ReaderService, shouldLoadRemoteIntoMemory } from '../apps/desktop/src/main/library/readerService'
import { detachMount, registerMount } from '../apps/desktop/src/main/library/sourceRegistry'
import { createRemoteProvider } from '../apps/desktop/src/main/providers/remoteFactory'
import { unwrapSpnego } from '../apps/desktop/src/main/providers/remote/smbNtlm'
import {
  smbEntriesFromRead,
  type SmbDirInfo
} from '../apps/desktop/src/main/providers/remote/smbProvider'
import { LibraryStore, bookIdFor, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import {
  canUseWindowsIdentity,
  portInHost
} from '../apps/desktop/src/renderer/src/lib/remoteForm'

const REPO = process.cwd()
const TEMP = path.join(REPO, '.tmp', `verify-mount-${process.pid}`)

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

/** 极简 CoverService 替身：本脚本只扫 zip/txt，封面是懒抽的，不会走到 ensure。 */
function coverStub(): CoverService {
  return {
    has: async (): Promise<boolean> => false,
    pathOf: async (): Promise<string | null> => null,
    ensure: async (): Promise<boolean> => false,
    remove: async (): Promise<void> => undefined,
    stats: async (): Promise<{ count: number; bytes: number }> => ({ count: 0, bytes: 0 })
  } as unknown as CoverService
}

// ── 最小 WebDAV 服务端（够 Provider 用：PROPFIND 0/1 + GET） ──────────────

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

interface DavEntry {
  segments: string[]
  isDir: boolean
  size: number
  mtime: Date
}

function davXml(entries: DavEntry[]): string {
  const items = entries
    .map((entry) => {
      const href = `/dav/${entry.segments.map(encodeURIComponent).join('/')}${entry.isDir ? '/' : ''}`
      return [
        '<D:response>',
        `<D:href>${xmlEscape(href)}</D:href>`,
        '<D:propstat><D:prop>',
        `<D:getlastmodified>${entry.mtime.toUTCString()}</D:getlastmodified>`,
        `<D:getcontentlength>${entry.size}</D:getcontentlength>`,
        `<D:resourcetype>${entry.isDir ? '<D:collection/>' : ''}</D:resourcetype>`,
        '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>',
        '</D:response>'
      ].join('')
    })
    .join('')
  return `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${items}</D:multistatus>`
}

function startDavServer(root: string): Promise<{ url: string; close(): Promise<void> }> {
  const resolveFsPath = (rawUrl: string): { fsPath: string; segments: string[] } | null => {
    const pathname = rawUrl.startsWith('/dav') ? rawUrl.slice('/dav'.length) : null
    if (pathname === null) return null
    const segments: string[] = []
    for (const part of pathname.split('/')) {
      if (part.length === 0) continue
      const decoded = decodeURIComponent(part)
      if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) return null
      segments.push(decoded)
    }
    return { fsPath: path.join(root, ...segments), segments }
  }

  const server = http.createServer((request, response) => {
    const method = (request.method ?? 'GET').toUpperCase()
    const resolved = resolveFsPath(request.url ?? '/')
    if (resolved === null) {
      response.statusCode = 404
      response.end()
      return
    }
    let stats: fs.Stats
    try {
      stats = fs.statSync(resolved.fsPath)
    } catch {
      response.statusCode = 404
      response.end()
      return
    }
    const self: DavEntry = {
      segments: resolved.segments,
      isDir: stats.isDirectory(),
      size: stats.isDirectory() ? 0 : stats.size,
      mtime: stats.mtime
    }

    if (method === 'PROPFIND') {
      const depth = String(request.headers['depth'] ?? '1')
      const entries: DavEntry[] = [self]
      if (self.isDir && depth !== '0') {
        for (const name of fs.readdirSync(resolved.fsPath)) {
          const childStats = fs.statSync(path.join(resolved.fsPath, name))
          entries.push({
            segments: [...resolved.segments, name],
            isDir: childStats.isDirectory(),
            size: childStats.isDirectory() ? 0 : childStats.size,
            mtime: childStats.mtime
          })
        }
      }
      response.statusCode = 207
      response.setHeader('Content-Type', 'application/xml; charset=utf-8')
      response.end(davXml(entries))
      return
    }

    if (method === 'HEAD') {
      response.statusCode = 200
      if (!self.isDir) response.setHeader('Content-Length', String(stats.size))
      response.end()
      return
    }

    if (method === 'GET') {
      if (self.isDir) {
        response.statusCode = 405
        response.end()
        return
      }
      response.statusCode = 200
      response.setHeader('Content-Type', 'application/octet-stream')
      response.setHeader('Content-Length', String(stats.size))
      response.end(fs.readFileSync(resolved.fsPath))
      return
    }

    response.statusCode = 405
    response.end()
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      resolve({
        url: `http://127.0.0.1:${address.port}/dav`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done())
          })
      })
    })
  })
}

function makeDavRoot(): { root: string; files: number } {
  const root = path.join(TEMP, 'dav')
  fs.mkdirSync(root, { recursive: true })
  const cbzSource = path.join(REPO, 'fixtures', '漫画', '测试漫画 第01话.zip')
  const txtSource = path.join(REPO, 'fixtures', '小说', '测试小说 UTF8.txt')
  if (!fs.existsSync(cbzSource) || !fs.existsSync(txtSource)) {
    throw new Error(`缺少 fixture：${cbzSource} / ${txtSource}`)
  }
  fs.copyFileSync(cbzSource, path.join(root, 'vol01.cbz'))
  fs.copyFileSync(txtSource, path.join(root, 'novel.txt'))
  return { root, files: 2 }
}

// ── 慢 Provider：用来把「移除发生在扫描途中」做成确定性场景 ─────────────────
function makeSlowProvider(sourceId: string): FileSystemProvider {
  const body = new TextEncoder().encode('测试小说正文'.repeat(400))
  const names = Array.from({ length: 12 }, (_, index) => `book-${String(index).padStart(2, '0')}.txt`)
  const entries = (): ProviderEntry[] =>
    names.map((name) => ({
      uri: `lp://smb/${encodeURIComponent(name)}`,
      relPath: name,
      name,
      size: body.length,
      mtime: 1_700_000_000_000,
      isDir: false
    }))
  const delay = (): Promise<void> => new Promise((done) => setTimeout(done, 25))
  return {
    id: sourceId,
    kind: 'smb',
    writable: false,
    rootUri: 'lp://smb/',
    uriFor: (relPath: string) => `lp://smb/${encodeURIComponent(relPath)}`,
    relPathOf: (uri: string) => decodeURIComponent(uri.replace('lp://smb/', '')),
    list: async (): Promise<ProviderEntry[]> => {
      await delay()
      return entries()
    },
    stat: async (): Promise<ProviderEntry | null> => null,
    readRange: async (_uri, offset, length) => body.subarray(offset, offset + length),
    readAll: async () => body
  }
}

/**
 * 节奏可控的 Provider：每本书都要真的读一次，且每次读有固定延迟。
 *
 * 这样「扫描进行中」是一个可等待的状态，而不是靠 sleep 猜：
 * 40 本 × 每次读 30ms，暂停发生在第 120ms 的进度事件上，一定还有书没被识别。
 */
function makePacedProvider(sourceId: string, count: number): FileSystemProvider {
  const body = new TextEncoder().encode('远程小说正文'.repeat(600))
  const names = Array.from(
    { length: count },
    (_, index) => `novel-${String(index).padStart(3, '0')}.txt`
  )
  const entries = (): ProviderEntry[] =>
    names.map((name) => ({
      uri: `lp://smb/${encodeURIComponent(name)}`,
      relPath: name,
      name,
      size: body.length,
      mtime: 1_700_000_000_000,
      isDir: false
    }))
  const delay = (): Promise<void> => new Promise((done) => setTimeout(done, 30))
  return {
    id: sourceId,
    kind: 'smb',
    writable: false,
    rootUri: 'lp://smb/',
    uriFor: (relPath: string) => `lp://smb/${encodeURIComponent(relPath)}`,
    relPathOf: (uri: string) => decodeURIComponent(uri.replace('lp://smb/', '')),
    list: async (): Promise<ProviderEntry[]> => entries(),
    stat: async (): Promise<ProviderEntry | null> => null,
    readRange: async (_uri, offset, length) => {
      await delay()
      return body.subarray(offset, offset + length)
    },
    readAll: async () => body
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

function sliceBetween(text: string, start: string, end: string): string {  const from = text.indexOf(start)
  if (from < 0) return ''
  const to = text.indexOf(end, from + start.length)
  return to < 0 ? text.slice(from) : text.slice(from, to)
}

async function main(): Promise<void> {
  fs.mkdirSync(TEMP, { recursive: true })
  const dav = makeDavRoot()
  const server = await startDavServer(dav.root)

  try {
    const address = normalizeRemoteAddress('webdav', {
      host: '127.0.0.1',
      port: Number(new URL(server.url).port),
      path: 'dav'
    })
    const uri = buildRemoteUri('webdav', address, false)
    check('规范化地址指向上文本地服务端', uri === server.url, uri)

    const provider = createRemoteProvider('webdav', uri, {})
    const listed = await provider.list(provider.rootUri)
    check('WebDAV 服务端可列出根目录', listed.length === dav.files, `${listed.length} 项`)
    check(
      '目录项能正确解析成文件',
      listed.every((entry) => !entry.isDir) && listed.some((entry) => entry.name === 'vol01.cbz'),
      listed.map((entry) => `${entry.name}(${entry.size}B)`).join(', ')
    )

    const dataDir = path.join(TEMP, 'data')
    const coversDir = path.join(TEMP, 'covers')
    fs.mkdirSync(coversDir, { recursive: true })
    const store = new LibraryStore(dataDir, coversDir)

    const sourceId = sourceIdFor('webdav', uri)
    const source: SourceRecord = {
      id: sourceId,
      kind: 'webdav',
      label: '本地 DAV 冒烟',
      uri,
      createdAt: Date.now()
    }

    const forgotten: string[] = []
    const dropped: string[] = []
    const deps = {
      store,
      forgetProvider: (id: string): void => {
        forgotten.push(id)
      },
      dropCredential: (id: string): void => {
        dropped.push(id)
      }
    }

    // ① 落库：这就是现场故障漏掉的一步
    registerMount(deps, source)
    check('挂载后 store 里有源记录（不再只是渲染层记住）', store.getSource(sourceId) !== null, sourceId)
    check('挂载后源列表包含它（重新扫描会遍历到）', store.listSources().some((item) => item.id === sourceId))
    check('重挂同一源会丢掉旧 Provider 缓存（换凭据后立即生效）', forgotten.includes(sourceId))

    // ② 扫描：用真实 Provider 跑一次
    const scanner = new Scanner({
      store,
      getProvider: (): FileSystemProvider => provider,
      coverService: coverStub(),
      emit: (_progress: ScanProgress): void => undefined
    })
    const result: ScanResult = await scanner.scan(sourceId)
    check('扫描能跑到源（不会报「这个挂载源已经不存在了」）', result.scanned > 0, `${result.scanned} 本`)
    check('漫画被识别', result.comic >= 1, `comic=${result.comic}`)
    check('小说被识别', result.novel >= 1, `novel=${result.novel}`)
    check(
      '书库里有这个源的书',
      store.listBooksOfSource(sourceId).length === dav.files,
      `${store.listBooksOfSource(sourceId).length} 本`
    )

    // ③ 落盘：重启（新 store 读同一目录）后源还在
    store.flush()
    const reloaded = new LibraryStore(dataDir, coversDir)
    check('重启后源仍在（library.json 已持久化）', reloaded.getSource(sourceId) !== null)
    check('重启后书目仍在', reloaded.listBooksOfSource(sourceId).length === dav.files)

    // ④ 移除：源、书、Provider、凭据一起清
    const detached = detachMount(deps, sourceId)
    check('移除后 store 里没有这个源', store.getSource(sourceId) === null)
    check('移除后这个源的书全部消失', store.listBooksOfSource(sourceId).length === 0)
    check('移除后丢掉 Provider 缓存', forgotten.filter((id) => id === sourceId).length >= 2)
    check('移除后清掉落盘凭据（不再留孤儿）', dropped.includes(sourceId))
    check('移除返回被摘掉的书目（用于清封面缓存）', detached.removed.length === dav.files)
    store.flush()
    const afterRemove = new LibraryStore(dataDir, coversDir)
    check('移除已落盘（重启后源不会复活）', afterRemove.getSource(sourceId) === null)

    // ⑤ 幂等：幻影源（store 里没有）也必须能「移除」成功
    let phantomExisted: boolean | null = null
    let phantomError = ''
    try {
      phantomExisted = detachMount(deps, 'phantom-source-id').existed
    } catch (error) {
      phantomError = error instanceof Error ? error.message : String(error)
    }
    check('移除不存在的源不抛错（幻影源也能清干净）', phantomError === '', phantomError)
    check('移除不存在的源会如实报告 existed=false', phantomExisted === false, String(phantomExisted))
    check(
      '幻影源也会清凭据与 Provider',
      dropped.includes('phantom-source-id') && forgotten.includes('phantom-source-id')
    )

    // ⑥ 扫描途中被移除：结果不许写回书库
    {
      const raceDir = path.join(TEMP, 'race-data')
      const raceStore = new LibraryStore(raceDir, coversDir)
      const raceId = 'race-source'
      const raceSource: SourceRecord = {
        id: raceId,
        kind: 'smb',
        label: 'race',
        uri: 'smb://192.168.1.10/share/race',
        createdAt: Date.now()
      }
      const raceDeps = { store: raceStore, forgetProvider: (): void => undefined, dropCredential: (): void => undefined }
      registerMount(raceDeps, raceSource)
      const raceProvider = makeSlowProvider(raceId)
      const raceScanner = new Scanner({
        store: raceStore,
        getProvider: (): FileSystemProvider => raceProvider,
        coverService: coverStub(),
        emit: (_progress: ScanProgress): void => undefined
      })
      const scanning = raceScanner.scan(raceId)
      // 第一次 list 有 25ms 延迟：此时移除，扫描仍会跑完，但不得落库
      detachMount(raceDeps, raceId)
      const raceResult = await scanning
      check('扫描途中移除后不补回书目', raceStore.listBooksOfSource(raceId).length === 0)
      check(
        '扫描途中移除会给出明确 warning',
        raceResult.warnings.some((warning) => warning.includes('未写入')),
        raceResult.warnings.join(' | ')
      )
      raceStore.flush()
    }

    // ⑦ SMB 目录枚举纯函数：一次 readdir 就能拿到名字/目录/大小/mtime
    {
      /*
       * 旧实现对每个条目 stat + getSize 两次往返，数百项目录就是上千次请求，
       * 100GB 共享在「测试连接」那一步就卡住。这个纯函数是那次性能事故的护栏。
       */
      const fake: SmbDirInfo[] = [
        {
          name: 'b-02.txt',
          size: 22,
          mtime: new Date('2026-01-02T03:04:05Z'),
          isDirectory: (): boolean => false
        },
        {
          name: 'A-dir',
          size: 0,
          mtime: new Date('2026-01-01T00:00:00Z'),
          isDirectory: (): boolean => true
        },
        { name: 'a-01.txt', size: 11, mtime: new Date('2026-01-03T00:00:00Z'), isDirectory: (): boolean => false },
        { name: '.hidden', size: 1, isDirectory: (): boolean => false },
        { name: '$RECYCLE.BIN', size: 1, isDirectory: (): boolean => true },
        { name: '..', size: 0, isDirectory: (): boolean => true },
        { name: 'no-size.bin', isDirectory: (): boolean => false }
      ]
      const entries = smbEntriesFromRead('', fake)
      check('目录排在文件前面', entries[0]?.name === 'A-dir' && entries[0]?.isDir === true)
      check(
        '文件名自然排序（a-01 在 b-02 之前）',
        entries.slice(1).map((entry) => entry.name).join(',') === 'a-01.txt,b-02.txt,no-size.bin',
        entries.map((entry) => entry.name).join(',')
      )
      check(
        '大小直接取 EndofFile，不再逐条 getSize',
        entries.find((entry) => entry.name === 'b-02.txt')?.size === 22 &&
          entries.find((entry) => entry.name === 'a-01.txt')?.size === 11
      )
      check(
        '缺失大小时退回 0（分类器会去看文件头）',
        entries.find((entry) => entry.name === 'no-size.bin')?.size === 0
      )
      check(
        'mtime 转成毫秒时间戳',
        entries.find((entry) => entry.name === 'b-02.txt')?.mtime ===
          new Date('2026-01-02T03:04:05Z').getTime()
      )
      check(
        '隐藏项与系统目录不进入书架',
        !entries.some((entry) => entry.name === '.hidden' || entry.name === '$RECYCLE.BIN')
      )
      const nested = smbEntriesFromRead('sub/dir', [
        { name: 'c.txt', size: 5, isDirectory: (): boolean => false }
      ])
      check(
        '子目录下的 relPath / uri 正确拼接',
        nested[0]?.relPath === 'sub/dir/c.txt' && nested[0]?.uri.startsWith('lp://smb/'),
        nested[0]?.relPath
      )
    }

    // ⑧ 暂停：已识别的书先落库，暂停期间不再继续扫，恢复后接着扫完
    {
      const pauseDir = path.join(TEMP, 'pause-data')
      const pauseStore = new LibraryStore(pauseDir, coversDir)
      const pauseId = 'pause-source'
      registerMount(
        { store: pauseStore, forgetProvider: (): void => undefined, dropCredential: (): void => undefined },
        {
          id: pauseId,
          kind: 'smb',
          label: 'pause',
          uri: 'smb://192.168.1.10/share/pause',
          createdAt: Date.now()
        }
      )
      const paced = makePacedProvider(pauseId, 40)
      let notifyPaused: (() => void) | null = null
      const probingStarted = new Promise<void>((resolve) => {
        notifyPaused = resolve
      })
      const pauseScanner = new Scanner({
        store: pauseStore,
        getProvider: (): FileSystemProvider => paced,
        coverService: coverStub(),
        emit: (progress: ScanProgress): void => {
          if (progress.phase === 'probing' && progress.scanned >= 2) notifyPaused?.()
        }
      })
      const pauseRun = pauseScanner.scan(pauseId)
      await probingStarted
      check('扫描进行中 pause 返回 true', pauseScanner.pause(pauseId))
      check('暂停后 isPaused 为 true', pauseScanner.isPaused(pauseId))
      await sleep(500)
      const midCount = pauseStore.listBooksOfSource(pauseId).length
      await sleep(400)
      const stillCount = pauseStore.listBooksOfSource(pauseId).length
      check(
        '暂停时已识别书目已落库（不用等 100GB 扫完就能看）',
        midCount > 0 && midCount < 40,
        `${midCount} 本`
      )
      check('暂停后不再继续落库（闸门挡住了后续书）', stillCount === midCount, `${midCount} → ${stillCount}`)
      check('暂停中重复 pause 是幂等的（不会抛错）', pauseScanner.pause(pauseId))
      pauseScanner.resume(pauseId)
      const pausedResult = await pauseRun
      check('恢复后 isPaused 为 false', !pauseScanner.isPaused(pauseId))
      check('恢复后接着扫完全部书（不重新遍历）', pauseStore.listBooksOfSource(pauseId).length === 40,
        `${pauseStore.listBooksOfSource(pauseId).length} 本`)
      check('恢复后扫描结果覆盖全部候选', pausedResult.scanned === 40, `${pausedResult.scanned}`)
      pauseStore.flush()
    }

    // ⑨ 放弃：暂停中的扫描被移除源时必须立刻结束（否则永远卡在闸门上）
    {
      const abandonDir = path.join(TEMP, 'abandon-data')
      const abandonStore = new LibraryStore(abandonDir, coversDir)
      const abandonId = 'abandon-source'
      registerMount(
        { store: abandonStore, forgetProvider: (): void => undefined, dropCredential: (): void => undefined },
        {
          id: abandonId,
          kind: 'smb',
          label: 'abandon',
          uri: 'smb://192.168.1.10/share/abandon',
          createdAt: Date.now()
        }
      )
      const paced = makePacedProvider(abandonId, 40)
      let notifyStarted: (() => void) | null = null
      const started = new Promise<void>((resolve) => {
        notifyStarted = resolve
      })
      const abandonScanner = new Scanner({
        store: abandonStore,
        getProvider: (): FileSystemProvider => paced,
        coverService: coverStub(),
        emit: (progress: ScanProgress): void => {
          if (progress.phase === 'probing') notifyStarted?.()
        }
      })
      const abandonRun = abandonScanner.scan(abandonId)
      await started
      abandonScanner.pause(abandonId)
      await sleep(150)
      // 对应 IPC sourcesRemove：先 abandon 再摘库
      abandonScanner.abandon(abandonId)
      const abandoned = await Promise.race([
        abandonRun,
        sleep(2000).then(() => null)
      ])
      check('abandon 会让暂停中的扫描立刻收工（不会卡死）', abandoned !== null)
      check(
        '被放弃的扫描不报「扫描完成」',
        abandoned !== null && abandoned.warnings.some((warning) => warning.includes('已取消')),
        abandoned?.warnings.join(' | ') ?? '超时'
      )
      abandonScanner.pause(abandonId)
      check('扫描结束后 pause 返回 false（不会误判成还在扫）', abandonScanner.pause(abandonId) === false)
      detachMount(
        { store: abandonStore, forgetProvider: (): void => undefined, dropCredential: (): void => undefined },
        abandonId
      )
      check('摘库后暂停期间落下的书目也被清干净', abandonStore.listBooksOfSource(abandonId).length === 0)
      abandonStore.flush()
    }

    // ⑩ 远程容器打开：整包读一次内存，之后翻页不得再打 SMB 范围读
    {
      const readerDir = path.join(TEMP, 'reader-data')
      const readerStore = new LibraryStore(readerDir, coversDir)
      const readerId = 'reader-remote'
      registerMount(
        { store: readerStore, forgetProvider: (): void => undefined, dropCredential: (): void => undefined },
        {
          id: readerId,
          kind: 'smb',
          label: 'reader',
          uri: 'smb://192.168.1.10/share/reader',
          createdAt: Date.now()
        }
      )
      const zipBytes = fs.readFileSync(path.join(REPO, 'fixtures', '漫画', '测试漫画 第01话.zip'))
      const zipEntry: ProviderEntry = {
        uri: 'lp://smb/vol01.cbz',
        relPath: 'vol01.cbz',
        name: 'vol01.cbz',
        size: zipBytes.length,
        mtime: 1_700_000_000_000,
        isDir: false
      }
      let readAllCount = 0
      let rangeCount = 0
      const provider: FileSystemProvider = {
        id: readerId,
        kind: 'smb',
        writable: false,
        rootUri: 'lp://smb/',
        uriFor: (relPath: string) => `lp://smb/${encodeURIComponent(relPath)}`,
        relPathOf: (uri: string) => decodeURIComponent(uri.replace('lp://smb/', '')),
        list: async (): Promise<ProviderEntry[]> => [zipEntry],
        stat: async (): Promise<ProviderEntry | null> => zipEntry,
        readRange: async (_uri, offset, length): Promise<Uint8Array> => {
          rangeCount += 1
          return new Uint8Array(zipBytes.subarray(offset, offset + length))
        },
        readAll: async (): Promise<Uint8Array> => {
          readAllCount += 1
          return new Uint8Array(zipBytes)
        }
      }
      const readerScanner = new Scanner({
        store: readerStore,
        getProvider: (): FileSystemProvider => provider,
        coverService: coverStub(),
        emit: (): void => undefined
      })
      const scanned = await readerScanner.scan(readerId)
      check('远程 ZIP 能被扫描识别（分类器读过中央目录）', scanned.comic === 1, JSON.stringify(scanned))
      const book = readerStore.listBooksOfSource(readerId)[0]
      check('扫描后书库里有一本漫画', book !== undefined && book.kind === 'comic')
      if (book !== undefined) {
        const rangesBeforeOpen = rangeCount
        const reader = new ReaderService(readerStore, (): FileSystemProvider => provider)
        const opened = await reader.open(book.id)
        check('远程书打开成功（不再报无法解析）', opened.pageCount > 0, `${opened.pageCount} 页`)
        const page = await reader.getPage(book.id, 0)
        check('打开后能直接取第 1 页', page.data.length > 0, `${page.data.length} B`)
        check(
          '打开时整包读进内存（readAll 至少一次）',
          readAllCount >= 1,
          `${readAllCount} 次`
        )
        check(
          '翻页不再走 SMB 范围读（后续与本地逻辑一致）',
          rangeCount === rangesBeforeOpen,
          `${rangesBeforeOpen} → ${rangeCount}`
        )
        await reader.closeAll()
      }
      readerStore.flush()
    }

    // ⑦ 静态接线：action 必须真的被 IPC 调用（纯函数测试抓不到「漏了调用」）
    // 读取路径走 tools/lib/sourceText.ts（ipc.ts 已按域拆目录）；断言本身未改动。
    const ipcText = readIpcSource(REPO)
    const mountBlock = sliceBetween(ipcText, 'handle(IPC.sourcesMountRemote', 'handle(IPC.libraryList')
    check('IPC 挂载处理器调用了 registerMount（落库唯一入口）', mountBlock.includes('registerMount('))
    check(
      'IPC 挂载处理器返回的是落库后的记录',
      mountBlock.includes('registered.id') && mountBlock.includes('return registered'),
      mountBlock.slice(0, 200)
    )
    const removeBlock = sliceBetween(ipcText, 'handle(IPC.sourcesRemove', 'handle(IPC.sourcesUpdateRemote')
    check('IPC 移除处理器调用了 detachMount', removeBlock.includes('detachMount('))
    check(
      'IPC 移除处理器不再对缺失源抛出「已经不存在了」',
      !removeBlock.includes("throw new Error('这个挂载源已经不存在了')")
    )
    const pauseBlock = sliceBetween(ipcText, 'handle(IPC.libraryPauseScan', 'handle(IPC.libraryRescanAll')
    const updateBlock = sliceBetween(ipcText, 'handle(IPC.sourcesUpdateRemote', 'handle(IPC.sourcesMountRemote')
    check('IPC 支持修改挂载源地址', updateBlock.includes('editRemoteMount(') && updateBlock.includes('store.updateSource('))
    check('修改挂载源先放弃旧扫描（不会一边读旧路径一边换地址）', updateBlock.includes('scanner.abandon(sourceId)'))
    check('改地址后自动重扫新目录', /void scanner\.scan\(updated\.id\)/.test(updateBlock))
    check('IPC 暴露了暂停扫描（连接成功后可以停）', pauseBlock.includes('scanner.pause('))
    check('IPC 暴露了继续扫描', pauseBlock.includes('scanner.resume('))
    check('移除前先 abandon 扫描（暂停中也能断）', ipcText.includes('scanner.abandon(sourceId)'))
    check(
      '挂载 IPC 不等待扫描跑完（否则 100GB 共享会卡住弹窗）',
      /void scanner\.scan\(/.test(ipcText) && !/await scanner\.scan\(registered\.id\)/.test(ipcText)
    )
    check(
      '远程封面随扫描预热（边扫边缓存，按 bookId 区分源）',
      ipcText.includes('startRemoteCoverWarmup(registered.id)')
    )

    const preloadText = fs.readFileSync(path.join(REPO, 'apps/desktop/src/preload/index.ts'), 'utf8')
    check('preload 暴露 pauseScan / resumeScan', preloadText.includes('pauseScan') && preloadText.includes('resumeScan'))
    const storeText = readStoreSource(REPO)
    check(
      '书架 store 维护按源进度与暂停状态',
      storeText.includes('scanBySource') && storeText.includes('pausedSources')
    )
    const smbText = fs.readFileSync(
      path.join(REPO, 'apps/desktop/src/main/providers/remote/smbProvider.ts'),
      'utf8'
    )
    check(
      'SMB 目录枚举用 readdir(stats) 一次拿全（不是逐条 stat）',
      smbText.includes('stats: true') &&
        (smbText.match(/SmbReaddirStats/g) ?? []).length >= 2
    )
    check(
      'SMB 范围读走 createReadStream + range（不再整文件 readFile）',
      smbText.includes('createReadStream') &&
        smbText.includes('range: { start') &&
        !/readRange[\s\S]{0,900}readFile\(/.test(smbText)
    )
    check(
      'SMB 范围读按 length 截断（服务端忽略 range 也不会把整包读进内存）',
      smbText.includes('total >= limit') && smbText.includes('limit === null')
    )
    check(
      'SMB 瞬时断线（ECONNRESET）会重建连接重试',
      smbText.includes('retryTransient') && smbText.includes('ECONNRESET')
    )
    check(
      'SMB 整包读走流式收集（不再用 readFile 并发发包打爆端口转发）',
      smbText.includes('readViaStream(smbPathOf(relPath), relPath, null)') &&
        !smbText.includes('.readFile(target')
    )
    const ntlmText = fs.readFileSync(
      path.join(REPO, 'apps/desktop/src/main/providers/remote/smbNtlm.ts'),
      'utf8'
    )
    check(
      'SMB 认证用 NTLMv2 + SPNEGO 解包（绕开 OpenSSL 3 删除的 DES/MD4）',
      ntlmText.includes('buildNtlmV2Type3') &&
        ntlmText.includes('unwrapSpnego') &&
        smbText.includes('installNtlmV2()')
    )
    const spnegoSample = Buffer.concat([
      Buffer.from('a181d63081d3a0030a0101a10c060a2b06010401823702020aa281bd0481ba', 'hex'),
      Buffer.from('NTLMSSP\0', 'latin1'),
      Buffer.alloc(40)
    ])
    check(
      'SPNEGO 外壳能剥到 NTLMSSP（Samba 的 SessionSetup 响应）',
      unwrapSpnego(spnegoSample).subarray(0, 8).toString('latin1') === 'NTLMSSP\0'
    )
    const readerText = fs.readFileSync(
      path.join(REPO, 'apps/desktop/src/main/library/readerService.ts'),
      'utf8'
    )
    check(
      '远程容器打开有内存上限，超限退回范围读（避免 2GB 合集 OOM）',
      readerText.includes('MAX_MEMORY_OPEN_BYTES') && readerText.includes('provider.stat(uri)')
    )
    check('34MB 的远程 ZIP 会整包进内存', shouldLoadRemoteIntoMemory(34 * 1024 * 1024))
    check('2.6GB 的远程 ZIP 不会硬塞内存', !shouldLoadRemoteIntoMemory(2.6 * 1024 * 1024 * 1024))
    check('阈值外的大文件仍可读（只改读取策略，不改可读性）', shouldLoadRemoteIntoMemory(600 * 1024 * 1024) === false)
    const ipcBatchBlock = sliceBetween(ipcText, 'handle(IPC.librarySetKinds', 'handle(IPC.libraryClearKind')
    check('IPC 提供批量改判（一次写多本）', ipcBatchBlock.includes('store.setKind(id, kind)'))
    check('preload 暴露 setKinds', preloadText.includes('setKinds('))

    const indexText = fs.readFileSync(path.join(REPO, 'apps/desktop/src/main/index.ts'), 'utf8')
    const ipcWiring = sliceBetween(indexText, 'registerIpcHandlers({', 'registerCoverProtocol')
    check(
      '主进程把 forgetProvider / dropCredential 注入 IPC 上下文',
      ipcWiring.includes('forgetProvider') && ipcWiring.includes('dropCredential')
    )
    check(
      'Provider 缓存有明确的失效入口',
      indexText.includes('const forgetProvider =') && indexText.includes('providers.delete(sourceId)')
    )
    check(
      '凭据有明确的删除入口',
      indexText.includes('const dropCredential =') &&
        indexText.includes('credentialStore.remove(sourceId)')
    )

    const booksAfterAll: BookItem[] = store.listBooks()
    check('本脚本自身的书库最终为空（没有幽灵条目）', booksAfterAll.length === 0)

    // ⑧ 表单口径：地址里粘的端口不能再「冒充」Windows 原生身份
    check('地址里粘的端口能被识别', portInHost('192.168.1.10:4445/share') === '4445', portInHost('192.168.1.10:4445/share'))
    check('不带端口的地址返回空串', portInHost('192.168.1.10') === '')
    check('IPv6 地址不会被误判出端口', portInHost('[fe80::1]') === '', portInHost('[fe80::1]'))
    check('IPv6 带端口能识别', portInHost('[::1]:445') === '445', portInHost('[::1]:445'))
    check(
      '默认 SMB 仍可用当前 Windows 身份',
      canUseWindowsIdentity('smb', true, '', '192.168.1.10')
    )
    check(
      '地址里粘的自定义端口不再冒充 Windows 身份（会要求填账号）',
      canUseWindowsIdentity('smb', true, '', '192.168.1.10:4445/share') === false
    )
    check(
      '端口框写 445 仍可用 Windows 身份',
      canUseWindowsIdentity('smb', true, '445', '192.168.1.10')
    )
    check(
      '端口框写自定义端口不允许 Windows 身份',
      canUseWindowsIdentity('smb', true, '4455', '192.168.1.10') === false
    )
    check('非 SMB 协议一律不用 Windows 身份', canUseWindowsIdentity('ftp', true, '', '192.168.1.10') === false)

    // ⑨ 目录名（共享名）留空 = 整台服务器
    const smbServerRoot = normalizeRemoteAddress('smb', { host: '192.168.1.10', share: '', path: '' })
    check('共享名留空时 share 是 null', smbServerRoot.share === null, JSON.stringify(smbServerRoot))
    check(
      '共享名留空时地址只到主机（不能把主机当共享名拼成 /192.168.1.10）',
      buildRemoteUri('smb', smbServerRoot, false) === 'smb://192.168.1.10',
      buildRemoteUri('smb', smbServerRoot, false)
    )
    check(
      '服务器根地址能原样读回（仍是服务器根）',
      parseRemoteAddress('smb', 'smb://192.168.1.10').share === null
    )
    check(
      '只填共享名、路径留空仍然合法',
      buildRemoteUri('smb', normalizeRemoteAddress('smb', { host: '192.168.1.10', share: 'share', path: '' }), false) ===
        'smb://192.168.1.10/share'
    )

    // 共享枚举：跨语言解析（net view 的真实输出样本，共享名替成占位值）
    const zhNetView = [
      '在 192.168.1.10 的共享资源',
      '',
      '共享名        类型        使用为  注释',
      '-------------------------------------------------------------------------------',
      'share         磁盘',
      '漫画库        磁盘',
      'C$            磁盘',
      '命令成功完成。',
      ''
    ].join('\r\n')
    check(
      '中文 net view 输出能解析共享名',
      JSON.stringify(parseNetViewShares(zhNetView)) === JSON.stringify(['share', '漫画库']),
      JSON.stringify(parseNetViewShares(zhNetView))
    )
    const enNetView = [
      'Share resources at \\\\192.168.1.10',
      '',
      'Share name   Type  Used as  Comment',
      '-------------------------------------------------------------------------------',
      'media        Disk',
      'My Library   Disk',
      'ADMIN$       Disk',
      'The command completed successfully.',
      ''
    ].join('\n')
    check(
      '英文 net view 输出能解析共享名（含空格的名字不被截断）',
      JSON.stringify(parseNetViewShares(enNetView)) === JSON.stringify(['media', 'My Library']),
      JSON.stringify(parseNetViewShares(enNetView))
    )
    check(
      '共享名里的 $ 管理共享不列出来',
      parseNetViewShares(zhNetView).every((name) => !name.endsWith('$'))
    )
    check(
      '没有分隔线的失败输出解析出空列表（由上层报错，不静默成功）',
      parseNetViewShares('System error 5 has occurred.\r\n\r\nAccess is denied.\r\n').length === 0
    )
    check(
      '页脚 / 错误行不会被当成共享名',
      parseNetViewShares('----------------------------------------\r\nSystem error 5 has occurred.\r\n').length === 0,
      JSON.stringify(parseNetViewShares('----------------------------------------\r\nSystem error 5 has occurred.\r\n'))
    )

    // ⑩ 封面隔离：两个挂载源里同名的书必须是不同的 bookId
    check(
      '不同挂载源的同一路径是不同书（封面缓存不会串源）',
      bookIdFor('source-a', 'vol01.cbz') !== bookIdFor('source-b', 'vol01.cbz')
    )
    check(
      '同一源同一路径的书 id 稳定（重启后封面仍能找到）',
      bookIdFor('source-a', 'vol01.cbz') === bookIdFor('source-a', 'vol01.cbz')
    )

  } finally {
    await server.close()
  }
}

main()
  .then(() => {
    console.log(`TEMP ${TEMP}`)
    if (failures > 0) {
      console.log(`\n${failures} 项未通过`)
      process.exit(1)
    }
    console.log('\n全部通过')
  })
  .catch((error: unknown) => {
    console.error(error)
    console.log(`\n运行异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
    process.exit(1)
  })
