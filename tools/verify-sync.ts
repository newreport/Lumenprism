/**
 * 跨设备同步（Sync v1）验收 —— node 直跑，不开 Electron。
 *
 * 这一层必须单独钉死，因为同步错了**不会报错**：
 *  - 合并不可交换 → 两台设备各算一份，云端来回覆盖，进度永远在跳；
 *  - 墓碑判错 → 删掉的书签在下一次同步又活过来；
 *  - 书键不稳定 → 换台设备同本书变成两本，收藏和进度全丢。
 *
 * 分组：
 *   A  稳定书键（大小写 / 路径分隔符 / 源名归一）
 *   B  载荷校验（格式 / 版本 / 脏条目）
 *   C  LWW 与同毫秒兜底（双向一致）
 *   D  墓碑压制书签
 *   E  会话去重与设置合并
 *   F  可交换 / 幂等 / 可结合（收敛性）
 *   G  白名单不含设备本地项
 *
 * 运行：npm run verify:sync
 */
import {
  SYNC_FORMAT,
  SYNC_VERSION,
  SYNCABLE_SETTING_KEYS,
  bookSyncKey,
  bookmarkSyncKey,
  defaultSourceSyncKey,
  emptySyncPayload,
  fingerprint,
  mergeSyncPayloads,
  parseSyncPayload,
  stableHash,
  type SyncPayload
} from '@reader/core'
import { AppSqlite } from '../apps/desktop/src/main/store/sqliteStore'
import * as fs from 'node:fs'
import * as path from 'node:path'

let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) failed += 1
}

const deviceA = { id: 'device-a', name: 'A', platform: 'win32' }
const deviceB = { id: 'device-b', name: 'B', platform: 'ios' }

function payload(device = deviceA): SyncPayload {
  return emptySyncPayload(device, 7)
}

function content(p: SyncPayload): string {
  return fingerprint(p)
}

// ── A 稳定书键 ───────────────────────────────────────────────────────────
{
  const a = bookSyncKey('webdav:books', 'comics/Vol 1/001.cbz')
  const b = bookSyncKey(' WEBDAV:books ', '/comics\\Vol 1\\001.cbz')
  check('A1 同源同路径（大小写/斜杠/空白差异）算出同一书键', a === b, a)
  check('A2 不同路径不同键', a !== bookSyncKey('webdav:books', 'comics/Vol 1/002.cbz'))
  check('A3 不同源名不同键', a !== bookSyncKey('webdav:other', 'comics/Vol 1/001.cbz'))
  check('A4 书键为 24 位十六进制', /^[0-9a-f]{24}$/.test(a), a)
  check('A5 哈希稳定（同输入多次一致）', stableHash('x') === stableHash('x'))
  check('A6 默认源键 = 协议:名称', defaultSourceSyncKey('webdav', ' books ') === 'webdav:books')
  check('A7 书签墓碑键可拼装', bookmarkSyncKey(a, 12) === `${a}#12`)
}

// ── B 载荷校验 ───────────────────────────────────────────────────────────
{
  const good = payload()
  check('B1 空载荷可被自身解析', content(parseSyncPayload(good)) === content(good))
  let threw = ''
  try {
    parseSyncPayload({ format: 'other', version: 1 })
  } catch (error) {
    threw = String(error)
  }
  check('B2 非本应用格式被拒绝', threw.includes('不是 Lumenprism'))
  threw = ''
  try {
    parseSyncPayload({ format: SYNC_FORMAT, version: SYNC_VERSION + 1 })
  } catch (error) {
    threw = String(error)
  }
  check('B3 更高版本被拒绝且提示升级', threw.includes('请先升级'))
  const dirty = parseSyncPayload({
    ...good,
    books: [{ key: '', updatedAt: 1 }, { key: 'k1', favorite: true, updatedAt: 5, deviceId: 'd' }],
    progress: [{ key: 'k1', permille: 4242, pageIndex: -3, updatedAt: 1, deviceId: 'd' }],
    bookmarks: [{ key: 'k1', pageIndex: -1 }, { key: 'k1', pageIndex: 3, title: 'p3', createdAt: 9 }],
    sessions: [{ id: '', key: 'k1' }, { id: 's1', key: 'k1', seconds: -5 }],
    settings: [{ key: '', value: 1 }]
  })
  check('B4 空键/负页条目被丢弃', dirty.books.length === 1 && dirty.bookmarks.length === 1)
  check('B5 permille 被夹到 0..1000', dirty.progress[0]?.permille === 1000)
  check('B6 负页号被夹到 0', dirty.progress[0]?.pageIndex === 0)
  check('B7 负时长被夹到 0', dirty.sessions[0]?.seconds === 0)
  check('B8 空设置键被丢弃', dirty.settings.length === 0)
}

// ── C LWW ────────────────────────────────────────────────────────────────
{
  const older = payload(deviceA)
  older.progress = [{ key: 'k', permille: 100, pageIndex: 1, charOffset: 0, updatedAt: 1000, deviceId: 'a' }]
  const newer = payload(deviceB)
  newer.progress = [{ key: 'k', permille: 900, pageIndex: 9, charOffset: 0, updatedAt: 2000, deviceId: 'b' }]
  const ab = mergeSyncPayloads(older, newer).payload
  const ba = mergeSyncPayloads(newer, older).payload
  check('C1 后写者胜（正向）', ab.progress[0]?.permille === 900)
  check('C2 后写者胜（反向）', ba.progress[0]?.permille === 900)
  check('C3 双向合并内容一致', content(ab) === content(ba))

  const tieA = payload(deviceA)
  tieA.books = [{ key: 'k', favorite: true, updatedAt: 5000, deviceId: 'aaa' }]
  const tieB = payload(deviceB)
  tieB.books = [{ key: 'k', favorite: false, updatedAt: 5000, deviceId: 'zzz' }]
  const t1 = mergeSyncPayloads(tieA, tieB).payload
  const t2 = mergeSyncPayloads(tieB, tieA).payload
  check('C4 同毫秒按 deviceId 字典序兜底', t1.books[0]?.deviceId === 'zzz')
  check('C5 同毫秒双向结果一致', content(t1) === content(t2))

  const stats = mergeSyncPayloads(older, newer).stats
  check('C6 冲突计数只统计两端都改过的条目', stats.conflicts === 1, String(stats.conflicts))
}

// ── D 墓碑 ───────────────────────────────────────────────────────────────
{
  const withBookmark = payload(deviceA)
  withBookmark.bookmarks = [{ key: 'bk', pageIndex: 7, title: 'p7', createdAt: 1000 }]
  const deleted = payload(deviceB)
  deleted.tombstones = [{ entity: 'bookmark', key: 'bk#7', deletedAt: 1500, deviceId: 'b' }]
  const merged = mergeSyncPayloads(withBookmark, deleted).payload
  check('D1 删除时间晚于创建 → 书签被压制', merged.bookmarks.length === 0)
  check('D2 墓碑本身保留（供离线设备再同步）', merged.tombstones.length === 1)

  const staleTomb = payload(deviceB)
  staleTomb.tombstones = [{ entity: 'bookmark', key: 'bk#7', deletedAt: 900, deviceId: 'b' }]
  const revived = mergeSyncPayloads(withBookmark, staleTomb).payload
  check('D3 删除早于创建 → 书签保留（后加回来的书签不被旧墓碑吃掉）', revived.bookmarks.length === 1)

  const sameTime = payload(deviceB)
  sameTime.bookmarks = [{ key: 'bk', pageIndex: 7, title: 'a-title', createdAt: 1000 }]
  const localTie = payload(deviceA)
  localTie.bookmarks = [{ key: 'bk', pageIndex: 7, title: 'z-title', createdAt: 1000 }]
  const m1 = mergeSyncPayloads(localTie, sameTime).payload
  const m2 = mergeSyncPayloads(sameTime, localTie).payload
  check('D4 同毫秒书签按标题兜底且双向一致', content(m1) === content(m2) && m1.bookmarks[0]?.title === 'z-title')
}

// ── E 会话与设置 ─────────────────────────────────────────────────────────
{
  const a = payload(deviceA)
  a.sessions = [{ id: 's1', key: 'k', startedAt: 1, endedAt: 60, seconds: 59, pagesRead: 2, deviceId: 'a' }]
  a.settings = [{ key: 'novelFontSize', value: 18, updatedAt: 100 }]
  const b = payload(deviceB)
  b.sessions = [
    { id: 's1', key: 'k', startedAt: 1, endedAt: 60, seconds: 59, pagesRead: 2, deviceId: 'a' },
    { id: 's2', key: 'k', startedAt: 100, endedAt: 160, seconds: 60, pagesRead: 3, deviceId: 'b' }
  ]
  b.settings = [
    { key: 'novelFontSize', value: 22, updatedAt: 200 },
    { key: 'appTheme', value: 'dark', updatedAt: 10 }
  ]
  const m = mergeSyncPayloads(a, b)
  check('E1 会话按 id 去重，不重复计时长', m.payload.sessions.length === 2)
  check('E2 设置按时间取新值', m.payload.settings.find((s) => s.key === 'novelFontSize')?.value === 22)
  check('E3 远端独有设置被并入', m.payload.settings.find((s) => s.key === 'appTheme')?.value === 'dark')
  check('E4 统计报告了并入的会话数', m.stats.sessionsFromRemote === 1)
}

// ── F 收敛性 ─────────────────────────────────────────────────────────────
{
  const a = payload(deviceA)
  a.books = [{ key: 'k1', favorite: true, updatedAt: 10, deviceId: 'a' }]
  a.progress = [{ key: 'k1', permille: 300, pageIndex: 3, charOffset: 0, updatedAt: 10, deviceId: 'a' }]
  const b = payload(deviceB)
  b.books = [{ key: 'k1', favorite: false, updatedAt: 20, deviceId: 'b' }]
  b.progress = [{ key: 'k1', permille: 600, pageIndex: 6, charOffset: 0, updatedAt: 20, deviceId: 'b' }]
  const c = payload({ id: 'device-c', name: 'C', platform: 'android' })
  c.progress = [{ key: 'k1', permille: 950, pageIndex: 9, charOffset: 0, updatedAt: 15, deviceId: 'c' }]

  const ab = mergeSyncPayloads(a, b).payload
  const ba = mergeSyncPayloads(b, a).payload
  check('F1 可交换：merge(A,B) == merge(B,A)', content(ab) === content(ba))

  const idem = mergeSyncPayloads(ab, b).payload
  check('F2 幂等：merge(merge(A,B),B) == merge(A,B)', content(idem) === content(ab))

  const left = mergeSyncPayloads(mergeSyncPayloads(a, b).payload, c).payload
  const right = mergeSyncPayloads(a, mergeSyncPayloads(b, c).payload).payload
  check('F3 可结合：AB+C == A+BC', content(left) === content(right))

  check('F4 三方合并后取最大时间戳的进度', left.progress[0]?.permille === 600)
  check('F5 合并结果按书键排序（写盘字节稳定）', left.progress[0]?.key === 'k1')

  const noChange = mergeSyncPayloads(ab, ab).payload
  check('F6 合并自身不产生新内容', content(noChange) === content(ab))
  const noop = mergeSyncPayloads(ab, payload(deviceB))
  check('F7 空远端不改变本地内容', content(noop.payload) === content(ab))
}

// ── G 白名单 ─────────────────────────────────────────────────────────────
{
  const banned = ['cacheDir', 'dataDir', 'locale', 'autoReadInterval', 'groupCollapse', 'lastSourceId']
  check('G1 白名单不含设备本地项', banned.every((key) => !SYNCABLE_SETTING_KEYS.includes(key)))
  check('G2 白名单包含核心阅读偏好', ['appTheme', 'novelFontSize', 'comicDirection', 'pageTurnAnimation'].every((key) =>
    SYNCABLE_SETTING_KEYS.includes(key)
  ))
  check('G3 白名单本身无重复', new Set(SYNCABLE_SETTING_KEYS).size === SYNCABLE_SETTING_KEYS.length)
}

// ── H WebDAV 字节往返（真实 HTTP，不是 mock）────────────────────────────
{
  const { createServer } = await import('node:http')
  const { gzipSync, gunzipSync } = await import('node:zlib')
  const { WebdavClient } = await import('../apps/desktop/src/main/sync/webdavClient')

  let stored: Buffer | null = null
  let etagSeq = 0
  let etag = ''
  let putCount = 0
  const server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (req.method === 'MKCOL') {
      res.statusCode = 201
      res.end()
      return
    }
    if (!url.endsWith('/lumenprism-sync.json.gz')) {
      res.statusCode = 404
      res.end()
      return
    }
    if (req.method === 'GET') {
      if (stored === null) {
        res.statusCode = 404
        res.end()
        return
      }
      res.setHeader('ETag', etag)
      res.setHeader('Content-Type', 'application/gzip')
      res.end(stored)
      return
    }
    if (req.method === 'PUT') {
      const ifMatch = req.headers['if-match']
      if (typeof ifMatch === 'string' && ifMatch !== etag) {
        res.statusCode = 412
        res.end()
        return
      }
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        stored = Buffer.concat(chunks)
        putCount += 1
        etagSeq += 1
        etag = `"v${etagSeq}"`
        res.setHeader('ETag', etag)
        res.statusCode = 201
        res.end()
      })
      return
    }
    res.statusCode = 405
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const client = new WebdavClient({
    baseUrl: `http://127.0.0.1:${port}`,
    dir: 'dav',
    username: 'u',
    password: 'p'
  })

  try {
    await client.ensureDir()
    check('H1 云端没有文件时 getBytes 返回 null', (await client.getBytes('lumenprism-sync.json.gz')) === null)

    const original = JSON.stringify({ format: 'lumenprism-sync', version: 1, note: '中文 · 日本語 · 🚀' })
    const gz = gzipSync(Buffer.from(original, 'utf8'))
    // 关键：gzip 是二进制，必须逐字节进出；按文本走会把 0x80-0xFF 换成 U+FFFD
    const newEtag = await client.putBytes('lumenprism-sync.json.gz', gz, null)
    check('H2 putBytes 回传 ETag', typeof newEtag === 'string' && newEtag.length > 0, String(newEtag))

    const back = await client.getBytes('lumenprism-sync.json.gz')
    const decoded = back === null ? '' : gunzipSync(Buffer.from(back.bytes)).toString('utf8')
    check('H3 gzip 字节往返后仍可解压', decoded === original)
    check('H4 非 ASCII 内容无损', decoded.includes('中文') && decoded.includes('🚀'))
    check('H5 ETag 往返一致', back?.etag === newEtag)

    let conflict = ''
    try {
      await client.putBytes('lumenprism-sync.json.gz', gz, '"stale"')
    } catch (error) {
      conflict = String(error)
    }
    check('H6 过期 ETag 条件写被 412 拒绝', conflict.includes('412'))
    check('H7 冲突写入没有落盘', putCount === 1)

    await client.putBytes('lumenprism-sync.json.gz', gz, newEtag)
    check('H8 正确 ETag 可覆盖写入', putCount === 2)
  } finally {
    server.close()
  }
}

// ── I 设置时间戳（真实 SQLite）──────────────────────────────────────────
{
  const dir = path.resolve('.tmp/qa-sync-settings')
  fs.rmSync(dir, { recursive: true, force: true })
  const db = new AppSqlite(dir)
  try {
    db.writeSettings({ version: 7, viewMode: 'grid', novelFontSize: 18 })
    const before = db.readSettingsWithMeta().find((row) => row.key === 'novelFontSize')
    const viewModeBefore = db.readSettingsWithMeta().find((row) => row.key === 'viewMode')
    const remoteAt = Date.now() + 60_000
    db.writeSettingEntries([{ key: 'novelFontSize', value: 22, updatedAt: remoteAt }])
    const remote = db.readSettingsWithMeta().find((row) => row.key === 'novelFontSize')

    // 之后的整表保存（任何设置页操作都会触发）不能把远端时间顶成 now，
    // 否则两台设备每次同步都会把同一个值互相顶来顶去。
    const until = Date.now() + 5
    while (Date.now() < until) {
      // 等 5ms，让「值变化」的时间戳可比
    }
    db.writeSettings({ version: 7, viewMode: 'list', novelFontSize: 22 })
    const after = db.readSettingsWithMeta().find((row) => row.key === 'novelFontSize')
    const viewModeAfter = db.readSettingsWithMeta().find((row) => row.key === 'viewMode')

    check('I1 远端设置写入保留原时间戳', remote?.updatedAt === remoteAt && remote?.value === 22)
    check(
      'I2 后续整表保存不刷新未变化键的时间戳',
      after?.updatedAt === remoteAt && after?.value === 22
    )
    check(
      'I3 值确实变化的键仍会刷新时间',
      viewModeBefore !== undefined &&
        viewModeAfter !== undefined &&
        viewModeAfter.updatedAt > viewModeBefore.updatedAt &&
        before !== undefined &&
        before.updatedAt < remoteAt
    )
  } finally {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

console.log(`\n═══ 汇总（sync）═══`)
console.log(failed === 0 ? '全部通过' : `${failed} 项未通过`)
if (failed > 0) process.exitCode = 1
