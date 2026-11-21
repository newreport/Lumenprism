/**
 * 自然序比较器验收（`packages/core/src/util/natural.ts`）。
 *
 * 独立于 Electron：纯函数，直接 node 跑。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 为什么这个文件单独存在，而不是塞进 verify-v5：
 *
 * 比较器是**全序**要求的基础设施 —— 它一旦非传递（a < b < c 但 a > c），
 * `Array.prototype.sort` 的结果就取决于引擎实现，不再可复现。
 * 而「中文数字」这条修复（`批次一` < `批次二` < `批次十`）天然有引入环的风险：
 * 一旦「数字段 vs 文本段」在不同位置给出不同答案，就会出现
 *
 *     A = "第1话"   →  [num 1][text 话]
 *     B = "第一话"   →  [num 1][text 话]      ← 中文数词折叠后与 A 等价
 *     C = "第a话"   →  [text 第a][text 话]    ← 数字段/文本段错位
 *
 * 所以断言分三组：
 *   A  顺序断言   —— 具体名字对的具体先后（用户看得见的那些）
 *   B  解析断言   —— `parseChineseNumber` 的合法/非法边界
 *   C  不变量断言 —— **传递性 / 反对称性 / 幺半性**，用组合枚举跑，
 *                    这是唯一能守住「全序」的断言形态
 *
 * C 组是本文件的价值所在：A 组全绿但比较器有环，A 组根本发现不了。
 */

import { compareNames, foldChineseNumerals, natCompare, parseChineseNumber, sortNatural } from '@reader/core'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

/** 断言 a 排在 b 前面（严格小于）。 */
function before(a: string, b: string): boolean {
  return natCompare(a, b) < 0
}

// ═══════════════════════════════════════════════════════════════════════
// A  顺序断言
// ═══════════════════════════════════════════════════════════════════════

section('A 顺序：中文数字按值比较（不是拼音序）')

check(
  '批次一 < 批次二 < 批次十（拼音序会把「二」排到「一」前面）',
  before('批次一', '批次二') && before('批次二', '批次十') && before('批次一', '批次十'),
  `compare(批次一,批次二)=${natCompare('批次一', '批次二')} compare(批次二,批次十)=${natCompare('批次二', '批次十')}`
)

check(
  '卷一 < 卷二 < 卷十 < 卷二十',
  before('卷一', '卷二') && before('卷二', '卷十') && before('卷十', '卷二十'),
  `compare(卷十,卷二十)=${natCompare('卷十', '卷二十')}`
)

check(
  '第1话 < 第2话 < 第10话（阿拉伯数字仍然按值）',
  before('第1话', '第2话') && before('第2话', '第10话'),
  `compare(第2话,第10话)=${natCompare('第2话', '第10话')}`
)

check(
  '中文数字与阿拉伯数字混排也按值：第9话 < 第10话',
  before('第9话', '第10话'),
  `compare(第9话,第10话)=${natCompare('第9话', '第10话')}`
)

check(
  '「一百零八」按 108 参与比较（大于「九十九」）',
  before('九十九', '一百零八'),
  `compare(九十九,一百零八)=${natCompare('九十九', '一百零八')}`
)

section('A 顺序：非法数词退回文本序，不误判成数字')

check(
  '「一二」不是合法数词 → 不参与数值比较（与「一」不同序）',
  natCompare('一二', '一') !== 0,
  `compare(一二,一)=${natCompare('一二', '一')}`
)

check(
  '「百」单独出现不是数词（百年孤独 / 千与千寻 不能被当数字）',
  natCompare('百年孤独', '千与千寻') !== 0 && natCompare('百', '一') !== 0,
  `compare(百,一)=${natCompare('百', '一')}`
)

check(
  '「零」单独出现不是数词',
  natCompare('零', '一') !== 0,
  `compare(零,一)=${natCompare('零', '一')}`
)

section('A 顺序：路径 / 文件名场景（真实用例）')

check(
  'relPath：漫画/B-300/批次一 < 漫画/B-300/批次二',
  before('漫画/B-300/批次一', '漫画/B-300/批次二'),
  `compare=${natCompare('漫画/B-300/批次一', '漫画/B-300/批次二')}`
)

check(
  'CBZ 内页序：第01页 < 第02页 < 第10页（页序错一位是灾难）',
  before('第01页.jpg', '第02页.jpg') && before('第02页.jpg', '第10页.jpg'),
  `compare(第02页.jpg,第10页.jpg)=${natCompare('第02页.jpg', '第10页.jpg')}`
)

check(
  'CBZ 内页序：中文页名 第一页 < 第二页 < 第十页',
  before('第一页.jpg', '第二页.jpg') && before('第二页.jpg', '第十页.jpg'),
  `compare(第二页.jpg,第十页.jpg)=${natCompare('第二页.jpg', '第十页.jpg')}`
)

check(
  '前缀相同但段数不同：批次一 < 批次一甲（段数少的在前）',
  before('批次一', '批次一甲'),
  `compare=${natCompare('批次一', '批次一甲')}`
)

check(
  '纯文本比较不受影响：alpha < beta',
  before('alpha', 'beta'),
  `compare=${natCompare('alpha', 'beta')}`
)

section('A 顺序：名称比较（compareNames，书名 / 目录名口径）')

check(
  'compareNames：第一卷 < 第二卷 < 第十卷',
  compareNames('第一卷', '第二卷') < 0 && compareNames('第二卷', '第十卷') < 0,
  `compare(第二卷,第十卷)=${compareNames('第二卷', '第十卷')}`
)

check(
  'compareNames：与 natCompare 同向（两套口径不许打架）',
  compareNames('第一卷', '第二卷') < 0 && natCompare('第一卷', '第二卷') < 0,
  `compareNames=${compareNames('第一卷', '第二卷')} natCompare=${natCompare('第一卷', '第二卷')}`
)

check(
  'compareNames：折叠后等价的两个名字仍给出稳定顺序（严格全序，不返回 0）',
  compareNames('第1卷', '第一卷') !== 0 && compareNames('第一卷', '第1卷') === -compareNames('第1卷', '第一卷'),
  `compare(第1卷,第一卷)=${compareNames('第1卷', '第一卷')}`
)

check(
  'compareNames：完全相同的名字返回 0',
  compareNames('第一卷', '第一卷') === 0
)

section('A 顺序：sortNatural 结果稳定且可复现')

{
  const input = ['第10页', '第2页', '第1页', '第一页', '第二页', '批次二', '批次一']
  const once = sortNatural(input, (s) => s)
  const twice = sortNatural(input, (s) => s)
  const expected = ['第1页', '第一页', '第2页', '第二页', '第10页', '批次一', '批次二']
  check(
    'sortNatural：中文数字参与排序且结果可复现',
    once.join('|') === expected.join('|') && twice.join('|') === expected.join('|'),
    `got=${once.join('|')}`
  )
}

// ═══════════════════════════════════════════════════════════════════════
// B  解析断言
// ═══════════════════════════════════════════════════════════════════════

section('B 解析：parseChineseNumber 合法值')

const validCases: Array<[string, number]> = [
  ['一', 1],
  ['二', 2],
  ['两', 2],
  ['九', 9],
  ['十', 10],
  ['十一', 11],
  ['十二', 12],
  ['二十', 20],
  ['二十三', 23],
  ['九十九', 99],
  ['一百', 100],
  ['一百零八', 108],
  ['一百二十三', 123],
  ['一千', 1000],
  ['一千零一', 1001],
  ['一万', 10000],
  ['十万', 100000]
]

for (const [text, expected] of validCases) {
  const actual = parseChineseNumber(text)
  check(`parseChineseNumber('${text}') === ${expected}`, actual === expected, `got=${String(actual)}`)
}

section('B 解析：parseChineseNumber 非法值（必须返回 null，不能瞎猜）')

const invalidCases = [
  '一二', // 两个非零数字连写
  '零一', // 零不能在开头
  '百', // 单位光秃秃
  '千',
  '万',
  '千万',
  '一二三',
  '',
  'abc',
  '十十'
]

for (const text of invalidCases) {
  const actual = parseChineseNumber(text)
  check(`parseChineseNumber('${text}') === null`, actual === null, `got=${String(actual)}`)
}

section('B 解析：foldChineseNumerals 折叠')

check(
  "foldChineseNumerals('第十二卷') === '第12卷'",
  foldChineseNumerals('第十二卷') === '第12卷',
  `got=${foldChineseNumerals('第十二卷')}`
)

check(
  "foldChineseNumerals('第一批') === '第1批'",
  foldChineseNumerals('第一批') === '第1批',
  `got=${foldChineseNumerals('第一批')}`
)

check(
  "foldChineseNumerals('百年孤独') === '百年孤独'（非法数词原样保留）",
  foldChineseNumerals('百年孤独') === '百年孤独',
  `got=${foldChineseNumerals('百年孤独')}`
)

check(
  "foldChineseNumerals('第1卷') === '第1卷'（阿拉伯数字不动）",
  foldChineseNumerals('第1卷') === '第1卷',
  `got=${foldChineseNumerals('第1卷')}`
)

// ═══════════════════════════════════════════════════════════════════════
// C  不变量断言：全序
// ═══════════════════════════════════════════════════════════════════════

section('C 不变量：比较器是全序（传递 / 反对称 / 幺半）')

/**
 * 组合枚举用的名字池。
 *
 * 刻意混了三类「容易让比较器分裂」的名字：
 *  - 纯文本
 *  - 阿拉伯数字
 *  - 中文数字（含合法的与不法的）
 * 另加几条**段边界错位**的（数字段与文本段在同一位置撞车），
 *  那正是环最容易出现的地方。
 */
const CORPUS = [
  'a',
  'ab',
  'abc',
  'a1',
  'a2',
  'a10',
  'a01',
  'a1b',
  'a1b2',
  'b1',
  'b2',
  '第1话',
  '第2话',
  '第10话',
  '第一话',
  '第二话',
  '第十话',
  '第一二话',
  '批次一',
  '批次二',
  '批次十',
  '批次一甲',
  '卷一',
  '卷二',
  '卷十',
  '卷二十',
  '一百',
  '一百零八',
  '一二',
  '零',
  '百',
  '十年',
  '百年孤独',
  '千与千寻',
  '001',
  '1',
  '10',
  '0',
  'p3.jpg',
  'p10.jpg',
  '第01页.jpg',
  '第02页.jpg',
  '第10页.jpg',
  '第一页.jpg',
  '第二页.jpg',
  '第十页.jpg'
]

/** 反对称性：cmp(a,b) === -cmp(b,a)（a≠b 时不能都返回 0）。 */
{
  let bad: string[] = []
  for (const a of CORPUS) {
    for (const b of CORPUS) {
      if (a === b) continue
      const ab = natCompare(a, b)
      const ba = natCompare(b, a)
      if (ab !== -ba) bad.push(`${a}|${b} → ${ab} / ${ba}`)
    }
  }
  check(
    `natCompare 反对称（${CORPUS.length}² 组）`,
    bad.length === 0,
    bad.length === 0 ? '' : bad.slice(0, 5).join(' ; ')
  )
}

/** 传递性：a < b 且 b < c ⟹ a < c。这是「全序」的核心，也是最难守的一条。 */
{
  let bad: string[] = []
  for (const a of CORPUS) {
    for (const b of CORPUS) {
      if (natCompare(a, b) >= 0) continue
      for (const c of CORPUS) {
        if (natCompare(b, c) >= 0) continue
        if (natCompare(a, c) >= 0) {
          bad.push(`${a} < ${b} < ${c} 但 compare(${a},${c})=${natCompare(a, c)}`)
        }
      }
    }
  }
  check(
    `natCompare 传递（${CORPUS.length}³ 组合枚举）`,
    bad.length === 0,
    bad.length === 0 ? '' : bad.slice(0, 5).join(' ; ')
  )
}

/** 幺半性：cmp(a,a) === 0。 */
{
  const bad = CORPUS.filter((s) => natCompare(s, s) !== 0)
  check('natCompare 幺半（cmp(a,a)===0）', bad.length === 0, bad.join(', '))
}

/** compareNames 同样必须是全序 —— 它是给书名/目录名用的，不能只在一边成立。 */
{
  let bad: string[] = []
  for (const a of CORPUS) {
    for (const b of CORPUS) {
      if (a === b) continue
      const ab = compareNames(a, b)
      const ba = compareNames(b, a)
      if (ab !== -ba) bad.push(`${a}|${b} → ${ab} / ${ba}`)
    }
  }
  check(`compareNames 反对称（${CORPUS.length}² 组）`, bad.length === 0, bad.slice(0, 5).join(' ; '))
}

{
  let bad: string[] = []
  for (const a of CORPUS) {
    for (const b of CORPUS) {
      if (compareNames(a, b) >= 0) continue
      for (const c of CORPUS) {
        if (compareNames(b, c) >= 0) continue
        if (compareNames(a, c) >= 0) {
          bad.push(`${a} < ${b} < ${c} 但 compareNames(${a},${c})=${compareNames(a, c)}`)
        }
      }
    }
  }
  check(
    `compareNames 传递（${CORPUS.length}³ 组合枚举）`,
    bad.length === 0,
    bad.length === 0 ? '' : bad.slice(0, 5).join(' ; ')
  )
}

/**
 * 排序结果唯一性：同一组输入排两次必须完全一致，
 * 而且排序结果里任意相邻两项必须满足比较器（不允许「排出来但顺序不认」）。
 */
{
  const shuffled = [...CORPUS].reverse()
  const s1 = sortNatural(CORPUS, (s) => s)
  const s2 = sortNatural(shuffled, (s) => s)
  check(
    'sortNatural：输入顺序不影响输出（排序是确定的）',
    s1.join('|') === s2.join('|'),
    s1.join('|') === s2.join('|') ? '' : `a=${s1.join('|')} b=${s2.join('|')}`
  )
  let bad = ''
  for (let i = 1; i < s1.length; i += 1) {
    if (natCompare(s1[i - 1] as string, s1[i] as string) > 0) {
      bad = `${s1[i - 1]} > ${s1[i]}`
      break
    }
  }
  check('sortNatural：相邻项满足比较器', bad === '', bad)
}

/**
 * 「折叠后等价」必须真的排在**同一位置** ——
 * 否则用户会看到「第1卷」和「第一卷」被别的卷夹在中间（同一卷出现两次）。
 *
 * 注意：这里断言的是**相邻**，不是「比较结果 === 0」。
 * `natCompare` 刻意对不同字符串返回非 0 —— 那是**严格全序**的要求：
 * 比较器一旦对两个不同名字返回 0，它们之间的先后就取决于输入顺序，
 * `sort` 的结果不再可复现。相邻性才是用户看得见的性质。
 */
{
  const pairs: Array<[string, string, string]> = [
    // [阿拉伯写法, 中文写法, 中间的邻居]
    ['第1卷', '第一卷', '第2卷'],
    ['第10卷', '第十卷', '第2卷'],
    ['批次一', '批次1', '批次二'],
    ['第2话', '第二话', '第10话']
  ]
  const bad: string[] = []
  for (const [arabic, chinese, neighbor] of pairs) {
    const sorted = sortNatural([arabic, neighbor, chinese], (s) => s)
    const ia = sorted.indexOf(arabic)
    const ic = sorted.indexOf(chinese)
    if (ia < 0 || ic < 0 || Math.abs(ia - ic) !== 1) {
      bad.push(`${arabic} / ${chinese} 不相邻：${sorted.join('|')}`)
    }
  }
  check(
    '中文数字与阿拉伯数字折叠后相邻（同一卷不会排成两处）',
    bad.length === 0,
    bad.join(' ; ')
  )
}

/**
 * 随机模糊测试：生成一批含数字 / 中文数字 / 文本的名字，
 * 穷举三元组验证传递性。
 *
 * 固定种子 → 失败可复现（不能靠「这次随机没撞上」蒙混过关）。
 */
{
  const SEED = 20261121
  let seed = SEED
  const rnd = (): number => {
    // xorshift32：确定性、无依赖
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return ((seed >>> 0) % 100000) / 100000
  }
  const pieces = ['第', '话', '页', '卷', '批次', 'a', 'Z', '一', '二', '十', '百', '零', '两', '0', '1', '9', '10', '01', '.jpg']
  const pool: string[] = []
  for (let i = 0; i < 60; i += 1) {
    const n = 1 + Math.floor(rnd() * 3)
    let s = ''
    for (let j = 0; j < n; j += 1) {
      s += pieces[Math.floor(rnd() * pieces.length)]
    }
    pool.push(s)
  }

  let bad = ''
  outer: for (const a of pool) {
    for (const b of pool) {
      if (natCompare(a, b) >= 0) continue
      for (const c of pool) {
        if (natCompare(b, c) >= 0) continue
        if (natCompare(a, c) >= 0) {
          bad = `${a} < ${b} < ${c} 但 compare(${a},${c})=${natCompare(a, c)}`
          break outer
        }
      }
    }
  }
  check(`natCompare 传递（随机模糊 ${pool.length} 名 / 种子 ${SEED}）`, bad === '', bad)
}

// ── 汇总 ────────────────────────────────────────────────────────────────
console.log(`\n═══ 汇总 ═══`)
if (failures > 0) {
  console.log(`失败 ${failures} 项`)
  process.exit(1)
}
console.log('全部通过')
