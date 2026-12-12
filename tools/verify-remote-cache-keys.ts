/**
 * 远程缓存「内容身份 + in-flight 合并 + 失效」断言。
 *
 * 纯 node、不起 Electron、不触网：用假的 stat（size/mtime/etag）与假的
 * reader（loader）驱动 apps/desktop 里的真实实现：
 *   - providers/remote/remoteCommon.ts 的 IdentityAwareByteCache
 *   - 磁盘首页 sidecar 的序列化 / 解析 / 复用判定
 *
 * 直接运行（Node >= 22，原生类型擦除）：
 *   node tools/verify-remote-cache-keys.ts
 *
 * 退出码：全部通过 0，有失败 1。
 */

/* eslint-disable @typescript-eslint/no-require-imports */
const path = require('node:path')

// 用 require 显式带 .ts 后缀：Node 原生 ESM/CJS 解析都要求扩展名，
// 而 tsc 的 allowImportingTsExtensions 未开启，所以这里不走 import 语句。
const commonPath = path.join(
  __dirname,
  '..',
  'apps',
  'desktop',
  'src',
  'main',
  'providers',
  'remote',
  'remoteCommon.ts'
)
const C = require(commonPath)

let passed = 0
let failed = 0

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed += 1
    console.log(`PASS  ${name}`)
  } else {
    failed += 1
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function makeCache(options: {
  kind?: string
  sourceId?: string
  ttlMs?: number
  now?: () => number
  onNote?: (m: string) => void
}) {
  return new C.IdentityAwareByteCache({
    kind: options.kind ?? 'webdav',
    sourceId: options.sourceId ?? 'src-1',
    ttlMs: options.ttlMs ?? 60_000,
    now: options.now ?? (() => 1_000_000),
    onNote: options.onNote
  })
}

async function main(): Promise<void> {
  /* ── 1. 同 uri 同身份：TTL 内命中，不触网 ─────────────────────────── */
  {
    let loads = 0
    let stats = 0
    let etag = '"v1"'
    const cache = makeCache({})
    const loader = async (): Promise<Uint8Array> => {
      loads += 1
      return new Uint8Array([loads])
    }
    const resolver = async () => {
      stats += 1
      return C.identityFromRemoteEntry({ size: 100, mtime: 1_700_000_000_000, etag })
    }

    const first = await cache.get('lp://webdav/books/a.cbz', loader, resolver)
    const second = await cache.get('lp://webdav/books/a.cbz', loader, resolver)

    check('同 uri 同 etag：第二次命中（loader 仅调用 1 次）', loads === 1, `loads=${loads}`)
    check('TTL 内命中不触网（stat 仅调用 1 次）', stats === 1, `stats=${stats}`)
    check('命中返回同一份字节', first[0] === second[0] && first[0] === 1)
  }

  /* ── 2. 同 uri 换身份（size/mtime/etag）：不命中，返回新内容 ────────── */
  {
    let clock = 0
    let loads = 0
    let size = 100
    let mtime = 1_000
    let etag = '"a"'
    const cache = makeCache({ ttlMs: 0, now: () => clock })
    const loader = async (): Promise<Uint8Array> => {
      loads += 1
      return new Uint8Array([loads])
    }
    const resolver = async () =>
      C.identityFromRemoteEntry({ size, mtime, etag })

    const v1 = await cache.get('lp://ftp/books/a.cbz', loader, resolver)
    check('首次读取走网络', loads === 1 && v1[0] === 1, `loads=${loads}`)

    // 远端覆盖：size 与 mtime 都变（TTL=0，每次重验身份）
    size = 200
    mtime = 2_000
    clock += 1
    const v2 = await cache.get('lp://ftp/books/a.cbz', loader, resolver)
    check('换 size/mtime 后不命中并返回新字节', loads === 2 && v2[0] === 2, `loads=${loads}`)

    // 只换 ETag（WebDAV 常见：内容重写但 size 巧合相同）
    etag = '"b"'
    clock += 1
    const v3 = await cache.get('lp://ftp/books/a.cbz', loader, resolver)
    check('换 etag 后不命中并返回新字节', loads === 3 && v3[0] === 3, `loads=${loads}`)

    // 缓存键确实随身份变化
    const keyA = C.remoteContentKey('src-1', 'lp://ftp/a', { size: 100, mtime: 1 })
    const keyB = C.remoteContentKey('src-1', 'lp://ftp/a', { size: 200, mtime: 1 })
    const keyC = C.remoteContentKey('src-1', 'lp://ftp/a', { size: 100, mtime: 2 })
    check('内容键随 size/mtime 变化', keyA !== keyB && keyA !== keyC)

    // sourceId 进入键：同名 uri 在不同源下不共享缓存
    const keyOtherSource = C.remoteContentKey('src-2', 'lp://ftp/a', { size: 100, mtime: 1 })
    check('内容键含 sourceId', keyA !== keyOtherSource)
  }

  /* ── 3. 并发 10 个同目标：网络只发一次（in-flight 合并）────────────── */
  {
    let loads = 0
    // 初始 noop：真正的 resolve 在 loader 的 Promise 执行器里赋值。
    // 不用 null 联合类型，避免 TS 因闭包赋值而把调用点窄化成 never。
    let release: () => void = () => undefined
    const cache = makeCache({ ttlMs: 60_000 })
    const loader = (): Promise<Uint8Array> => {
      loads += 1
      return new Promise<Uint8Array>((resolve) => {
        release = () => resolve(new Uint8Array([7]))
      })
    }
    const resolver = async () => C.identityFromRemoteEntry({ size: 1 })

    const all = Array.from({ length: 10 }, () =>
      cache.get('lp://webdav/books/concurrent.cbz', loader, resolver)
    )
    // 让第一个调用走到 loader 并挂起
    await new Promise((resolve) => setImmediate(resolve))
    check('10 个并发同目标只发起 1 次网络读取', loads === 1, `loads=${loads}`)

    release()
    const results = await Promise.all(all)
    check('并发调用拿到同一份结果', results.every((b) => b[0] === 7))
  }

  /* ── 4. 无身份信息：不缓存，每次读网络，并留 note ────────────────────── */
  {
    const notes: string[] = []
    let loads = 0
    const cache = makeCache({ ttlMs: 60_000, onNote: (m) => notes.push(m) })
    const loader = async (): Promise<Uint8Array> => {
      loads += 1
      return new Uint8Array([loads])
    }
    const noIdentity = async () => null

    await cache.get('lp://webdav/books/noid.cbz', loader, noIdentity)
    await cache.get('lp://webdav/books/noid.cbz', loader, noIdentity)

    check('无身份时每次都走网络（不盲命中）', loads === 2, `loads=${loads}`)
    check(
      '无身份时留下可观测 note',
      notes.some((m: string) => /身份|size\/mtime|不写入缓存/.test(m)),
      `notes=${JSON.stringify(notes)}`
    )

    // 身份探测抛错（网络抖动）同样不得盲用旧字节：走 loader 且有 note
    const notes2: string[] = []
    let loads2 = 0
    const cache2 = makeCache({ ttlMs: 0, onNote: (m) => notes2.push(m) })
    const loader2 = async (): Promise<Uint8Array> => {
      loads2 += 1
      return new Uint8Array([loads2])
    }
    await cache2.get(
      'lp://ftp/books/err.cbz',
      loader2,
      async () => {
        throw new Error('PROPFIND timeout')
      }
    )
    check('身份探测失败时仍走真实读取', loads2 === 1)
    check('身份探测失败有 note', notes2.some((m: string) => /无法确认|身份/.test(m)))
  }

  /* ── 5. 失效入口：invalidateTarget / Source / UriPrefix ───────────── */
  {
    let loads = 0
    const cache = makeCache({ ttlMs: 60_000 })
    const loader = async (): Promise<Uint8Array> => {
      loads += 1
      return new Uint8Array([loads])
    }
    const resolver = async () => C.identityFromRemoteEntry({ size: 1, mtime: 1 })

    await cache.get('lp://webdav/books/a.cbz', loader, resolver)
    await cache.get('lp://webdav/books/b.cbz', loader, resolver)
    check('失效前两个文件各读一次', loads === 2, `loads=${loads}`)

    cache.invalidateTarget('lp://webdav/books/a.cbz')
    await cache.get('lp://webdav/books/a.cbz', loader, resolver)
    check('invalidateTarget 后下次重新加载', loads === 3, `loads=${loads}`)

    // 目录前缀：b 在 books/ 下，前缀失效应命中
    cache.invalidateUriPrefix('lp://webdav/books')
    await cache.get('lp://webdav/books/b.cbz', loader, resolver)
    check('invalidateUriPrefix 清掉目录树下的缓存', loads === 4, `loads=${loads}`)

    // 源级失效：换源 / 移除源
    cache.invalidateSource('src-1')
    await cache.get('lp://webdav/books/a.cbz', loader, resolver)
    check('invalidateSource 后重新加载', loads === 5, `loads=${loads}`)

    // 别的源不受影响
    let otherLoads = 0
    const cacheOther = makeCache({ sourceId: 'src-2' })
    const loaderOther = async () => {
      otherLoads += 1
      return new Uint8Array([1])
    }
    await cacheOther.get('lp://webdav/x', loaderOther, resolver)
    cacheOther.invalidateSource('src-1')
    await cacheOther.get('lp://webdav/x', loaderOther, resolver)
    check('invalidateSource 不影响其他源', otherLoads === 1, `otherLoads=${otherLoads}`)
  }

  /* ── 6. uri 规范化：等价写法落到同一目标键 ─────────────────────────── */
  {
    const a = C.canonicalRemoteUri('ftp', 'lp://ftp/books//a%20b.cbz')
    const b = C.canonicalRemoteUri('ftp', 'lp://ftp/books/a b.cbz')
    check('重复斜杠与百分号编码规范化一致', a === b, `${a} vs ${b}`)

    const targetA = C.remoteTargetKey('s', a)
    const targetB = C.remoteTargetKey('s', b)
    check('规范化后目标键相同', targetA === targetB)

    const anyKind = C.canonicalAnyRemoteUri('lp://webdav/books//a.cbz')
    check('canonicalAnyRemoteUri 识别协议前缀', anyKind === 'lp://webdav/books/a.cbz', anyKind)
  }

  /* ── 7. 磁盘 sidecar：往返、损坏拒绝、复用判定 ──────────────────────── */
  {
    const meta = {
      v: 1,
      sourceId: 'src-1',
      uri: 'lp://webdav/books/a.cbz',
      identity: { size: 100, mtime: 2_000 },
      cachedAt: 1_000,
      ext: 'jpg'
    }
    const parsed = C.parseRemotePageSidecar(C.serializeRemotePageSidecar(meta))
    check('sidecar 序列化往返', parsed !== null && parsed.sourceId === 'src-1' && parsed.ext === 'jpg')
    check('sidecar 保留 size/mtime', parsed?.identity.size === 100 && parsed.identity.mtime === 2_000)

    check('损坏 JSON 返回 null', C.parseRemotePageSidecar('{not-json') === null)
    check(
      '缺身份的 sidecar 被拒绝（不缓存无身份记录）',
      C.parseRemotePageSidecar(
        JSON.stringify({ v: 1, sourceId: 's', uri: 'u', ext: 'jpg' })
      ) === null
    )
    check(
      '版本号不符被拒绝',
      C.parseRemotePageSidecar(
        JSON.stringify({ v: 99, sourceId: 's', uri: 'u', ext: 'jpg', identity: { size: 1 } })
      ) === null
    )

    check(
      '身份一致且未超龄 → 可复用',
      C.shouldReuseRemotePage(parsed, 'src-1', { size: 100, mtime: 2_000 }, 2_000, 0) === true
    )
    check(
      'size 变化 → 不可复用（换文件）',
      C.shouldReuseRemotePage(parsed, 'src-1', { size: 101, mtime: 2_000 }, 2_000, 0) === false
    )
    check(
      'mtime 变化 → 不可复用',
      C.shouldReuseRemotePage(parsed, 'src-1', { size: 100, mtime: 3_000 }, 2_000, 0) === false
    )
    check(
      'sourceId 不符 → 不可复用（防跨源串图）',
      C.shouldReuseRemotePage(parsed, 'src-2', { size: 100, mtime: 2_000 }, 2_000, 0) === false
    )
    check(
      '当前拿不到身份 → 不可复用',
      C.shouldReuseRemotePage(parsed, 'src-1', null, 2_000, 0) === false
    )
    check(
      '超过磁盘 TTL → 不可复用',
      C.shouldReuseRemotePage(parsed, 'src-1', { size: 100, mtime: 2_000 }, 9_999, 100) === false
    )

    // 当前身份只给 size（这次 MDTM 没取到）：size 一致即视为可复用，
    // 缺字段不反证过期（保守但不抖动）。
    check(
      '当前仅提供 size 且一致 → 可复用',
      C.shouldReuseRemotePage(parsed, 'src-1', { size: 100 }, 2_000, 0) === true
    )
  }

  /* ── 8. 前缀匹配边界：books 与 books2 不能误匹配 ───────────────────── */
  {
    check(
      '目录前缀匹配子路径',
      C.remoteUriMatchesPrefix('lp://ftp/books/a.cbz', 'lp://ftp/books') === true
    )
    check(
      '同名前缀目录不误匹配（books2）',
      C.remoteUriMatchesPrefix('lp://ftp/books2/a.cbz', 'lp://ftp/books') === false
    )
    check(
      '精确相等也算匹配',
      C.remoteUriMatchesPrefix('lp://ftp/books', 'lp://ftp/books') === true
    )
  }

  console.log('')
  console.log(`汇总：PASS ${passed} / FAIL ${failed}`)
  if (failed > 0) {
    console.error('verify-remote-cache-keys: 存在失败断言')
    process.exit(1)
  }
  console.log('verify-remote-cache-keys: 全部通过')
}

main().catch((error) => {
  console.error('verify-remote-cache-keys: 脚本异常', error)
  process.exit(1)
})
