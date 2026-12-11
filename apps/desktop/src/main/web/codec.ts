/**
 * Web 访问的载荷编解码（主进程 ↔ 浏览器桥）。
 *
 * Electron 的 IPC 走**结构化克隆**：`Uint8Array` / `ArrayBuffer` / `Date` / `Map` /
 * `Set` / `bigint` / `undefined` 都能原样过。HTTP + JSON 不行 —— `JSON.stringify(new Uint8Array([1]))`
 * 会得到 `{"0":1}`，`Date` 变成字符串，`Map` 变成 `{}`，`undefined` 直接消失。
 * 所以 Web 侧必须用一套**对称的标记编码**在 JSON 之上补回这些类型。
 *
 * ════════════════════════════════════════════════════════════════════════
 * 规则（与桥侧逐条对齐；verify-web-server.ts 的 D 组按它断言）
 * ════════════════════════════════════════════════════════════════════════
 *
 * **保留键全集**：`__lpEsc` `__lpBin` `__lpType` `__lpDate` `__lpMap` `__lpSet`
 * `__lpUndef` `__lpNum` `__lpBigInt`
 *
 * **标记判定**：一个对象是「标记包装」当且仅当它至少有一个自有键，且**所有自有键
 * 都是保留键**（单键、双键都认）。
 *
 * 编码（一律**单键**）：
 * | 原值 | JSON |
 * | --- | --- |
 * | `Uint8Array` / `Buffer` / 任何 `ArrayBufferView` / `ArrayBuffer` | `{"__lpBin":"<base64>"}` |
 * | `Date` | `{"__lpDate":"<ISO 8601>"}`（无效日期写 `"Invalid Date"`） |
 * | `Map` | `{"__lpMap":[[k,v],…]}`（键值递归、顺序保持） |
 * | `Set` | `{"__lpSet":[v,…]}`（元素递归、顺序保持） |
 * | `undefined` | `{"__lpUndef":true}` |
 * | `bigint` | `{"__lpBigInt":"<十进制>"}` |
 * | `NaN` / `Infinity` / `-Infinity` | `{"__lpNum":"NaN"｜"Infinity"｜"-Infinity"}` |
 * | 自带任一保留键的普通对象 | `{"__lpEsc":<编码后>}` |
 * | 其余 | 数组 / 纯对象递归；`string` / 有限 `number` / `boolean` / `null` 原样 |
 *
 * 解码（**宽松**）：
 *  - `__lpBin`：`__lpType === "ab"` → `ArrayBuffer`；缺省 / `"u8"` / 其它 → `Uint8Array`。
 *  - `__lpBigInt` 必须 `^-?\d+$`，否则抛错；`__lpNum` 只认三个字面量，否则抛错。
 *  - `__lpEsc` 的**直接内层不当标记**（`allowTagBox = false`），子孙正常递归解码。
 *    不这样的话，业务数据 `{"__lpBin":"x"}` 会被再当成一次二进制标记解掉 ——
 *    那就是静默改写用户数据。
 *  - 一个标记对象除 `__lpBin` + `__lpType` 这对外，出现第二个标记键 → 抛错。
 *
 * 不支持（**显式抛错，不静默丢数据**）：函数、Symbol、类实例（`Date` / `Map` /
 * `Set` / `ArrayBuffer` / `ArrayBufferView` / 数组 / 原型为 `Object.prototype`
 * 或 `null` 的普通对象除外）、`Blob` / `File`、循环引用。
 *
 * 方向对称：浏览器 → 主进程（`/__ipc/invoke` 的 args）与主进程 → 浏览器
 * （返回值、`/__ipc/events` 的 payload）用**同一个** `encodeValue` / `decodeValue`。
 * ════════════════════════════════════════════════════════════════════════
 */

const BIN_TAG = '__lpBin'
const BIN_TYPE_TAG = '__lpType'
const DATE_TAG = '__lpDate'
const MAP_TAG = '__lpMap'
const SET_TAG = '__lpSet'
const NUM_TAG = '__lpNum'
const BIGINT_TAG = '__lpBigInt'
const UNDEF_TAG = '__lpUndef'
const ESC_TAG = '__lpEsc'

const RESERVED_TAGS = new Set<string>([
  ESC_TAG,
  BIN_TAG,
  BIN_TYPE_TAG,
  DATE_TAG,
  MAP_TAG,
  SET_TAG,
  UNDEF_TAG,
  NUM_TAG,
  BIGINT_TAG
])

function fail(message: string): never {
  throw new Error(message)
}

function bytesOf(value: Uint8Array | ArrayBufferView | ArrayBuffer): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (value instanceof Uint8Array) return value
  const view = value as ArrayBufferView
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
}

function isBinary(value: unknown): value is Uint8Array | ArrayBufferView | ArrayBuffer {
  return value instanceof Uint8Array || value instanceof ArrayBuffer || ArrayBuffer.isView(value)
}

function base64Of(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function bytesOfBase64(text: string): Uint8Array {
  const buffer = Buffer.from(text, 'base64')
  // 拷一份独立内存：Buffer.from(base64) 可能复用池，别把外部缓冲区的多余字节露出去
  return new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
}

/** 结构化克隆 → JSON 安全值。抛错即「这条通道的载荷过不了 Web」，不能静默截断。 */
export function encodeValue(value: unknown): unknown {
  return encodeInner(value, new Set<object>())
}

function encodeInner(value: unknown, seen: Set<object>): unknown {
  if (value === undefined) return { [UNDEF_TAG]: true }
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') {
    const number = value as number
    return Number.isFinite(number) ? number : { [NUM_TAG]: String(number) }
  }
  if (type === 'bigint') return { [BIGINT_TAG]: (value as bigint).toString() }
  if (type === 'function' || type === 'symbol') fail('Web 载荷包含不可序列化的函数或 symbol')

  const object = value as object
  if (seen.has(object)) fail('Web 载荷包含循环引用，无法序列化')
  seen.add(object)
  try {
    // 一律单键：解码侧靠 __lpType 区分 ArrayBuffer（宽松），编码侧不发它
    if (isBinary(object)) return { [BIN_TAG]: base64Of(bytesOf(object)) }
    if (object instanceof Date) {
      return { [DATE_TAG]: Number.isNaN(object.getTime()) ? 'Invalid Date' : object.toISOString() }
    }
    if (object instanceof Map) {
      const entries: unknown[][] = []
      for (const [key, item] of object) entries.push([encodeInner(key, seen), encodeInner(item, seen)])
      return { [MAP_TAG]: entries }
    }
    if (object instanceof Set) {
      const items: unknown[] = []
      for (const item of object) items.push(encodeInner(item, seen))
      return { [SET_TAG]: items }
    }
    if (Array.isArray(object)) return object.map((item) => encodeInner(item, seen))
    if (type !== 'object') fail(`Web 载荷包含不支持的类型：${type}`)

    const prototype = Object.getPrototypeOf(object) as object | null
    if (prototype !== Object.prototype && prototype !== null) {
      // 类实例 / Blob / File / RegExp / Error …：结构化克隆有的能过，但两边约定不支持，
      // 静默降级成 `{}` 等于丢数据，所以显式抛错
      fail('Web 载荷包含不支持的类实例（Date / Map / Set / ArrayBuffer / 普通对象除外）')
    }

    const record = object as Record<string, unknown>
    const keys = Object.keys(record)
    const encoded: Record<string, unknown> = {}
    for (const key of keys) encoded[key] = encodeInner(record[key], seen)
    // 业务对象自带保留键：整体包一层，避免解码时把业务数据误认成标记
    return keys.some((key) => RESERVED_TAGS.has(key)) ? { [ESC_TAG]: encoded } : encoded
  } finally {
    seen.delete(object)
  }
}

/** 至少一个自有键，且**全部**自有键都是保留键。 */
function isTagged(value: object): value is Record<string, unknown> {
  const keys = Object.keys(value as Record<string, unknown>)
  if (keys.length === 0) return false
  return keys.every((key) => RESERVED_TAGS.has(key))
}

function decodeBinary(record: Record<string, unknown>, keys: string[]): Uint8Array | ArrayBuffer {
  const payload = record[BIN_TAG]
  if (typeof payload !== 'string') fail('Web 载荷的 __lpBin 必须是 base64 字符串')
  for (const key of keys) {
    if (key !== BIN_TAG && key !== BIN_TYPE_TAG) fail(`Web 载荷的 __lpBin 不能与 ${key} 同时出现`)
  }
  const bytes = bytesOfBase64(payload)
  if (record[BIN_TYPE_TAG] === 'ab') {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  }
  // 缺省 / "u8" / 其它一律 Uint8Array（与结构化克隆的默认语义一致）
  return bytes
}

/**
 * JSON 安全值 → 结构化克隆等价的运行时值。
 *
 * `allowTagBox = false` 只用于 `__lpEsc` 的**直接内层**：那一层是用户的原始数据，
 * 哪怕它长得像标记也不能当标记解，否则用户数据会被静默改写。子孙照常递归。
 */
export function decodeValue(value: unknown, allowTagBox = true): unknown {
  if (value === null || typeof value !== 'object') return value
  return decodeInner(value, allowTagBox)
}

function decodeInner(value: unknown, allowTagBox: boolean): unknown {
  if (value === null || typeof value !== 'object') return value
  // 数组是「子孙」：只有 `__lpEsc` 的**直接内层**那一层不当标记，往下一律照常
  if (Array.isArray(value)) return value.map((item) => decodeInner(item, true))

  const record = value as Record<string, unknown>
  if (allowTagBox && isTagged(record)) {
    const keys = Object.keys(record)
    if (BIN_TAG in record) return decodeBinary(record, keys)
    if (keys.length !== 1) fail(`Web 载荷的标记对象只能含一个标记键：${keys.join(', ')}`)
    const tag = keys[0]!
    const payload = record[tag]
    switch (tag) {
      case DATE_TAG: {
        if (typeof payload !== 'string') fail('Web 载荷的 __lpDate 必须是字符串')
        return new Date(payload)
      }
      case MAP_TAG: {
        if (!Array.isArray(payload)) fail('Web 载荷的 __lpMap 必须是键值对数组')
        const map = new Map<unknown, unknown>()
        for (const entry of payload) {
          if (!Array.isArray(entry) || entry.length !== 2) fail('Web 载荷的 __lpMap 条目必须是 [key, value]')
          map.set(decodeInner(entry[0], true), decodeInner(entry[1], true))
        }
        return map
      }
      case SET_TAG: {
        if (!Array.isArray(payload)) fail('Web 载荷的 __lpSet 必须是数组')
        return new Set(payload.map((item) => decodeInner(item, true)))
      }
      case NUM_TAG: {
        if (payload === 'NaN') return Number.NaN
        if (payload === 'Infinity') return Number.POSITIVE_INFINITY
        if (payload === '-Infinity') return Number.NEGATIVE_INFINITY
        fail('Web 载荷的 __lpNum 只能是 NaN / Infinity / -Infinity')
      }
      case BIGINT_TAG: {
        if (typeof payload !== 'string' || !/^-?\d+$/.test(payload)) fail('Web 载荷的 __lpBigInt 必须是十进制字符串')
        return BigInt(payload)
      }
      case UNDEF_TAG: {
        if (payload !== true) fail('Web 载荷的 __lpUndef 必须是 true')
        return undefined
      }
      case ESC_TAG: {
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
          fail('Web 载荷的 __lpEsc 必须是对象')
        }
        // 直接内层不当标记：它就是用户的原始对象
        return decodeInner(payload, false)
      }
      default:
        return fail(`Web 载荷含未知标记键：${tag}`)
    }
  }

  const decoded: Record<string, unknown> = {}
  for (const key of Object.keys(record)) decoded[key] = decodeInner(record[key], true)
  return decoded
}

/** 保留键清单（桥侧做自检用）。 */
export const RESERVED_WIRE_TAGS: readonly string[] = [...RESERVED_TAGS]
