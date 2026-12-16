import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeZipUtf8Strict,
  extensionLower,
  imageEntries,
  isImageName,
  isTextName,
  shouldSkipEntry,
  type ZipEntry,
} from './zipDirectory'

function makeEntry(name: string, isDirectory = false): ZipEntry {
  return {
    name,
    method: 0,
    compressedSize: 0,
    uncompressedSize: 0,
    localHeaderOffset: 0,
    crc32: 0,
    isDirectory,
    mtime: null,
  }
}

test('isImageName 识别常见图片扩展名（大小写不敏感）', () => {
  for (const name of ['a.jpg', 'a.jpeg', 'a.JPEG', 'a.png', 'a.webp', 'a.gif', 'a.bmp', 'a.avif', 'a.jxl']) {
    assert.equal(isImageName(name), true, name)
  }
})

test('isImageName 拒绝非图片与无扩展名/尾点文件', () => {
  for (const name of ['a.txt', 'a.md', 'a.zip', 'noext', 'trailing.', 'dir/', '.hidden']) {
    assert.equal(isImageName(name), false, name)
  }
})

test('isTextName 识别文本扩展名', () => {
  for (const name of ['a.txt', 'a.md', 'a.markdown', 'a.mdown', 'a.mkd', 'a.text']) {
    assert.equal(isTextName(name), true, name)
  }
  assert.equal(isTextName('a.png'), false)
})

test('extensionLower 取最后一个点后的小写扩展名', () => {
  assert.equal(extensionLower('path/to/File.JPEG'), 'jpeg')
  assert.equal(extensionLower('a.b.c'), 'c')
  assert.equal(extensionLower('noext'), '')
  assert.equal(extensionLower('trailing.'), '')
  assert.equal(extensionLower('dir/'), '')
})

test('decodeZipUtf8Strict 正确解码 ASCII 与中文', () => {
  assert.equal(decodeZipUtf8Strict(new TextEncoder().encode('abc')), 'abc')
  assert.equal(decodeZipUtf8Strict(new TextEncoder().encode('中文漫画')), '中文漫画')
  assert.equal(decodeZipUtf8Strict(new Uint8Array(0)), '')
})

test('decodeZipUtf8Strict 拒绝截断/超长/代理区非法序列', () => {
  // 截断的三字节序列（中 = E4 B8 AD，只给前两字节）
  assert.equal(decodeZipUtf8Strict(new Uint8Array([0xe4, 0xb8])), null)
  // 超长编码：E0 80 80（本应是 ASCII）
  assert.equal(decodeZipUtf8Strict(new Uint8Array([0xe0, 0x80, 0x80])), null)
  // UTF-16 代理区码点 ED A0 80
  assert.equal(decodeZipUtf8Strict(new Uint8Array([0xed, 0xa0, 0x80])), null)
  // 非法首字节 0xFF
  assert.equal(decodeZipUtf8Strict(new Uint8Array([0xff])), null)
})

test('shouldSkipEntry 丢弃目录、空名、__MACOSX 与隐藏段', () => {
  assert.equal(shouldSkipEntry('whatever.jpg', true), true)
  assert.equal(shouldSkipEntry('', false), true)
  assert.equal(shouldSkipEntry('__MACOSX/foo.jpg', false), true)
  assert.equal(shouldSkipEntry('__MACOSX', false), true)
  assert.equal(shouldSkipEntry('.DS_Store', false), true)
  assert.equal(shouldSkipEntry('sub/._cover.jpg', false), true)
  assert.equal(shouldSkipEntry('a/.git/config', false), true)
})

test('shouldSkipEntry 保留正常路径', () => {
  assert.equal(shouldSkipEntry('vol1/01.jpg', false), false)
  assert.equal(shouldSkipEntry('漫画/第1话.png', false), false)
})

test('imageEntries 过滤目录与非图片并按自然序排列', () => {
  const entries = [
    makeEntry('vol1/10.jpg'),
    makeEntry('vol1/2.jpg'),
    makeEntry('vol1/1.jpg'),
    makeEntry('vol1/notes.txt'),
    makeEntry('vol1/', true),
    makeEntry('vol1/03.PNG'),
  ]
  const images = imageEntries(entries).map((e) => e.name)
  assert.deepEqual(images, ['vol1/1.jpg', 'vol1/2.jpg', 'vol1/03.PNG', 'vol1/10.jpg'])
})

test('imageEntries 空输入返回空数组', () => {
  assert.deepEqual(imageEntries([]), [])
})
