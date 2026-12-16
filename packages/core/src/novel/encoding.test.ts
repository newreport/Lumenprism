import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeText } from './encoding'

test('空字节返回 UTF-8 且不标记可疑', () => {
  const result = decodeText(new Uint8Array(0))
  assert.equal(result.text, '')
  assert.equal(result.encoding, 'UTF-8')
  assert.equal(result.suspicious, false)
})

test('纯 ASCII 按 UTF-8 解码', () => {
  const result = decodeText(new TextEncoder().encode('hello world'))
  assert.equal(result.text, 'hello world')
  assert.equal(result.encoding, 'UTF-8')
  assert.equal(result.suspicious, false)
})

test('UTF-8 BOM 被剥离且编码标记为 UTF-8', () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('中文')])
  const result = decodeText(bytes)
  assert.equal(result.text, '中文')
  assert.equal(result.encoding, 'UTF-8')
})

test('UTF-16LE BOM 正确解码', () => {
  // BOM FF FE + 'A' 的 LE 编码 41 00
  const result = decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]))
  assert.equal(result.text, 'AB')
  assert.equal(result.encoding, 'UTF-16LE')
  assert.equal(result.suspicious, false)
})

test('UTF-16BE BOM 正确解码', () => {
  const result = decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x41, 0x00, 0x42]))
  assert.equal(result.text, 'AB')
  assert.equal(result.encoding, 'UTF-16BE')
})

test('GBK 字节按 GBK 解码（中文：D6 D0 CE C4）', () => {
  const result = decodeText(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]))
  assert.equal(result.text, '中文')
  assert.equal(result.encoding, 'GBK')
})

test('无法识别的字节最终走 latin1 兜底并标记 suspicious', () => {
  // 0xFF 不是合法 UTF-8 / GBK；GB18030 宽松解码会产生替换字符且比例过高
  const result = decodeText(new Uint8Array([0x41, 0xff]))
  assert.equal(result.encoding, 'latin1')
  assert.equal(result.suspicious, true)
  assert.equal(result.text, 'Aÿ')
})

test('partial 模式容忍块尾被切断的多字节字符', () => {
  // 'A' + 截断的「中」(E4 B8)
  const result = decodeText(new Uint8Array([0x41, 0xe4, 0xb8]), { partial: true })
  assert.equal(result.text, 'A')
  assert.equal(result.encoding, 'UTF-8')
})

test('非 partial 模式下截断 UTF-8 不会被当成合法 UTF-8', () => {
  const result = decodeText(new Uint8Array([0x41, 0xe4, 0xb8]))
  // 严格 UTF-8 失败后进入 GBK/GB18030 路径；至少不应返回截断的 UTF-8 文本
  assert.notEqual(result.encoding, 'UTF-8')
  assert.ok(result.text.length > 0)
})
