import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyBook, type ClassifyInput } from './bookClassifier'
import type { RangeReader } from '../provider'

function rangeOf(bytes: Uint8Array): RangeReader {
  return async (offset: number, length: number) => {
    if (offset >= bytes.length) return new Uint8Array(0)
    return bytes.subarray(offset, Math.min(bytes.length, offset + length))
  }
}

function input(partial: Partial<ClassifyInput> & { name: string; size: number }): ClassifyInput {
  return {
    range: rangeOf(new Uint8Array(0)),
    ...partial,
  }
}

const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

test('纯图片目录判为漫画（无其它文件）', async () => {
  const result = await classifyBook(
    input({ name: 'comic-folder', size: 0, isDirectory: true, folderImageCount: 12, folderOtherCount: 0 }),
  )
  assert.equal(result.kind, 'comic')
  assert.equal(result.format, 'folder')
  assert.equal(result.pageCount, 12)
  assert.equal(result.confidence, 0.99)
})

test('目录混入非图片文件时不按整本漫画处理', async () => {
  const result = await classifyBook(
    input({ name: 'chapter-folder', size: 0, isDirectory: true, folderImageCount: 5, folderOtherCount: 2 }),
  )
  assert.equal(result.kind, 'unsupported')
  assert.equal(result.format, 'folder')
})

test('没有图片的目录判为不支持', async () => {
  const result = await classifyBook(
    input({ name: 'empty-folder', size: 0, isDirectory: true, folderImageCount: 0, folderOtherCount: 0 }),
  )
  assert.equal(result.kind, 'unsupported')
  assert.equal(result.confidence, 0.55)
})

test('0 字节文件直接判为不支持', async () => {
  const result = await classifyBook(input({ name: 'empty.txt', size: 0 }))
  assert.equal(result.kind, 'unsupported')
  assert.equal(result.format, 'unknown')
  assert.equal(result.confidence, 0.3)
})

test('纯文本扩展名按小说识别（txt/md）', async () => {
  const text = new TextEncoder().encode('第一章 开始\n这是一段正文。')
  const txt = await classifyBook(input({ name: 'novel.txt', size: text.length, range: rangeOf(text) }))
  assert.equal(txt.kind, 'novel')
  assert.equal(txt.format, 'txt')
  assert.equal(txt.confidence, 0.92)

  const md = await classifyBook(input({ name: 'notes.md', size: text.length, range: rangeOf(text) }))
  assert.equal(md.kind, 'novel')
  assert.equal(md.format, 'markdown')
})

test('PNG 文件头判为单张图片漫画', async () => {
  const result = await classifyBook(
    input({ name: 'cover.png', size: PNG_HEAD.length, range: rangeOf(PNG_HEAD) }),
  )
  assert.equal(result.kind, 'comic')
  assert.equal(result.format, 'image')
  assert.equal(result.pageCount, 1)
  assert.equal(result.confidence, 0.95)
})

test('扩展名与文件头冲突时置信度下调并写入 evidence', async () => {
  const result = await classifyBook(
    input({ name: 'fake.txt', size: PNG_HEAD.length, range: rangeOf(PNG_HEAD) }),
  )
  assert.equal(result.kind, 'comic')
  assert.equal(result.format, 'image')
  assert.equal(result.confidence, 0.8)
  assert.ok(result.evidence.some((line) => line.includes('冲突')))
})

test('未知扩展名且无魔数时低置信度不支持', async () => {
  const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])
  const result = await classifyBook(
    input({ name: 'mystery.xyz', size: bytes.length, range: rangeOf(bytes) }),
  )
  assert.equal(result.kind, 'unsupported')
  assert.equal(result.format, 'unknown')
  assert.equal(result.confidence, 0.2)
})
