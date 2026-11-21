/**
 * v6 M4（i18n 四语）验收骨架。
 *
 * ⚠️ 约定：i18n 运行时（`t()` / 四份 catalog）尚未落地时**必须**能跑，
 *    打印 SKIP 并正常退出 0，这样 `npm run verify` 全链不会被「M4 还没做」卡住。
 *
 * 但本文件里已经有一组**可以立刻变真**的断言：
 *   `detectLocaleFrom(systemLocale)`（REQ-08.6 首启按系统语言检测）是纯函数，
 *   M1.4 一落地就能验行为 —— 8 个输入逐个断言（见 M4-1a ~ M4-1h）。
 *
 * 为什么不在顶层 `import` 它：
 *   文件还不存在时 esbuild 打包会直接失败，整个脚本连「SKIP」都打不出来。
 *   所以改为**运行时按需打包**（esbuild JS API，与 npm script 用的同一个打包器），
 *   文件不存在就跳过，存在就把真实实现拉进来执行 —— 不做源码文本猜测。
 *
 * 运行：npm run verify:i18n
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

let failures = 0
let passes = 0
let skips = 0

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

const ROOT = process.cwd()

/** 定稿的四个 locale（架构 §5.3 / PRD REQ-08.1）。顺序即回退链的优先级。 */
const LOCALES = ['en', 'zh-Hans', 'zh-Hant', 'ja'] as const

// ── 0. Locale 类型值域（依赖 M1.5）───────────────────────────────────────
//
// 硬编码是合理的：这是**已定稿的设计常量**，改了就是设计变更，
// 断言变红正好起提醒作用。类型编译后不存在 → 只能查源码声明文本。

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

/**
 * `Locale` 的声明位置：架构 §5.1 定在 `shared/i18n/types.ts`
 * （core 是纯领域模型，语言不是领域概念）；旧任务表写的是 core。
 * 两处都认，先找 shared，再退回 core —— 断言的是**值域**，不是文件位置。
 */
const LOCALE_DECL_CANDIDATES = [
  'apps/desktop/src/shared/i18n/types.ts',
  'packages/core/src/types.ts',
]

{
  let declared: string[] | null = null
  let declaredIn = ''
  for (const relative of LOCALE_DECL_CANDIDATES) {
    const full = path.join(ROOT, relative)
    if (!fs.existsSync(full)) continue
    const found = declaredUnion(fs.readFileSync(full, 'utf8'), 'Locale')
    if (found !== null) {
      declared = found
      declaredIn = relative
      break
    }
  }

  if (declared === null) {
    skip(
      'M4-0 Locale 类型值域 = en | zh-Hans | zh-Hant | ja',
      'Locale 类型尚未落地（i18n not implemented yet）'
    )
  } else {
    const expected = [...LOCALES].sort()
    check(
      'M4-0 Locale 类型值域 = en | zh-Hans | zh-Hant | ja',
      declared.join('\u0000') === expected.join('\u0000'),
      `${declaredIn} 实际=${declared.join(' | ')}`
    )
  }
}

// ── 1. detectLocaleFrom 系统语言检测（REQ-08.6）──────────────────────────
//
// 期望值来自 PRD REQ-08.6 原文：
//   zh-CN / zh-SG / zh-Hans*            → zh-Hans
//   zh-TW / zh-HK / zh-MO / zh-Hant*    → zh-Hant
//   ja*                                 → ja
//   其他一切                            → en
//
// 「zh-TW → zh-Hant」是最容易写错的一条（写成按 zh 前缀一律 zh-Hans 就挂），
// 所以繁简两组各给足样本。

const DETECT_CASES: Array<{ input: string; expected: (typeof LOCALES)[number] }> = [
  { input: 'zh-CN', expected: 'zh-Hans' },
  { input: 'zh-SG', expected: 'zh-Hans' },
  { input: 'zh-TW', expected: 'zh-Hant' },
  { input: 'zh-HK', expected: 'zh-Hant' },
  { input: 'zh-MO', expected: 'zh-Hant' },
  { input: 'ja-JP', expected: 'ja' },
  { input: 'en-US', expected: 'en' },
  { input: 'de-DE', expected: 'en' },
  // PRD REQ-08.6 写的是通配形态（`zh-Hant*` / `zh-Hans*`），
  // 上面 8 条只覆盖地区码，这里补两条带**文字子标签**的：
  { input: 'zh-Hant-TW', expected: 'zh-Hant' },
  { input: 'zh-Hans-CN', expected: 'zh-Hans' },
]

/** M4-1a / M4-1b / … 的编号后缀。 */
const letterOf = (index: number): string => String.fromCharCode(97 + index)

/** detectLocaleFrom 可能落在这几个位置（M1.4 派单：`shared/i18n/`）。 */
const DETECT_SOURCE_CANDIDATES = [
  'apps/desktop/src/shared/i18n/detectLocale.ts',
  'apps/desktop/src/shared/i18n/detectLocaleFrom.ts',
  'apps/desktop/src/shared/i18n/locale.ts',
  'apps/desktop/src/shared/i18n/index.ts',
  'packages/i18n/src/detectLocale.ts',
  'packages/i18n/src/index.ts',
]

function locateDetectSource(): string | null {
  for (const relative of DETECT_SOURCE_CANDIDATES) {
    const full = path.join(ROOT, relative)
    if (fs.existsSync(full) && /detectLocaleFrom/.test(fs.readFileSync(full, 'utf8'))) return full
  }
  return null
}

const detectSource = locateDetectSource()

if (detectSource === null) {
  DETECT_CASES.forEach((testCase, index) => {
    skip(
      `M4-1${letterOf(index)} detectLocaleFrom('${testCase.input}') === '${testCase.expected}'`,
      'SKIP: i18n not implemented yet（detectLocaleFrom 尚未建立）'
    )
  })
} else {
  const outfile = path.join(ROOT, '.tmp/i18n-detect-probe.mjs')
  let detectLocaleFrom: unknown = undefined
  let loadError = ''

  try {
    // 用与 npm script 相同的打包器把真实实现拉进来（不猜源码文本）。
    // 用 createRequire 拿 require，避免 esbuild 把 esbuild/typescript 打进产物。
    const requireFromHere = createRequire(import.meta.url)
    const esbuild = requireFromHere('esbuild') as {
      buildSync: (options: Record<string, unknown>) => void
    }
    esbuild.buildSync({
      entryPoints: [detectSource],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile,
      external: ['electron'],
      logLevel: 'silent',
    })
    const module_ = (await import(pathToFileURL(outfile).href)) as Record<string, unknown>
    detectLocaleFrom = module_['detectLocaleFrom']
    if (typeof detectLocaleFrom !== 'function') {
      loadError = `${path.relative(ROOT, detectSource)} 里没有导出 detectLocaleFrom`
    }
  } catch (error) {
    loadError = (error as Error).message.split('\n')[0] ?? String(error)
  }

  if (typeof detectLocaleFrom !== 'function') {
    DETECT_CASES.forEach((testCase, index) => {
      check(
        `M4-1${letterOf(index)} detectLocaleFrom('${testCase.input}') === '${testCase.expected}'`,
        false,
        `模块存在但不可用：${loadError}`
      )
    })
  } else {
    const detect = detectLocaleFrom as (input: string) => string
    DETECT_CASES.forEach((testCase, index) => {
      let actual = ''
      let threw = ''
      try {
        actual = detect(testCase.input)
      } catch (error) {
        threw = (error as Error).message
      }
      check(
        `M4-1${letterOf(index)} detectLocaleFrom('${testCase.input}') === '${testCase.expected}'`,
        threw === '' && actual === testCase.expected,
        threw !== '' ? `抛错：${threw}` : `实际=${actual}`
      )
    })
  }
}

// ── 2. catalog 四份 key 集合全等（REQ-08.2）──────────────────────────────
//
// 三份翻译少一条 key，用户就会在某个语言下看到 raw key。
// 这条断言是「四语齐全」最有效的护栏。

const LOCALE_DIR_CANDIDATES = [
  path.join(ROOT, 'apps/desktop/src/shared/i18n/locales'),
  path.join(ROOT, 'packages/i18n/src/locales'),
  path.join(ROOT, 'packages/i18n/locales'),
]
const localesDir = LOCALE_DIR_CANDIDATES.find((dir) => fs.existsSync(dir))

if (localesDir === undefined) {
  skip('M4-2 四份 catalog 的 key 集合全等', 'SKIP: i18n not implemented yet（locales 目录未建立）')
  skip('M4-3 四份 catalog 文件齐全', 'SKIP: i18n not implemented yet（locales 目录未建立）')
} else {
  const files = LOCALES.map((locale) => `${locale}.json`)
  const missing = files.filter((file) => !fs.existsSync(path.join(localesDir, file)))
  check(
    'M4-3 四份 catalog 文件齐全',
    missing.length === 0,
    missing.length === 0 ? localesDir : `缺少=${missing.join(',')}`
  )

  if (missing.length === 0) {
    const keySets = files.map(
      (file) =>
        new Set(
          Object.keys(
            JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8')) as Record<string, unknown>
          )
        )
    )
    const union = new Set(keySets.flatMap((set) => [...set]))
    const allEqual = keySets.every((set) => set.size === union.size)
    check(
      'M4-2 四份 catalog 的 key 集合全等',
      allEqual,
      `各份 key 数=[${keySets.map((set) => set.size).join(',')}] 并集=${union.size}`
    )
  } else {
    skip('M4-2 四份 catalog 的 key 集合全等', `缺少资源文件：${missing.join(',')}`)
  }
}

// ── 3. t() 基础行为 ─────────────────────────────────────────────────────
//
// t() 属于 M4.1，现在只有契约类型（shared/i18n/types.ts）。
// 三种情形要区分开，否则骨架会误报：
//   ① 没有入口文件            → SKIP
//   ② 有入口但还没 export t   → SKIP（M4 未开工，模块可能只放常量）
//   ③ **四份 catalog 已落地**却没 t → FAIL（资源有了、运行时没跟上，是真缺陷）

const I18N_MODULE_CANDIDATES = [
  path.join(ROOT, 'apps/desktop/src/shared/i18n/index.ts'),
  path.join(ROOT, 'packages/i18n/src/index.ts'),
]
const i18nModule = I18N_MODULE_CANDIDATES.find((file) => fs.existsSync(file))
const declaresT =
  i18nModule !== undefined && /export\s+(?:function|const)\s+t\b/.test(fs.readFileSync(i18nModule, 'utf8'))

if (i18nModule === undefined) {
  skip('M4-4 t() 入口已导出', 'SKIP: i18n not implemented yet（t() 模块未建立）')
} else if (declaresT) {
  check('M4-4 t() 入口已导出', true, i18nModule)
} else if (localesDir === undefined) {
  skip(
    'M4-4 t() 入口已导出',
    'SKIP: t() 尚未实现（M4.1 未开工；当前 i18n 目录只有契约类型/常量）'
  )
} else {
  check('M4-4 t() 入口已导出', false, `${i18nModule} 里找不到 export t，但 catalog 已存在`)
}

if (i18nModule === undefined || !declaresT) {
  skip('M4-5 t() 运行时行为（取值 / 回退 / 插值）', 'SKIP: t() 尚未实现')
} else {
  skip(
    'M4-5 t() 运行时行为（取值 / 回退 / 插值）',
    '骨架：M4 落地后改为真实调用并断言 locale 切换后的实际输出'
  )
}

// ── 汇总 ────────────────────────────────────────────────────────────────

console.log(`\n═══ 汇总（i18n）═══`)
console.log(`通过 ${passes} / 失败 ${failures} / 跳过 ${skips}`)

if (failures > 0) {
  console.log(`\n${failures} 项未通过`)
  process.exit(1)
}
console.log('\n无失败')
