/**
 * 主进程自定义协议 → 浏览器可解析的同源路径。
 *
 * 渲染层从 IPC 返回值、`coverUrl()` 以及 `shared/ipc.ts` 的 `comicPageUrl()` 拿到的是
 * `lpcover://` / `lpcomic://` / `lpaudio://` / `lpfont://` / `lpplugin://` 开头的字符串，
 * 浏览器无法解析。这里在**桥的边界**统一改写，渲染层一行不改。
 *
 * 规则（主进程 `main/web/` 必须按同一形态还原）：
 *   `lpcover://cover/abc`      → `/__lp/lpcover/cover/abc`
 *   `lpplugin://MyPlugin/a.png`→ `/__lp/lpplugin/MyPlugin/a.png`
 *   `lpcomic://page/b/0?v=1-2` → `/__lp/lpcomic/page/b/0?v=1-2`
 *
 * 只做**纯字符串前缀替换**，不经过 `new URL()`：URL 解析器会把 host 小写化，
 * 而 `lpplugin://` 的 host 就是插件 id（= 目录名，区分大小写），小写化会直接 404。
 * host / path / query / hash 原样保留。
 */

import { isPlainObject } from './codec'

const PROTOCOL_RE = /^(?:lpcover|lpcomic|lpaudio|lpfont|lpplugin):\/\//

/** 改写后的路径前缀。 */
export const LP_WEB_PREFIX = '/__lp/'

/** 最短的协议头是 `lpfont://`（9 字符），更短的串直接跳过正则。 */
const MIN_LENGTH = 9

/** 单个字符串改写；不命中就原样返回（普通字符串、base64、data: URL 都不会误伤）。 */
export function rewriteProtocolUrl(value: string): string {
  if (value.length < MIN_LENGTH || !PROTOCOL_RE.test(value)) return value
  const sep = value.indexOf('://')
  return `${LP_WEB_PREFIX}${value.slice(0, sep)}/${value.slice(sep + 3)}`
}

/**
 * 深度改写一个 IPC 返回值。
 *
 * - 二进制 / `Date` / 类实例**不动**（`isPlainObject` 为 false 的对象一律跳过）
 * - `Map` 只改 value（key 是身份标识，改了会破坏查找）
 * - `Set` 逐项改
 * - 原地改写 + `WeakSet` 防环（IPC 载荷正常无环，但深遍历不能因为意外成环就死循环）
 */
export function rewriteProtocolUrls<T>(value: T): T {
  const seen = new WeakSet<object>()

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return rewriteProtocolUrl(node)
    if (node === null || typeof node !== 'object') return node

    const ref = node as object
    if (seen.has(ref)) return node
    seen.add(ref)

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        node[i] = walk(node[i])
      }
      return node
    }
    if (node instanceof Map) {
      for (const [key, item] of node) {
        node.set(key, walk(item))
      }
      return node
    }
    if (node instanceof Set) {
      const items = Array.from(node)
      node.clear()
      for (const item of items) node.add(walk(item))
      return node
    }
    if (!isPlainObject(node)) return node

    const record = node as Record<string, unknown>
    for (const key of Object.keys(record)) {
      record[key] = walk(record[key])
    }
    return node
  }

  return walk(value) as T
}
