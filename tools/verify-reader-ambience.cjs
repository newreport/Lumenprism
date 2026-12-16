#!/usr/bin/env node
/**
 * verify:reader-ambience
 *
 * 纯 node 读取 reader-ambience.css，断言：
 *  1. 五套主题（memphis 零变化 + cyber/clay/y2k/brutal）× 七部位
 *     （画布底 / 页衬页影 / 页间距 / 顶栏 / HUD / 底部进度 / 沉浸暗角）矩阵覆盖；
 *  2. 每套非默认主题在同一部位上的声明可辨识（四套签名互不相同）；
 *  3. 无 hex 颜色、无 backdrop-filter、无 animation / keyframes；
 *  4. 所有 transition 时长 ≤ 200ms，且有 prefers-reduced-motion 兜底；
 *  5. 翻页过渡只在既有开关 data-lp-page-turn-anim 非 none 时生效。
 *
 * 用法：node tools/verify-reader-ambience.cjs（仓库根目录）。
 * 失败逐条打印 FAIL 并 exit 1。
 */
const fs = require('node:fs')
const path = require('node:path')

const ROOT = process.cwd()
const CSS_PATH = path.join(
  ROOT,
  'apps/desktop/src/renderer/src/styles/reader-ambience.css'
)

let failures = 0
let passes = 0
function ok(message) {
  passes += 1
  console.log(`  PASS  ${message}`)
}
function fail(message) {
  failures += 1
  console.error(`  FAIL  ${message}`)
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 极简规则解析：返回 { selector, body, media }；@media 内规则递归展开。 */
function parseRules(css) {
  const rules = []
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open === -1) break
    const prelude = css.slice(i, open).trim()
    let depth = 1
    let j = open + 1
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth += 1
      else if (css[j] === '}') depth -= 1
      j += 1
    }
    const body = css.slice(open + 1, j - 1)
    if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
      for (const inner of parseRules(body)) {
        rules.push({ ...inner, media: prelude })
      }
    } else if (!prelude.startsWith('@')) {
      rules.push({ selector: prelude, body, media: null })
    }
    i = j
  }
  return rules
}

function splitSelectors(selector) {
  return selector
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function normalize(text) {
  return text.replace(/\s+/g, ' ').trim()
}

/* ── 主题档位（与 useTheme.ts / THEME-PACKS.md 一致）────────────────────── */
const THEMES = [
  { id: 'cyber', attr: "data-lp-radius='sharp'", label: '赛博' },
  { id: 'clay', attr: "data-lp-radius='clay'", label: '黏土' },
  { id: 'y2k', attr: "data-lp-radius='bubble'", label: 'Y2K' },
  { id: 'brutal', attr: "data-lp-radius='square'", label: '粗野' }
]

/* 七部位：选择器片段（任一命中即可）+ 该部位必须出现的视觉属性 */
const PARTS = {
  canvas: {
    label: '画布底',
    needles: ['bg-reader-canvas', "data-lp-reader-kind='novel'"],
    props: ['background']
  },
  page: {
    label: '页衬页影',
    needles: [
      'data-lp-comic-page',
      'data-lp-spread-half',
      'pdf-page',
      'novel-paged-page'
    ],
    props: ['box-shadow']
  },
  gap: {
    label: '页间距',
    needles: ['data-lp-comic-page-index'],
    props: ['background']
  },
  topbar: {
    label: '顶栏',
    needles: ['data-lp-reader-topbar'],
    props: ['background', 'border', 'box-shadow']
  },
  hud: {
    label: 'HUD',
    needles: ['data-lp-reader-hud'],
    props: ['background', 'border', 'box-shadow']
  },
  progress: {
    label: '底部进度',
    needles: [
      'data-lp-reader-progress-track',
      'data-lp-reader-progress-fill'
    ],
    props: ['background', 'box-shadow']
  },
  vignette: {
    label: '沉浸暗角',
    needles: ["data-lp-reader-chrome='immersive'"],
    props: ['background', 'box-shadow']
  }
}

const MEMPHIS_DEFAULT_TIERS = [
  "data-lp-radius='round'",
  "data-lp-border='thick'",
  "data-lp-shadow='hard'",
  "data-lp-type='default'"
]

console.log('reader-ambience: 文件与硬约束')
if (!fs.existsSync(CSS_PATH)) {
  fail(`缺少 ${path.relative(ROOT, CSS_PATH)}`)
  process.exit(1)
}
const raw = fs.readFileSync(CSS_PATH, 'utf8')
const css = stripComments(raw)
const rules = parseRules(css)

if (/#[0-9a-fA-F]{3,8}\b/.test(css)) {
  fail('存在 hex 颜色字面量（应只用令牌 / rgb 中性色）')
} else {
  ok('无 hex 颜色字面量')
}

if (/backdrop-filter/i.test(css)) {
  fail('存在 backdrop-filter（糖玻璃只能用半透明底 + 内高光 + 亮边）')
} else {
  ok('无 backdrop-filter')
}

if (/(^|[\s;{])animation\s*:/m.test(css) || /@keyframes/.test(css)) {
  fail('存在 animation / @keyframes（氛围层只允许 transition）')
} else {
  ok('无 animation / keyframes')
}

/* 过渡时长：所有 transition / transition-duration 必须 ≤ 200ms */
const durationViolations = []
for (const rule of rules) {
  const decls = rule.body.match(/(?:^|;)\s*transition(?:-duration)?\s*:\s*([^;}]+)/g) ?? []
  for (const decl of decls) {
    const times = [...decl.matchAll(/([\d.]+)(ms|s)\b/g)]
    for (const [, value, unit] of times) {
      const ms = unit === 's' ? Number(value) * 1000 : Number(value)
      if (ms > 200) {
        durationViolations.push(`${ms}ms（${normalize(rule.selector).slice(0, 80)}）`)
      }
    }
  }
}
if (durationViolations.length === 0) {
  ok('所有 transition 时长 ≤ 200ms')
} else {
  fail(`过渡超时：${durationViolations.join('；')}`)
}

/* prefers-reduced-motion 兜底 */
const reducedBlocks = rules.filter(
  (r) => r.media && /prefers-reduced-motion:\s*reduce/.test(r.media)
)
const reducedKills = reducedBlocks.some((r) =>
  /transition\s*:\s*none|transition-duration\s*:\s*0\.0?1ms/i.test(r.body)
)
if (reducedBlocks.length > 0 && reducedKills) {
  ok('存在 prefers-reduced-motion 过渡归零兜底')
} else {
  fail('缺少 prefers-reduced-motion 过渡归零兜底')
}

/* 应用内 reduceMotion 镜像 */
if (/data-lp-motion-reduced/.test(css)) {
  ok('应用 reduceMotion 设置有 data-lp-motion-reduced 兜底')
} else {
  fail('缺少 html[data-lp-motion-reduced] 兜底（ReaderView 镜像应用开关）')
}

console.log('')
console.log('reader-ambience: 5 主题 × 7 部位矩阵')

function ruleMatches(rule, themeAttr, needles) {
  const selectors = splitSelectors(rule.selector)
  return selectors.some((sel) => {
    if (!sel.includes(themeAttr)) return false
    return needles.some((needle) => sel.includes(needle))
  })
}

function bodyHasProp(body, props) {
  // 允许 background-color / border-bottom-width 等长属性名命中前缀
  return props.some((prop) =>
    new RegExp(`(^|;)\\s*${prop}(?:-[\\w-]+)?\\s*:`, 'm').test(body)
  )
}

const signatures = {}
for (const partId of Object.keys(PARTS)) signatures[partId] = []

for (const theme of THEMES) {
  const row = []
  for (const [partId, part] of Object.entries(PARTS)) {
    const matched = rules.filter(
      (r) => ruleMatches(r, theme.attr, part.needles) && bodyHasProp(r.body, part.props)
    )
    if (matched.length === 0) {
      fail(`${theme.id}/${partId} 缺少命中规则（${part.needles.join(' 或 ')}）`)
      row.push('FAIL')
      continue
    }
    const signature = normalize(matched.map((r) => r.body).join(' || '))
    signatures[partId].push(signature)
    row.push('PASS')
    ok(`${theme.label} · ${part.label}（${matched.length} 条规则）`)
  }
  console.log(`  [${theme.id}] ${row.map((s) => (s === 'PASS' ? '✓' : '✗')).join(' ')}`)
}

/* memphis：零覆盖——不得出现任何默认档位选择器 */
const memphisHits = []
for (const rule of rules) {
  const selectors = splitSelectors(rule.selector)
  for (const sel of selectors) {
    if (MEMPHIS_DEFAULT_TIERS.some((tier) => sel.includes(tier))) {
      memphisHits.push(normalize(sel).slice(0, 100))
    }
  }
}
if (memphisHits.length === 0) {
  ok('memphis 零像素变化：无 round/thick/hard/default 档位覆盖规则（7 部位全部沿用现状）')
} else {
  fail(`memphis 出现默认档位覆盖：${memphisHits.join('；')}`)
}
console.log('  [memphis] ✓ 画布底 页衬 页间距 顶栏 HUD 进度 暗角 均为「零覆盖」')

/* 可辨识差异：同一部位四套主题的声明签名必须互不相同 */
console.log('')
console.log('reader-ambience: 四套主题同部位可辨识差异')
for (const [partId, sigs] of Object.entries(signatures)) {
  if (sigs.length < THEMES.length) {
    fail(`${partId} 未集齐四套主题签名，跳过差异比较`)
    continue
  }
  const unique = new Set(sigs)
  if (unique.size === THEMES.length) {
    ok(`${PARTS[partId].label}：四套主题声明互不相同`)
  } else {
    fail(`${PARTS[partId].label}：存在主题声明完全相同，差异不足`)
  }
}

/* 翻页过渡开关门控 */
const gatedTurn = rules.some((r) => {
  const selectors = splitSelectors(r.selector)
  const gated = selectors.some(
    (sel) =>
      sel.includes('data-lp-page-turn-anim') &&
      sel.includes(":not([data-lp-page-turn-anim='none'])")
  )
  if (!gated) return false
  const hasTransition = /transition\s*:/.test(r.body)
  return hasTransition
})
if (gatedTurn) {
  ok('翻页过渡仅在 data-lp-page-turn-anim 非 none 时生效')
} else {
  fail('缺少「翻页动画开关为开」门控的过渡规则')
}

console.log('')
if (failures > 0) {
  console.error(`reader-ambience: ${failures} 项失败，${passes} 项通过`)
  process.exit(1)
}
console.log(`reader-ambience: 全部通过（${passes} 项）`)
