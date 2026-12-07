/**
 * 自然排序（人类顺序）。
 *
 * 漫画页序错一位就是灾难（第10话跑到第2话前面），所以这里不依赖
 * Intl.Collator 的 numeric 稳定性：先按「数字段 / 文本段」切分，
 * 纯数字段按数值比较，其余段交给 collator，最后用原始码位兜底。
 *
 * ★ 中文数字（`parseChineseNumber` / `foldChineseNumerals`）：
 * collator 走的是**拼音序**，而汉字数字的拼音是乱的 ——
 * 八(bā) 二(èr) 九(jiǔ) 六(liù) 七(qī) 三(sān) 十(shí) 四(sì) 五(wǔ) 一(yī)。
 * 于是「卷一」排在「卷十」后面、「批次二」排在「批次一」前面 ——
 * 对一个中文漫画库来说这是**用户一眼就看得出的错**（文件夹顺序都乱了，
 * CBZ 里按「第一页…第十二页」命名的图片也会整段乱序）。
 * 所以这里额外认中文数字：`一`~`九`、`十`、`百`、`千`、`万` 组成的合法数词
 * 会先解析成数值再比大小，`批次一` < `批次二` < `批次十`。
 *
 * 解析不合法时（`一二`、`百`、`千万` 这类）**退回按文本比**，
 * 宁可比错序，也不能把不相干的名字误判成数字。
 *
 * ★ 为什么「数字段永远排在文本段前面」这条规则必须**全局统一**：
 * 比较器一旦出现「同一个位置上，数字段有时优先、有时按拼音比」的分裂，
 * 就会出现 a < b < c 但 a > c 的环 —— 而比较器非传递时，
 * `Array.prototype.sort` 的结果就取决于引擎的排序实现，不可复现。
 * 所以中文数字和阿拉伯数字**共用同一条规则**（都算数字段），
 * 两者的相对顺序由数值决定，折叠后等价（`第1卷` ≡ `第一卷`）。
 * 这条不变量由 `tools/verify-natural.ts` 的**传递性模糊测试**守着。
 */

const COLLATOR: Intl.Collator = new Intl.Collator('zh-Hans-CN', {
  numeric: true,
  sensitivity: 'base'
} as Intl.CollatorOptions)

const DIGIT_0 = 0x30
const DIGIT_9 = 0x39

/**
 * 汉字数字表。
 *
 * 只收**简体常用**的那些：`零`/`〇`/`两` 是中文里真实会出现在目录名里的写法
 * （`两` 尤其常见：`两册`、`两本`），而大写数字（壹贰叁）几乎不出现在
 * 文件夹名里，收进来只会平白增加误判面。
 */
const CN_DIGITS: Readonly<Record<string, number>> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
}

/** 汉字单位：十 百 千 万。 */
const CN_UNITS: Readonly<Record<string, number>> = {
  十: 10,
  百: 100,
  千: 1000,
  万: 10000
}

function isDigitAt(input: string, index: number): boolean {
  const code = input.charCodeAt(index)
  return code >= DIGIT_0 && code <= DIGIT_9
}

/** 该字符是不是中文数字/单位的组成部分。 */
function isChineseNumeralChar(ch: string): boolean {
  return ch in CN_DIGITS || ch in CN_UNITS
}

/**
 * 解析一段中文数字。
 *
 * 支持：`一` `十` `十二` `二十` `二十三` `一百` `一百零八` `一千零一` `一万` `十万`。
 * 返回 `null` 表示**不是合法数词**，调用方要退回按文本比较。
 *
 * 判合法的规则（少一条就可能把普通词误判成数字）：
 *  - 两个非零数字不能连着写（`一二` 不是 12，是「第一、第二」）；
 *  - `零` 只能跟在单位后面当占位（`一百零八` ✓，`零一` ✗）；
 *  - 单位不能光秃秃出现（`百` `千` `万` 单独出现不算数词 —— 它们在
 *    `百年孤独`、`千与千寻` 里是普通字）。
 *
 * @param text 连续的中文数字字符
 * @returns 数值；不是合法数词时返回 null
 */
export function parseChineseNumber(text: string): number | null {
  // 空串不是数词（返回 0 会让「空标题」被当成数字 0 参与排序）
  if (!text) return null
  let total = 0
  let section = 0
  let number = 0
  let hasNumber = false
  let afterUnit = false
  for (const ch of text) {
    const digit = CN_DIGITS[ch]
    if (digit !== undefined) {
      if (digit === 0) {
        // 占位零：只在「跟在单位后面」时合法（`一百零八`）
        if (!afterUnit) return null
        number = 0
        hasNumber = false
      } else {
        // 两个非零数字连着 → 不是数词（`一二`）
        if (hasNumber) return null
        number = digit
        hasNumber = true
      }
      afterUnit = false
      continue
    }
    const unit = CN_UNITS[ch]
    if (unit === undefined) return null
    if (unit === 10000) {
      // 万：收束当前小节。前面必须已经有东西（`万` 单独出现不算数词）
      if (!hasNumber && section === 0) return null
      section = (section + number) * unit
      total += section
      section = 0
      number = 0
      hasNumber = false
    } else {
      if (!hasNumber) {
        // `十` 单独出现是 10（`十话` = 第10话），其它单位必须带数字（`百` ✗）
        if (unit === 10 && !afterUnit) {
          number = 1
          hasNumber = true
        } else {
          return null
        }
      }
      section += number * unit
      number = 0
      hasNumber = false
    }
    afterUnit = true
  }
  const value = total + section + number
  return Number.isSafeInteger(value) ? value : null
}

/**
 * 把合法中文数词折叠成阿拉伯数字：`第十二卷` → `第12卷`。
 *
 * 用于**名称比较**（`compareNames`）：先折叠再交给 localeCompare，
 * 这样「第一卷 / 第二卷」按数值排，而不是按拼音（拼音会把「第二卷」排前面）。
 *
 * 非法数词（`一二`、`百`）原样保留 —— 宁可按拼音错序，也不把普通词当数字。
 */
export function foldChineseNumerals(text: string): string {
  if (!text) return text
  let out = ''
  let index = 0
  while (index < text.length) {
    const ch = text[index] as string
    if (!isChineseNumeralChar(ch)) {
      out += ch
      index += 1
      continue
    }
    let end = index + 1
    while (end < text.length && isChineseNumeralChar(text[end] as string)) end += 1
    const run = text.slice(index, end)
    const value = parseChineseNumber(run)
    out += value === null ? run : String(value)
    index = end
  }
  return out
}

interface Segment {
  readonly numeric: boolean
  readonly text: string
}

/**
 * 切成「数字段 / 文本段」。
 *
 * 数字段有两种来源：阿拉伯数字连写、中文数词（能解析成合法数字时）。
 * 两者都归一化成十进制字符串，于是「第1卷」与「第一卷」落到同一个数字段，
 * 数值相同 → 视为等价，顺序由后面的兜底决定。
 *
 * 解析不出来的中文数词**留在文本段里**（不单独切出来），
 * 这样「第一二批」仍然是一整段文本，比较语义与拼音序一致。
 */
/**
 * 分段结果缓存。
 *
 * 一次 `sort` 里同一个书名会被比较 O(log n) 次，每次重跑正则切分 + 中文数词解析，
 * 上千本的库切排序要几十毫秒。字符串是不可变的，直接按原文缓存即可；
 * 上限 4096 条（一个书库的规模），超了清空重来，避免长会话里无限增长。
 */
const SEGMENT_CACHE = new Map<string, Segment[]>()
const SEGMENT_CACHE_MAX = 4096

function segmentize(input: string): Segment[] {
  const cached = SEGMENT_CACHE.get(input)
  if (cached !== undefined) return cached
  const segments = segmentizeUncached(input)
  if (SEGMENT_CACHE.size >= SEGMENT_CACHE_MAX) SEGMENT_CACHE.clear()
  SEGMENT_CACHE.set(input, segments)
  return segments
}

function segmentizeUncached(input: string): Segment[] {
  const segments: Segment[] = []
  let textStart = 0
  let index = 0
  const flushText = (end: number): void => {
    if (end > textStart) segments.push({ numeric: false, text: input.slice(textStart, end) })
  }
  while (index < input.length) {
    if (isDigitAt(input, index)) {
      flushText(index)
      let end = index + 1
      while (end < input.length && isDigitAt(input, end)) end += 1
      segments.push({ numeric: true, text: input.slice(index, end) })
      index = end
      textStart = end
      continue
    }
    if (isChineseNumeralChar(input[index] as string)) {
      let end = index + 1
      while (end < input.length && isChineseNumeralChar(input[end] as string)) end += 1
      const value = parseChineseNumber(input.slice(index, end))
      if (value !== null) {
        flushText(index)
        segments.push({ numeric: true, text: String(value) })
        textStart = end
      }
      // 解析不出来 → 留在文本段里（当普通字，不切段）
      index = end
      continue
    }
    index += 1
  }
  flushText(input.length)
  return segments
}

/** 去掉前导零后先比长度再比字典序，避免 parseInt 溢出（超大页码也正确）。 */
function compareNumericText(left: string, right: string): number {
  const l = left.replace(/^0+/, '')
  const r = right.replace(/^0+/, '')
  if (l.length !== r.length) return l.length - r.length
  if (l === r) return 0
  return l < r ? -1 : 1
}

/**
 * 自然序比较：`第2话` < `第10话`，`p3.jpg` < `p10.jpg`，`批次一` < `批次二`。
 * 返回 <0 / 0 / >0，符合 Array.prototype.sort 约定。
 *
 * @param a 左
 * @param b 右
 * @returns 负数表示 a 在前，正数表示 b 在前，0 表示等价
 */
export function natCompare(a: string, b: string): number {
  if (a === b) return 0
  const left = segmentize(a)
  const right = segmentize(b)
  const shared = Math.min(left.length, right.length)
  for (let i = 0; i < shared; i += 1) {
    const l = left[i]
    const r = right[i]
    if (l === undefined || r === undefined) break
    if (l.numeric && r.numeric) {
      const diff = compareNumericText(l.text, r.text)
      if (diff !== 0) return diff
      continue
    }
    if (l.numeric !== r.numeric) {
      // 数字段优先于文本段，例如「第2话」先于「第a话」，保证顺序稳定。
      // ★ 这条规则对**所有**数字段一视同仁（阿拉伯数字与中文数字都是数字段），
      //   否则会出现 a < b < c 但 a > c 的环（比较器非传递 → sort 结果不可复现）。
      return l.numeric ? -1 : 1
    }
    const diff = COLLATOR.compare(l.text, r.text)
    if (diff !== 0) return diff
  }
  if (left.length !== right.length) return left.length - right.length
  // 全半角 / 大小写差异在 collator 下相等时必须仍有全序
  return a < b ? -1 : 1
}

/**
 * 名称比较（书名 / 目录名 / 标签名）：中文拼音序 + 数字按值比较。
 *
 * 与 `natCompare` 的分工：
 *  - `natCompare` 走**分段**比较，适合路径、relPath 这类「结构化」的名字；
 *  - `compareNames` 先把中文数词折叠成阿拉伯数字，再交给 `localeCompare`，
 *    于是「第1卷 / 第2卷 / 第10卷」按数值排，而不是按拼音
 *    （拼音会把「第二卷」排在「第一卷」前面）。
 *
 * 折叠后若仍相等（`第1卷` ≡ `第一卷`），用 `natCompare` 兜底，
 * 保证返回的是**严格全序**（同样的输入永远得到同样的顺序）。
 *
 * @param a 左
 * @param b 右
 * @returns 负数表示 a 在前，正数表示 b 在前，0 表示完全相同
 */
export function compareNames(a: string, b: string): number {
  if (a === b) return 0
  const fa = foldChineseNumerals(a)
  const fb = foldChineseNumerals(b)
  // 复用模块级 collator：每次新建 Locale 对象在排序热路径上是纯浪费
  const diff = COLLATOR.compare(fa, fb)
  if (diff !== 0) return diff
  return natCompare(a, b)
}

/**
 * 按 key 取出的字符串做自然序排序，返回新数组（不改入参）。
 * 同 key 时保持原索引顺序，保证结果可复现。
 */
export function sortNatural<T>(items: T[], key: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, sortKey: key(item) }))
    .sort((l, r) => {
      const diff = natCompare(l.sortKey, r.sortKey)
      return diff !== 0 ? diff : l.index - r.index
    })
    .map((entry) => entry.item)
}
