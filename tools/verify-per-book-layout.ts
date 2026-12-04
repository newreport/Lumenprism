/**
 * B4-T41 按书记忆排版验收。
 *
 * 排版偏好存在 localStorage，键按 bookId 分开：字体 / 字号 / 行距 / 页边距 /
 * 单双页 / 方向 / 主题七项都必须「换书不互相覆盖」，坏 JSON 与越界值要能回退。
 *
 * 运行：npm run verify:per-book-layout
 */

import {
  DEFAULT_NOVEL_LAYOUT,
  loadNovelLayout,
  novelFontStack,
  novelLineHeight,
  novelPageMargin,
  saveNovelLayout,
  type NovelLayoutPrefs
} from '../apps/desktop/src/renderer/src/reader/shared/preferences'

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

/* Node 里没有 localStorage：搭一个最小 window，读写语义与浏览器一致。 */
const store = new Map<string, string>()
const fakeWindow = {
  localStorage: {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null
    },
    setItem(key: string, value: string): void {
      store.set(key, value)
    },
    removeItem(key: string): void {
      store.delete(key)
    }
  }
}
;(globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow

const BOOK_A = 'book-a'
const BOOK_B = 'book-b'

function main(): void {
  section('A 默认值')
  const initial = loadNovelLayout(BOOK_A)
  check('A-1 没有记录时用默认排版', initial.fontFamily === 'system' && initial.lineSpacing === 'normal' && initial.pageMargin === 'normal', JSON.stringify(initial))
  check('A-2 字号 / 方向 / 主题默认跟随全局', initial.fontSize === null && initial.direction === null && initial.theme === null, JSON.stringify(initial))

  section('B 七项按书覆盖')
  const prefsA: NovelLayoutPrefs = {
    fontFamily: 'song',
    customFontId: null,
    lineSpacing: 'loose',
    pageMargin: 'wide',
    spread: 'double',
    fontSize: 24,
    direction: 'ltr',
    theme: 'sepia',
    bionic: true,
    focusMode: true
  }
  saveNovelLayout(BOOK_A, prefsA)
  const loadedA = loadNovelLayout(BOOK_A)
  check('B-1 字体族', loadedA.fontFamily === 'song', loadedA.fontFamily)
  check('B-2 行距', loadedA.lineSpacing === 'loose', loadedA.lineSpacing)
  check('B-3 页边距', loadedA.pageMargin === 'wide', loadedA.pageMargin)
  check('B-4 单双页', loadedA.spread === 'double', loadedA.spread)
  check('B-5 字号', loadedA.fontSize === 24, String(loadedA.fontSize))
  check('B-6 方向', loadedA.direction === 'ltr', String(loadedA.direction))
  check('B-7 主题', loadedA.theme === 'sepia', String(loadedA.theme))
  check('B-7b 阅读辅助按书保存', loadedA.bionic && loadedA.focusMode, `${loadedA.bionic}/${loadedA.focusMode}`)

  const loadedB = loadNovelLayout(BOOK_B)
  check('B-8 换书不继承 A 的排版', loadedB.fontFamily === 'system' && loadedB.theme === null && loadedB.fontSize === null, JSON.stringify(loadedB))
  check('B-8b 换书不继承 A 的阅读辅助', !loadedB.bionic && !loadedB.focusMode, `${loadedB.bionic}/${loadedB.focusMode}`)

  saveNovelLayout(BOOK_B, { ...DEFAULT_NOVEL_LAYOUT, theme: 'dark', fontSize: 18 })
  const rereadA = loadNovelLayout(BOOK_A)
  const rereadB = loadNovelLayout(BOOK_B)
  check('B-9 写 B 不覆盖 A', rereadA.theme === 'sepia' && rereadA.fontSize === 24, `${rereadA.theme}/${rereadA.fontSize}`)
  check('B-10 B 自己的主题与字号', rereadB.theme === 'dark' && rereadB.fontSize === 18, `${rereadB.theme}/${rereadB.fontSize}`)

  section('C 损坏与越界数据')
  store.set(`lumenprism.novel.layout.${BOOK_A}`, '{不是 JSON')
  check('C-1 坏 JSON 回退默认', loadNovelLayout(BOOK_A).fontFamily === 'system')

  store.set(
    `lumenprism.novel.layout.${BOOK_A}`,
    JSON.stringify({
      fontFamily: 'comic-sans',
      lineSpacing: 'huge',
      pageMargin: 'zero',
      spread: 'triple',
      fontSize: 999,
      direction: 'diagonal',
      theme: 'neon'
    })
  )
  const sanitized = loadNovelLayout(BOOK_A)
  check(
    'C-2 非法值逐项回退',
    sanitized.fontFamily === 'system' &&
      sanitized.lineSpacing === 'normal' &&
      sanitized.pageMargin === 'normal' &&
      sanitized.spread === 'single' &&
      sanitized.fontSize === null &&
      sanitized.direction === null &&
      sanitized.theme === null &&
      !sanitized.bionic &&
      !sanitized.focusMode,
    JSON.stringify(sanitized)
  )

  store.set(
    `lumenprism.novel.layout.${BOOK_A}`,
    JSON.stringify({ fontSize: 5, direction: 'vrtl', theme: 'light' })
  )
  const clamped = loadNovelLayout(BOOK_A)
  check('C-3 过小字号退回全局而不是硬夹到 12', clamped.fontSize === null, String(clamped.fontSize))
  check('C-4 vrtl 方向与 light 主题保留', clamped.direction === 'vrtl' && clamped.theme === 'light', `${clamped.direction}/${clamped.theme}`)

  section('D 排版换算')
  check('D-1 宋体字体栈含 serif', novelFontStack('song').includes('serif'), novelFontStack('song'))
  check('D-2 紧凑行距 1.62', novelLineHeight('tight') === 1.62, String(novelLineHeight('tight')))
  check('D-3 宽页边 pad=40', novelPageMargin('wide').pad === 40, String(novelPageMargin('wide').pad))
  check('D-4 列间距 = pad×2', novelPageMargin('wide').scrollMax === 712, String(novelPageMargin('wide').scrollMax))

  console.log(`\n════ 结果：${passes} 通过 / ${failures} 失败 ════`)
  if (failures > 0) {
    console.log('有断言失败 —— 按书排版不能算完成。')
    process.exitCode = 1
  }
}

main()
