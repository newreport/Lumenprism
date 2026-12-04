/**
 * B4-T43 TXT 目录规则验收。
 *
 * 章节正则库 + 自定义入口：
 *   - builtin / cn-number / bare-number / english / bracket 各自命中；
 *   - 自定义正则按整行 trim 匹配；
 *   - 句末带「。！？；」的正文即使命中也不当标题（避免把正常句子切碎）；
 *   - 坏正则只让规则退回内置，不让整本书打不开。
 *
 * 运行：npm run verify:toc-rules
 */

import {
  TXT_TOC_PRESETS,
  compileTocPattern,
  sanitizeReaderTextRules
} from '@reader/core'
import { splitTextChapters } from '../packages/core/src/novel/text'

let failures = 0
let passes = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

function patternOf(id: string): string {
  return TXT_TOC_PRESETS.find((preset) => preset.id === id)?.pattern ?? ''
}

function chapters(text: string, pattern: string): number {
  return splitTextChapters(text, '整本', pattern).length
}

function main(): void {
  section('A 预设库')
  check('A-1 六个预设齐全', TXT_TOC_PRESETS.length === 6, TXT_TOC_PRESETS.map((preset) => preset.id).join(','))
  check('A-2 每个预设都有 i18n labelKey', TXT_TOC_PRESETS.every((preset) => preset.labelKey.startsWith('settings.rules.toc.')), TXT_TOC_PRESETS.map((preset) => preset.labelKey).join(','))
  check('A-3 custom 预设本身是空串', patternOf('custom') === '', JSON.stringify(patternOf('custom')))

  section('B 各预设识别')
  const builtinText = '第一章 开始\n正文。\n第十二章 结束\n正文。\n'
  check('B-1 builtin 认「第 N 章」', chapters(builtinText, patternOf('builtin')) === 2, `chapters=${chapters(builtinText, patternOf('builtin'))}`)

  const cn = '第一章 开始\n正文。\n第二章 继续\n正文。\n'
  check('B-2 cn-number 认中文数字', chapters(cn, patternOf('cn-number')) === 2, `chapters=${chapters(cn, patternOf('cn-number'))}`)
  const preface = '序章\n正文。\n第一章 开始\n正文。\n'
  check('B-3 cn-number 不认「序章」', chapters(preface, patternOf('cn-number')) === 1, `chapters=${chapters(preface, patternOf('cn-number'))}`)
  check('B-4 builtin 认「序章」', chapters(preface, patternOf('builtin')) === 2, `chapters=${chapters(preface, patternOf('builtin'))}`)

  const bare = '1、开端\n正文。\n2、发展\n正文。\n'
  check('B-5 bare-number 认「1、」', chapters(bare, patternOf('bare-number')) === 2, `chapters=${chapters(bare, patternOf('bare-number'))}`)

  const english = 'Chapter 1 Start\nBody.\nChapter 2 End\nBody.\n'
  check('B-6 english 认 Chapter', chapters(english, patternOf('english')) === 2, `chapters=${chapters(english, patternOf('english'))}`)
  const roman = 'PART IV The Gate\nBody.\nChapter V End\nBody.\n'
  check('B-7 english 认 PART IV', chapters(roman, patternOf('english')) === 2, `chapters=${chapters(roman, patternOf('english'))}`)

  const bracket = '【第一卷】开端\n正文。\n【第二卷】终局\n正文。\n'
  check('B-8 bracket 认【】标题', chapters(bracket, patternOf('bracket')) === 2, `chapters=${chapters(bracket, patternOf('bracket'))}`)

  section('C 自定义与边界')
  const custom = '卷一开始\n正文。\n卷三结束\n正文。\n'
  check('C-1 自定义正则生效', chapters(custom, '^卷[一二三四五六七八九十]+.*$') === 2, `chapters=${chapters(custom, '^卷[一二三四五六七八九十]+.*$')}`)

  const indented = '  第一章 开始\n正文。\n  第二章 结束\n正文。\n'
  check('C-2 行首空格先 trim 再匹配', chapters(indented, patternOf('builtin')) === 2, `chapters=${chapters(indented, patternOf('builtin'))}`)

  const prose = '第一章 他走进屋子。\n正文。\n第二章 天黑了！\n正文。\n'
  check('C-3 句末标点的正文不当标题', chapters(prose, patternOf('builtin')) === 1, `chapters=${chapters(prose, patternOf('builtin'))}`)

  const oneHeading = '第一章 只有一章\n正文。\n'
  check('C-4 少于两个标题时整本当一章', chapters(oneHeading, patternOf('builtin')) === 1, `chapters=${chapters(oneHeading, patternOf('builtin'))}`)

  const bad = '第一章 开始\n正文。\n第二章 结束\n正文。\n'
  let threw = false
  let fallbackChapters = 0
  try {
    fallbackChapters = chapters(bad, '([')
  } catch {
    threw = true
  }
  check('C-5 坏正则不让打开崩溃', threw === false, `threw=${threw}`)
  check('C-6 坏正则退回内置规则继续切章', fallbackChapters === 2, `chapters=${fallbackChapters}`)

  section('D 编译入口')
  check('D-1 custom 空串返回 null', compileTocPattern('custom', '') === null)
  check('D-2 builtin 用预设', compileTocPattern('builtin', '')?.test('第一章 开始') === true)
  check('D-3 builtin 填了自定义时优先用自定义', compileTocPattern('builtin', '^卷首')?.test('卷首 开始') === true && compileTocPattern('builtin', '^卷首')?.test('第一章 开始') === false)
  check('D-4 english 预设正则可编译', compileTocPattern('english', '') !== null)

  section('E 设置清洗')
  const clean = sanitizeReaderTextRules({
    txtTocPreset: 'english',
    txtTocPattern: '^Chapter [0-9]+',
    replaceRules: []
  })
  check('E-1 预设与自定义同时保留', clean.txtTocPreset === 'english' && clean.txtTocPattern === '^Chapter [0-9]+', `${clean.txtTocPreset}/${clean.txtTocPattern}`)
  const fallback = sanitizeReaderTextRules({ txtTocPreset: '<script>' })
  check('E-2 未知预设回退 builtin', fallback.txtTocPreset === 'builtin', fallback.txtTocPreset)
  const long = sanitizeReaderTextRules({ txtTocPattern: 'x'.repeat(500) })
  check('E-3 自定义正则上限 300 字', long.txtTocPattern.length === 300, String(long.txtTocPattern.length))

  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— TXT 目录规则不能算完成。')
    process.exitCode = 1
  }
}

main()
