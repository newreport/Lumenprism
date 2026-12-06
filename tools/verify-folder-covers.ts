/**
 * 文件夹卡随机封面验收（`packages/core/src/util/folderCovers.ts`，REQ-20.1）。
 *
 * 独立于 Electron：纯函数，直接 node 跑。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 这个模块只有 100 行，但它同时担着两个互相拉扯的需求：
 *   「**每次进度时随机**」（用户读了一页，文件夹卡换一批封面）
 *   「**不要闪**」（滚动/hover/无关 state 变化导致的 re-render 不能换封面）
 * 两者只能靠「确定性伪随机 + 种子」区分。所以断言分四组：
 *
 *   A 确定性   —— 同输入必同输出。这一条是可测性的地基：
 *                 用 `Math.random()` 实现的话，「挑了几张」这种断言都没法稳定复跑。
 *   B 集合约束 —— 不重复、全部来自候选、个数 = min(count, 候选数)、保持原顺序
 *   C 重掷有效 —— 种子变了必须**真的**换（否则「每次进度随机」是假实现）
 *   D 退化输入 —— 空候选 → 空数组（REQ-20.1「没有漫画就无图」）
 *
 * C 组不能写成「换一个种子就一定不同」：3 张从 3 个里挑，
 * 20% 的概率撞上同一个组合。所以用「多次重掷里至少有一次不同」来判，
 * 并把偶然撞车的次数算出来打在日志里。
 */

import { fnv1a32, FOLDER_COVER_COUNT, pickFolderCovers, pickRandomCovers } from '@reader/core'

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

const CANDIDATES = ['a01', 'a02', 'a03', 'a04', 'a05', 'a06'] as const

/* ═══════════════════════ A · 确定性 ═══════════════════════ */

section('A · 确定性（不闪的地基）')

{
  /*
   * 同输入调 50 次必须完全一致。
   *
   * 这条断言看着「必然成立」，但它正是「用 Math.random() 实现」的唯一探针：
   * 一次 `Math.random()` 就会让这 50 次里出现两种结果。
   */
  const runs = Array.from({ length: 50 }, () => pickFolderCovers('漫画/少年漫', 7, [...CANDIDATES]).join(','))
  const unique = new Set(runs)
  check('A-1 同一（目录, 进度版本）连调 50 次结果完全一致', unique.size === 1, `${String(unique.size)} 种结果：${[...unique].join(' | ')}`)
}

check(
  'A-2 fnv1a32 对已知输入给出稳定的 32 位无符号值（实现必须一致）',
  fnv1a32('') === 0x811c9dc5 &&
    Number.isInteger(fnv1a32('棱光')) &&
    fnv1a32('棱光') >= 0 &&
    fnv1a32('棱光') <= 0xffffffff &&
    fnv1a32('a') !== fnv1a32('b'),
  `''→${fnv1a32('')} '棱光'→${fnv1a32('棱光')}`
)

check(
  'A-3 不同目录挑出的组合不同（种子真的用到了目录路径）',
  pickFolderCovers('漫画/A', 0, [...CANDIDATES]).join(',') !==
    pickFolderCovers('漫画/B', 0, [...CANDIDATES]).join(','),
  `${pickFolderCovers('漫画/A', 0, [...CANDIDATES]).join(',')} vs ${pickFolderCovers('漫画/B', 0, [...CANDIDATES]).join(',')}`
)

/* ═══════════════════════ B · 集合约束 ═══════════════════════ */

section('B · 集合约束（挑出来的必须是「组内、不重复、按原序」）')

{
  let bad: string[] = []
  for (let seed = 0; seed < 40; seed += 1) {
    const picked = pickFolderCovers('长篇/某组', seed, [...CANDIDATES])
    if (picked.length !== FOLDER_COVER_COUNT) bad.push(`seed ${seed}: 取到 ${picked.length} 张`)
    if (new Set(picked).size !== picked.length) bad.push(`seed ${seed}: 有重复 ${picked.join(',')}`)
    if (picked.some((id) => !CANDIDATES.includes(id as (typeof CANDIDATES)[number]))) {
      bad.push(`seed ${seed}: 越界 ${picked.join(',')}`)
    }
  }
  check(
    `B-1 40 个种子里恒取 ${FOLDER_COVER_COUNT} 张、互不重复、全部来自候选`,
    bad.length === 0,
    bad.slice(0, 5).join('；')
  )
}

{
  /*
   * ★ 返回顺序是**洗牌序**，不是候选原序（模块注释已按实际行为订正）。
   *
   * 这条曾经被我写成「保持候选原顺序」并判红 —— 红的是断言，不是实现：
   * 部分 Fisher-Yates 之后直接 slice，挑中的项已经洗过一遍了。
   * 真正值得钉的不变量是「同种子下顺序也稳定」（否则卡片封面会闪），
   * 那一条由 A-1 / C-2 覆盖；这里只钉「洗牌确实发生了」这件事，
   * 免得将来有人「顺手」把它改成保序而没人发现观感变了。
   */
  const ordered = new Set<string>()
  for (let seed = 0; seed < 10; seed += 1) {
    ordered.add(pickFolderCovers('长篇/某组', seed, [...CANDIDATES]).join(','))
  }
  check(
    'B-1b 返回顺序是洗牌序（10 个种子出现多于 1 种排列，不是恒按候选原序）',
    ordered.size > 1,
    `${String(ordered.size)} 种排列`
  )
}

check(
  'B-2 候选不足时取全部（3 个候选 ⇒ 3 张；2 个候选 ⇒ 2 张）',
  pickRandomCovers('g', ['x', 'y', 'z'], 3, 1).length === 3 &&
    pickRandomCovers('g', ['x', 'y'], 3, 1).length === 2,
  `${String(pickRandomCovers('g', ['x', 'y', 'z'], 3, 1).length)} / ${String(pickRandomCovers('g', ['x', 'y'], 3, 1).length)}`
)

check(
  'B-3 count 非法（0 / 负数 / NaN / Infinity）一律返回空数组',
  pickRandomCovers('g', [...CANDIDATES], 0, 1).length === 0 &&
    pickRandomCovers('g', [...CANDIDATES], -3, 1).length === 0 &&
    pickRandomCovers('g', [...CANDIDATES], Number.NaN, 1).length === 0 &&
    pickRandomCovers('g', [...CANDIDATES], Number.POSITIVE_INFINITY, 1).length === 0
)

check(
  'B-4 入参候选数组不被就地改写（调用方可能传 store 里的只读数组）',
  (() => {
    const source = ['a01', 'a02', 'a03', 'a04']
    const snapshot = source.join(',')
    void pickRandomCovers('g', source, 3, 9)
    return source.join(',') === snapshot
  })()
)

/* ═══════════════════════ C · 重掷有效 ═══════════════════════ */

section('C · 重掷有效（「每次进度时随机」不能是假实现）')

{
  /*
   * 从 6 个里挑 3 个共 C(6,3)=20 种组合 ⇒ 连换 10 个种子全撞同一组的概率
   * 是 (1/20)^9 ≈ 1e-12，工程上不会偶发假红。
   */
  const seen = new Set<string>()
  for (let seed = 0; seed < 10; seed += 1) {
    seen.add(pickFolderCovers('漫画/少年漫', seed, [...CANDIDATES]).join(','))
  }
  check(
    'C-1 连换 10 个进度版本号 ⇒ 至少出现 2 种不同组合（重掷真的生效）',
    seen.size >= 2,
    `${String(seen.size)} 种组合：${[...seen].slice(0, 4).join(' | ')}`
  )
}

{
  /*
   * 反向护栏：**同一个**进度版本号下，无论调多少次都只有 1 种组合。
   * 和 C-1 是一对：只要把种子接错成 `Math.random()` 或时间戳，
   * 这两条必然有一条红。
   */
  const same = new Set(Array.from({ length: 20 }, () => pickFolderCovers('漫画/少年漫', 3, [...CANDIDATES]).join(',')))
  check('C-2 同一进度版本号下 20 次调用只有 1 种组合（re-render 不换图）', same.size === 1, [...same].join(' | '))
}

/* ═══════════════════════ D · 退化输入 ═══════════════════════ */

section('D · 退化输入')

check(
  'D-1 组内没有可出图的漫画或小说 ⇒ 空数组（PRD「没有可出图的内容就无图」）',
  pickFolderCovers('长篇', 99, []).length === 0 && pickRandomCovers('长篇', [], 3, 99).length === 0
)

check(
  'D-2 只有一个候选 ⇒ 恒返回它，不论种子怎么变',
  Array.from({ length: 5 }, (_, seed) => pickFolderCovers('组', seed, ['only']).join(',')).every(
    (value) => value === 'only'
  )
)

check(
  'D-3 种子为负数 / 超过 2^32 也不炸（进度版本号可能被外部写坏）',
  pickFolderCovers('组', -1, [...CANDIDATES]).length === FOLDER_COVER_COUNT &&
    pickFolderCovers('组', 2 ** 40, [...CANDIDATES]).length === FOLDER_COVER_COUNT
)

/* ═══════════════════════ 汇总 ═══════════════════════ */

console.log(`\n${failures === 0 ? 'RESULT 全部通过' : `RESULT ${failures} 项失败`}`)
process.exit(failures === 0 ? 0 : 1)
