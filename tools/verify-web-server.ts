/**
 * 局域网 Web 访问（主进程侧）验收。
 *
 * 纯 node 断言，**不经 Electron**：`main/web/` 下的模块刻意不 import electron，
 * 宿主能力（渲染层产物根 / 桥脚本 / 协议 handler / 令牌读写）全部注入，所以这里
 * 能把真实的 WebServer 起在 127.0.0.1 上做端到端 HTTP 断言。
 *
 * 覆盖：
 *   A 路由解析与 `/__lp/*` 协议 URL 还原
 *   B 令牌生成 / 定长比较 / 登录失败指数退避 / 会话过期
 *   C CSP 改写与桥脚本注入（Electron 那份磁盘 HTML 不动，只改内存里的字符串）
 *   D 编解码往返（二进制 / 日期 / Map / Set / bigint / 非有限数 / 保留键逃生）
 *   E 通道白名单与能力降级
 *   F 真实 HTTP：登录 Cookie、未登录 302/401、invoke / send、SSE、协议桥、静态资源
 *   G 设置项三处（类型 / 默认值 / 清洗）与 patch 白名单
 *
 * 运行：见 package.json 的 `verify:web-server`（本文件只负责断言，不改配置）。
 */

import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { IPC, type WebServerStatus } from '../apps/desktop/src/shared/ipc'
import { defaultSettings, sanitizeSettings } from '../apps/desktop/src/main/store/settingsStore'
import { SETTINGS_PATCH_KEYS, pickSettingsPatch } from '../apps/desktop/src/main/store/settingsPatch'
import {
  allowedMethodsOf,
  isApiRoute,
  parseWebUrl,
  restoreProtocolUrl,
  type WebRoute
} from '../apps/desktop/src/main/web/routes'
import {
  clearedCookie,
  generateWebToken,
  isWebToken,
  parseCookie,
  safeEqual,
  sessionCookie,
  WEB_COOKIE_NAME,
  WEB_TOKEN_CREDENTIAL_ID,
  WebAuthThrottle,
  WebSessionStore
} from '../apps/desktop/src/main/web/auth'
import { BRIDGE_TAG, WEB_CSP, bridgeMissingScript, loginPageHtml, rewriteIndexHtml } from '../apps/desktop/src/main/web/html'
import { decodeValue, encodeValue } from '../apps/desktop/src/main/web/codec'
import { contentTypeOf, resolveStaticFile } from '../apps/desktop/src/main/web/staticFiles'
import { webUrlsOf } from '../apps/desktop/src/main/web/lan'
import { scrubHostPaths } from '../apps/desktop/src/main/web/scrub'
import {
  clearWebIpcRegistry,
  listWebIpcChannels,
  recordWebIpcRegistration,
  type WebIpcEvent
} from '../apps/desktop/src/main/web/ipcRegistry'
import {
  WEB_UNSUPPORTED_CHANNELS,
  WEB_UNSUPPORTED_MESSAGE,
  createWebSender,
  invokeWebChannel,
  isRegisteredWebChannel,
  sendWebChannel
} from '../apps/desktop/src/main/web/dispatch'
import {
  WEB_READONLY_ERROR_CODE,
  WEB_READONLY_SETTING_KEYS,
  filterReadOnlySettingsPatch,
  isWebReadOnlyInvokeAllowed,
  isWebReadOnlySendAllowed
} from '../apps/desktop/src/shared/webReadOnly'
import { WebServer, type WebServerSettings } from '../apps/desktop/src/main/web/webServer'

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

/* ───────────────────────── A 路由解析 ───────────────────────── */

function routeOf(url: string): WebRoute | null {
  return parseWebUrl(url)?.route ?? null
}

function testRoutes(): void {
  check('A1 根路径是 index', routeOf('/')?.kind === 'index')
  check('A2 /index.html 也是 index', routeOf('/index.html')?.kind === 'index')
  check('A3 登录页', routeOf('/login')?.kind === 'login')
  check('A4 桥脚本', routeOf('/__bridge.js')?.kind === 'bridge')
  check('A5 登录接口', routeOf('/__auth/login')?.kind === 'authLogin')
  check('A6 登出接口', routeOf('/__auth/logout')?.kind === 'authLogout')
  check('A7 invoke', routeOf('/__ipc/invoke')?.kind === 'ipcInvoke')
  check('A8 send', routeOf('/__ipc/send')?.kind === 'ipcSend')
  check('A9 SSE', routeOf('/__ipc/events')?.kind === 'ipcEvents')
  check('A9b 存活探针', routeOf('/__ipc/health')?.kind === 'ipcHealth')
  check('A9c 探针属于接口路由（未登录 401）', isApiRoute({ kind: 'ipcHealth' }))
  check('A9d 探针只允许 GET/HEAD', allowedMethodsOf({ kind: 'ipcHealth' }).join(',') === 'GET,HEAD')
  const asset = routeOf('/assets/index-abc.js')
  check('A10 静态资源保留相对路径', asset?.kind === 'static' && asset.relativePath === 'assets/index-abc.js')
  check('A11 目录路径不当作文件', routeOf('/assets/') === null)
  check('A12 绝对 URL 不处理', parseWebUrl('http://evil.example/x') === null)
  check('A13 空 URL 不处理', parseWebUrl(undefined) === null)

  const cover = routeOf('/__lp/lpcover/cover/book-1?w=320&kb=80')
  check(
    'A14 协议桥还原 lpcover',
    cover?.kind === 'protocol' && cover.scheme === 'lpcover' && cover.url === 'lpcover://cover/book-1?w=320&kb=80',
    JSON.stringify(cover)
  )
  const comic = routeOf('/__lp/lpcomic/page/book-1/12?v=1-2-3')
  check(
    'A15 协议桥还原 lpcomic（带 query）',
    comic?.kind === 'protocol' && comic.url === 'lpcomic://page/book-1/12?v=1-2-3',
    JSON.stringify(comic)
  )
  const audio = routeOf('/__lp/lpaudio/epub/book-1/audio%2F01.mp3')
  check(
    'A16 协议桥保留百分号编码（不解码）',
    audio?.kind === 'protocol' && audio.url === 'lpaudio://epub/book-1/audio%2F01.mp3',
    JSON.stringify(audio)
  )
  const plugin = routeOf('/__lp/lpplugin/my-plugin/icon.png')
  check('A17 协议桥还原 lpplugin（host = pluginId）', plugin?.kind === 'protocol' && plugin.url === 'lpplugin://my-plugin/icon.png')
  check('A18 只有 scheme 没有 host 也接受（交给 handler 自己拒）', routeOf('/__lp/lpcover')?.kind === 'protocol')
  const mixedCase = routeOf('/__lp/lpplugin/MyPlugin/Sub/Icon.PNG')
  check(
    'A18b host 与 path 的大小写原样保留（插件 id / 相对路径区分大小写）',
    mixedCase?.kind === 'protocol' && mixedCase.url === 'lpplugin://MyPlugin/Sub/Icon.PNG',
    JSON.stringify(mixedCase)
  )
  check(
    'A18c 还原结果过 new URL() 之后 host 大小写仍在（非特殊 scheme 不归一化）',
    new URL('lpplugin://MyPlugin/Sub/Icon.PNG').hostname === 'MyPlugin'
  )
  check('A19 scheme 归一为小写（未知 scheme 由服务层 404）', restoreProtocolUrl('/__lp/LPCOVER/cover/x', '')?.scheme === 'lpcover')
  check('A19b 非字母开头的 scheme 直接拒', restoreProtocolUrl('/__lp/..%2f/cover/x', '') === null && restoreProtocolUrl('/__lp//cover/x', '') === null)
  check('A20 未知 scheme 在服务层 404（解析层只做形状）', routeOf('/__lp/file/cover/x')?.kind === 'protocol')

  check('A21 index 只允许 GET/HEAD', allowedMethodsOf({ kind: 'index' }).join(',') === 'GET,HEAD')
  check('A22 invoke 只允许 POST', allowedMethodsOf({ kind: 'ipcInvoke' }).join(',') === 'POST')
  check('A23 协议桥属于接口路由（未登录 401）', isApiRoute({ kind: 'protocol', scheme: 'lpcover', url: 'lpcover://cover/x' }))
  check('A24 index 不属于接口路由（未登录 302）', !isApiRoute({ kind: 'index' }))
}

/* ───────────────────────── B 认证零件 ───────────────────────── */

function testAuth(): void {
  const token = generateWebToken()
  check('B1 令牌是 5 位数字（允许前导 0）', /^[0-9]{5}$/.test(token), token)
  check('B2 两次生成的令牌不同', generateWebToken() !== token)
  check('B3 定长比较：相同为真', safeEqual(token, token))
  check('B4 定长比较：不同为假', !safeEqual(token, `${token.slice(0, 4)}${token.endsWith('0') ? '1' : '0'}`))
  check('B5 定长比较：长度不同也为假（不抛）', !safeEqual(token, token.slice(0, 4)))
  check('B6 凭据 key 固定', WEB_TOKEN_CREDENTIAL_ID === 'web:token')
  check('B6b 旧版 32 位令牌不被当成 5 位令牌', !isWebToken('f'.repeat(32)))
  check('B6c 前导 0 仍算合法令牌', isWebToken('00000'))

  const throttle = new WebAuthThrottle()
  const base = 1_700_000_000_000
  check('B7 没有失败记录时不拦截', !throttle.stateOf('192.168.1.9', base).blocked)
  throttle.noteFailure('192.168.1.9', base)
  const first = throttle.stateOf('192.168.1.9', base + 1000)
  check('B8 第一次失败后 30s 内被拦', first.blocked && first.retryAfterSec >= 29 && first.retryAfterSec <= 30, JSON.stringify(first))
  check('B9 30s 之后放行', !throttle.stateOf('192.168.1.9', base + 31_000).blocked)
  throttle.noteFailure('192.168.1.9', base + 31_000)
  const second = throttle.stateOf('192.168.1.9', base + 32_000)
  check('B10 第二次失败退避翻倍（60s）', second.blocked && second.retryAfterSec > 55 && second.retryAfterSec <= 60, JSON.stringify(second))
  throttle.clear('192.168.1.9')
  check('B11 成功一次清零', !throttle.stateOf('192.168.1.9', base + 32_000).blocked)
  check('B12 不同 IP 互不影响', !throttle.stateOf('192.168.1.10', base + 32_000).blocked)

  const sessions = new WebSessionStore()
  const id = sessions.create(base)
  check('B13 会话 id 不是令牌本身', /^[0-9a-f]{32}$/.test(id) && id !== token)
  check('B14 会话有效期内可用', sessions.has(id, base + 1000))
  check('B15 过期后失效', !sessions.has(id, base + 13 * 60 * 60_000))
  check('B16 未知会话无效', !sessions.has('deadbeef', base))
  check('B17 null 会话无效', !sessions.has(null, base))
  const id2 = sessions.create(base)
  sessions.clear()
  check('B18 令牌重新生成后旧会话全部作废', !sessions.has(id2, base + 1))

  check('B19 Cookie 解析', parseCookie(`a=1; ${WEB_COOKIE_NAME}=abc; b=2`, WEB_COOKIE_NAME) === 'abc')
  check('B20 Cookie 缺失返回 null', parseCookie('a=1', WEB_COOKIE_NAME) === null)
  check('B21 Cookie 名固定', WEB_COOKIE_NAME === 'lp_web')
  check('B22 会话 Cookie 带 HttpOnly + SameSite=Strict', /HttpOnly/i.test(sessionCookie('x')) && /SameSite=Strict/i.test(sessionCookie('x')))
  check('B23 会话 Cookie 不带 Secure（局域网明文 http）', !/Secure/i.test(sessionCookie('x')))
  check('B24 登出 Cookie 立即过期', /Max-Age=0/.test(clearedCookie()))
}

/* ───────────────────────── C HTML 改写 ───────────────────────── */

const ELECTRON_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: lpcover: lpplugin: lpcomic:; font-src 'self' lpfont:; media-src 'self' data: blob:; connect-src 'self' ws: lpcomic:"
    />
    <title>棱光 · 阅读</title>
    <script type="module" crossorigin src="./assets/index-abc.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`

function testHtml(): void {
  const rewritten = rewriteIndexHtml(ELECTRON_INDEX_HTML)
  check('C1 CSP 换成 Web 版', rewritten.includes(`content="${WEB_CSP}"`))
  check('C2 不再残留 lpcover: / lpcomic: / ws:', !/lpcover:|lpcomic:|ws:/.test(rewritten))
  check('C3 只剩一条 CSP meta', (rewritten.match(/Content-Security-Policy/gi) ?? []).length === 1)
  check('C4 注入桥脚本', rewritten.includes(BRIDGE_TAG))
  const bridgeAt = rewritten.indexOf(BRIDGE_TAG)
  const appAt = rewritten.indexOf('<script type="module"')
  check('C5 桥脚本在应用脚本之前', bridgeAt >= 0 && appAt > bridgeAt, `${bridgeAt} < ${appAt}`)
  check('C6 Web CSP 与契约逐字一致', WEB_CSP === "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' data: blob:; connect-src 'self'")
  check('C7 没有 CSP meta 时补一条', rewriteIndexHtml('<html><head></head><body></body></html>').includes('Content-Security-Policy'))
  check('C8 没有 script 时插到 body 末尾', rewriteIndexHtml('<html><body>x</body></html>').includes(BRIDGE_TAG))

  const page = loginPageHtml({ error: '访问令牌不正确', next: '/?a=1' })
  check('C9 登录页是表单 POST 到 /__auth/login', /<form[^>]*method="post"[^>]*action="\/__auth\/login"/.test(page))
  check('C10 登录页带 next 隐藏域', page.includes('name="next"'))
  check('C11 登录页转义错误文案', loginPageHtml({ error: '<img onerror=x>' }).includes('&lt;img'))
  /*
   * 第十三批：登录页多了「直达链接」脚本（`#/p=<token>`）。
   * 原来这里断言「登录页不含脚本」，现在只保留它真正要守的东西 ——
   * **表单兜底**：脚本被禁用 / 桥没加载时，密码框 + POST 仍然可用。
   */
  check(
    'C12 登录页表单兜底（无脚本也能登录）',
    page.includes('<form class="card" id="web-login-form"') &&
      page.includes('method="post"') &&
      page.includes('name="token"') &&
      !page.includes('onsubmit=')
  )
  check(
    'C12b 直达链接从 hash 取 token（片段不发服务器）',
    page.includes('function readDirectToken()') &&
      page.includes('/[#&?][/]?p=([^&]+)/.exec(hash)') &&
      page.includes('decodeURIComponent(match[1])')
  )
  check(
    'C12c 直达链接走同一个 /__auth/login，成功后 replaceState 抹掉 token',
    page.includes("fetch('/__auth/login'") &&
      page.includes("stripTokenFromUrl()") &&
      page.includes("window.history.replaceState(null, '', window.location.pathname + window.location.search)") &&
      page.includes('window.location.replace(next)')
  )
  check(
    'C12d 401 收起自动登录、429/5xx/断网给通用提示',
    page.includes('response.status === 401 ? \'invalid\' : \'unavailable\'') && page.includes("showManual('unavailable')")
  )
  check(
    'C12e 带 token 时首帧先藏密码框（lp-direct-login），失败再移除',
    page.includes("document.documentElement.classList.add('lp-direct-login')") &&
      page.includes("document.documentElement.classList.remove('lp-direct-login')")
  )
  check('C13 孟菲斯：2px 描边 + 硬投影 + 奶油底', page.includes('border: 2px solid #1b1b1f') && page.includes('box-shadow: 8px 8px 0 #1b1b1f') && page.includes('#f6efe2'))
  check('C14 桥缺失时给说明脚本而不是 500', bridgeMissingScript().includes('window.__lpWebBridgeMissing'))
}

/* ───────────────────────── D 编解码 ───────────────────────── */

function roundTrip<T>(value: T): T {
  return decodeValue(JSON.parse(JSON.stringify(encodeValue(value)))) as T
}

function testCodec(): void {
  const bytes = new Uint8Array([0, 1, 2, 250, 255])
  const back = roundTrip(bytes)
  check('D1 Uint8Array 往返', back instanceof Uint8Array && back.length === 5 && back[4] === 255)
  const buffer = Buffer.from([1, 2, 3])
  const bufferBack = roundTrip(buffer)
  check('D2 Buffer 往返成 Uint8Array', bufferBack instanceof Uint8Array && bufferBack[2] === 3)
  const raw = new Uint8Array([9, 8, 7])
  const sliced = roundTrip(raw.subarray(1, 3))
  check('D3 子数组只带视图范围', sliced.length === 2 && sliced[0] === 8)
  const ab = roundTrip(new Uint8Array([1, 2]).buffer) as unknown as Uint8Array
  check('D4 ArrayBuffer 编码单键、解码回 Uint8Array（与契约一致）', ab instanceof Uint8Array && ab.length === 2)

  const abWire = encodeValue(new Uint8Array([1, 2]).buffer) as Record<string, unknown>
  check('D4b 编码一律单键（不带 __lpType）', Object.keys(abWire).join(',') === '__lpBin' && typeof abWire['__lpBin'] === 'string')
  const abBack = decodeValue({ __lpBin: abWire['__lpBin'], __lpType: 'ab' })
  check('D4c 双键 {__lpBin,__lpType:"ab"} 解回 ArrayBuffer', abBack instanceof ArrayBuffer && abBack.byteLength === 2)
  const u8Back = decodeValue({ __lpBin: abWire['__lpBin'] })
  check('D4d 缺省 __lpType 解回 Uint8Array', u8Back instanceof Uint8Array && !(u8Back instanceof ArrayBuffer))
  check('D4e 显式 __lpType=u8 也解回 Uint8Array', decodeValue({ __lpBin: abWire['__lpBin'], __lpType: 'u8' }) instanceof Uint8Array)
  check('D4e2 未知 __lpType 按 Uint8Array（宽松）', decodeValue({ __lpBin: abWire['__lpBin'], __lpType: 'what' }) instanceof Uint8Array)
  let binConflict = false
  try {
    decodeValue({ __lpBin: abWire['__lpBin'], __lpDate: '2026-01-01T00:00:00.000Z' })
  } catch {
    binConflict = true
  }
  check('D4e3 __lpBin 与其它标记键同现要抛错', binConflict)

  const undefBack = roundTrip<unknown>({ a: undefined, b: [undefined, 1] })
  check(
    'D4f undefined 必须保留（不能被 JSON 丢成 null）',
    (undefBack as { a: unknown }).a === undefined &&
      (undefBack as { b: unknown[] }).b[0] === undefined &&
      (undefBack as { b: unknown[] }).b[1] === 1
  )
  check('D4g undefined 的线格式是 {__lpUndef:true}', JSON.stringify(encodeValue(undefined)) === '{"__lpUndef":true}')
  const undefArgs = roundTrip<unknown[]>([1, undefined, 3])
  check('D4h 可变参数里的 undefined 位置不丢', undefArgs.length === 3 && undefArgs[1] === undefined)
  check('D4i 顶层 undefined 往返仍是 undefined', roundTrip<unknown>(undefined) === undefined)
  check('D4j 手工 {__lpUndef:true} 解出 undefined', decodeValue({ __lpUndef: true }) === undefined)
  let badUndef = false
  try {
    decodeValue({ __lpUndef: false })
  } catch {
    badUndef = true
  }
  check('D4k __lpUndef 非 true 抛错', badUndef)

  const date = new Date('2026-12-12T03:04:05.678Z')
  const dateBack = roundTrip(date)
  check('D5 Date 往返', dateBack instanceof Date && dateBack.getTime() === date.getTime())

  const map = new Map<unknown, unknown>([['a', 1], [2, bytes]])
  const mapBack = roundTrip(map)
  check('D6 Map 往返（含二进制值）', mapBack instanceof Map && mapBack.get('a') === 1 && (mapBack.get(2) as Uint8Array)[1] === 1)

  const set = new Set<unknown>([1, 'x', date])
  const setBack = roundTrip(set)
  check('D7 Set 往返', setBack instanceof Set && setBack.size === 3 && setBack.has('x'))

  check('D8 NaN 往返', Number.isNaN(roundTrip(Number.NaN)))
  check('D9 Infinity 往返', roundTrip(Number.POSITIVE_INFINITY) === Number.POSITIVE_INFINITY)
  check('D10 -Infinity 往返', roundTrip(Number.NEGATIVE_INFINITY) === Number.NEGATIVE_INFINITY)
  check('D11 bigint 往返', roundTrip(12345678901234567890n) === 12345678901234567890n)

  interface PlainSample {
    a: number
    b: string
    c: [number, { d: Uint8Array }]
    e: null
    f: boolean
  }
  const plain: PlainSample = { a: 1, b: 'x', c: [1, { d: bytes }], e: null, f: true }
  const plainBack = roundTrip(plain)
  check('D12 普通对象往返', plainBack.c[1].d instanceof Uint8Array && plainBack.b === 'x')

  const tricky = { __lpBin: 'not-really-binary', keep: 1 }
  const trickyBack = roundTrip(tricky)
  check('D13 业务对象自带保留键不被误认', trickyBack.__lpBin === 'not-really-binary' && trickyBack.keep === 1)

  /*
   * `__lpEsc` 的**直接内层**必须不当标记（桥侧自查发现的漏洞）：
   * 用户数据 `{"__lpBin":"x"}` 被编码包成 `{"__lpEsc":{"__lpBin":"x"}}`，
   * 如果内层还按标记解，用户数据会被静默改写成一段二进制。
   */
  const escCases: Array<[string, Record<string, unknown>]> = [
    ['__lpBin', { __lpBin: 'x' }],
    ['__lpType', { __lpType: 'ab' }],
    ['__lpUndef', { __lpUndef: true }],
    ['__lpBigInt', { __lpBigInt: '1' }],
    ['双键', { __lpBin: 'x', __lpType: 'u8' }]
  ]
  for (const [label, original] of escCases) {
    const wire = JSON.parse(JSON.stringify(encodeValue(original))) as Record<string, unknown>
    const inner = wire['__lpEsc'] as Record<string, unknown>
    const restored = decodeValue(wire) as Record<string, unknown>
    const same =
      typeof restored === 'object' &&
      restored !== null &&
      !(restored instanceof Uint8Array) &&
      !(restored instanceof ArrayBuffer) &&
      Object.keys(restored).length === Object.keys(original).length &&
      Object.keys(original).every((key) => restored[key] === original[key])
    check(`D13b __lpEsc 内层不当标记（${label}）`, inner !== undefined && same, JSON.stringify(restored))
  }
  check(
    'D13c __lpEsc 的子孙照常递归解码',
    (decodeValue(JSON.parse(JSON.stringify(encodeValue({ __lpBin: 'x', child: new Uint8Array([7]) })))) as {
      child: Uint8Array
    }).child instanceof Uint8Array
  )
  const escArray = decodeValue(
    JSON.parse(JSON.stringify(encodeValue({ __lpBin: 'x', list: [new Uint8Array([1]), { __lpDate: '2026-01-01T00:00:00.000Z' }] })))
  ) as { list: unknown[] }
  check(
    'D13d __lpEsc 内层数组里的元素照常当标记（数组是子孙，不是直接内层）',
    escArray.list[0] instanceof Uint8Array &&
      // 第二个元素是「自带保留键的业务对象」：编码时包了 __lpEsc，解码必须还原成普通对象，不能变成 Date
      typeof escArray.list[1] === 'object' &&
      escArray.list[1] !== null &&
      !(escArray.list[1] instanceof Date) &&
      (escArray.list[1] as Record<string, unknown>)['__lpDate'] === '2026-01-01T00:00:00.000Z',
    String(escArray.list[0] instanceof Uint8Array)
  )

  /*
   * 孙子层：直接内层是用户对象（`__lpBin` 冲突 → 被转义），但它**下面**的每一层
   * 都必须照常当标记解码 —— Date / Map / Set / undefined / Uint8Array 一个都不能漏。
   */
  const grandchild = decodeValue(
    JSON.parse(
      JSON.stringify(
        encodeValue({
          __lpBin: 'x',
          deep: {
            when: new Date('2026-03-04T05:06:07.000Z'),
            map: new Map([['k', new Uint8Array([3])]]),
            set: new Set([1]),
            nothing: undefined,
            list: [new Uint8Array([2]), new Date('2026-01-01T00:00:00.000Z')]
          }
        })
      )
    )
  ) as {
    __lpBin: string
    deep: { when: Date; map: Map<string, Uint8Array>; set: Set<number>; nothing: unknown; list: unknown[] }
  }
  check(
    'D13e 孙子层照常当标记解码（Date / Map / Set / undefined / 二进制）',
    grandchild.__lpBin === 'x' &&
      grandchild.deep.when instanceof Date &&
      grandchild.deep.when.getTime() === Date.parse('2026-03-04T05:06:07.000Z') &&
      grandchild.deep.map instanceof Map &&
      grandchild.deep.map.get('k') instanceof Uint8Array &&
      grandchild.deep.set instanceof Set &&
      grandchild.deep.nothing === undefined &&
      grandchild.deep.list[0] instanceof Uint8Array &&
      grandchild.deep.list[1] instanceof Date,
    `${grandchild.deep.when instanceof Date}/${grandchild.deep.map instanceof Map}/${grandchild.deep.list[1] instanceof Date}`
  )
  check(
    'D13f 直接内层本身不当标记（孙子的父层是用户对象，不会被解成二进制）',
    typeof grandchild.__lpBin === 'string' && !((grandchild.__lpBin as unknown) instanceof Uint8Array),
    typeof grandchild.__lpBin
  )

  let threw = false
  try {
    encodeValue({ self: undefined, fn: () => 1 })
  } catch {
    threw = true
  }
  check('D14 函数抛错（不静默截断）', threw)

  const circular: Record<string, unknown> = {}
  circular['self'] = circular
  let circularThrew = false
  try {
    encodeValue(circular)
  } catch {
    circularThrew = true
  }
  check('D15 循环引用抛错', circularThrew)

  check('D16 同一对象出现两次不算循环（兄弟引用）', Array.isArray(encodeValue([bytes, bytes])))

  let badBin = false
  try {
    decodeValue({ __lpBin: 42 })
  } catch {
    badBin = true
  }
  check('D17 畸形 __lpBin 抛错', badBin)

  const wire = JSON.stringify(encodeValue(bytes))
  check('D18 线格式是 {__lpBin: base64}', /^\{"__lpBin":"[A-Za-z0-9+/=]+"\}$/.test(wire), wire)

  // 不支持的类型：显式抛错，不静默丢数据
  class Sample {
    value = 1
  }
  const rejects: Array<[string, unknown]> = [
    ['类实例', new Sample()],
    ['Blob', new Blob(['x'])],
    ['File', new File(['x'], 'a.txt')],
    ['RegExp', /x/],
    ['Error', new Error('x')]
  ]
  for (const [label, value] of rejects) {
    let rejected = false
    try {
      encodeValue(value)
    } catch {
      rejected = true
    }
    check(`D19 ${label} 显式抛错（不静默降级）`, rejected)
  }
  check('D19b 原型为 null 的对象算普通对象', JSON.stringify(encodeValue(Object.assign(Object.create(null), { a: 1 }))) === '{"a":1}')

  let badBigInt = false
  try {
    decodeValue({ __lpBigInt: '1.5' })
  } catch {
    badBigInt = true
  }
  check('D20 __lpBigInt 非十进制整数抛错', badBigInt)
  let badNum = false
  try {
    decodeValue({ __lpNum: '1' })
  } catch {
    badNum = true
  }
  check('D21 __lpNum 只认三个字面量', badNum)
}

/* ───────────────────────── E 通道白名单与降级 ───────────────────────── */

async function testDispatch(): Promise<void> {
  clearWebIpcRegistry()
  recordWebIpcRegistration({
    channel: 'test:echo',
    kind: 'invoke',
    listener: (_event: WebIpcEvent, ...args: unknown[]) => args
  })
  recordWebIpcRegistration({
    channel: 'test:progress',
    kind: 'invoke',
    listener: (event: WebIpcEvent, label: unknown) => {
      event.sender.send('test:progress-event', { label })
      return event.sender.id
    }
  })
  recordWebIpcRegistration({ channel: 'test:send', kind: 'send', listener: () => undefined })

  check('E1 注册表能列出来', listWebIpcChannels().includes('test:echo'))
  check('E2 未知通道不通过白名单', !isRegisteredWebChannel('test:nope'))

  const sender = createWebSender(1_000_000_001, () => undefined, () => true)
  let unknownThrew = false
  try {
    // 白名单在 dispatch 层也要成立：不能因为 route 层漏判就放行
    await invokeWebChannel('test:nope', [], sender)
  } catch {
    unknownThrew = true
  }
  check('E3 dispatch 层拒绝未知通道', unknownThrew)

  let kindThrew = false
  try {
    await invokeWebChannel('test:send', [], sender)
  } catch {
    kindThrew = true
  }
  check('E4 invoke 通道不接受 send 注册', kindThrew)

  const received: Array<[string, unknown]> = []
  const pushSender = createWebSender(1_000_000_002, (channel, payload) => received.push([channel, payload]), () => true)
  const id = await invokeWebChannel('test:progress', ['hi'], pushSender)
  check('E5 假 sender 能收事件', received.length === 1 && received[0]?.[0] === 'test:progress-event')
  check('E6 假 sender 有 id', typeof id === 'number' && id >= 1_000_000_000, String(id))

  check('E7 窗口控制通道在降级名单', WEB_UNSUPPORTED_CHANNELS.has(IPC.windowClose) && WEB_UNSUPPORTED_CHANNELS.has(IPC.windowMinimize))
  check('E8 弹对话框通道在降级名单', WEB_UNSUPPORTED_CHANNELS.has(IPC.sourcesMountLocal) && WEB_UNSUPPORTED_CHANNELS.has(IPC.cacheChoose))
  check('E9 宿主路径通道在降级名单', WEB_UNSUPPORTED_CHANNELS.has(IPC.openFolder) && WEB_UNSUPPORTED_CHANNELS.has(IPC.logExport))
  check('E10 服务启停只在桌面端可用', WEB_UNSUPPORTED_CHANNELS.has(IPC.webServerStart) && WEB_UNSUPPORTED_CHANNELS.has(IPC.webServerStop))
  check('E11 读书必需通道不在降级名单', !WEB_UNSUPPORTED_CHANNELS.has(IPC.pagesGet) && !WEB_UNSUPPORTED_CHANNELS.has(IPC.libraryList) && !WEB_UNSUPPORTED_CHANNELS.has(IPC.novelChapter))
  check('E12 降级文案固定', WEB_UNSUPPORTED_MESSAGE === 'Web 访问下不支持该操作')

  /*
   * 全量核对：`main/ipc/*.ts` + `main/plugins/ipc.ts` 里凡是 handler 内部会碰
   * `dialog.*` / `shell.*` / `app.relaunch|exit|quit` 的通道，一个都不能漏 ——
   * 漏一个就是远程能在主机桌面上弹窗 / 重启应用。
   */
  const mustBeDenied: string[] = [
    IPC.windowMinimize,
    IPC.windowToggleMaximize,
    IPC.windowClose,
    IPC.windowSetThemeSource,
    IPC.windowToggleFullScreen,
    IPC.windowIsFullScreen,
    IPC.sourcesMountLocal, // dialog.showOpenDialog
    IPC.cacheChoose, // dialog.showOpenDialog
    IPC.cacheMove, // app.relaunch + app.quit
    IPC.dataChooseLocation, // dialog.showOpenDialog
    IPC.dataMigrate, // 把整库拷到任意目标目录
    IPC.dataRelaunch, // app.relaunch + app.exit
    IPC.dataBackupReveal, // shell.showItemInFolder
    IPC.dataBackupRestore, // app.relaunch + app.exit
    IPC.openFolder, // shell.openPath
    IPC.logExport, // dialog.showSaveDialog
    IPC.libraryImport, // 浏览器拿不到宿主路径
    IPC.annotationsExport, // dialog.showSaveDialog
    IPC.dictionaryChooseDir, // dialog.showOpenDialog
    IPC.audioAdd, // dialog.showOpenDialog
    IPC.notesChooseObsidianDir, // dialog.showOpenDialog
    IPC.pdfInsertPick, // dialog.showOpenDialog
    IPC.coverPickCustom, // dialog.showOpenDialog
    IPC.fontsImport, // FontService.import → dialog.showOpenDialog
    IPC.plugins.openDir, // shell.openPath
    IPC.webServerStart,
    IPC.webServerStop,
    IPC.webServerRegenerateToken
  ]
  const missing = mustBeDenied.filter((channel) => !WEB_UNSUPPORTED_CHANNELS.has(channel))
  check('E12b 降级名单覆盖全部会弹窗 / 重启 / 搬库的通道', missing.length === 0, missing.join(','))
  check('E12c 降级名单没有误伤 settings:set（它只改窗口标题）', !WEB_UNSUPPORTED_CHANNELS.has(IPC.settingsSet))

  const dead = createWebSender(1_000_000_003, () => {
    throw new Error('不该发')
  }, () => false)
  check('E13 已销毁的 sender 不发事件', (dead.send('x', 1), dead.isDestroyed()))

  /* ── 只读模式（WP-E）：invoke / send 双路径 + settings:set 键级过滤 ── */
  let listCalls = 0
  let tagCalls = 0
  let savedPatch: unknown = null
  let progressSendCalls = 0
  recordWebIpcRegistration({
    channel: IPC.libraryList,
    kind: 'invoke',
    listener: () => {
      listCalls += 1
      return []
    }
  })
  recordWebIpcRegistration({
    channel: IPC.tagsCreate,
    kind: 'invoke',
    listener: () => {
      tagCalls += 1
      return { id: 't1' }
    }
  })
  recordWebIpcRegistration({
    channel: IPC.settingsSet,
    kind: 'invoke',
    listener: (_event: WebIpcEvent, patch: unknown) => {
      savedPatch = patch
      return true
    }
  })
  recordWebIpcRegistration({
    channel: IPC.librarySaveProgress,
    kind: 'send',
    listener: () => {
      progressSendCalls += 1
    }
  })
  recordWebIpcRegistration({
    channel: 'test:write-send',
    kind: 'send',
    listener: () => undefined
  })

  check('E14 只读白名单：查询/进度/显示设置通道放行',
    isWebReadOnlyInvokeAllowed(IPC.libraryList) &&
      isWebReadOnlyInvokeAllowed(IPC.librarySaveProgress) &&
      isWebReadOnlyInvokeAllowed(IPC.settingsSet) &&
      isWebReadOnlySendAllowed(IPC.librarySaveProgress))
  check('E14b 只读白名单：写库/改服务/凭据通道拒绝',
    !isWebReadOnlyInvokeAllowed(IPC.tagsCreate) &&
      !isWebReadOnlyInvokeAllowed(IPC.libraryDeleteBook) &&
      !isWebReadOnlyInvokeAllowed(IPC.webServerStart) &&
      !isWebReadOnlyInvokeAllowed(IPC.appLockUnlock) &&
      !isWebReadOnlySendAllowed(IPC.tagsCreate))

  const roSender = createWebSender(1_000_000_004, () => undefined, () => true)
  await invokeWebChannel(IPC.libraryList, [], roSender, true)
  check('E15 只读下查询通道真正到达 handler', listCalls === 1)

  let blockedCode: string | null = null
  try {
    await invokeWebChannel(IPC.tagsCreate, [{ name: 'x' }], roSender, true)
  } catch (error) {
    blockedCode = (error as { code?: string }).code ?? null
  }
  check('E16 只读下写通道被拒且带稳定 code', blockedCode === WEB_READONLY_ERROR_CODE, String(blockedCode))
  check('E16b 被拒写通道没有到达 handler', tagCalls === 0)

  // settings:set：纯显示键放行且参数被规范化为过滤后的 patch
  const displayPatch = { appTheme: 'dark', readerZoom: 1.2, webAccessMode: 'readonly' }
  const filtered = filterReadOnlySettingsPatch(displayPatch)
  check('E17 显示键过滤：混入非显示键时整批拒绝', filtered.ok === false && filtered.rejectedKey === 'webAccessMode')
  const onlyDisplay = { appTheme: 'dark', readerZoom: 1.2 }
  const filteredOk = filterReadOnlySettingsPatch(onlyDisplay)
  check(
    'E17b 纯显示键通过且不丢键',
    filteredOk.ok === true &&
      filteredOk.patch !== null &&
      Object.keys(filteredOk.patch).length === 2
  )

  await invokeWebChannel(IPC.settingsSet, [{ appTheme: 'dark', readerZoom: 1.2 }], roSender, true)
  check('E18 只读下 settings:set 仅显示键到达 handler',
    savedPatch !== null &&
      typeof savedPatch === 'object' &&
      Object.keys(savedPatch as Record<string, unknown>).length === 2)

  let settingsBlocked = false
  try {
    await invokeWebChannel(IPC.settingsSet, [{ webServerEnabled: true }], roSender, true)
  } catch (error) {
    settingsBlocked = (error as { code?: string }).code === WEB_READONLY_ERROR_CODE
  }
  check('E18b 只读下 settings:set 改服务开关被拒', settingsBlocked)

  // send 路径
  sendWebChannel(IPC.librarySaveProgress, ['b1', {}], roSender, true)
  check('E19 只读下进度 send 放行', progressSendCalls === 1)
  let sendBlocked = false
  try {
    sendWebChannel('test:write-send', [{ name: 'x' }], roSender, true)
  } catch (error) {
    sendBlocked = (error as { code?: string }).code === WEB_READONLY_ERROR_CODE
  }
  check('E19b 只读下写 send 被拒', sendBlocked)

  // full 模式（默认）行为不变：写通道照常到达
  await invokeWebChannel(IPC.tagsCreate, [{ name: 'y' }], roSender, false)
  check('E20 full 模式不拦截写通道', tagCalls === 1)

  // 显示键集合本身的边界：主题/字号在，服务/同步/凭据不在
  check(
    'E21 显示键集合覆盖主题与阅读偏好、排除服务与同步',
    WEB_READONLY_SETTING_KEYS.has('appTheme') &&
      WEB_READONLY_SETTING_KEYS.has('novelFontSize') &&
      WEB_READONLY_SETTING_KEYS.has('readerTextRules') &&
      !WEB_READONLY_SETTING_KEYS.has('webAccessMode') &&
      !WEB_READONLY_SETTING_KEYS.has('syncEnabled') &&
      !WEB_READONLY_SETTING_KEYS.has('notesObsidianDir')
  )

  clearWebIpcRegistry()
}

/* ───────────────────────── F 真实 HTTP ───────────────────────── */

interface Harness {
  server: WebServer
  base: string
  token: string
  close: () => Promise<unknown>
}

async function startHarness(options: {
  bind?: '127.0.0.1' | '0.0.0.0'
  saveToken?: (token: string) => boolean
  withBridge?: boolean
  initialToken?: string | null
  accessMode?: 'full' | 'readonly'
} = {}): Promise<Harness> {
  const root = mkdtempSync(path.join(tmpdir(), 'lp-web-'))
  const rendererDir = path.join(root, 'renderer')
  mkdirSync(path.join(rendererDir, 'assets'), { recursive: true })
  writeFileSync(path.join(rendererDir, 'index.html'), ELECTRON_INDEX_HTML, 'utf8')
  writeFileSync(path.join(rendererDir, 'assets', 'index-abc.js'), 'export const ok = 1\n', 'utf8')
  const bridgeFile = path.join(root, 'bridge.js')
  if (options.withBridge !== false) writeFileSync(bridgeFile, 'window.__lpBridge = true\n', 'utf8')

  let stored: string | null = options.initialToken ?? null
  const settings: WebServerSettings = {
    enabled: true,
    port: 0,
    bind: options.bind ?? '127.0.0.1',
    accessMode: options.accessMode ?? 'full'
  }
  const server = new WebServer({
    settings: () => settings,
    getToken: () => stored,
    saveToken: (token) => {
      if (options.saveToken !== undefined) {
        const ok = options.saveToken(token)
        if (ok) stored = token
        return ok
      }
      stored = token
      return true
    },
    rendererDir: () => rendererDir,
    bridgeFile: () => (options.withBridge === false ? null : bridgeFile),
    protocols: new Map([
      [
        'lpcover',
        (request: Request) =>
          new Response(`cover:${new URL(request.url).pathname}:${request.headers.get('range') ?? 'none'}`, {
            status: 200,
            headers: { 'Content-Type': 'text/plain' }
          })
      ],
      ['lpcomic', () => new Response(null, { status: 304, headers: { ETag: '"x-1"' } })],
      [
        'lpplugin',
        (request: Request) => {
          const url = new URL(request.url)
          return new Response(`${url.hostname}|${url.pathname}`, { status: 200 })
        }
      ]
    ])
  })
  const status = await server.start()
  const token = stored ?? ''
  return {
    server,
    base: `http://127.0.0.1:${status.port}`,
    token,
    close: () => server.stop()
  }
}

async function login(harness: Harness): Promise<string> {
  const response = await fetch(`${harness.base}/__auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: harness.token })
  })
  const setCookie = response.headers.get('set-cookie')
  if (setCookie === null) throw new Error('登录没有返回 Set-Cookie')
  return setCookie.split(';')[0]!
}

async function testHttp(): Promise<void> {
  const harness = await startHarness()
  try {
    check('F1 首次启动自动生成 5 位数字令牌', /^[0-9]{5}$/.test(harness.token), harness.token)
    const legacy = await startHarness({ initialToken: 'f'.repeat(32) })
    try {
      check('F1b 旧版 32 位令牌在启动时迁移为 5 位数字', /^[0-9]{5}$/.test(legacy.token), legacy.token)
    } finally {
      await legacy.close()
    }
    const status = harness.server.status()
    check('F2 status 形状', status.running && status.enabled && Array.isArray(status.urls) && status.lastError === null)
    check('F3 127.0.0.1 只给回环地址', status.urls.length === 1 && status.urls[0] === `http://127.0.0.1:${status.port}/`)
    check('F4 本机窗口能读到令牌', status.token === harness.token)

    const anon = await fetch(`${harness.base}/`, { redirect: 'manual' })
    check('F5 未登录页面 302 到 /login', anon.status === 302 && (anon.headers.get('location') ?? '').startsWith('/login'))
    const anonApi = await fetch(`${harness.base}/__ipc/invoke`, { method: 'POST', body: '{}' })
    check('F6 未登录 invoke 401', anonApi.status === 401)
    const anonHealth = await fetch(`${harness.base}/__ipc/health`)
    check('F6b 未登录探针 401（桥据此判掉登录）', anonHealth.status === 401)
    const anonProtocol = await fetch(`${harness.base}/__lp/lpcover/cover/x`)
    check('F7 未登录协议桥 401', anonProtocol.status === 401)
    const anonStatic = await fetch(`${harness.base}/assets/index-abc.js`, { redirect: 'manual' })
    check('F8 未登录静态资源也 302', anonStatic.status === 302)
    const loginPage = await fetch(`${harness.base}/login`)
    const loginHtml = await loginPage.text()
    check('F9 /login 匿名可访问', loginPage.status === 200 && loginHtml.includes('/__auth/login'))
    check(
      'F9b 匿名登录页带直达脚本（#/p= → JSON POST → replaceState）',
      loginHtml.includes('function readDirectToken()') &&
        loginHtml.includes("fetch('/__auth/login'") &&
        loginHtml.includes('window.history.replaceState')
    )

    const cookie = await login(harness)
    check('F12 登录成功发会话 Cookie', cookie.startsWith(`${WEB_COOKIE_NAME}=`))

    const health = await fetch(`${harness.base}/__ipc/health`, { headers: { cookie } })
    check('F12b 已登录探针 2xx', health.ok && health.status === 200)
    check('F12c 探针不返回 body', (await health.text()).length === 0)

    const index = await fetch(`${harness.base}/`, { headers: { cookie } })
    const html = await index.text()
    check('F13 已登录拿到 index.html', index.status === 200 && html.includes('<div id="root">'))
    check('F14 响应里的 CSP 是 Web 版', html.includes(WEB_CSP) && !html.includes('lpcomic:'))
    check('F15 响应里注入了桥', html.includes(BRIDGE_TAG))
    const bridge = await fetch(`${harness.base}/__bridge.js`, { headers: { cookie } })
    check('F16 桥脚本可取', bridge.status === 200 && (await bridge.text()).includes('__lpBridge'))
    const asset = await fetch(`${harness.base}/assets/index-abc.js`, { headers: { cookie } })
    check(
      'F17 静态资源带正确 MIME',
      asset.status === 200 && (asset.headers.get('content-type') ?? '').includes('text/javascript')
    )
    const traversal = await fetch(`${harness.base}/assets/%2e%2e%2f%2e%2e%2fsecret.txt`, { headers: { cookie } })
    check('F18 编码后的穿越被拒', traversal.status === 404)
    const traversal2 = await fetch(`${harness.base}/../package.json`, { headers: { cookie } })
    check('F19 明文穿越被拒', traversal2.status === 404 || traversal2.status === 400)
    const missing = await fetch(`${harness.base}/assets/nope.js`, { headers: { cookie } })
    check('F20 不存在的资源 404', missing.status === 404)

    const method = await fetch(`${harness.base}/__ipc/invoke`, { method: 'GET', headers: { cookie } })
    check('F21 方法不符 405', method.status === 405)

    // 协议桥
    const cover = await fetch(`${harness.base}/__lp/lpcover/cover/book-1?w=320`, {
      headers: { cookie, range: 'bytes=0-10' }
    })
    const coverBody = await cover.text()
    check(
      'F22 协议桥还原 URL 并转发 Range',
      cover.status === 200 && coverBody === 'cover:/book-1:bytes=0-10',
      coverBody
    )
    const notModified = await fetch(`${harness.base}/__lp/lpcomic/page/book-1/0`, { headers: { cookie } })
    check('F23 协议 handler 的 304 原样回', notModified.status === 304)
    const unknownScheme = await fetch(`${harness.base}/__lp/lpfont/font/x`, { headers: { cookie } })
    check('F24 未注册协议 404', unknownScheme.status === 404)
    const headProtocol = await fetch(`${harness.base}/__lp/lpcover/cover/book-1`, { method: 'HEAD', headers: { cookie } })
    check('F25 协议桥支持 HEAD', headProtocol.status === 200)
    const plugin = await fetch(`${harness.base}/__lp/lpplugin/MyPlugin/Sub/Icon.PNG`, { headers: { cookie } })
    const pluginBody = await plugin.text()
    check(
      'F25b 协议桥保 host / path 大小写（插件 id 与相对路径）',
      plugin.status === 200 && pluginBody === 'MyPlugin|/Sub/Icon.PNG',
      pluginBody
    )

    // IPC
    recordWebIpcRegistration({ channel: 'test:echo', kind: 'invoke', listener: (_e, ...args) => args })
    recordWebIpcRegistration({
      channel: 'test:bytes',
      kind: 'invoke',
      listener: (_e, payload: unknown) => ({
        bytes: payload,
        when: new Date('2026-01-02T03:04:05.000Z'),
        map: new Map([['k', 1]]),
        set: new Set(['a'])
      })
    })
    recordWebIpcRegistration({
      channel: 'test:progress',
      kind: 'invoke',
      listener: (event) => {
        event.sender.send('test:progress-event', { step: 1 })
        return 'done'
      }
    })
    recordWebIpcRegistration({
      channel: 'test:boom',
      kind: 'invoke',
      listener: () => {
        throw new Error('读取 D:\\library\\books\\secret.cbz 失败')
      }
    })
    recordWebIpcRegistration({ channel: IPC.windowClose, kind: 'send', listener: () => undefined })
    recordWebIpcRegistration({ channel: IPC.sourcesMountLocal, kind: 'invoke', listener: () => null })
    recordWebIpcRegistration({ channel: 'test:send', kind: 'send', listener: () => undefined })

    const invoke = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:echo', args: [1, 'two', { __lpBin: Buffer.from([1, 2, 3]).toString('base64') }] })
    })
    const invokeJson = (await invoke.json()) as { ok: boolean; value: unknown[] }
    const echoed = invokeJson.value.map((item) => decodeValue(item)) as unknown[]
    check('F26 invoke 往返', invoke.status === 200 && invokeJson.ok && echoed[0] === 1 && echoed[1] === 'two')
    check('F27 二进制载荷过 invoke', echoed[2] instanceof Uint8Array && (echoed[2] as Uint8Array)[2] === 3)

    const bytes = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:bytes', args: [{ __lpBin: Buffer.from([9]).toString('base64') }] })
    })
    const bytesJson = (await bytes.json()) as { ok: boolean; value: Record<string, unknown> }
    const decoded = decodeValue(bytesJson.value) as { bytes: Uint8Array; when: Date; map: Map<string, number>; set: Set<string> }
    check(
      'F28 返回值里的二进制 / 日期 / Map / Set 都能还原',
      decoded.bytes instanceof Uint8Array && decoded.when instanceof Date && decoded.map instanceof Map && decoded.set instanceof Set,
      JSON.stringify(bytesJson.value)
    )

    const unknown = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'evil:channel', args: [] })
    })
    check('F29 未注册通道 400（不许构造任意 channel）', unknown.status === 400)

    const badBody = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ args: [] })
    })
    check('F30 缺 channel 400', badBody.status === 400)

    const badArgs = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:echo', args: { not: 'array' } })
    })
    check('F31 args 不是数组 400', badArgs.status === 400)

    const boom = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:boom', args: [] })
    })
    const boomJson = (await boom.json()) as { ok: boolean; message: string }
    check(
      'F32 handler 报错转 ok:false 且擦掉主机路径',
      boom.status === 200 && boomJson.ok === false && !boomJson.message.includes('D:\\') && boomJson.message.includes('<路径>'),
      boomJson.message
    )

    const send = await fetch(`${harness.base}/__ipc/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:send', args: [] })
    })
    check('F33 send 成功 204', send.status === 204)
    const denied = await fetch(`${harness.base}/__ipc/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: IPC.windowClose, args: [] })
    })
    const deniedJson = (await denied.json()) as { ok: boolean; message: string }
    check(
      'F34 降级通道显式失败（不静默 no-op）',
      denied.status === 403 && deniedJson.message === WEB_UNSUPPORTED_MESSAGE,
      JSON.stringify(deniedJson)
    )
    const deniedInvoke = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: IPC.sourcesMountLocal, args: [] })
    })
    const deniedInvokeJson = (await deniedInvoke.json()) as { ok: boolean; message: string }
    check('F35 invoke 降级通道回 ok:false', deniedInvokeJson.ok === false && deniedInvokeJson.message === WEB_UNSUPPORTED_MESSAGE)

    const tooBig = await fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:echo', args: ['x'.repeat(9 * 1024 * 1024)] })
    })
    check('F36 请求体超过 8MB 被拒', tooBig.status === 413)

    // SSE：先建连接，再触发一次带事件回推的 invoke
    const controller = new AbortController()
    const sse = await fetch(`${harness.base}/__ipc/events`, { headers: { cookie }, signal: controller.signal })
    check('F37 SSE 握手', sse.status === 200 && (sse.headers.get('content-type') ?? '').includes('text/event-stream'))
    const reader = sse.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const firstChunk = await reader.read()
    buffer += decoder.decode(firstChunk.value)
    check('F38 SSE 首包是注释 + retry', buffer.includes(': connected') && buffer.includes('retry:'))

    const progress = fetch(`${harness.base}/__ipc/invoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:progress', args: [] })
    })
    const deadline = Date.now() + 5000
    let eventLine = ''
    while (Date.now() < deadline && !eventLine.includes('test:progress-event')) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value)
      eventLine = buffer
    }
    await progress
    const dataLine = eventLine.split('\n').find((line) => line.startsWith('data: ')) ?? ''
    check('F39 事件按 data: {channel, payload} 送达', dataLine.includes('"channel":"test:progress-event"'), dataLine)

    harness.server.broadcast('scan:progress', { done: 1 })
    const broadcastDeadline = Date.now() + 5000
    let sawBroadcast = false
    while (Date.now() < broadcastDeadline && !sawBroadcast) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value)
      sawBroadcast = buffer.includes('"channel":"scan:progress"')
    }
    check('F40 broadcast 能推到浏览器', sawBroadcast)
    controller.abort()

    const logout = await fetch(`${harness.base}/__auth/logout`, { method: 'POST', headers: { cookie } })
    check('F41 登出清 Cookie', logout.status === 204 && (logout.headers.get('set-cookie') ?? '').includes('Max-Age=0'))
    const afterLogout = await fetch(`${harness.base}/`, { headers: { cookie }, redirect: 'manual' })
    check('F42 登出后会话失效', afterLogout.status === 302)

    // 失败退避放在最后：一次失败会把这个 IP 锁 30s（与 OPDS 同口径），不能挡在前面
    const wrong = await fetch(`${harness.base}/__auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'f'.repeat(32) })
    })
    check('F10 错误令牌 401', wrong.status === 401)
    check('F11 失败不发会话 Cookie', wrong.headers.get('set-cookie') === null)
    const blocked = await fetch(`${harness.base}/__auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: harness.token })
    })
    check(
      'F50 失败后进入退避（连正确令牌也 429）',
      blocked.status === 429 && Number(blocked.headers.get('retry-after') ?? '0') > 0,
      `${blocked.status} ${blocked.headers.get('retry-after') ?? ''}`
    )
  } finally {
    await harness.close()
  }
}

async function testHttpEdge(): Promise<void> {
  // 桥缺失：给说明脚本，不 500
  const noBridge = await startHarness({ withBridge: false })
  try {
    const cookie = await login(noBridge)
    const bridge = await fetch(`${noBridge.base}/__bridge.js`, { headers: { cookie } })
    const text = await bridge.text()
    check('F43 桥缺失返回说明脚本', bridge.status === 200 && text.includes('__lpWebBridgeMissing'))
  } finally {
    await noBridge.close()
  }

  // 登录失败退避：同一 IP 连错三次后必须 429
  const throttleHarness = await startHarness()
  try {
    for (let i = 0; i < 1; i += 1) {
      await fetch(`${throttleHarness.base}/__auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: '0'.repeat(32) })
      })
    }
    const blocked = await fetch(`${throttleHarness.base}/__auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: throttleHarness.token })
    })
    check(
      'F44 失败后进入退避（连正确令牌也 429）',
      blocked.status === 429 && Number(blocked.headers.get('retry-after') ?? '0') > 0,
      `${blocked.status} ${blocked.headers.get('retry-after') ?? ''}`
    )
  } finally {
    await throttleHarness.close()
  }

  // 0.0.0.0 且令牌存不进去：拒绝启动
  const server = new WebServer({
    settings: () => ({ enabled: true, port: 0, bind: '0.0.0.0', accessMode: 'full' }),
    getToken: () => null,
    saveToken: () => false,
    rendererDir: () => null,
    bridgeFile: () => null,
    protocols: new Map()
  })
  let refused = false
  try {
    await server.start()
  } catch {
    refused = true
  }
  check('F45 绑定 0.0.0.0 且无法落令牌时拒绝启动', refused && server.status().running === false)
  check('F46 拒绝启动时 lastError 说清原因', (server.status().lastError ?? '').includes('令牌'))

  // 渲染层产物缺失：503 且 lastError 说清
  const noRenderer = new WebServer({
    settings: () => ({ enabled: true, port: 0, bind: '127.0.0.1', accessMode: 'full' }),
    getToken: () => 'a'.repeat(32),
    saveToken: () => true,
    rendererDir: () => null,
    bridgeFile: () => null,
    protocols: new Map()
  })
  const status = await noRenderer.start()
  const cookie = await login({ server: noRenderer, base: `http://127.0.0.1:${status.port}`, token: 'a'.repeat(32), close: () => noRenderer.stop() })
  const response = await fetch(`http://127.0.0.1:${status.port}/`, { headers: { cookie } })
  check('F47 缺渲染层产物 503', response.status === 503)
  check('F48 缺渲染层产物时 lastError 说清', (noRenderer.status().lastError ?? '').includes('out/renderer'))
  await noRenderer.stop()

  // 重新生成令牌：旧会话作废
  const regen = await startHarness()
  try {
    const cookie2 = await login(regen)
    regen.server.regenerateToken()
    const after = await fetch(`${regen.base}/`, { headers: { cookie: cookie2 }, redirect: 'manual' })
    check('F49 重新生成令牌后旧会话失效', after.status === 302)
  } finally {
    await regen.close()
  }
}

/* ───────────────────────── G 设置项 ───────────────────────── */

function testSettings(): void {
  const defaults = defaultSettings() as unknown as Record<string, unknown>
  check('G1 默认关闭', defaults['webServerEnabled'] === false)
  check('G2 默认端口 8790（避开 OPDS 的 8787）', defaults['webPort'] === 8790)
  check('G3 默认只监听回环', defaults['webBind'] === '127.0.0.1')

  const sanitized = sanitizeSettings({
    webServerEnabled: true,
    webPort: 70000,
    webBind: '10.0.0.1'
  }) as unknown as Record<string, unknown>
  check('G4 端口夹到 65535', sanitized['webPort'] === 65535)
  check('G5 非法 bind 回退默认', sanitized['webBind'] === '127.0.0.1')
  const low = sanitizeSettings({ webPort: 80 }) as unknown as Record<string, unknown>
  check('G6 端口夹到 1024', low['webPort'] === 1024)
  const ok = sanitizeSettings({ webServerEnabled: true, webPort: 9000, webBind: '0.0.0.0' }) as unknown as Record<string, unknown>
  check('G7 合法值原样落盘', ok['webServerEnabled'] === true && ok['webPort'] === 9000 && ok['webBind'] === '0.0.0.0')

  const patch = pickSettingsPatch({ webServerEnabled: true, webPort: 9001, webBind: '0.0.0.0' }) as Record<string, unknown>
  check('G8 patch 白名单保留三个键', patch['webServerEnabled'] === true && patch['webPort'] === 9001 && patch['webBind'] === '0.0.0.0')
  const keys = SETTINGS_PATCH_KEYS as readonly string[]
  check('G9 白名单键表同步', keys.includes('webServerEnabled') && keys.includes('webPort') && keys.includes('webBind'))

  check('G10 IPC 通道常量', IPC.webServerStatus === 'web-server:status' && IPC.webServerStart === 'web-server:start' && IPC.webServerStop === 'web-server:stop' && IPC.webServerRegenerateToken === 'web-server:regenerate-token')

  const sample: WebServerStatus = {
    enabled: true,
    running: true,
    bind: '0.0.0.0',
    port: 8790,
    urls: ['http://192.168.1.9:8790/'],
    token: null,
    lastError: null,
    readOnly: false
  }
  check('G11 WebServerStatus 字段齐全', typeof sample.token === 'object' && Array.isArray(sample.urls) && typeof sample.readOnly === 'boolean')

  check('G12 webAccessMode 默认 full', defaults['webAccessMode'] === 'full')
  const roSanitized = sanitizeSettings({ webAccessMode: 'readonly' }) as unknown as Record<string, unknown>
  check('G12b 合法 readonly 原样保留', roSanitized['webAccessMode'] === 'readonly')
  const badMode = sanitizeSettings({ webAccessMode: 'admin' }) as unknown as Record<string, unknown>
  check('G12c 非法 accessMode 回退 full', badMode['webAccessMode'] === 'full')

  const roPatch = pickSettingsPatch({ webAccessMode: 'readonly' }) as Record<string, unknown>
  check('G13 patch 白名单保留 webAccessMode', roPatch['webAccessMode'] === 'readonly')
  const patchKeys = SETTINGS_PATCH_KEYS as readonly string[]
  check('G13b 白名单键表同步 webAccessMode', patchKeys.includes('webAccessMode'))
}

/* ───────────────────────── F2 只读模式 HTTP 端到端 ───────────────────────── */

async function testReadOnlyHttp(): Promise<void> {
  clearWebIpcRegistry()
  recordWebIpcRegistration({
    channel: IPC.libraryList,
    kind: 'invoke',
    listener: () => [{ id: 'b1' }]
  })
  recordWebIpcRegistration({
    channel: IPC.tagsCreate,
    kind: 'invoke',
    listener: () => ({ id: 't1' })
  })
  recordWebIpcRegistration({
    channel: IPC.settingsSet,
    kind: 'invoke',
    listener: (_event: WebIpcEvent, patch: unknown) => patch
  })
  recordWebIpcRegistration({ channel: 'test:write-send', kind: 'send', listener: () => undefined })

  const harness = await startHarness({ accessMode: 'readonly' })
  try {
    check('F50 只读服务 status.readOnly=true', harness.server.status().readOnly === true)
    const cookie = await login(harness)
    const call = async (channel: string, args: unknown[] = []) => {
      const response = await fetch(`${harness.base}/__ipc/invoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ channel, args })
      })
      const json = (await response.json()) as { ok: boolean; code?: string; message?: string }
      return { status: response.status, json }
    }

    const list = await call(IPC.libraryList)
    check('F51 只读 HTTP 查询放行', list.status === 200 && list.json.ok === true)

    const write = await call(IPC.tagsCreate, [{ name: 'x' }])
    check(
      'F52 只读 HTTP 写操作 ok:false 且带稳定 code',
      write.status === 200 && write.json.ok === false && write.json.code === WEB_READONLY_ERROR_CODE,
      JSON.stringify(write.json)
    )

    const badSettings = await call(IPC.settingsSet, [{ webServerEnabled: true }])
    check(
      'F53 只读 HTTP 非显示设置被拒',
      badSettings.json.ok === false && badSettings.json.code === WEB_READONLY_ERROR_CODE
    )

    const goodSettings = await call(IPC.settingsSet, [{ appTheme: 'dark', novelFontSize: 18 }])
    check('F54 只读 HTTP 显示设置放行', goodSettings.json.ok === true)

    // send 路径同样拦截（用一个已注册的 send 写通道，避免 kind 校验先于只读）
    const sendBlocked = await fetch(`${harness.base}/__ipc/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'test:write-send', args: [{ name: 'x' }] })
    })
    const sendJson = (await sendBlocked.json()) as { ok: boolean; code?: string }
    check(
      'F55 只读 HTTP send 写通道被拒（403 + code）',
      sendBlocked.status === 403 && sendJson.ok === false && sendJson.code === WEB_READONLY_ERROR_CODE
    )
  } finally {
    await harness.close()
    clearWebIpcRegistry()
  }
}

/* ───────────────────────── 其它零件 ───────────────────────── */

function testMisc(): void {
  const root = path.join(tmpdir(), 'lp-static-root')
  check('H1 正常相对路径可解析', resolveStaticFile(root, 'assets/a.js') === path.join(root, 'assets', 'a.js'))
  check('H2 明文穿越被拒', resolveStaticFile(root, '../secret.txt') === null)
  check('H3 编码穿越被拒', resolveStaticFile(root, 'assets/%2e%2e/%2e%2e/secret.txt') === null)
  check('H4 反斜杠被拒', resolveStaticFile(root, 'assets\\..\\secret.txt') === null)
  check('H5 空段被拒', resolveStaticFile(root, 'assets//a.js') === null)
  check('H6 NUL 被拒', resolveStaticFile(root, 'assets/a%00.js') === null)
  check('H7 MIME：模块脚本', contentTypeOf('a.mjs').startsWith('text/javascript'))
  check('H8 MIME：未知回落到 octet-stream', contentTypeOf('a.bin') === 'application/octet-stream')

  check('H9 回环只给一个地址', webUrlsOf('127.0.0.1', 8790).join() === 'http://127.0.0.1:8790/')
  const lan = webUrlsOf('0.0.0.0', 8790)
  check('H10 局域网地址都是 IPv4 URL', lan.length > 0 && lan.every((url) => /^http:\/\/\d{1,3}(\.\d{1,3}){3}:8790\/$/.test(url)), lan.join(' '))
  check('H11 局域网地址不含回环', lan.every((url) => !url.includes('127.0.0.1')))

  check('H12 擦除 Windows 盘符路径', scrubHostPaths('读取 D:\\library\\books\\a.cbz 失败') === '读取 <路径> 失败')
  check('H13 擦除 UNC 路径', scrubHostPaths('\\\\share\\books') === '<路径>')
  check('H14 不动 URL', scrubHostPaths('http://192.168.1.9:3000/api') === 'http://192.168.1.9:3000/api')
}

async function main(): Promise<void> {
  testRoutes()
  testAuth()
  testHtml()
  testCodec()
  await testDispatch()
  testMisc()
  testSettings()
  await testHttp()
  await testHttpEdge()
  await testReadOnlyHttp()

  console.log(`\n通过 ${passes} 条，失败 ${failures} 条`)
  console.log(failures === 0 ? '═══ verify:web-server 全部通过 ═══' : '═══ verify:web-server 有失败 ═══')
  if (failures > 0) process.exitCode = 1
}

void main()
