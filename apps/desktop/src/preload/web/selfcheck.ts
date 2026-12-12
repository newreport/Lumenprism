/**
 * Web 桥自检：URL 改写 / 编解码往返 / 错误语义 / 事件 / 全屏 / DOM 补丁。
 *
 * 跑法（仓库根或 apps/desktop 下均可，esbuild 会把 electron alias 到桥上）：
 *   npm run selfcheck:web-bridge -w @lumenprism/desktop
 *
 * 断言失败直接抛错；全部通过时打印一行汇总。
 */

import assert from 'node:assert/strict'

// ⚠️ 必须在桥之前求值：桥在模块初始化时读全局装补丁
import {
  FakeEventSource,
  FakeImage,
  FakeXhr,
  documentRegistrations,
  fakeDocument,
  fakeWindow,
  fireDocument,
  makeResponse,
  navigations,
  net
} from './selfcheck-env'
import { base64ToBytes, bytesToBase64, decodeValue, encodeValue } from './codec'
import { rewriteProtocolUrl, rewriteProtocolUrls } from './rewrite'
import {
  ipcRenderer,
  webUtils,
  LP_WEB_ERROR_CODES,
  OFFLINE_TEXT,
  __LP_WEB_RESET__,
  type LpWebError
} from './electron'
import { CATALOGS } from '../../shared/i18n/runtime'
import { LOCALES } from '../../shared/i18n/types'
// 真实 preload：走 alias 把 electron 换成桥，验证「渲染层 / preload 一行不改」也能跑起来
import '../index'

let passed = 0

function check(name: string, fn: () => void): void {
  fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

async function checkAsync(name: string, fn: () => Promise<void>): Promise<void> {
  await fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

function jsonResponse(value: unknown): ReturnType<typeof makeResponse> {
  return makeResponse(200, 'http://192.168.1.10:8080/__ipc/invoke', JSON.stringify(value))
}

/* ── 1. 协议 URL 改写 ───────────────────────────────────────────────────── */

check('协议 URL 改写：五种协议 + host/path/query 保留', () => {
  assert.equal(rewriteProtocolUrl('lpcover://cover/abc'), '/__lp/lpcover/cover/abc')
  assert.equal(rewriteProtocolUrl('lpcomic://page/b1/12?v=1-2-3'), '/__lp/lpcomic/page/b1/12?v=1-2-3')
  assert.equal(rewriteProtocolUrl('lpaudio://track/b1/t1'), '/__lp/lpaudio/track/b1/t1')
  assert.equal(rewriteProtocolUrl('lpfont://font/f1'), '/__lp/lpfont/font/f1')
  assert.equal(rewriteProtocolUrl('lpplugin://MyPlugin/icon.png'), '/__lp/lpplugin/MyPlugin/icon.png')
  // host 大小写必须原样（插件 id = 目录名，区分大小写；用 new URL() 会被小写化）
  assert.equal(rewriteProtocolUrl('lpplugin://AbC/x'), '/__lp/lpplugin/AbC/x')
  // 空 host
  assert.equal(rewriteProtocolUrl('lpcover:///x'), '/__lp/lpcover//x')
  // 百分号编码与 hash 原样
  assert.equal(rewriteProtocolUrl('lpcomic://page/b%20k/0?v=a%2Fb#h'), '/__lp/lpcomic/page/b%20k/0?v=a%2Fb#h')
})

check('协议 URL 改写：query / hash / 百分号编码原样透传，不二次编解码', () => {
  // 纯子串替换：`scheme://` 之后的一切逐字节原样，没有 encodeURI / decodeURIComponent
  const cases: Array<[string, string]> = [
    ['lpcover://cover/abc?v=1#frag', '/__lp/lpcover/cover/abc?v=1#frag'],
    ['lpcomic://page/b1/12?v=1024-1731000000-36', '/__lp/lpcomic/page/b1/12?v=1024-1731000000-36'],
    ['lpcomic://page/%E4%B9%A6%201/0?v=a%2Fb%26c', '/__lp/lpcomic/page/%E4%B9%A6%201/0?v=a%2Fb%26c'],
    ['lpcover://cover/a+b?x=%20%23', '/__lp/lpcover/cover/a+b?x=%20%23'],
    ['lpplugin://My.Plugin/v1.2/icon@2x.png?size=2#x', '/__lp/lpplugin/My.Plugin/v1.2/icon@2x.png?size=2#x'],
    ['lpaudio://track/b%2Ft/t%2F1', '/__lp/lpaudio/track/b%2Ft/t%2F1'],
    ['lpfont://font/%E5%AD%97%E4%BD%93', '/__lp/lpfont/font/%E5%AD%97%E4%BD%93']
  ]
  for (const [input, expected] of cases) {
    assert.equal(rewriteProtocolUrl(input), expected, input)
    // 幂等：改写结果不能再被改一次（主进程还原时不会二次编码）
    assert.equal(rewriteProtocolUrl(expected), expected, `幂等：${expected}`)
  }
})

check('协议 URL 改写：不误伤普通字符串', () => {
  assert.equal(rewriteProtocolUrl('lpcoverx://a'), 'lpcoverx://a')
  assert.equal(rewriteProtocolUrl('http://192.168.1.10/lpcover://y'), 'http://192.168.1.10/lpcover://y')
  assert.equal(rewriteProtocolUrl('前缀 lpcover://y'), '前缀 lpcover://y')
  assert.equal(rewriteProtocolUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA')
  assert.equal(rewriteProtocolUrl('abc'), 'abc')
  assert.equal(rewriteProtocolUrl(''), '')
  // base64 字母表里有 `/` 没有 `:`，不会被判成协议
  assert.equal(rewriteProtocolUrl('lpcover+/x'), 'lpcover+/x')
})

check('深度改写：嵌套对象 / 数组 / Map value / Set，二进制与 Date 不动', () => {
  const bytes = new Uint8Array([1, 2, 3])
  const date = new Date('2026-01-02T03:04:05.000Z')
  const input = {
    cover: 'lpcover://cover/a',
    list: [{ url: 'lpcomic://page/a/0' }, '普通字符串'] as unknown[],
    map: new Map<string, unknown>([['k', 'lpfont://font/f']]),
    set: new Set<string>(['lpaudio://track/a/t']),
    bytes,
    date,
    num: 1,
    nil: null
  }
  const out = rewriteProtocolUrls(input)
  assert.equal(out.cover, '/__lp/lpcover/cover/a')
  assert.deepEqual(out.list[0], { url: '/__lp/lpcomic/page/a/0' })
  assert.equal(out.list[1], '普通字符串')
  assert.equal(out.map.get('k'), '/__lp/lpfont/font/f')
  assert.deepEqual(Array.from(out.set), ['/__lp/lpaudio/track/a/t'])
  assert.equal(out.bytes, bytes)
  assert.equal(out.date, date)
  assert.equal(out.num, 1)
  assert.equal(out.nil, null)
})

/* ── 2. 编解码往返 ──────────────────────────────────────────────────────── */

check('base64：往返一致', () => {
  const bytes = new Uint8Array([0, 1, 127, 128, 255])
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes)
  assert.equal(bytesToBase64(new Uint8Array(0)), '')
  assert.deepEqual(base64ToBytes(''), new Uint8Array(0))
})

check('编解码：3MB 整页图片往返（分块，不爆栈）', () => {
  const size = 3 * 1024 * 1024
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i += 1) bytes[i] = (i * 31) % 256
  const encoded = encodeValue(bytes) as Record<string, unknown>
  // 编码侧必须是**单键** —— 主进程识别标记包装的规则是「恰好一个自有键」
  assert.deepEqual(Object.keys(encoded), ['__lpBin'])
  const decoded = decodeValue(JSON.parse(JSON.stringify(encoded)))
  assert.ok(decoded instanceof Uint8Array)
  assert.equal(decoded.length, size)
  assert.equal(decoded[0], bytes[0])
  assert.equal(decoded[size - 1], bytes[size - 1])
})

check('编解码：二进制一律发单键 __lpBin，解码兼容 __lpType', () => {
  const raw = new Uint8Array([9, 8, 7])

  // Uint8Array / ArrayBuffer / 其它视图：编码形态完全一致，都是单键
  for (const source of [raw, raw.buffer, new DataView(raw.buffer), new Uint16Array([1, 2])]) {
    const encoded = encodeValue(source) as Record<string, unknown>
    assert.deepEqual(Object.keys(encoded), ['__lpBin'], String(Object.keys(encoded)))
  }

  // 解码：单键 → Uint8Array
  const u8 = decodeValue(JSON.parse(JSON.stringify(encodeValue(raw))))
  assert.ok(u8 instanceof Uint8Array)
  assert.deepEqual(Array.from(u8 as Uint8Array), [9, 8, 7])

  // 解码：ArrayBuffer 编码后也还原成 Uint8Array（两边约定的唯一形态）
  const ab = decodeValue(JSON.parse(JSON.stringify(encodeValue(raw.buffer))))
  assert.ok(ab instanceof Uint8Array)
  assert.deepEqual(Array.from(ab as Uint8Array), [9, 8, 7])

  // 解码：仍兼容主进程可能发的双键形态（__lpType: 'ab' → ArrayBuffer）
  const typed = decodeValue({ __lpBin: bytesToBase64(raw), __lpType: 'ab' })
  assert.ok(typed instanceof ArrayBuffer)
  assert.deepEqual(Array.from(new Uint8Array(typed as ArrayBuffer)), [9, 8, 7])

  // 解码：主进程只写 __lpBin（不带 __lpType）时按 Uint8Array 还原
  const bare = decodeValue({ __lpBin: bytesToBase64(raw) })
  assert.ok(bare instanceof Uint8Array)
})

check('编解码：嵌套对象 + Date + Map + Set + undefined + NaN 往返', () => {
  const input = {
    bytes: new Uint8Array([1, 2, 3]),
    date: new Date('2026-03-04T05:06:07.000Z'),
    map: new Map<string, unknown>([
      ['a', new Uint8Array([4])],
      ['b', new Date('2020-01-01T00:00:00.000Z')]
    ]),
    set: new Set<unknown>([1, 'x', new Uint8Array([5])]),
    nested: { deep: [{ when: new Date('1999-12-31T23:59:59.000Z') }] },
    undef: undefined,
    nan: Number.NaN,
    inf: Number.POSITIVE_INFINITY,
    plain: 'lpcover://cover/keep'
  }
  const out = decodeValue(JSON.parse(JSON.stringify(encodeValue(input)))) as typeof input

  assert.deepEqual(out.bytes, new Uint8Array([1, 2, 3]))
  assert.ok(out.date instanceof Date)
  assert.equal(out.date.toISOString(), '2026-03-04T05:06:07.000Z')
  assert.ok(out.map instanceof Map)
  assert.deepEqual(out.map.get('a'), new Uint8Array([4]))
  assert.ok(out.map.get('b') instanceof Date)
  assert.ok(out.set instanceof Set)
  assert.equal(out.set.size, 3)
  assert.ok(out.nested.deep[0]?.when instanceof Date)
  assert.equal('undef' in out, true)
  assert.equal(out.undef, undefined)
  assert.ok(Number.isNaN(out.nan))
  assert.equal(out.inf, Number.POSITIVE_INFINITY)
  assert.equal(out.plain, 'lpcover://cover/keep')
})

check('编解码：带 __lp* 键的普通对象转义后还原', () => {
  const input = { __lpBin: 'not-really-binary', keep: 1 }
  const encoded = encodeValue(input) as { __lpEsc: Record<string, unknown> }
  assert.ok('__lpEsc' in encoded)
  const out = decodeValue(JSON.parse(JSON.stringify(encoded))) as typeof input
  assert.deepEqual(out, input)

  // 自有键**全是**保留键的用户对象：转义后内层不能再被当成标记
  for (const tricky of [
    { __lpBin: 'x' },
    { __lpType: 'ab' },
    { __lpUndef: true },
    { __lpBigInt: '1' },
    { __lpBin: 'x', __lpType: 'ab' }
  ]) {
    const enc = encodeValue(tricky) as Record<string, unknown>
    assert.deepEqual(Object.keys(enc), ['__lpEsc'], JSON.stringify(tricky))
    assert.deepEqual(decodeValue(JSON.parse(JSON.stringify(enc))), tricky, JSON.stringify(tricky))
  }

  // D13c：__lpEsc 内层**只有直接那一层**不当标记，子属性照常递归当标记解码
  const b64 = bytesToBase64(new Uint8Array([1, 2, 3]))
  const innerObj = decodeValue({
    __lpEsc: {
      __lpBin: 'not-really-binary',
      child: { __lpBin: b64 },
      list: [{ __lpDate: '2026-01-01T00:00:00.000Z' }]
    }
  }) as { __lpBin: string; child: Uint8Array; list: Date[] }
  // 直接内层：普通对象，`__lpBin` 保持字符串，不被解成二进制
  assert.equal(innerObj.__lpBin, 'not-really-binary')
  // 子属性：正常当标记解码
  assert.ok(innerObj.child instanceof Uint8Array)
  assert.deepEqual(Array.from(innerObj.child), [1, 2, 3])
  assert.ok(innerObj.list[0] instanceof Date)
  assert.equal(innerObj.list[0]?.toISOString(), '2026-01-01T00:00:00.000Z')

  // D13d：__lpEsc 内层是**数组**时，元素必须照常当标记解码（allowTagBox 不能传进数组）
  const innerArr = decodeValue({
    __lpEsc: [{ __lpBin: b64 }, { __lpUndef: true }, 7]
  }) as unknown[]
  assert.ok(innerArr[0] instanceof Uint8Array)
  assert.deepEqual(Array.from(innerArr[0] as Uint8Array), [1, 2, 3])
  assert.equal(innerArr[1], undefined)
  assert.equal(innerArr.length, 3)
  assert.equal(innerArr[2], 7)

  // 自家 encode 出来的形态同理：保留键对象里嵌二进制 / 日期 / Map 都要正确还原
  const mixed = { __lpType: 'ab', bytes: new Uint8Array([9]), when: new Date('2026-02-02T00:00:00.000Z') }
  const mixedOut = decodeValue(JSON.parse(JSON.stringify(encodeValue(mixed)))) as typeof mixed
  assert.equal(mixedOut.__lpType, 'ab')
  assert.deepEqual(mixedOut.bytes, new Uint8Array([9]))
  assert.ok(mixedOut.when instanceof Date)
})

check('编解码：BigInt 对称往返（单键 __lpBigInt）', () => {
  for (const value of [0n, 1n, -1n, 9007199254740993n, -123456789012345678901234567890n]) {
    const encoded = encodeValue(value) as Record<string, unknown>
    assert.deepEqual(Object.keys(encoded), ['__lpBigInt'])
    assert.equal(encoded.__lpBigInt, value.toString())
    const out = decodeValue(JSON.parse(JSON.stringify(encoded)))
    assert.equal(typeof out, 'bigint')
    assert.equal(out, value)
  }

  // 嵌套位置也要能往返
  const nested = decodeValue(JSON.parse(JSON.stringify(encodeValue({ n: 42n, list: [7n] })))) as {
    n: bigint
    list: bigint[]
  }
  assert.equal(nested.n, 42n)
  assert.equal(nested.list[0], 7n)

  // 形态非法必须抛错，不能静默变成别的值
  assert.throws(() => decodeValue({ __lpBigInt: '12.5' }), /__lpBigInt/)
  assert.throws(() => decodeValue({ __lpBigInt: '1e3' }), /__lpBigInt/)
  assert.throws(() => decodeValue({ __lpBigInt: 'abc' }), /__lpBigInt/)
  assert.throws(() => decodeValue({ __lpBigInt: 42 }), /__lpBigInt/)
})

check('解码：坏数据一律抛错，不按固定顺序猜语义', () => {
  // __lpUndef 只认 true
  assert.throws(() => decodeValue({ __lpUndef: false }), /__lpUndef/)
  assert.throws(() => decodeValue({ __lpUndef: 1 }), /__lpUndef/)
  assert.throws(() => decodeValue({ __lpUndef: 'true' }), /__lpUndef/)
  assert.throws(() => decodeValue({ __lpUndef: null }), /__lpUndef/)

  // __lpNum 只认三个字面量
  assert.throws(() => decodeValue({ __lpNum: 'nan' }), /__lpNum/)
  assert.throws(() => decodeValue({ __lpNum: 0 }), /__lpNum/)

  // 其余单键形态非法
  assert.throws(() => decodeValue({ __lpBin: 42 }), /__lpBin/)
  assert.throws(() => decodeValue({ __lpDate: 20260101 }), /__lpDate/)
  assert.throws(() => decodeValue({ __lpMap: { a: 1 } }), /__lpMap/)
  assert.throws(() => decodeValue({ __lpMap: [[1]] }), /__lpMap/)
  assert.throws(() => decodeValue({ __lpSet: 'x' }), /__lpSet/)

  // 多标记键组合：只允许 __lpBin + __lpType
  const b64 = bytesToBase64(new Uint8Array([1]))
  assert.throws(() => decodeValue({ __lpBin: b64, __lpDate: '2026-01-01T00:00:00.000Z' }), /标记键组合/)
  assert.throws(() => decodeValue({ __lpEsc: {}, __lpBin: b64 }), /标记键组合/)
  assert.throws(() => decodeValue({ __lpBin: b64, __lpType: 'u8', __lpNum: 'NaN' }), /标记键组合/)
  assert.throws(() => decodeValue({ __lpUndef: true, __lpNum: 'NaN' }), /标记键组合/)

  // 唯一合法的双键组合照常解码
  assert.ok(decodeValue({ __lpBin: b64, __lpType: 'ab' }) instanceof ArrayBuffer)
  assert.ok(decodeValue({ __lpBin: b64, __lpType: 'u8' }) instanceof Uint8Array)
  assert.ok(decodeValue({ __lpBin: b64, __lpType: 'whatever' }) instanceof Uint8Array)
})

check('编解码：函数 / Symbol / 类实例 / 循环引用显式抛错，不静默丢数据', () => {
  assert.throws(() => encodeValue(() => undefined))
  assert.throws(() => encodeValue(Symbol('x')))
  class Foo {
    x = 1
  }
  assert.throws(() => encodeValue(new Foo()))

  // 循环引用：必须是可读的错，不是 RangeError 栈溢出
  const cyclic: Record<string, unknown> = { a: 1 }
  cyclic.self = cyclic
  assert.throws(() => encodeValue(cyclic), /循环引用/)
  const cyclicList: unknown[] = []
  cyclicList.push(cyclicList)
  assert.throws(() => encodeValue(cyclicList), /循环引用/)
  const cyclicMap = new Map<string, unknown>()
  cyclicMap.set('self', cyclicMap)
  assert.throws(() => encodeValue(cyclicMap), /循环引用/)

  // DAG（同一个对象被引用两次）不是环：必须照常编码两次
  const shared = { n: 1 }
  const dag = decodeValue(JSON.parse(JSON.stringify(encodeValue({ x: shared, y: shared })))) as {
    x: { n: number }
    y: { n: number }
  }
  assert.deepEqual(dag.x, { n: 1 })
  assert.deepEqual(dag.y, { n: 1 })
})

/* ── 3. invoke 传输与错误语义 ───────────────────────────────────────────── */

await checkAsync('invoke：请求体 {channel,args} + 参数按 codec 编码', async () => {
  net.calls.length = 0
  net.handler = async () => jsonResponse({ ok: true, value: null })
  await ipcRenderer.invoke('pages:get-page', 'book-1', new Uint8Array([1, 2]))
  const call = net.calls[0]
  assert.equal(call?.url, '/__ipc/invoke')
  assert.equal(call?.init?.method, 'POST')
  const body = JSON.parse(String(call?.init?.body)) as { channel: string; args: unknown[] }
  assert.equal(body.channel, 'pages:get-page')
  assert.equal(body.args[0], 'book-1')
  // 单键形态：主进程识别标记包装的规则是「恰好一个自有键」
  assert.deepEqual(body.args[1], { __lpBin: bytesToBase64(new Uint8Array([1, 2])) })
})

await checkAsync('invoke：ok:true → 解码 + 深度改写返回值', async () => {
  net.handler = async () =>
    jsonResponse({
      ok: true,
      value: encodeValue({
        page: { url: 'lpcomic://page/b/0', data: new Uint8Array([7]) },
        when: new Date('2026-01-01T00:00:00.000Z')
      })
    })
  const result = (await ipcRenderer.invoke('pages:open')) as {
    page: { url: string; data: Uint8Array }
    when: Date
  }
  assert.equal(result.page.url, '/__lp/lpcomic/page/b/0')
  assert.deepEqual(result.page.data, new Uint8Array([7]))
  assert.ok(result.when instanceof Date)
})

await checkAsync('invoke：ok:false → reject(new Error(message))，业务错不带 code', async () => {
  net.handler = async () => jsonResponse({ ok: false, message: '书不存在' })
  await assert.rejects(() => ipcRenderer.invoke('library:get', 'x'), /^Error: 书不存在$/)
  const error = await ipcRenderer.invoke('library:get', 'x').catch((e: LpWebError) => e)
  assert.equal((error as LpWebError).code, undefined)
})

await checkAsync('invoke：响应不是 JSON → reject', async () => {
  net.handler = async () => makeResponse(500, 'http://192.168.1.10:8080/__ipc/invoke', '<html>')
  await assert.rejects(() => ipcRenderer.invoke('library:get', 'x'), /不是合法 JSON/)
  net.handler = async () => jsonResponse({ ok: true, value: null })
})

await checkAsync('invoke：降级通道 403 → reject(message) 且 code = LP_WEB_UNSUPPORTED', async () => {
  net.handler = async () =>
    makeResponse(
      403,
      'http://192.168.1.10:8080/__ipc/invoke',
      JSON.stringify({ ok: false, message: 'Web 访问下不支持该操作' })
    )
  await assert.rejects(
    () => ipcRenderer.invoke('data:relaunch'),
    /^Error: Web 访问下不支持该操作$/
  )
  const error = (await ipcRenderer
    .invoke('data:relaunch')
    .catch((e: LpWebError) => e)) as LpWebError
  assert.equal(error.code, LP_WEB_ERROR_CODES.unsupported)

  // 未注册通道 400 同样按 message 拒绝
  net.handler = async () =>
    makeResponse(
      400,
      'http://192.168.1.10:8080/__ipc/invoke',
      JSON.stringify({ ok: false, message: '未注册的通道' })
    )
  await assert.rejects(() => ipcRenderer.invoke('nope:nope'), /^Error: 未注册的通道$/)
  const badRequest = (await ipcRenderer
    .invoke('nope:nope')
    .catch((e: LpWebError) => e)) as LpWebError
  assert.equal(badRequest.code, undefined)
  net.handler = async () => jsonResponse({ ok: true, value: null })
})

check('掉线文案：桥内四语与语言包 web.offline 逐字一致（防漂移）', () => {
  for (const locale of LOCALES) {
    assert.equal(OFFLINE_TEXT[locale], CATALOGS[locale]['web.offline'], locale)
  }
})

await checkAsync('invoke：网络失败 → code = LP_WEB_OFFLINE，可读文案 + 保留 cause', async () => {
  // 请求根本没发出去 / 连接断了：浏览器给的是 TypeError: Failed to fetch（英文技术文案），
  // 桥把它换成当前语言的可读文案（渲染层有二十多处直接展示 error.message）
  const original = new TypeError('Failed to fetch')
  net.handler = async () => {
    throw original
  }
  const error = (await ipcRenderer
    .invoke('library:list')
    .catch((e: LpWebError) => e)) as LpWebError
  assert.equal(error.code, LP_WEB_ERROR_CODES.offline)
  assert.equal(error.message, OFFLINE_TEXT['zh-Hans'])
  assert.equal(error.cause, original)

  // 文案跟着界面语言走（<html data-locale> 由渲染层 applyLocale 同步）
  fakeDocument.documentElement.dataset.locale = 'ja'
  fakeDocument.documentElement.lang = 'ja'
  const ja = (await ipcRenderer.invoke('library:list').catch((e: LpWebError) => e)) as LpWebError
  assert.equal(ja.message, OFFLINE_TEXT.ja)

  // 只有 lang 没有 data-locale 时按 lang 归一
  fakeDocument.documentElement.dataset.locale = undefined
  fakeDocument.documentElement.lang = 'zh-Hant'
  const hant = (await ipcRenderer.invoke('library:list').catch((e: LpWebError) => e)) as LpWebError
  assert.equal(hant.message, OFFLINE_TEXT['zh-Hant'])

  fakeDocument.documentElement.dataset.locale = 'zh-Hans'
  fakeDocument.documentElement.lang = 'zh-Hans'

  // 响应头到了但 body 没读完（中途断线）同样算掉线
  const bodyError = new TypeError('network error')
  net.handler = async () => ({
    ok: true,
    status: 200,
    url: 'http://192.168.1.10:8080/__ipc/invoke',
    redirected: false,
    text: () => Promise.reject(bodyError)
  })
  const mid = (await ipcRenderer
    .invoke('library:list')
    .catch((e: LpWebError) => e)) as LpWebError
  assert.equal(mid.code, LP_WEB_ERROR_CODES.offline)
  assert.equal(mid.message, OFFLINE_TEXT['zh-Hans'])
  assert.equal(mid.cause, bodyError)

  // 掉线不是终态：网络恢复后照常可用（与 401 终态相反）
  net.handler = async () => jsonResponse({ ok: true, value: 42 })
  assert.equal(await ipcRenderer.invoke('library:list'), 42)
  net.handler = async () => jsonResponse({ ok: true, value: null })
})

/* ── 4. send / 窗口控制 ─────────────────────────────────────────────────── */

check('send：窗口控制通道静默吞掉，其余走 /__ipc/send', () => {
  net.calls.length = 0
  ipcRenderer.send('window:minimize')
  ipcRenderer.send('window:toggle-maximize')
  ipcRenderer.send('window:close')
  ipcRenderer.send('window:set-theme-source', 'dark')
  assert.equal(net.calls.length, 0)

  ipcRenderer.send('logs:write', 'info', 'hi')
  assert.equal(net.calls.length, 1)
  assert.equal(net.calls[0]?.url, '/__ipc/send')
})

/* ── 5. 事件订阅 ────────────────────────────────────────────────────────── */

check('on / removeListener：SSE 分发 + 退订 + payload 解码改写', () => {
  const received: unknown[] = []
  const handler = (_event: unknown, payload: unknown): void => {
    received.push(payload)
  }
  ipcRenderer.on('scan:progress', handler)

  const source = FakeEventSource.instances.at(-1)
  assert.ok(source !== undefined)
  assert.equal(source?.url, '/__ipc/events')

  source?.emit(
    JSON.stringify({
      channel: 'scan:progress',
      payload: encodeValue({ done: 1, cover: 'lpcover://cover/x' })
    })
  )
  assert.equal(received.length, 1)
  assert.deepEqual(received[0], { done: 1, cover: '/__lp/lpcover/cover/x' })

  // 别的通道不串台
  source?.emit(JSON.stringify({ channel: 'other', payload: 1 }))
  assert.equal(received.length, 1)

  ipcRenderer.removeListener('scan:progress', handler)
  source?.emit(JSON.stringify({ channel: 'scan:progress', payload: 2 }))
  assert.equal(received.length, 1)
})

await checkAsync('事件流断开：关闭旧源并探活 /__ipc/health', async () => {
  net.calls.length = 0
  net.handler = async () => makeResponse(200, 'http://192.168.1.10:8080/__ipc/health', '{"ok":true}')
  const handler = (): void => undefined
  ipcRenderer.on('download:progress', handler)
  const source = FakeEventSource.instances.at(-1)
  source?.emitError()
  assert.equal(source?.closed, true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(net.calls.some((call) => call.url === '/__ipc/health'))
  ipcRenderer.removeListener('download:progress', handler)
})

/* ── 6. 全屏 ────────────────────────────────────────────────────────────── */

await checkAsync('全屏：invoke 走 Fullscreen API，fullscreenchange 驱动事件', async () => {
  const seen: boolean[] = []
  const handler = (_event: unknown, value: unknown): void => {
    seen.push(value === true)
  }
  ipcRenderer.on('lp:window-fullscreen', handler)

  assert.equal(await ipcRenderer.invoke('window:is-fullscreen'), false)
  assert.equal(await ipcRenderer.invoke('window:toggle-fullscreen'), true)
  assert.equal(await ipcRenderer.invoke('window:is-fullscreen'), true)
  assert.equal(await ipcRenderer.invoke('window:toggle-fullscreen'), false)
  assert.deepEqual(seen, [true, false])
  assert.equal(fakeDocument.fullscreenElement, null)

  ipcRenderer.removeListener('lp:window-fullscreen', handler)
})

/* ── 7. preload 暴露面 ──────────────────────────────────────────────────── */

check('exposeInMainWorld：window.reader 存在、__LP_WEB__ 置位、coverUrl 改写', () => {
  const reader = fakeWindow.reader as Record<string, unknown>
  assert.ok(reader !== undefined && reader !== null)
  // 硬约束（渲染层 isWebMode() 用 `=== true` 判定）：必须是布尔 true，不能是对象 / 其它 truthy 值
  assert.strictEqual(fakeWindow.__LP_WEB__, true)
  assert.equal(typeof fakeWindow.__LP_WEB__, 'boolean')
  // 登录失效走独立键，不污染 __LP_WEB__
  assert.equal(fakeWindow.__LP_WEB_ERROR_CODES__, undefined)
  const coverUrl = reader.coverUrl as (bookId: string) => string
  assert.equal(coverUrl('book 1'), '/__lp/lpcover/cover/book%201')
  assert.equal(typeof reader.platform, 'string')
})

check('webUtils.getPathForFile：显式抛错，不返回空串', () => {
  assert.throws(() => webUtils.getPathForFile({} as File), /Web 访问下不支持拖拽导入文件/)
})

/* ── 8. DOM 层补丁（渲染层自己拼的 lpcomic:// 走这里）───────────────────── */

check('DOM 补丁：img.src / setAttribute / fetch / XHR 都被改写', () => {
  const image = new FakeImage()
  image.src = 'lpcomic://page/b/0?v=1'
  assert.equal(image.src, '/__lp/lpcomic/page/b/0?v=1')

  image.setAttribute('src', 'lpcover://cover/c')
  assert.equal(image.attrs.src, '/__lp/lpcover/cover/c')

  net.calls.length = 0
  const original = net.handler
  net.handler = async () => makeResponse(200, 'http://192.168.1.10:8080/x', '')
  void (globalThis as unknown as { fetch: (u: string) => Promise<unknown> }).fetch(
    'lpcomic://page/b/1'
  )
  assert.equal(net.calls[0]?.url, '/__lp/lpcomic/page/b/1')
  net.handler = original

  const xhr = new FakeXhr()
  xhr.open('GET', 'lpaudio://track/b/t')
  assert.equal(xhr.opened[1], '/__lp/lpaudio/track/b/t')
})

check('setAttribute 补丁：只对 URL 型属性名介入，data-* / class / aria-* 不误改', () => {
  const el = new FakeImage()

  // ── 该改的：URL 型属性（属性名比较前统一小写）──
  for (const name of ['src', 'href', 'poster', 'srcset', 'xlink:href', 'data', 'SRC', 'Href']) {
    el.setAttribute(name, 'lpcover://cover/x')
    assert.equal(el.attrs[name], '/__lp/lpcover/cover/x', name)
  }

  // ── 不该改的：非 URL 型属性，即使值以 lp*:// 开头也原样透传 ──
  for (const name of [
    'class',
    'alt',
    'title',
    'id',
    'aria-label',
    'aria-hidden',
    'data-url',
    'data-lp-src',
    'role',
    'style'
  ]) {
    el.setAttribute(name, 'lpcover://cover/x')
    assert.equal(el.attrs[name], 'lpcover://cover/x', name)
  }

  // ── 值不是协议头：URL 型属性也不改 ──
  el.setAttribute('src', '/already/relative.png')
  assert.equal(el.attrs.src, '/already/relative.png')
  el.setAttribute('src', 'https://192.168.1.10/a.png')
  assert.equal(el.attrs.src, 'https://192.168.1.10/a.png')
  el.setAttribute('src', 'data:image/png;base64,AAAA')
  assert.equal(el.attrs.src, 'data:image/png;base64,AAAA')

  // ── 非字符串值原样透传（不抛错）──
  el.setAttribute('src', 42 as unknown as string)
  assert.equal(el.attrs.src, 42 as unknown as string)
})

/* ── 9. 登录失效（放最后：会置位全局停止态）────────────────────────────── */

await checkAsync('401：透出主进程 message + code = LP_WEB_UNAUTHORIZED + 停事件流 + 只跳一次 /login', async () => {
  // 主进程 401 的 body 约定是 {ok:false,message:'未登录'}：优先透出，渲染层 try/catch 直接展示
  net.handler = async () =>
    makeResponse(
      401,
      'http://192.168.1.10:8080/__ipc/invoke',
      JSON.stringify({ ok: false, message: '未登录' })
    )
  const error = (await ipcRenderer
    .invoke('library:list')
    .catch((e: LpWebError) => e)) as LpWebError
  assert.equal(error.code, LP_WEB_ERROR_CODES.unauthorized)
  assert.equal(error.message, '未登录')

  const source = FakeEventSource.instances.at(-1)
  source?.emitError()
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(source?.closed, true)
  assert.deepEqual(navigations, ['/login'])
  assert.equal(fakeWindow.__LP_WEB_UNAUTHORIZED__, true)

  // 失效后不再重试、不再发请求；此时没有响应体可读，回落到兜底文案
  net.calls.length = 0
  const later = (await ipcRenderer
    .invoke('library:list')
    .catch((e: LpWebError) => e)) as LpWebError
  assert.equal(later.code, LP_WEB_ERROR_CODES.unauthorized)
  assert.equal(later.message, '登录已失效，请重新登录')
  ipcRenderer.send('logs:write', 'info', 'x')
  assert.equal(net.calls.length, 0)
  assert.deepEqual(navigations, ['/login'])
})

/* ── 10. 协议资源加载失败 → 探测 → 跳登录（复位后单独验证）────────────── */

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(() => setTimeout(resolve, 0), 0))
}

await checkAsync('资源失败：/__lp/ 加载失败 → 探活；掉登录跳 /login，缺资源不跳，限频', async () => {
  __LP_WEB_RESET__()
  // 上一个用例把假窗口留在了 /login；桥在登录页路径上不会再跳（防循环），这里拨回正文页
  fakeWindow.location.pathname = '/library'
  fakeWindow.location.href = 'http://192.168.1.10:8080/library'
  navigations.length = 0
  fakeWindow.__LP_WEB_UNAUTHORIZED__ = false
  const healthCalls = (): number => net.calls.filter((call) => call.url === '/__ipc/health').length

  // error 事件不冒泡：必须注册在捕获阶段，否则一个都收不到
  assert.ok(
    documentRegistrations.some((entry) => entry.type === 'error' && entry.options === true),
    'error 监听没有注册在捕获阶段'
  )

  // 非协议资源（普通静态图）失败：不探活、不跳转
  net.calls.length = 0
  net.handler = async () =>
    makeResponse(200, 'http://192.168.1.10:8080/__ipc/health', '{"ok":true}')
  fireDocument('error', { target: { src: 'http://192.168.1.10:8080/assets/a.png' } })
  await settle()
  assert.equal(healthCalls(), 0)
  assert.deepEqual(navigations, [])

  // 协议资源失败但会话还在（health 200）：探一次活但不跳 —— 单纯缺封面不该把用户踢去登录
  fireDocument('error', { target: { src: 'http://192.168.1.10:8080/__lp/lpcover/cover/x' } })
  await settle()
  assert.equal(healthCalls(), 1)
  assert.deepEqual(navigations, [])

  // 限频：一屏封面同时失败只探一次
  fireDocument('error', { target: { currentSrc: '/__lp/lpcover/cover/y' } })
  await settle()
  assert.equal(healthCalls(), 1)

  // 换成掉登录（health 401）：整页跳登录页
  __LP_WEB_RESET__()
  navigations.length = 0
  fakeWindow.__LP_WEB_UNAUTHORIZED__ = false
  net.calls.length = 0
  net.handler = async () =>
    makeResponse(
      401,
      'http://192.168.1.10:8080/__ipc/health',
      '{"ok":false,"message":"未登录"}'
    )
  fireDocument('error', { target: { src: 'http://192.168.1.10:8080/__lp/lpcomic/page/b/0' } })
  await settle()
  assert.equal(healthCalls(), 1)
  assert.deepEqual(navigations, ['/login'])
  assert.equal(fakeWindow.__LP_WEB_UNAUTHORIZED__, true)

  // 终态：失效后不再探活、不再跳
  net.calls.length = 0
  fireDocument('error', { target: { src: '/__lp/lpcover/cover/z' } })
  await settle()
  assert.equal(healthCalls(), 0)
  assert.deepEqual(navigations, ['/login'])

  net.handler = async () => jsonResponse({ ok: true, value: null })
})

console.log(`\nweb-bridge 自检全部通过：${passed} 项`)
