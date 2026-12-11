/**
 * Web 桥的二进制 / 特殊类型编解码（浏览器侧）。
 *
 * Electron 的 IPC 走结构化克隆：`Uint8Array` / `ArrayBuffer` / `Date` / `Map` / `Set`
 * 都能原样过。Web 桥走 JSON，必须自己补一套**对称**的标记规则，否则
 * `plugins.invoke` 的整页图片字节、`comic.ocr` 的 ArrayBuffer 都会被打成 `{}`。
 *
 * ── 规则（主进程 `main/web/` 的公共模块必须实现同一套）──────────────────
 *
 * | 原值                       | JSON 形态                                        |
 * | -------------------------- | ------------------------------------------------ |
 * | `Uint8Array` / `ArrayBuffer` / 其它 `ArrayBufferView` | `{"__lpBin":"<base64>"}`      |
 * | `Date`                     | `{"__lpDate":"<ISO 字符串>"}`                     |
 * | `Map`                      | `{"__lpMap":[[<k>,<v>], …]}`                      |
 * | `Set`                      | `{"__lpSet":[<v>, …]}`                            |
 * | `undefined`                | `{"__lpUndef":true}`                              |
 * | `BigInt`                   | `{"__lpBigInt":"<十进制字符串>"}`                 |
 * | `NaN` / `±Infinity`        | `{"__lpNum":"NaN"｜"Infinity"｜"-Infinity"}`      |
 * | 含 `__lp*` 键的普通对象    | `{"__lpEsc":<该对象编码后的形态>}`                |
 *
 * **编码侧只发单键标记。** 二进制（含 `ArrayBuffer`）统一发 `{"__lpBin":"<base64>"}`，
 * 不带 `__lpType` —— 主进程识别标记包装的规则是「恰好一个自有键」，双键形态会被它
 * 当成普通对象，整页图片字节就废在插件手里了。
 *
 * **解码侧宽松**：标记判定是「至少一个自有键且**所有**自有键都是保留键」，单键 / 双键都认；
 * `__lpType === "ab"` → `ArrayBuffer`，缺省 / `"u8"` / 其它 → `Uint8Array`。
 * `__lpEsc` 的**直接内层不当标记**（那是用户自己的普通对象），子孙照常递归。
 *
 * **解码抛错项**（坏数据不猜语义）：`__lpBin` 非字符串、`__lpDate` 非字符串、
 * `__lpMap` 不是 `[k,v]` 数组、`__lpSet` 不是数组、`__lpUndef` 不是 `true`、
 * `__lpNum` 不是三个字面量之一、`__lpBigInt` 不匹配 `^-?\d+$`、
 * 除 `__lpBin`+`__lpType` 外的多标记键组合。
 *
 * **编码抛错项**：函数、Symbol、类实例（Date/Map/Set/ArrayBuffer 除外）、Blob / File、
 * 循环引用（路径栈检测，抛可读的错而不是栈溢出）。
 */

/** 标记键全集。普通对象只要自有键命中其中之一，编码时就必须整体转义。 */
const TAG_KEYS = [
  '__lpEsc',
  '__lpBin',
  '__lpType',
  '__lpDate',
  '__lpMap',
  '__lpSet',
  '__lpUndef',
  '__lpNum',
  '__lpBigInt'
] as const

const TAG_KEY_SET: ReadonlySet<string> = new Set<string>(TAG_KEYS)

/** `__lpBigInt` 的十进制形态（可带负号）。 */
const BIG_INT_RE = /^-?\d+$/

/** 纯对象判定：原型是 `Object.prototype` 或 `null`；类实例 / Date / Map 一律不算。 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * 字节 → base64。
 *
 * 分块（0x8000）把字节摊成二进制串再 `btoa`：`String.fromCharCode(...整页字节)` 会爆栈，
 * 几 MB 的漫画页必然踩到。
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    const chunk = bytes.subarray(offset, Math.min(offset + CHUNK, bytes.length))
    binary += String.fromCharCode.apply(null, chunk as unknown as number[])
  }
  return btoa(binary)
}

/** base64 → 字节。逐字符 `charCodeAt` 建 `Uint8Array`，不做 `eval` / 栈展开。 */
export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  return copy.buffer
}

function unsupported(value: unknown): never {
  const tag = Object.prototype.toString.call(value)
  throw new Error(`Web 桥不支持的 IPC 载荷类型：${tag}`)
}

/** 编码：任意可结构化克隆的值 → 纯 JSON 值。 */
export function encodeValue(value: unknown): unknown {
  return encodeNode(value, new Set<object>())
}

/**
 * `stack` 只装**当前递归路径上**的容器（进栈 / 出栈配对），不是「见过就算」：
 * DAG 里同一个对象被引用两次必须照常编码两次，只有真正成环才抛错。
 * 不加这道闸的话，成环载荷会以 `RangeError: Maximum call stack size exceeded` 崩掉，
 * 而不是一条能读的错。
 */
function encodeNode(value: unknown, stack: Set<object>): unknown {
  if (value === undefined) return { __lpUndef: true }
  if (value === null) return null

  const kind = typeof value
  if (kind === 'string' || kind === 'boolean') return value
  if (kind === 'number') {
    if (Number.isNaN(value)) return { __lpNum: 'NaN' }
    if (value === Number.POSITIVE_INFINITY) return { __lpNum: 'Infinity' }
    if (value === Number.NEGATIVE_INFINITY) return { __lpNum: '-Infinity' }
    return value
  }
  if (kind === 'bigint') return { __lpBigInt: (value as bigint).toString() }
  if (kind !== 'object') return unsupported(value)

  // ⚠️ 只发单键 `{"__lpBin": …}`：主进程识别标记包装的规则是「恰好一个自有键」。
  // 双键（带 __lpType）会被它当成普通对象，整页图片字节就废在插件手里了。
  if (value instanceof Uint8Array) {
    return { __lpBin: bytesToBase64(value) }
  }
  if (value instanceof ArrayBuffer) {
    return { __lpBin: bytesToBase64(new Uint8Array(value)) }
  }
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
    return { __lpBin: bytesToBase64(bytes) }
  }
  if (value instanceof Date) return { __lpDate: value.toISOString() }

  // 以下都是容器：必须先查环再递归
  const ref = value as object
  if (stack.has(ref)) throw new Error('Web 桥不支持循环引用的 IPC 载荷')
  stack.add(ref)
  try {
    if (value instanceof Map) {
      return { __lpMap: Array.from(value, ([key, item]) => [encodeNode(key, stack), encodeNode(item, stack)]) }
    }
    if (value instanceof Set) {
      return { __lpSet: Array.from(value, (item) => encodeNode(item, stack)) }
    }
    if (Array.isArray(value)) return value.map((item) => encodeNode(item, stack))
    if (!isPlainObject(value)) return unsupported(value)

    const source = value as Record<string, unknown>
    const encoded: Record<string, unknown> = {}
    let collides = false
    for (const key of Object.keys(source)) {
      if (TAG_KEY_SET.has(key)) collides = true
      encoded[key] = encodeNode(source[key], stack)
    }
    // 用户的普通对象恰好带 __lp* 键：整体转义，否则解码时会被当成标记
    return collides ? { __lpEsc: encoded } : encoded
  } finally {
    stack.delete(ref)
  }
}

/** 解码：纯 JSON 值 → 原值。与 `encodeValue` 严格对称。 */
export function decodeValue(value: unknown): unknown {
  return decodeNode(value, true)
}

/**
 * `allowTagBox = false` 只用于 `__lpEsc` 的内层：那是**用户自己的普通对象**，
 * 即使它的自有键恰好全是保留键，也不能再被当成标记，否则
 * `{"__lpEsc":{"__lpBin":"…"}}` 会把用户数据解成二进制。
 */
function decodeNode(value: unknown, allowTagBox: boolean): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => decodeNode(item, true))
  if (!isPlainObject(value)) return value

  const box = value as Record<string, unknown>
  const keys = Object.keys(box)
  const isTagBox = allowTagBox && keys.length > 0 && keys.every((key) => TAG_KEY_SET.has(key))

  if (isTagBox) {
    // 多标记键组合只允许 `__lpBin` + `__lpType`；其它组合一律是坏数据，
    // 不能靠「按固定顺序挑第一个命中的标记」猜一个语义出来。
    if (
      keys.length > 1 &&
      !(keys.length === 2 && keys.includes('__lpBin') && keys.includes('__lpType'))
    ) {
      throw new Error(`Web 桥解码失败：不允许的标记键组合（${keys.join(', ')}）`)
    }

    if ('__lpEsc' in box) return decodeNode(box.__lpEsc, false)
    if ('__lpBin' in box) {
      const raw = box.__lpBin
      if (typeof raw !== 'string') throw new Error('Web 桥解码失败：__lpBin 不是字符串')
      const bytes = base64ToBytes(raw)
      return box.__lpType === 'ab' ? toArrayBuffer(bytes) : bytes
    }
    if ('__lpDate' in box) {
      const raw = box.__lpDate
      if (typeof raw !== 'string') throw new Error('Web 桥解码失败：__lpDate 不是字符串')
      return new Date(raw)
    }
    if ('__lpMap' in box) {
      const entries = box.__lpMap
      if (!Array.isArray(entries)) throw new Error('Web 桥解码失败：__lpMap 不是数组')
      const map = new Map<unknown, unknown>()
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length !== 2) {
          throw new Error('Web 桥解码失败：__lpMap 条目不是 [k, v]')
        }
        map.set(decodeValue(entry[0]), decodeValue(entry[1]))
      }
      return map
    }
    if ('__lpSet' in box) {
      const items = box.__lpSet
      if (!Array.isArray(items)) throw new Error('Web 桥解码失败：__lpSet 不是数组')
      return new Set(items.map((item) => decodeValue(item)))
    }
    if ('__lpUndef' in box) {
      if (box.__lpUndef !== true) throw new Error('Web 桥解码失败：__lpUndef 必须是 true')
      return undefined
    }
    if ('__lpNum' in box) {
      const raw = box.__lpNum
      if (raw === 'NaN') return Number.NaN
      if (raw === 'Infinity') return Number.POSITIVE_INFINITY
      if (raw === '-Infinity') return Number.NEGATIVE_INFINITY
      throw new Error('Web 桥解码失败：未知的 __lpNum 取值')
    }
    if ('__lpBigInt' in box) {
      const raw = box.__lpBigInt
      if (typeof raw !== 'string' || !BIG_INT_RE.test(raw)) {
        throw new Error('Web 桥解码失败：__lpBigInt 不是十进制整数字符串')
      }
      return BigInt(raw)
    }
  }

  const out: Record<string, unknown> = {}
  for (const key of keys) {
    out[key] = decodeValue(box[key])
  }
  return out
}
