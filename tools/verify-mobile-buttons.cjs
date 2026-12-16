#!/usr/bin/env node
/**
 * verify-mobile-buttons.cjs — 第十五批：手机树按钮尺度静态断言。
 *
 * 目的：手机树 TSX 里不许再出现散装的按钮尺寸工具类（h-9/h-10/h-11/h-12、
 * w-9/w-10/w-11/w-12、px-5/px-6、min-h-[44px]）。按钮尺寸统一走：
 *   1. 四档 CSS 令牌（styles/button-scale.css 的 --lp-btn-*）；
 *   2. 组件档位钩子（data-lp-btn="<档>" 与 lp-btn--档、lp-icon-button--档、
 *      lp-chip--档 这些类名）。
 *
 * 扫描范围（不是整个 src，避免把输入框 / 开关 / 拖拽条误判成按钮）：
 *   - apps/desktop/src/renderer/src/features/mobile 下递归全部 .tsx（手机树页面 / 组件）；
 *   - src/ui 按钮族：Button.tsx / IconButton.tsx / Chip.tsx / SegmentedControl.tsx。
 *     Toggle（开关轨道）、SearchField/Select/TextField（输入控件）、
 *     Dialog/Sheet（拖拽条 h-1 w-9）、EmptyState（空态图标 h-12 w-12）都不是按钮
 *     尺度，不在扫描范围。
 *
 * 白名单（逐条、按「文件 + 行结构」豁免，绝不整文件跳过）：
 *   - Button/IconButton/Chip 的 SIZES/SIZE_CLASSES 定义行：那是桌面 sm/md/lg
 *     像素基线与手机四档的非手机兜底，手机树由 button-scale.css 覆盖；
 *   - 封面 / 缩略图等非按钮元素上的同名尺寸类（如续读队列 h-11 w-8 封面）。
 * 纯注释行（//、/*、*）不参与匹配。
 *
 * 另做两项结构校验：button-scale.css 四档令牌 / 档位类齐全；根 package.json
 * 注册了 verify:mobile-buttons。
 *
 * 退出码：有违规或结构缺失 → 1；否则 0。
 */

const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const RENDERER_SRC = path.join(REPO, 'apps/desktop/src/renderer/src')
const MOBILE_DIR = path.join(RENDERER_SRC, 'features/mobile')
const UI_DIR = path.join(RENDERER_SRC, 'ui')
const BUTTON_SCALE_CSS = path.join(RENDERER_SRC, 'styles/button-scale.css')
const PACKAGE_JSON = path.join(REPO, 'package.json')

const UI_BUTTON_FILES = [
  'Button.tsx',
  'IconButton.tsx',
  'Chip.tsx',
  'SegmentedControl.tsx'
]

/** 散装按钮尺寸类。注意 \b 保证 h-9 不会误匹配 h-96 / h-[44px] 等。 */
const FORBIDDEN_RE =
  /\b(?:h|w)-(?:9|10|11|12)\b|\bpx-(?:5|6)\b|min-h-\[44px\]/g

/** 命中行若已挂档位钩子，视为走令牌体系，自动放行。 */
const TIER_HOOK_RE = /lp-btn--|lp-icon-button--|lp-chip--/

/**
 * 逐条白名单。file 为 basename；line 是对整行的结构匹配；reason 必须写清。
 * 新增例外请在这里追加，不要改成「跳过整个文件」。
 */
const WHITELIST = [
  {
    file: 'Button.tsx',
    line: /^\s*(?:sm|md|lg|primary|secondary|icon|chip):\s*'[^']*h-(?:9|10|11|12)/,
    reason: 'Button SIZES 尺寸表：桌面 sm/md/lg 基线 + 手机四档的非手机兜底；手机树由 button-scale.css 令牌覆盖'
  },
  {
    file: 'IconButton.tsx',
    line: /^\s*(?:sm|md|lg|icon):\s*'[^']*[hw]-(?:9|10|11|12)/,
    reason: 'IconButton SIZES 尺寸表：桌面基线 + icon 档兜底；手机树由 .lp-icon-button--icon 令牌覆盖'
  },
  {
    file: 'Chip.tsx',
    line: /^\s*(?:chip|secondary):\s*'[^']*h-(?:9|10|11|12)/,
    reason: 'Chip SIZE_CLASSES 尺寸表：chip/secondary 档的非手机兜底；手机树由 .lp-chip--* 令牌覆盖'
  }
]


/** 递归收集目录下的 .tsx（不进 node_modules / .tmp）。 */
function collectTsxFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.tmp')) continue
      out.push(...collectTsxFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      out.push(full)
    }
  }
  return out
}

function isCommentOnly(trimmed) {
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*')
  )
}

function whitelisted(fileName, line) {
  return WHITELIST.some(
    (rule) => rule.file === fileName && rule.line.test(line)
  )
}

function scanTsx(file) {
  const fileName = path.basename(file)
  const rel = path.relative(REPO, file)
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  const violations = []
  let exemptLines = 0

  lines.forEach((raw, index) => {
    const trimmed = raw.trim()
    if (trimmed === '' || isCommentOnly(trimmed)) return

    const tokens = raw.match(FORBIDDEN_RE)
    if (!tokens) return

    if (TIER_HOOK_RE.test(raw) || whitelisted(fileName, raw)) {
      exemptLines += 1
      return
    }

    for (const token of tokens) {
      violations.push({
        rel,
        line: index + 1,
        token,
        code: trimmed.slice(0, 160)
      })
    }
  })

  return { violations, exemptLines }
}

function checkButtonScaleCss() {
  const problems = []
  if (!fs.existsSync(BUTTON_SCALE_CSS)) {
    return ['缺少 styles/button-scale.css']
  }
  const css = fs.readFileSync(BUTTON_SCALE_CSS, 'utf8')

  const requiredTokens = [
    '--lp-btn-h-primary', '--lp-btn-fs-primary', '--lp-btn-px-primary', '--lp-btn-icon-primary',
    '--lp-btn-h-secondary', '--lp-btn-fs-secondary', '--lp-btn-px-secondary', '--lp-btn-icon-secondary',
    '--lp-btn-h-icon', '--lp-btn-icon-icon',
    '--lp-btn-h-chip', '--lp-btn-fs-chip', '--lp-btn-px-chip', '--lp-btn-icon-chip'
  ]
  for (const token of requiredTokens) {
    if (!css.includes(token)) problems.push(`button-scale.css 缺少令牌 ${token}`)
  }

  const requiredClasses = [
    '.lp-btn--primary',
    '.lp-btn--secondary',
    '.lp-btn--icon',
    '.lp-btn--chip',
    '.lp-icon-button--icon',
    '.lp-chip--chip',
    '.lp-chip--secondary'
  ]
  for (const cls of requiredClasses) {
    if (!css.includes(cls)) problems.push(`button-scale.css 缺少档位类 ${cls}`)
  }

  // 手机树外不得定义这些尺寸（桌面像素基线冻结）。
  if (!/html\[data-lp-tree='mobile'\][^{]*\{[^}]*--lp-btn-h-primary/.test(css)) {
    problems.push('四档令牌必须定义在 html[data-lp-tree="mobile"] 作用域内')
  }

  return problems
}

function checkPackageScript() {
  const problems = []
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8'))
  const script = pkg.scripts && pkg.scripts['verify:mobile-buttons']
  if (!script) {
    problems.push('package.json 缺少 scripts.verify:mobile-buttons')
  } else if (!script.includes('verify-mobile-buttons.cjs')) {
    problems.push('verify:mobile-buttons 未指向 tools/verify-mobile-buttons.cjs')
  }
  return problems
}

function main() {
  const files = [
    ...collectTsxFiles(MOBILE_DIR),
    ...UI_BUTTON_FILES.map((name) => path.join(UI_DIR, name))
  ]

  const allViolations = []
  let exemptLines = 0
  for (const file of files) {
    const { violations, exemptLines: exempt } = scanTsx(file)
    allViolations.push(...violations)
    exemptLines += exempt
  }

  const cssProblems = checkButtonScaleCss()
  const pkgProblems = checkPackageScript()

  if (allViolations.length > 0) {
    console.error('✗ 手机树 TSX 存在散装按钮尺寸类（请改用 size 档位 / --lp-btn-* 令牌）：')
    for (const v of allViolations) {
      console.error(`  ${v.rel}:${v.line}: ${v.token}`)
      console.error(`      ${v.code}`)
    }
  }

  for (const p of cssProblems) console.error(`✗ ${p}`)
  for (const p of pkgProblems) console.error(`✗ ${p}`)

  const failed = allViolations.length + cssProblems.length + pkgProblems.length
  if (failed > 0) {
    console.error(
      `\nverify:mobile-buttons 失败：${allViolations.length} 处散装类、` +
        `${cssProblems.length} 个 CSS 问题、${pkgProblems.length} 个脚本问题。`
    )
    process.exit(1)
  }

  console.log(
    `✓ verify:mobile-buttons 通过：扫描 ${files.length} 个 TSX，` +
      `0 处散装按钮尺寸；白名单豁免 ${exemptLines} 行（组件尺寸表 / 非按钮元素）；` +
      `button-scale.css 14 个令牌 + 7 个档位类齐全；package.json 脚本已注册。`
  )
}

main()
