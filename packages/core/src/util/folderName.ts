/**
 * 目录名解析（用户自定义正则）。
 *
 * 很多书库的原始目录名本身就是一份元数据：
 *
 *   `[完结][十本スイ][すまき俊悟]金色文字使 被四名勇者波及的独特外挂`
 *
 * 三个方括号分别是「状态 / 作者 / 作者」，剩下的是书名。扫描器原来只会把
 * 这一整串当成目录名（`titleOf`）或父目录名（`seriesOf`），于是书架上显示
 * 的是带括号的长串，作者与完结状态也丢了。
 *
 * 这里只做**纯解析**：给定目录名与用户写的正则，返回结构化字段。
 * 不读文件、不碰 settings（扫描器负责把结果落到 BookItem）。
 *
 * 支持的命名捕获组（都可选，但至少要命中一个）：
 *  - `status`：连载 / 完结 等状态
 *  - `author`、`author1`…`author9`、`authors`：作者；`authors` 可用 `/ , 、 &` 分隔
 *  - `title` / `name` / `book`：书名
 *  - `series` / `collection`：合集名；缺省时用书名（用户口径：书名即合集名）
 *  - `seriesIndex` / `volume`：卷号
 */

export interface FolderNameInfo {
  /** 状态（如「完结」）；未捕获为 null */
  status: string | null
  /** 作者；可以多个。未捕获为空数组 */
  authors: string[]
  /** 书名；未捕获为 null */
  title: string | null
  /** 合集 / 系列名；未捕获时回退为书名 */
  series: string | null
  /** 系列内序号；未捕获或不是数字为 null */
  seriesIndex: number | null
}

/** 作者字符串的分隔符：中英文顿号、逗号、斜杠、& */
const AUTHOR_SEPARATOR = /[/,、&]/

function textOf(value: string | undefined): string | null {
  if (value === undefined) return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * 用一条用户正则解析目录名。
 *
 * - 正则非法 ⇒ 返回 null（调用方按「没有规则」处理，绝不让扫描崩掉）；
 * - 没有任何命名捕获组命中 ⇒ 返回 null（避免把一次空匹配当成解析成功）。
 *
 * @param name    原始目录名
 * @param pattern 用户写的正则（字符串形式）
 */
export function parseFolderName(name: string, pattern: string): FolderNameInfo | null {
  const source = pattern.trim()
  if (source === '') return null
  if (name.trim() === '') return null

  let regex: RegExp
  try {
    // `u` 让日文 / 生僻字按码点匹配；没有 `g`，exec 不会带 lastIndex 状态。
    regex = new RegExp(source, 'u')
  } catch {
    return null
  }

  let match: RegExpExecArray | null
  try {
    match = regex.exec(name)
  } catch {
    return null
  }
  if (match === null) return null

  const groups = match.groups ?? {}
  const status = textOf(groups['status'])

  const authors: string[] = []
  const pushAuthor = (value: string | null): void => {
    if (value === null) return
    for (const part of value.split(AUTHOR_SEPARATOR)) {
      const trimmed = part.trim()
      if (trimmed !== '' && !authors.includes(trimmed)) authors.push(trimmed)
    }
  }
  pushAuthor(textOf(groups['author']))
  pushAuthor(textOf(groups['authors']))
  for (let index = 1; index <= 9; index += 1) {
    pushAuthor(textOf(groups[`author${index}`]))
  }

  const title = textOf(groups['title']) ?? textOf(groups['name']) ?? textOf(groups['book'])
  const series = textOf(groups['series']) ?? textOf(groups['collection']) ?? title

  const rawIndex = textOf(groups['seriesIndex']) ?? textOf(groups['volume'])
  const seriesIndex =
    rawIndex !== null && /^\d+$/.test(rawIndex) ? Number.parseInt(rawIndex, 10) : null

  if (status === null && authors.length === 0 && title === null && series === null) return null
  return { status, authors, title, series, seriesIndex }
}
