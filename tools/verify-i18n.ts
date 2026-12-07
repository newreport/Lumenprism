/**
 * i18n（四语：英 / 简中 / 繁中 / 日）验收闸门。
 *
 * 历史说明：本文件原来是一具「i18n 未落地时打 SKIP 并退出 0」的骨架。
 * M4 落地后骨架的豁免条款**已撤销** —— 运行时、四份 catalog、渲染层抽取都在仓库里，
 * 再 SKIP 就等于放弃验收。现在它是真断言，任何一条红都退 1。
 *
 * 覆盖的硬要求（PRD REQ-08.x）：
 *   08.1  t() 入口与运行时行为（取值 / 回退 / 插值 / 复数 / 缺 key 不露空串）
 *   08.2  四份 catalog 的 key 集合**完全一致**
 *   08.3  源码里 `t('...')` 用到的 key 必须都在 catalog 里；反向未引用只 WARN
 *   08.5  settings.json 的 locale 白名单与非法值回退
 *   08.6  首启按系统语言检测（zh-TW → zh-Hant 是最易写错的一条）
 *   08.7  繁体**独立撰写**：与简中差异率 > 30%，且不含简体独有字
 *   08.8  渲染层零硬编码中文（排除 i18n 目录、冻结的远程挂载 UI、`i18n:locked` 标记行）
 *   08.11 日期 / 体积 / 相对时间走 locale 敏感格式化
 *   08.12 日语是真翻译：含假名的条目 > 20%，且不含简体独有字
 *
 * 运行：npm run verify:i18n
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  CATALOGS,
  LOCALES,
  LOCALE_LABELS,
  detectLocaleFrom,
  formatBytes,
  formatDate,
  formatRelativeTime,
  setLocale,
  t,
  tIn,
  translate,
} from '../apps/desktop/src/shared/i18n'
import type { Catalogs, Locale, TranslationMap } from '../apps/desktop/src/shared/i18n'
import { sanitizeSettings } from '../apps/desktop/src/main/store/settingsStore'

let failures = 0
let passes = 0
let skips = 0
let warns = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function skip(name: string, reason: string): void {
  skips += 1
  console.log(`SKIP ${name} :: ${reason}`)
}

function warn(name: string, detail: string): void {
  warns += 1
  console.log(`WARN ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
}

const ROOT = process.cwd()
const RENDERER_SRC = path.join(ROOT, 'apps/desktop/src/renderer/src')
const SHARED_I18N = path.join(ROOT, 'apps/desktop/src/shared/i18n')

/* ───────────────────────── 通用：源码遍历 ───────────────────────── */

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])

function walkSources(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      walkSources(full, out)
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(full)
    }
  }
  return out
}

const relativeOf = (file: string): string => path.relative(ROOT, file).split(path.sep).join('/')

/* ───────────────────────── 0. Locale 值域（源码声明） ───────────────────────── */

function declaredUnion(source: string, typeName: string): string[] | null {
  const marker = new RegExp(`export\\s+type\\s+${typeName}\\s*=`)
  const match = marker.exec(source)
  if (match === null) return null
  let body = source.slice(match.index + match[0].length)
  const stop = body.search(/\n\s*\n|\nexport\s/)
  if (stop >= 0) body = body.slice(0, stop)
  body = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  const literals = [...body.matchAll(/'([^']*)'/g)].map((item) => item[1] as string)
  return literals.length === 0 ? null : [...new Set(literals)].sort()
}

{
  const typesFile = path.join(SHARED_I18N, 'types.ts')
  const declared = fs.existsSync(typesFile)
    ? declaredUnion(fs.readFileSync(typesFile, 'utf8'), 'Locale')
    : null
  const expected = [...LOCALES].sort()
  check(
    'M4-0 Locale 值域 = en | zh-Hans | zh-Hant | ja',
    declared !== null && declared.join('|') === expected.join('|'),
    declared === null ? 'types.ts 里找不到 Locale 联合类型' : declared.join(' | '),
  )
  check(
    'M4-0b 四语语言名用各自文字（endonym）',
    LOCALE_LABELS.en === 'English' &&
      LOCALE_LABELS['zh-Hans'] === '简体中文' &&
      LOCALE_LABELS['zh-Hant'] === '繁體中文' &&
      LOCALE_LABELS.ja === '日本語',
    Object.values(LOCALE_LABELS).join(' / '),
  )
}

/* ───────────────────────── 1. 首启系统语言检测（REQ-08.6） ───────────────────────── */

const DETECT_CASES: Array<{ input: string; expected: Locale }> = [
  { input: 'zh-CN', expected: 'zh-Hans' },
  { input: 'zh-SG', expected: 'zh-Hans' },
  { input: 'zh-TW', expected: 'zh-Hant' },
  { input: 'zh-HK', expected: 'zh-Hant' },
  { input: 'zh-MO', expected: 'zh-Hant' },
  { input: 'ja-JP', expected: 'ja' },
  { input: 'en-US', expected: 'en' },
  { input: 'de-DE', expected: 'en' },
  { input: 'zh-Hant-TW', expected: 'zh-Hant' },
  { input: 'zh-Hans-CN', expected: 'zh-Hans' },
]

DETECT_CASES.forEach((testCase, index) => {
  const actual = detectLocaleFrom(testCase.input)
  check(
    `M4-1${String.fromCharCode(97 + index)} detectLocaleFrom('${testCase.input}') === '${testCase.expected}'`,
    actual === testCase.expected,
    `实际=${actual}`,
  )
})

/* ───────────────────────── 2. 四份 catalog 齐全且 key 集合全等（REQ-08.2） ───────────────────────── */

const localesDir = path.join(SHARED_I18N, 'locales')
const catalogFiles = LOCALES.map((locale) => `${locale}.json`)
const missingFiles = catalogFiles.filter((file) => !fs.existsSync(path.join(localesDir, file)))
check(
  'M4-2 四份 catalog 文件齐全',
  missingFiles.length === 0,
  missingFiles.length === 0 ? relativeOf(localesDir) : `缺少=${missingFiles.join(',')}`,
)

const keySets = LOCALES.map((locale) => new Set(Object.keys(CATALOGS[locale])))
const union = new Set(keySets.flatMap((set) => [...set]))
const allEqual = keySets.every((set) => set.size === union.size)
check(
  'M4-3 四份 catalog 的 key 集合全等',
  allEqual && missingFiles.length === 0,
  `各份 key 数=[${keySets.map((set) => set.size).join(',')}] 并集=${union.size}`,
)

{
  const empties: string[] = []
  for (const locale of LOCALES) {
    for (const [key, value] of Object.entries(CATALOGS[locale])) {
      if (typeof value !== 'string' || value.trim().length === 0) empties.push(`${locale}:${key}`)
    }
  }
  check('M4-3b 没有空译文（空串会让控件凭空消失）', empties.length === 0, empties.slice(0, 10).join(','))
}

{
  // key 命名契约：小写点分，可选 `#plural` 后缀（架构 §5.3）
  const bad: string[] = []
  for (const key of union) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)*(#[a-z]+)?$/.test(key)) bad.push(key)
  }
  check('M4-3c key 命名合规（小写点分 / 可选 #plural）', bad.length === 0, bad.slice(0, 10).join(','))
}

/* ───────────────────────── 3. t() 运行时行为（REQ-08.1） ───────────────────────── */

check('M4-4 t() 已导出且是函数', typeof t === 'function', typeof t)

const originalLocale = 'zh-Hans'

{
  setLocale('en')
  check('M4-5a en 取值', t('settings.dock.appearance') === 'Appearance', t('settings.dock.appearance'))
  setLocale('zh-Hans')
  check('M4-5b zh-Hans 取值', t('settings.dock.appearance') === '外观', t('settings.dock.appearance'))
  setLocale('zh-Hant')
  check('M4-5c zh-Hant 取值', t('settings.dock.appearance') === '外觀', t('settings.dock.appearance'))
  setLocale('ja')
  check('M4-5d ja 取值', t('settings.dock.appearance') === '外観', t('settings.dock.appearance'))
}

{
  // 缺 key 必须回退到 key 本身，绝不能返回空串
  const missingKey = 'test.definitely.missing'
  const value = tIn('ja', missingKey)
  check('M4-6a 缺词条回退为 key 本身（非空）', value === missingKey, JSON.stringify(value))
}

{
  // 回退链：目标语言缺 → en → zh-Hans。用合成 catalog 断言，不污染真资源。
  const synthetic: Catalogs = {
    en: { 'only.en': 'English only' },
    'zh-Hans': { 'only.hans': '只有简体' },
    'zh-Hant': {},
    ja: {},
  }
  const fromJa = translate(synthetic, 'ja', 'only.en')
  const fromJaHans = translate(synthetic, 'ja', 'only.hans')
  const noWhere = translate(synthetic, 'ja', 'nowhere.at.all')
  check('M4-6b ja 缺词条 → 回退 en', fromJa === 'English only', fromJa)
  check('M4-6c ja 缺词条 → 再回退 zh-Hans', fromJaHans === '只有简体', fromJaHans)
  check('M4-6d 全链缺失 → 返回 key', noWhere === 'nowhere.at.all', noWhere)
}

{
  // 插值
  const greeting = translate({ en: { 'g': 'Hello, {name}!' }, 'zh-Hans': {}, 'zh-Hant': {}, ja: {} }, 'en', 'g', {
    name: 'Lumen',
  })
  check('M4-7a {name} 插值', greeting === 'Hello, Lumen!', greeting)
  const keepUnknown = translate({ en: { 'g': '{missing}' }, 'zh-Hans': {}, 'zh-Hant': {}, ja: {} }, 'en', 'g', {})
  check('M4-7b 未知变量原样保留', keepUnknown === '{missing}', keepUnknown)
  const escaped = translate({ en: { 'g': '{{braces}}' }, 'zh-Hans': {}, 'zh-Hant': {}, ja: {} }, 'en', 'g')
  check('M4-7c {{ 转义成字面大括号', escaped === '{braces}', escaped)
}

{
  // 复数：en 走 #one / #other，中文 / 日文命中基础 key
  const one = tIn('en', 'common.pages', { count: 1 })
  const many = tIn('en', 'common.pages', { count: 5 })
  const zhOne = tIn('zh-Hans', 'common.pages', { count: 1 })
  const zhMany = tIn('zh-Hans', 'common.pages', { count: 5 })
  check('M4-8a 复数 en(count=1) → 单数变体', one === '1 page', one)
  check('M4-8b 复数 en(count=5) → 复数变体', many === '5 pages', many)
  check('M4-8c 复数 zh-Hans 不分单复', zhOne === '1 页' && zhMany === '5 页', `${zhOne} / ${zhMany}`)
}

{
  // 真实四语都不允许出现「{」残留在译文里（插值参数名写错会露出来）
  const stray: string[] = []
  for (const locale of LOCALES) {
    for (const [key, value] of Object.entries(CATALOGS[locale])) {
      if (value.includes('{') && value.replace(/\{\{/g, '').includes('{') === false) stray.push(`${locale}:${key}`)
      // 允许的占位符白名单由基础 key 决定：这里只查错配的大括号配对
      const opens = (value.match(/\{/g) ?? []).length
      const closes = (value.match(/\}/g) ?? []).length
      if (opens !== closes) stray.push(`${locale}:${key}`)
    }
  }
  check('M4-9 译文的大括号配对正确', stray.length === 0, stray.slice(0, 10).join(','))
}

setLocale(originalLocale)

/* ───────────────────────── 4. 源码里的 key 都必须存在（REQ-08.3） ───────────────────────── */

const scanRoots = [
  path.join(ROOT, 'apps/desktop/src/renderer/src'),
  path.join(ROOT, 'apps/desktop/src/main'),
  path.join(ROOT, 'apps/desktop/src/preload'),
]

const T_CALL_PATTERN = /\bt\s*\(\s*(['"])([^'"]+)\1/g
const usedKeys = new Map<string, string[]>() // key → 出现位置

for (const root of scanRoots) {
  for (const file of walkSources(root)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const match of text.matchAll(T_CALL_PATTERN)) {
      const key = match[2]
      if (key === undefined) continue
      // 只认「看起来像词条 key」的实参：`t('…')` 里没有点号的多半是误报（如 t('x')）
      if (!/^[a-z0-9]+([.-][a-z0-9]+)*(#[a-z]+)?$/.test(key)) continue
      const list = usedKeys.get(key) ?? []
      list.push(relativeOf(file))
      usedKeys.set(key, list)
    }
  }
}

{
  const missing = [...usedKeys.keys()].filter((key) => !union.has(key)).sort()
  check(
    'M4-10 源码 t() 用到的 key 全部存在（REQ-08.3）',
    missing.length === 0,
    missing.length === 0
      ? `引用 ${usedKeys.size} 个 key`
      : `${missing.length} 个缺失：${missing.slice(0, 20).map((key) => `${key} @ ${usedKeys.get(key)?.[0] ?? '?'}`).join(' / ')}`,
  )
}

{
  // 反向：catalog 里有但源码从未出现 —— 允许预置，只提示
  const referenced = new Set<string>()
  for (const root of scanRoots) {
    for (const file of walkSources(root)) {
      const text = fs.readFileSync(file, 'utf8')
      for (const key of union) {
        if (referenced.has(key)) continue
        if (text.includes(`'${key}'`) || text.includes(`"${key}"`)) referenced.add(key)
      }
    }
  }
  const unused = [...union].filter((key) => !referenced.has(key))
  if (unused.length > 0) {
    warn('M4-11 catalog 里未被引用的 key（允许预置，仅提示）', `${unused.length} 个：${unused.slice(0, 15).join(', ')}`)
  } else {
    check('M4-11 没有未引用的 key', true, `${union.size} 个全部被引用`)
  }
}

/* ───────────────────────── 5. 渲染层零硬编码中文（REQ-08.8） ───────────────────────── */

/**
 * 冻结区：AGENTS.md §2 明确「未获授权不得改动」，所以它们的中文暂时豁免。
 * 远程挂载已按用户明确授权解冻并完成四语化，不再列在这里。
 */
const FROZEN_RENDERER_FILES = new Set<string>([
  // 远程挂载 UI 已完成四语化（2026-12），不要重新加回豁免。
])

const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

interface LiteralHit {
  value: string
  line: number
  start: number
}

/**
 * 逐字符扫描出「字符串字面量」（跳过注释、识别模板串）。
 *
 * 为什么要自己写而不是正则：注释里全是中文（本仓库约定用中文写注释），
 * 用正则一网打尽会把几千行注释算成「硬编码中文」，闸门当场失去意义。
 */
function scanStringLiterals(source: string): LiteralHit[] {
  const hits: LiteralHit[] = []
  let i = 0
  let line = 1
  let lastSignificant = ''

  const isRegexStart = (): boolean => {
    // 正则只出现在这些符号之后（简化判断，够用：本仓库没有含汉字的正则）
    if (lastSignificant === '') return false
    return /[(,=:[!&|?{};+\-*%<>~^]$/.test(lastSignificant)
  }

  while (i < source.length) {
    const char = source[i]
    const next = source[i + 1]

    if (char === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (char === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line += 1
        i += 1
      }
      i += 2
      continue
    }
    if (char === '/' && isRegexStart()) {
      i += 1
      let inClass = false
      while (i < source.length) {
        const d = source[i]
        if (d === '\\') {
          i += 2
          continue
        }
        if (d === '[') inClass = true
        else if (d === ']') inClass = false
        else if (d === '/' && !inClass) break
        else if (d === '\n') break
        i += 1
      }
      i += 1
      lastSignificant = 'regex'
      continue
    }

    if (char === "'" || char === '"' || char === '`') {
      const quote = char
      const start = i + 1
      const startLine = line
      let value = ''
      i += 1
      while (i < source.length) {
        const d = source[i]
        if (d === '\\') {
          value += source[i + 1] ?? ''
          i += 2
          continue
        }
        if (d === quote) break
        if (d === '\n') line += 1
        value += d
        i += 1
      }
      hits.push({ value, line: startLine, start })
      i += 1
      lastSignificant = 'string'
      continue
    }

    if (char === '\n') line += 1
    if (char !== undefined && !/\s/.test(char)) lastSignificant = char
    i += 1
  }
  return hits
}

/** 判断字面量是否位于 `console.*(...)` 的实参里（开发日志不算 UI 文案）。 */
function insideConsoleCall(source: string, start: number): boolean {
  let depth = 0
  for (let i = start - 1; i >= 0 && start - i < 4000; i -= 1) {
    const char = source[i]
    if (char === ')') depth += 1
    else if (char === '(') {
      if (depth === 0) {
        const before = source.slice(Math.max(0, i - 80), i)
        return /(?:^|[^\w$])console\s*\.\s*[\w$]+\s*$/.test(before)
      }
      depth -= 1
    } else if (char === '}' || char === '{') {
      if (depth === 0 && char === '{') return false
    }
  }
  return false
}

{
  const violations: string[] = []
  let scannedFiles = 0
  for (const file of walkSources(RENDERER_SRC)) {
    const relative = relativeOf(file)
    if (FROZEN_RENDERER_FILES.has(relative)) continue
    if (relative.startsWith(relativeOf(SHARED_I18N))) continue
    scannedFiles += 1
    const text = fs.readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/)
    for (const hit of scanStringLiterals(text)) {
      if (!CJK_PATTERN.test(hit.value)) continue
      const rawLine = lines[hit.line - 1] ?? ''
      // 落库文案（证据短语 / 数据库里的稳定标识）**不随语言变化**，显式标记后豁免
      if (rawLine.includes('i18n:locked')) continue
      if (insideConsoleCall(text, hit.start)) continue
      violations.push(`${relative}:${hit.line} ${JSON.stringify(hit.value.slice(0, 40))}`)
    }
  }
  check(
    'M4-12 渲染层无硬编码中文（REQ-08.8）',
    violations.length === 0,
    violations.length === 0
      ? `扫描 ${scannedFiles} 个文件（豁免：i18n 目录 / i18n:locked 行）`
      : `${violations.length} 处：\n    ${violations.slice(0, 40).join('\n    ')}`,
  )
}

/* ───────────────────────── 6. 繁中独立撰写（REQ-08.7） ───────────────────────── */

/**
 * 简体独有字（在繁体 / 日文里不会出现、必须写成另一个字形）。
 *
 * 只收「明确简化字」，不收三种字形相同的字（如「示」「存」）——
 * 否则闸门会因为一个中性字误报，最后被人加进豁免名单。
 * 「内」「会」「体」「国」这类日文新字体与简体同形的字也不收：
 * 它们对 `ja` 是**正确写法**，对 `zh-Hant` 才可疑（见下面单独的一条）。
 */
const SIMPLIFIED_ONLY = [
  '阅', '设', '复', '线', '这', '图', '书', '页', '动', '读', '语', '帮', '级', '单', '项', '显',
  '应', '关', '开', '闭', '删', '确', '认', '择', '载', '录', '据', '库', '缓', '滤', '镜',
  '边', '宽', '间', '题', '态', '标', '签', '辑', '换', '给', '头', '进', '远', '连', '续', '戏', '统',
]

/** 只对 `zh-Hant` 成立的简体字形：日文新字体与简体同形，所以不能拿去判 `ja`。 */
const SIMPLIFIED_ONLY_HANT = ['内', '会', '体', '国', '学', '数', '实', '变', '点', '发', '对', '门']

function levenshteinRatio(left: string, right: string): number {
  if (left === right) return 0
  if (left.length === 0 || right.length === 0) return 1
  const previous = new Array<number>(right.length + 1)
  const current = new Array<number>(right.length + 1)
  for (let j = 0; j <= right.length; j += 1) previous[j] = j
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost)
    }
    for (let j = 0; j <= right.length; j += 1) previous[j] = current[j] ?? 0
  }
  return (previous[right.length] ?? 0) / Math.max(left.length, right.length)
}

{
  const hans = CATALOGS['zh-Hans']
  const hant = CATALOGS['zh-Hant']
  const shared = Object.keys(hans).filter((key) => typeof hant[key] === 'string')
  let total = 0
  let differ = 0
  for (const key of shared) {
    const ratio = levenshteinRatio(hans[key] ?? '', hant[key] ?? '')
    total += ratio
    if (ratio > 0) differ += 1
  }
  const average = shared.length === 0 ? 0 : total / shared.length
  check(
    'M4-13 zh-Hant 与 zh-Hans 差异率 > 30%（独立翻译而非机械转换）',
    average > 0.3,
    `平均字符差异率=${(average * 100).toFixed(1)}% · 有差异的条目=${differ}/${shared.length}`,
  )

  const offending: string[] = []
  for (const [key, value] of Object.entries(hant)) {
    const hits = [...SIMPLIFIED_ONLY, ...SIMPLIFIED_ONLY_HANT].filter((char) => value.includes(char))
    if (hits.length > 0) offending.push(`${key}(${hits.join('')})`)
  }
  check(
    'M4-14 zh-Hant 不含简体独有字',
    offending.length === 0,
    offending.length === 0 ? `${Object.keys(hant).length} 条检查完毕` : offending.slice(0, 15).join(', '),
  )
}

/* ───────────────────────── 7. 日语是真翻译（REQ-08.12） ───────────────────────── */

{
  const ja = CATALOGS.ja
  const kanaPattern = /[\u3041-\u3096\u30a1-\u30fa\u30fc]/
  const entries = Object.entries(ja)
  const withKana = entries.filter(([, value]) => kanaPattern.test(value)).length
  const ratio = entries.length === 0 ? 0 : withKana / entries.length
  check(
    'M4-15 ja 含假名的条目 > 20%',
    ratio > 0.2,
    `${withKana}/${entries.length} = ${(ratio * 100).toFixed(1)}%`,
  )

  const offending = entries
    .map(([key, value]) => ({ key, hits: SIMPLIFIED_ONLY.filter((char) => value.includes(char)) }))
    .filter((item) => item.hits.length > 0)
  check(
    'M4-16 ja 不含简体独有字',
    offending.length === 0,
    offending.length === 0 ? `${entries.length} 条检查完毕` : offending.slice(0, 15).map((item) => `${item.key}(${item.hits.join('')})`).join(', '),
  )

  const latinOnly = entries.filter(([, value]) => /^[A-Za-z0-9 .,:/%+\-_()#&'’]+$/.test(value)).length
  check(
    'M4-16b ja 不是英文照搬（纯拉丁条目占比 < 30%）',
    entries.length > 0 && latinOnly / entries.length < 0.3,
    `纯拉丁条目 ${latinOnly}/${entries.length}`,
  )
}

/* ───────────────────────── 8. 语言设置落盘契约（REQ-08.5） ───────────────────────── */

{
  const kept = sanitizeSettings({ locale: 'ja' }).locale
  check('M4-17 settings.locale 合法值原样保留', kept === 'ja', kept)

  const fallback = sanitizeSettings({ locale: 'fr-FR' }).locale
  check('M4-18 settings.locale 非法值回退 zh-Hans', fallback === 'zh-Hans', fallback)

  const missing = sanitizeSettings({}).locale
  check('M4-19 settings.locale 缺失回退 zh-Hans', missing === 'zh-Hans', missing)

  // 四语都必须是白名单成员：写错一个字母就会在启动时被静默退回简中
  const accepted = LOCALES.every((locale) => sanitizeSettings({ locale }).locale === locale)
  check('M4-20 四语全部被 settings 白名单接受', accepted, LOCALES.join(','))
}

/* ───────────────────────── 9. locale 敏感格式化（REQ-08.11） ───────────────────────── */

{
  const bytesEn = formatBytes(5_046_586, 'en')
  const bytesZh = formatBytes(5_046_586, 'zh-Hans')
  check('M4-21 体积格式化 1024 进制 + 1 位小数', bytesEn === '4.8 MB' && bytesZh === '4.8 MB', `${bytesEn} / ${bytesZh}`)

  const smallBytes = formatBytes(524288, 'en')
  check('M4-22 < 1 MB 仍按 KB 报', smallBytes.endsWith('KB'), smallBytes)

  const dateEn = formatDate(1_767_225_600_000, 'en')
  const dateZh = formatDate(1_767_225_600_000, 'zh-Hans')
  check('M4-23 日期随语言改变格式', dateEn !== dateZh, `en=${dateEn} · zh=${dateZh}`)

  const rel = formatRelativeTime(Date.now() - 5 * 60_000, 'ja')
  check('M4-24 相对时间走词条', rel.length > 0 && rel.includes('5'), rel)

  /*
   * 产品口径 2026-12 调整：10 天以内保持相对，超过 10 天显示日期 + 时分。
   * 这里锁的是新口径，不是放宽：旧断言没有检查 30 天边界，新增两条把
   * 「10 天仍相对」「11 天落到日期+时间」都钉住。
   */
  const relTen = formatRelativeTime(Date.now() - 10 * 86_400_000 - 1_000, 'zh-Hans')
  check('M4-24b 10 天以内仍显示相对天数', relTen.includes('10'), relTen)
  const relEleven = formatRelativeTime(Date.now() - 11 * 86_400_000, 'zh-Hans')
  check(
    'M4-24c 超过 10 天显示日期 + 时分（不带秒）',
    /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(relEleven),
    relEleven,
  )
}

/* ───────────────────────── 10. 目录结构契约（架构 §3.1） ───────────────────────── */

{
  const required = ['types.ts', 'locale.ts', 'translate.ts', 'runtime.ts', 'format.ts', 'index.ts']
  const missing = required.filter((name) => !fs.existsSync(path.join(SHARED_I18N, name)))
  check('M4-25 shared/i18n 模块齐全', missing.length === 0, missing.length === 0 ? required.join(', ') : `缺少 ${missing.join(',')}`)

  const localeTypeInCore = fs.existsSync(path.join(ROOT, 'packages/core/src/types.ts'))
    ? fs.readFileSync(path.join(ROOT, 'packages/core/src/types.ts'), 'utf8').includes("'zh-Hant'")
    : false
  check('M4-26 Locale 不在 core（内核保持纯领域模型）', localeTypeInCore === false, localeTypeInCore ? 'core 里出现了 Locale 字面量' : 'ok')

  const catalogs: Catalogs = CATALOGS
  const enOnly: TranslationMap = catalogs.en
  check('M4-27 英文词条数与并集相等', Object.keys(enOnly).length === union.size, `${Object.keys(enOnly).length}/${union.size}`)
}

/* ───────────────────────── 11. 模块级 t() 不许在 import 时求值（P0-4） ───────────────────────── */

{
  /*
   * 模块级常量在 import 时求值 → 界面语言被永久冻结（i18n/runtime 的初值是
   * navigator.language，之后 applyLocale 才覆盖）。这些列表必须用 getter，
   * 渲染时再取词。逐项数 getter 数量：把某一条改回普通属性，这里就会红。
   */
  const getterCounts: Array<[string, number]> = [
    ['features/shell/sub/LibrarySub.tsx', 5],
    ['features/shell/sub/ContinueSub.tsx', 3],
    ['features/shell/sub/NotesSub.tsx', 3],
    ['features/shell/sub/OrganizeSub.tsx', 2],
    ['features/shell/sub/StatsSub.tsx', 4],
    ['features/library/LibraryHeader.tsx', 6],
    ['features/library/LibraryFilterBar.tsx', 4]
  ]
  const frozen = getterCounts
    .filter(([rel, count]) => {
      const file = path.join(ROOT, 'apps/desktop/src/renderer/src', rel)
      const text = fs.readFileSync(file, 'utf8')
      return (text.match(/get label\(\)/g) ?? []).length < count
    })
    .map(([rel]) => rel)
  check('M4-28 二级栏 / 页头 / 筛选条的文案常量全部改用 getter', frozen.length === 0, frozen.join(', '))

  const catalog = fs.readFileSync(
    path.join(ROOT, 'apps/desktop/src/renderer/src/components/CatalogDialog.tsx'),
    'utf8'
  )
  check('M4-29 订阅源兜底标题也走 getter（同一类冻结问题）', /get title\(\)/.test(catalog))
}

/* ───────────────────────── 汇总 ───────────────────────── */

console.log('\n═══ 汇总（i18n）═══')
console.log(`通过 ${passes} / 失败 ${failures} / 跳过 ${skips} / 提示 ${warns}`)

if (failures > 0) {
  console.log(`\n${failures} 项未通过`)
  process.exit(1)
}
console.log('\n无失败')
