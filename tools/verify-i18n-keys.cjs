/**
 * i18n **键存在性**静态闸门（第十二批新增，补的是一条系统性缺口）。
 *
 * 为什么要有它：`verify:i18n` 只校验「四份语言包 key 集合互相一致」+「`t('字面量')`
 * 存在」。于是**模板拼出来的 key 全部漏网** ——
 * `t(`${PREFIX}${group}.${key}`)` 这种写法，静态只能看到一个前缀，
 * 结果主题画廊 36 条造型标签 + 孟菲斯卡片说明整组没进语言包，
 * 界面上直接把 `settings.appearance.theme-gallery.icon.clay` 印给用户看。
 *
 * 四条断言：
 *   K1 `t('key')` / `tIn('locale','key')` 的字面量实参必须存在；
 *   K2 源码里「长得像词条 key」的字符串字面量（首段是语言包已有的一级段）必须存在；
 *       文件扩展名（`json` / `db` / `png` …）结尾的自动放过；
 *   K3 以点结尾的**前缀字面量**（`'settings.appearance.theme-gallery.'`）必须至少有 1 条子键；
 *   K4 `t(`…${…}`)` 模板串的静态前缀必须是语言包里真实存在的前缀，否则红；其余模板串
 *       逐条打印成 INFO，方便以后审 —— 静态看不到 `${}` 里是什么，这条只能靠
 *       `qa-layout-overflow` 的运行时「页面上不许出现 xxx.yyy.zzz」兜底。
 *
 * 跑法：node tools/verify-i18n-keys.cjs（也可以 npm run verify:i18n-keys）
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = process.cwd()
const LOCALE_DIR = path.join(ROOT, 'apps/desktop/src/shared/i18n/locales')
const SCAN_DIRS = [
  'apps/desktop/src/renderer',
  'apps/desktop/src/main',
  'apps/desktop/src/preload'
]
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'fixtures'])

const EXTENSIONS = new Set([
  'json', 'db', 'md', 'png', 'jpg', 'jpeg', 'webp', 'svg', 'ico', 'js', 'mjs', 'cjs', 'ts', 'tsx',
  'css', 'scss', 'yml', 'yaml', 'asar', 'exe', 'dll', 'node', 'dat', 'log', 'sql', 'ttf', 'woff',
  'woff2', 'otf', 'zip', 'gz', 'epub', 'cbz', 'cbr', 'pdf', 'mobi', 'azw3', 'fb2', 'txt', 'djvu',
  'chm', 'html', 'map'
])

/* ── 语言包 ────────────────────────────────────────────────────────────── */

const catalog = JSON.parse(fs.readFileSync(path.join(LOCALE_DIR, 'zh-Hans.json'), 'utf8'))
const keys = new Set(Object.keys(catalog))
const roots = new Set()
for (const key of keys) roots.add(key.split('.')[0])

/** 是否有一条 key 以该前缀开头（前缀自带结尾点）。 */
const hasPrefix = (prefix) => {
  for (const key of keys) if (key.startsWith(prefix)) return true
  return false
}

/* ── 源码遍历 + 字面量扫描 ─────────────────────────────────────────────── */

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

const relativeOf = (file) => path.relative(ROOT, file).split(path.sep).join('/')

/**
 * 逐字符扫描字符串字面量（跳过注释 / 正则 / 识别模板串）。
 * 与 `tools/verify-i18n.ts` 里的那份同源：注释里全是中文与点分标识符，
 * 用正则一网打尽会把注释算成 key，闸门当场失去意义。
 */
function scanLiterals(source) {
  const hits = []
  let i = 0
  let line = 1
  let lastSignificant = ''
  const isRegexStart = () => lastSignificant !== '' && /[(,=:[!&|?{};+\-*%<>~^]$/.test(lastSignificant)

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
      const contentStart = i + 1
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
      // offset 记「开引号」的位置，判 `t(` 前缀时直接切到开引号之前。
      hits.push({ value, line: startLine, offset: contentStart - 1, quote })
      lastSignificant = 'string'
      continue
    }

    if (char === '\n') line += 1
    if (char !== undefined && !/\s/.test(char)) lastSignificant = char
    i += 1
  }
  return hits
}

const KEY_LIKE = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+(?:#[a-z]+)?$/
const PREFIX_LIKE = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+\.$/

const failures = []
const infos = []
let scannedFiles = 0
let literalKeys = 0
let shapedLiterals = 0

for (const dir of SCAN_DIRS) {
  for (const file of walk(path.join(ROOT, dir))) {
    const rel = relativeOf(file)
    if (rel.includes('/i18n/locales/')) continue
    const text = fs.readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/)
    scannedFiles += 1

    for (const hit of scanLiterals(text)) {
      const rawLine = lines[hit.line - 1] ?? ''
      if (rawLine.includes('i18n:locked')) continue
      const before = text.slice(Math.max(0, hit.offset - 40), hit.offset)

      // K1 / K4：t(...) 的实参。前面必须是词边界 —— 否则 `downloadText(` 这种
      // 以 `t(` 结尾的其它函数名会被误判成 t()。
      if (/(?:^|[^A-Za-z0-9_$])t\s*\(\s*$/.test(before) || /(?:^|[^A-Za-z0-9_$])tIn\s*\([^,]*,\s*$/.test(before)) {
        if (hit.quote === '`' && hit.value.includes('${')) {
          /*
           * K5：**t() 里不许用模板拼 key**。
           * 静态只能看到前缀，`${}` 里是什么完全不可知 —— 第十二批「主题画廊 36 条
           * 标签直接显示 key」就是这么漏的。要拼，就把每个组合写成字面量映射
           * （见 features/settings/ThemeGallery.tsx 的 TAG_*_KEY 表）。
           */
          const prefix = hit.value.slice(0, hit.value.indexOf('${'))
          failures.push(
            `${rel}:${hit.line} K5 t() 用模板拼 key（静态不可校验）→ ${hit.value.replace(/\n/g, ' ').slice(0, 90)}` +
              (PREFIX_LIKE.test(prefix) ? `（静态前缀 ${prefix}）` : '')
          )
          continue
        }
        if (hit.quote === '`') {
          infos.push(`${rel}:${hit.line} 模板字面量实参：${hit.value.slice(0, 90)}`)
          continue
        }
        if (!KEY_LIKE.test(hit.value)) continue
        literalKeys += 1
        if (!keys.has(hit.value)) failures.push(`${rel}:${hit.line} K1 t() 用了不存在的键 → ${hit.value}`)
        continue
      }

      // K2 / K3：其它字面量
      if (hit.quote === '`') continue
      if (PREFIX_LIKE.test(hit.value)) {
        if (!roots.has(hit.value.split('.')[0])) continue
        if (!hasPrefix(hit.value)) {
          failures.push(`${rel}:${hit.line} K3 前缀字面量没有子键 → ${hit.value}`)
        }
        continue
      }
      if (!KEY_LIKE.test(hit.value)) continue
      const segments = hit.value.split('.')
      const first = segments[0]
      if (!roots.has(first)) continue
      const last = (segments[segments.length - 1] ?? '').toLowerCase()
      if (EXTENSIONS.has(last)) continue
      /*
       * 只认「疑似某个真实键族里的成员」：前两段必须已经是语言包里的前缀。
       * 不加这条会把 `image.decode`（插件权限名）、`data.loc`（叶子 id）、
       * `filter.category`（筛选键）这类标识符全算成缺失词条 —— 闸门一旦大面积误报
       * 就会被人加进豁免名单，等于没有。键族级别的漏写（主题画廊那种）由 K3/K1 抓。
       */
      if (segments.length < 2) continue
      if (!hasPrefix(`${first}.${segments[1]}.`)) continue
      shapedLiterals += 1
      if (!keys.has(hit.value)) failures.push(`${rel}:${hit.line} K2 形如词条的字符串不存在 → ${hit.value}`)
    }
  }
}

/* ── 输出 ─────────────────────────────────────────────────────────────── */

console.log(`扫描 ${scannedFiles} 个源文件 · t() 字面量键 ${literalKeys} 个 · 形如词条的字面量 ${shapedLiterals} 个`)
if (infos.length > 0) {
  console.log(`\nINFO 模板拼接 key（静态只能看到前缀，运行时由 qa-layout-overflow 的「页面不许出现 xxx.yyy.zzz」兜底）：`)
  for (const line of infos.slice(0, 40)) console.log(`  ${line}`)
  if (infos.length > 40) console.log(`  …其余 ${infos.length - 40} 条`)
}

if (failures.length > 0) {
  console.log(`\nFAIL ${failures.length} 处：`)
  for (const line of failures) console.log(`  ${line}`)
  console.log(`\n汇总：0 通过 / ${failures.length} 失败`)
  process.exit(1)
}

console.log('\n汇总：K1-K5 全部通过 / 0 失败')
