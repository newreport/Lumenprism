import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeTarName,
  parseNumeric,
  paxPath,
  skipEntryName,
  tarImageEntries,
  type TarEntry,
} from './tarDirectory'

function makeTarEntry(name: string, isDirectory = false): TarEntry {
  return { name, size: 0, dataOffset: 512, mtime: null, isDirectory }
}

test('normalizeTarName 统一反斜杠、前导 ./ 与重复斜杠', () => {
  assert.equal(normalizeTarName('a\\b\\c.jpg'), 'a/b/c.jpg')
  assert.equal(normalizeTarName('./foo/bar.jpg'), 'foo/bar.jpg')
  assert.equal(normalizeTarName('a//b///c.jpg'), 'a/b/c.jpg')
  assert.equal(normalizeTarName('./'), '')
  assert.equal(normalizeTarName('plain.jpg'), 'plain.jpg')
})

test('skipEntryName 丢弃目录、空名、__MACOSX 与隐藏段', () => {
  assert.equal(skipEntryName('a.jpg', true), true)
  assert.equal(skipEntryName('', false), true)
  assert.equal(skipEntryName('__MACOSX/a.jpg', false), true)
  assert.equal(skipEntryName('.hidden/x.jpg', false), true)
  assert.equal(skipEntryName('a/.DS_Store', false), true)
})

test('skipEntryName 保留正常条目', () => {
  assert.equal(skipEntryName('vol1/01.jpg', false), false)
  assert.equal(skipEntryName('中文/页.png', false), false)
})

test('parseNumeric 解析八进制与空字段', () => {
  // "012\0" => 八进制 10
  assert.equal(parseNumeric(new Uint8Array([0x30, 0x31, 0x32, 0]), 0, 4), 10)
  // 全零
  assert.equal(parseNumeric(new Uint8Array([0, 0, 0]), 0, 3), 0)
  // 空长度
  assert.equal(parseNumeric(new Uint8Array([0x31]), 0, 0), 0)
})

test('parseNumeric 解析 GNU base-256 正数', () => {
  // 首字节 0x80（高位标记），其余大端：0x00 0x00 0x00 0x05 = 5
  assert.equal(parseNumeric(new Uint8Array([0x80, 0x00, 0x00, 0x00, 0x05]), 0, 5), 5)
})

test('paxPath 从 pax 记录中提取 path 且忽略长度前缀', () => {
  assert.equal(paxPath('30 path=foo/bar.png\n'), 'foo/bar.png')
  assert.equal(paxPath('12 path=a.jpg\nmtime=1\n'), 'a.jpg')
  assert.equal(paxPath('mtime=1\n'), null)
  assert.equal(paxPath(''), null)
})

test('tarImageEntries 过滤目录/非图片并自然排序', () => {
  const entries = [
    makeTarEntry('vol1/10.jpg'),
    makeTarEntry('vol1/2.jpg'),
    makeTarEntry('vol1/1.jpg'),
    makeTarEntry('vol1/readme.txt'),
    makeTarEntry('vol1/', true),
  ]
  assert.deepEqual(
    tarImageEntries(entries).map((e) => e.name),
    ['vol1/1.jpg', 'vol1/2.jpg', 'vol1/10.jpg'],
  )
})
