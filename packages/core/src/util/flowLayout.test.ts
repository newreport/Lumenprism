import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildFlowLayout, indexAtOffset, nearestIndexAtOffset } from './flowLayout'

test('buildFlowLayout 按高度与上下留白计算偏移和总高', () => {
  const layout = buildFlowLayout(3, (i) => [100, 200, 300][i] ?? 1, 10, 20)
  assert.deepEqual(Array.from(layout.offsets), [10, 110, 310])
  assert.deepEqual(Array.from(layout.sizes), [100, 200, 300])
  assert.equal(layout.totalSize, 630)
})

test('buildFlowLayout 高度小于 1 时夹到 1，count 为负按 0 处理', () => {
  const layout = buildFlowLayout(2, () => 0, 0, 0)
  assert.deepEqual(Array.from(layout.sizes), [1, 1])
  assert.equal(layout.totalSize, 2)

  const empty = buildFlowLayout(-3, () => 10, 0, 0)
  assert.equal(empty.offsets.length, 0)
  assert.equal(empty.totalSize, 0)
})

test('indexAtOffset 命中区间、越界夹取、空布局返回 -1', () => {
  const layout = buildFlowLayout(3, (i) => [100, 200, 300][i] ?? 1, 10, 0)
  assert.equal(indexAtOffset(layout, 0), 0)
  assert.equal(indexAtOffset(layout, 50), 0)
  assert.equal(indexAtOffset(layout, 109), 0)
  assert.equal(indexAtOffset(layout, 110), 1)
  assert.equal(indexAtOffset(layout, 309), 1)
  assert.equal(indexAtOffset(layout, 310), 2)
  assert.equal(indexAtOffset(layout, 609), 2)
  assert.equal(indexAtOffset(layout, 9999), 2)
  assert.equal(indexAtOffset(layout, -5), 0)

  const empty = buildFlowLayout(0, () => 10, 0, 0)
  assert.equal(indexAtOffset(empty, 0), -1)
})

test('nearestIndexAtOffset 落在项内时与 indexAtOffset 一致，尾部越界取末项', () => {
  const layout = buildFlowLayout(3, (i) => [100, 200, 300][i] ?? 1, 10, 0)
  assert.equal(nearestIndexAtOffset(layout, 50), 0)
  assert.equal(nearestIndexAtOffset(layout, 200), 1)
  assert.equal(nearestIndexAtOffset(layout, 500), 2)
  assert.equal(nearestIndexAtOffset(layout, 9999), 2)

  const empty = buildFlowLayout(0, () => 10, 0, 0)
  assert.equal(nearestIndexAtOffset(empty, 0), -1)
})
