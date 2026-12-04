/**
 * B14 阅读细节验收：
 *  - T88 自定义字体：每本书的 customFontId 持久化、字体库路径只读约束
 *  - T89 代码块语法高亮：token 拼接必须与原文逐字相等（不能吃字符）
 *  - T90 选区摘录卡片：纯本地 canvas / 剪贴板，无上传
 *
 * 不启动 Electron；字体导入对话框与 canvas 像素输出属于 UI 行为，
 * 这里只验证可被 Node 断言的内核与边界，交付前另有 qa:exe 冒烟。
 */

import fs from 'node:fs'
import { detectCodeLanguage, tokenizeCode, type CodeLanguage } from '@reader/core'

let pass = 0
let fail = 0

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    pass += 1
    console.log(`  PASS  ${label}`)
  } else {
    fail += 1
    console.error(`  FAIL  ${label}${detail.length > 0 ? ` — ${detail}` : ''}`)
  }
}

function equal<T>(label: string, actual: T, expected: T): void {
  check(label, Object.is(actual, expected), `期望 ${String(expected)}，实际 ${String(actual)}`)
}

function section(title: string): void {
  console.log(`\n${title}`)
}

section('T89 代码块语法高亮')
const samples: Array<[string, CodeLanguage, string]> = [
  ['js', 'javascript', `const answer = 42\n// 注释\nfunction greet(name) { return \`hi \${name}\` }`],
  ['ts', 'typescript', `interface Book { id: string; pages: number }\nconst x: Book | null = null`],
  ['py', 'python', `def main():\n    # 注释\n    print("hello")\n    return True`],
  ['json', 'json', `{"name": "书", "count": 2, "ok": true, "nil": null}`],
  ['html', 'html', `<div class="box" data-id="1">文字 &amp; 符号</div>`],
  ['css', 'css', `.box { color: #fff; margin: 0 auto; }`],
  ['bash', 'bash', `npm run build && echo "done" # 注释`]
]
for (const [name, language, source] of samples) {
  const tokens = tokenizeCode(source, language)
  equal(`T89-${name} 拼接与原文逐字相等`, tokens.map((token) => token.text).join(''), source)
  check(`T89-${name} 至少切出一个 token`, tokens.length > 0)
}
equal('T89-1 围栏 js 识别', detectCodeLanguage('js'), 'javascript')
equal('T89-2 围栏 tsx 识别为 ts', detectCodeLanguage('tsx'), 'typescript')
equal('T89-3 围栏 py 识别为 python', detectCodeLanguage('py'), 'python')
equal('T89-4 围栏 sh 识别为 bash', detectCodeLanguage('sh'), 'bash')
equal('T89-5 未知语言回落 text', detectCodeLanguage('brainfuck'), 'text')
equal('T89-6 空信息回落 text', detectCodeLanguage(undefined), 'text')
const jsTokens = tokenizeCode(samples[0]![2], 'javascript')
check('T89-7 关键字有独立 token', jsTokens.some((token) => token.kind === 'keyword' && token.text === 'const'))
check('T89-8 注释整段不吞换行', jsTokens.some((token) => token.kind === 'comment' && token.text.startsWith('//') && !token.text.includes('\n')))
check('T89-9 字符串 token 含引号', tokenizeCode(samples[0]![2], 'javascript').some((token) => token.kind === 'string' && token.text.startsWith('`')))
check('T89-10 JSON 属性名单独着色', tokenizeCode(samples[3]![2], 'json').some((token) => token.kind === 'property'))

section('T88 自定义字体（按书偏好）')
const storage = new Map<string, string>()
const localStorageShim = {
  getItem: (key: string): string | null => storage.get(key) ?? null,
  setItem: (key: string, value: string): void => {
    storage.set(key, value)
  },
  removeItem: (key: string): void => {
    storage.delete(key)
  }
}
;(globalThis as unknown as { localStorage: typeof localStorageShim }).localStorage = localStorageShim
;(globalThis as unknown as { window: { localStorage: typeof localStorageShim } }).window = {
  localStorage: localStorageShim
}
const prefs = await import('../apps/desktop/src/renderer/src/reader/shared/preferences')
const base = prefs.loadNovelLayout('book-font')
equal('T88-1 默认不用自定义字体', base.customFontId, null)
prefs.saveNovelLayout('book-font', { ...base, customFontId: '3f2a9c1e-aaaa-bbbb-cccc-1234567890ab' })
equal('T88-2 按书保存 customFontId', prefs.loadNovelLayout('book-font').customFontId, '3f2a9c1e-aaaa-bbbb-cccc-1234567890ab')
prefs.saveNovelLayout('book-font', { ...base, customFontId: '../../etc/passwd' as never })
equal('T88-3 非法 id 被清洗成 null', prefs.loadNovelLayout('book-font').customFontId, null)
const fontSource = fs.readFileSync('apps/desktop/src/main/fonts/fontService.ts', 'utf8')
check('T88-4 只允许 TTF / OTF / WOFF2', fontSource.includes("'.ttf'") && fontSource.includes("'.otf'") && fontSource.includes("'.woff2'"))
check('T88-5 单文件上限 30 MB', fontSource.includes('30 * 1024 * 1024'))
check('T88-6 字体 id 只暴露 lpfont URL', fontSource.includes('lpfont://font/'))
check('T88-7 resolve 拒绝目录穿越', fontSource.includes('!target.startsWith') && fontSource.includes('this.dir'))
const mainSource = fs.readFileSync('apps/desktop/src/main/index.ts', 'utf8')
check('T88-8 lpfont 协议只接受安全 id', mainSource.includes("if (url.hostname !== 'font')") && mainSource.includes("[A-Za-z0-9-]{1,64}"))
check('T88-9 协议读取不越过字体库', mainSource.includes('fonts.resolve(id)'))

section('T90 选区摘录卡片')
const excerptSource = fs.readFileSync('apps/desktop/src/renderer/src/reader/shared/ExcerptCardDialog.tsx', 'utf8')
check('T90-1 用 canvas 渲染', excerptSource.includes("canvas.getContext('2d')") && excerptSource.includes("canvas.toBlob"))
check('T90-2 复制走系统剪贴板', excerptSource.includes('ClipboardItem') && excerptSource.includes('navigator.clipboard.write'))
check('T90-3 剪贴板失败退化为下载', excerptSource.includes('downloadBlob(blob)'))
check('T90-4 不联网、不上传', !/fetch\(|XMLHttpRequest|https?:\/\//.test(excerptSource))
check('T90-5 不把正文写进日志', !excerptSource.includes('console.'))
check('T90-6 选区入口已接入阅读器', fs.readFileSync('apps/desktop/src/renderer/src/reader/novel/NovelReader.tsx', 'utf8').includes('novel-selection-excerpt'))

console.log(`\n═══ 汇总（B14）═══`)
console.log(`通过 ${pass} / 失败 ${fail}`)
if (fail > 0) process.exitCode = 1
