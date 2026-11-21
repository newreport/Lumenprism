/**
 * 容器内路径工具（纯字符串操作）。
 *
 * ZIP / EPUB 里的 href 与条目名有两套语义：
 *  - 条目名是「磁盘上的名字」，`%20` 是字面字符，不能被解码；
 *  - href 是 URL 语义，`%20` 必须先解码才能匹配条目。
 * 所以这里把「规范化」与「相对解析」分开，避免 `100%.jpg` 这类名字被误改。
 */

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** 统一分隔符并折叠 `./` `../`，不解码百分号。 */
export function normalizePath(path: string): string {
  const unified = path.replace(/\\/g, '/')
  const segments = unified.split('/')
  const stack: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      stack.pop()
      continue
    }
    stack.push(segment)
  }
  return stack.join('/')
}

export function splitHref(href: string): { path: string; fragment: string } {
  const hash = href.indexOf('#')
  const withoutFragment = hash < 0 ? href : href.slice(0, hash)
  const fragment = hash < 0 ? '' : href.slice(hash + 1)
  const query = withoutFragment.indexOf('?')
  return { path: query < 0 ? withoutFragment : withoutFragment.slice(0, query), fragment }
}

/** 以 base（文件路径，取其目录）为基准解析相对 href。 */
export function resolvePath(base: string, href: string): string {
  const { path } = splitHref(href)
  const decoded = safeDecodeUri(path)
  if (decoded.startsWith('/')) return normalizePath(decoded)
  const slash = base.lastIndexOf('/')
  const dir = slash >= 0 ? base.slice(0, slash + 1) : ''
  return normalizePath(dir + decoded)
}

export { safeDecodeUri }
