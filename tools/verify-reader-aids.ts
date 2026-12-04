/**
 * B8 阅读辅助纯函数复核。
 *
 * 三类边界：
 *   1. 仿生阅读只加粗西文 / 数字前缀，中文、标点、URL 不被拆坏；
 *   2. 短词至少留一个字母，整词不会全黑；
 *   3. 阅读标尺夹在视口内，鼠标移出上下边界也不会跑到屏幕外。
 */

import { bionicSegments, rulerTopForPointer, READING_RULER_HEIGHT } from '@reader/core'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

const plain = bionicSegments('Reading is thinking.')
check(
  'RA1 英文按比例加粗且还原原文',
  plain.map((part) => part.text).join('') === 'Reading is thinking.' &&
    plain.some((part) => part.bold && part.text === 'Rea') &&
    plain.some((part) => !part.bold && part.text.trim() === 'ding'),
  JSON.stringify(plain)
)

const cjk = bionicSegments('中文段落，English 单词。')
check(
  'RA2 中文原样保留，英文仍可加粗',
  cjk.map((part) => part.text).join('') === '中文段落，English 单词。' &&
    cjk.some((part) => part.bold && part.text === 'Eng'),
  JSON.stringify(cjk)
)

const short = bionicSegments('a to go')
check(
  'RA3 单字母单独成词不加粗，短词至少留一个字母',
  bionicSegments('a').every((part) => !part.bold) &&
    short.some((part) => part.bold && part.text === 't') &&
    short.some((part) => !part.bold && part.text === 'o '),
  JSON.stringify(short)
)

const url = bionicSegments('https://example.com/a-b')
check(
  'RA4 连字符词不丢字符',
  url.map((part) => part.text).join('') === 'https://example.com/a-b',
  JSON.stringify(url)
)

check('RA5 空串返回空数组', bionicSegments('').length === 0)
check(
  'RA6 标尺鼠标居中',
  rulerTopForPointer(300, 800) === 300 - READING_RULER_HEIGHT / 2,
  String(rulerTopForPointer(300, 800))
)
check('RA7 标尺上边界夹紧', rulerTopForPointer(-20, 800) === 0)
check(
  'RA8 标尺下边界夹紧',
  rulerTopForPointer(2000, 800) === 800 - READING_RULER_HEIGHT,
  String(rulerTopForPointer(2000, 800))
)
check('RA9 零高视口不产生 NaN', rulerTopForPointer(100, 0) === 0)
check('RA10 标尺高度小于视口', rulerTopForPointer(100, 30) === 0, String(rulerTopForPointer(100, 30)))

console.log('verify-reader-aids done')
