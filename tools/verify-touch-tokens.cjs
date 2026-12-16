#!/usr/bin/env node
/**
 * 触控树设计令牌静态闸门（第二十批 WP-G/合规）。
 *
 * 扫描范围（相对仓库根）：
 *   apps/desktop/src/renderer/src/features/mobile/**
 *   apps/desktop/src/renderer/src/features/tablet/**
 *   apps/desktop/src/renderer/src/features/touch-shared/ui/**
 *   apps/desktop/src/renderer/src/features/reader-shell/touch/**
 *   apps/desktop/src/renderer/src/styles/mobile/**
 *   apps/desktop/src/renderer/src/styles/tablet/**
 *
 * 禁止（命中即报 文件:行: 原因，退出码 1）：
 *   1. 裸色值：#hex / rgb() / rgba() / hsl() / hsla()。
 *      允许：var(--…)（含其回退值）、transparent、currentColor、inherit，
 *      以及自定义属性定义行（--token: …，主题变量本身）。
 *   2. 裸 px 字号：font-size: Npx；允许 var()/em/rem/calc/min/max/clamp
 *      等函数包裹（含 var 回退里的 px）。
 *   3. !important。
 *   4. vh / dvh 视口单位（触控布局走安全区/令牌，不写视口高度）。
 *
 * 注释（CSS 块注释、TS/TSX 行注释）在检测前以空格替换，保留换行与行号，
 * 因此文档注释里的 “不写 !important / 80vh” 不会误报。
 *
 * 仅新增本文件；不修改任何触控树源码。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const REPO_ROOT = path.resolve(__dirname, '..')
const RENDERER_SRC = path.join(REPO_ROOT, 'apps', 'desktop', 'src', 'renderer', 'src')

const SCAN_DIRS = [
  path.join(RENDERER_SRC, 'features', 'mobile'),
  path.join(RENDERER_SRC, 'features', 'tablet'),
  path.join(RENDERER_SRC, 'features', 'touch-shared', 'ui'),
  path.join(RENDERER_SRC, 'features', 'reader-shell', 'touch'),
  path.join(RENDERER_SRC, 'styles', 'mobile'),
  path.join(RENDERER_SRC, 'styles', 'tablet')
]

const EXTENSIONS = new Set(['.css', '.ts', '.tsx'])

/** 递归收集目标文件。 */
function collectFiles(dir, out) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return // 目录不存在（如某棵树尚未建立）时跳过
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectFiles(full, out)
    } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) {
      out.push(full)
    }
  }
}

/**
 * 把注释内容替换为空格（保留换行），使行号不漂移。
 * CSS 只处理块注释；TS/TSX 额外处理 // 行注释（避开 http(s):// 的冒号）。
 */
function maskComments(source, isCss) {
  let out = ''
  let i = 0
  const n = source.length
  while (i < n) {
    const two = source.slice(i, i + 2)
    if (two === '/*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end === -1 ? n : end + 2
      for (let j = i; j < stop; j += 1) out += source[j] === '\n' ? '\n' : ' '
      i = stop
      continue
    }
    if (!isCss && two === '//') {
      // 形如 http:// 的 URL 不算注释
      const prev = source[i - 1]
      if (prev === ':') {
        out += two
        i += 2
        continue
      }
      while (i < n && source[i] !== '\n') {
        out += ' '
        i += 1
      }
      continue
    }
    out += source[i]
    i += 1
  }
  return out
}

/**
 * 反复移除最内层的函数调用（var/calc/min/max/clamp），
 * 用于判断剩余文本里是否还有“裸” px / 颜色通道。
 */
function stripFunctions(text) {
  let prev = ''
  let current = text
  const fnRe = /(?:var|calc|min|max|clamp)\s*\(([^()]*)\)/gi
  while (prev !== current) {
    prev = current
    current = current.replace(fnRe, ' ')
  }
  return current
}

const HEX_RE = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g
const COLOR_FN_RE = /(rgba?|hsla?)\s*\(([^)]*)\)/gi
const FONT_SIZE_RE = /font-size\s*:\s*([^;}]+)/gi
const IMPORTANT_RE = /!important/i
const VIEWPORT_RE = /\b\d+(?:\.\d+)?(?:vh|dvh)\b/g
// TS/TSX 行内样式上下文：只在明显是样式属性的行上查颜色，避免误伤私有字段/测试串。
const STYLE_LINE_RE = /(?:color|background|border|fill|stroke|box-shadow|text-shadow|gradient|font-size|fontSize)\s*[:=]/i

function checkLine(rawLine, isCss) {
  const violations = []
  const line = rawLine.trim()
  if (line === '') return violations

  // 自定义属性定义（--token: value）：主题变量本身允许任意颜色/尺寸值。
  const isTokenDefinition = /^--[A-Za-z0-9_-]+\s*:/.test(line)

  // 1) 裸色值。先平衡移除 var/calc/min/max/clamp 等函数调用，
  //    这样 rgb(var(--x))、var(--x, #fff) 等令牌用法不会被误判；
  //    剩下的 rgb(0 0 0 / .45)、#fff 才是真正的裸字面量。
  if (!isTokenDefinition && (isCss || STYLE_LINE_RE.test(line))) {
    const colorCode = stripFunctions(line)
    const hexMatches = colorCode.match(HEX_RE)
    if (hexMatches) {
      violations.push(
        `裸色值 ${hexMatches[0]}（请改用 var(--lp-*) 令牌）｜${line.slice(0, 160)}`
      )
    }
    const colorFns = colorCode.matchAll(COLOR_FN_RE)
    for (const m of colorFns) {
      let args = m[2] ?? ''
      // 去掉透明度段：空格斜杠语法 “/ 0.35” 与逗号语法 “, 0.5”。
      // 令牌加透明度（rgb(var(--x) / .35)）因此不会被误判。
      args = args.replace(/\/[^/]*$/, '').replace(/,\s*[\d.]+%?\s*$/, '')
      // 移除 var 与 alpha 后仍带通道数字，说明是写死的 rgb/rgba/hsl。
      if (/\d/.test(args)) {
        violations.push(`裸颜色函数（写死通道，请改用 rgb(var(--lp-*))）｜${line.slice(0, 160)}`)
      }
    }
  }

  // 2) 裸 px 字号（仅 CSS 声明；函数包裹的 px 回退/响应式表达式放行）
  if (isCss) {
    const fsMatches = line.matchAll(FONT_SIZE_RE)
    for (const m of fsMatches) {
      const value = m[1] ?? ''
      const stripped = stripFunctions(value)
      if (/\d+(?:\.\d+)?px\b/i.test(stripped)) {
        violations.push(`font-size 使用裸 px：${value.trim()}（请用 var()/em/rem 或 calc/min/max/clamp 包裹）`)
      }
    }
  }

  // 3) !important
  if (isCss && IMPORTANT_RE.test(line)) {
    violations.push('禁止 !important（请提升选择器特异性或使用令牌）')
  }

  // 4) vh / dvh
  if (isCss) {
    const vp = line.match(VIEWPORT_RE)
    if (vp) {
      violations.push(`禁止视口单位 ${vp[0]}（触控布局使用安全区/令牌/百分比）`)
    }
  }

  return violations
}

function main() {
  const files = []
  for (const dir of SCAN_DIRS) collectFiles(dir, files)

  const findings = []
  for (const file of files) {
    const isCss = path.extname(file) === '.css'
    const source = fs.readFileSync(file, 'utf8')
    const masked = maskComments(source, isCss)
    const lines = masked.split(/\r?\n/)
    lines.forEach((raw, index) => {
      const messages = checkLine(raw, isCss)
      for (const message of messages) {
        findings.push(`${path.relative(REPO_ROOT, file)}:${index + 1}: ${message}`)
      }
    })
  }

  if (findings.length > 0) {
    console.error(`verify:touch-tokens 失败：${findings.length} 处违规（扫描 ${files.length} 个文件）`)
    for (const item of findings) console.error(item)
    process.exitCode = 1
    return
  }

  console.log(`verify:touch-tokens 通过：扫描 ${files.length} 个触控文件，未发现裸色值/裸 px 字号/!important/vh(dvh)。`)
}

if (require.main === module) {
  main()
}

module.exports = { checkLine, maskComments, stripFunctions, SCAN_DIRS }
