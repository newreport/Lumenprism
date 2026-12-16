import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BookItem } from '../types'
import {
  capReadingQueue,
  indexInReadingOrder,
  nextInReadingOrder,
  prevInReadingOrder,
  readingBoundary,
} from './readingOrder'

function book(id: string): BookItem {
  return { id } as unknown as BookItem
}

const sequence = [book('a'), book('b'), book('c'), book('d')]
const groupKey = (item: BookItem): string => (item.id <= 'b' ? 'g1' : 'g2')

test('indexInReadingOrder 找到下标，缺失返回 -1', () => {
  assert.equal(indexInReadingOrder(sequence, 'c'), 2)
  assert.equal(indexInReadingOrder(sequence, 'zzz'), -1)
})

test('queue 范围下 next/prev 不看分组', () => {
  assert.equal(nextInReadingOrder(sequence, 'b', { groupKeyOf: groupKey, scope: 'queue' })?.id, 'c')
  assert.equal(prevInReadingOrder(sequence, 'c', { groupKeyOf: groupKey, scope: 'queue' })?.id, 'b')
  assert.equal(nextInReadingOrder(sequence, 'd', { groupKeyOf: groupKey, scope: 'queue' }), null)
  assert.equal(prevInReadingOrder(sequence, 'a', { groupKeyOf: groupKey, scope: 'queue' }), null)
})

test('group 范围下跨分组边界返回 null', () => {
  // b 是 g1 最后一本，下一本 c 属于 g2
  assert.equal(nextInReadingOrder(sequence, 'b', { groupKeyOf: groupKey, scope: 'group' }), null)
  // c 是 g2 第一本，上一本 b 属于 g1
  assert.equal(prevInReadingOrder(sequence, 'c', { groupKeyOf: groupKey, scope: 'group' }), null)
  // 同组内正常移动
  assert.equal(nextInReadingOrder(sequence, 'a', { groupKeyOf: groupKey, scope: 'group' })?.id, 'b')
  assert.equal(prevInReadingOrder(sequence, 'd', { groupKeyOf: groupKey, scope: 'group' })?.id, 'c')
})

test('当前书不在序列中时 next/prev 均为 null', () => {
  const opts = { groupKeyOf: groupKey, scope: 'group' as const }
  assert.equal(nextInReadingOrder(sequence, 'missing', opts), null)
  assert.equal(prevInReadingOrder(sequence, 'missing', opts), null)
})

test('readingBoundary 区分队列边界与分组边界', () => {
  const opts = { groupKeyOf: groupKey, scope: 'group' as const }
  const atGroupEnd = readingBoundary(sequence, 'b', opts)
  assert.equal(atGroupEnd.index, 1)
  assert.equal(atGroupEnd.atQueueEnd, false)
  assert.equal(atGroupEnd.atGroupEnd, true)
  assert.equal(atGroupEnd.groupEndButQueueContinues, true)

  const atQueueEnd = readingBoundary(sequence, 'd', opts)
  assert.equal(atQueueEnd.atQueueEnd, true)
  assert.equal(atQueueEnd.atGroupEnd, true)
  assert.equal(atQueueEnd.groupEndButQueueContinues, false)

  const middle = readingBoundary(sequence, 'a', opts)
  assert.equal(middle.atGroupEnd, false)
  assert.equal(middle.atQueueStart, true)
  assert.equal(middle.atGroupStart, true)
})

test('readingBoundary 找不到书时全部边界为 true 且 index=-1', () => {
  const boundary = readingBoundary(sequence, 'nope', { groupKeyOf: groupKey, scope: 'group' })
  assert.equal(boundary.index, -1)
  assert.equal(boundary.atQueueEnd, true)
  assert.equal(boundary.atQueueStart, true)
  assert.equal(boundary.atGroupEnd, true)
  assert.equal(boundary.atGroupStart, true)
  assert.equal(boundary.groupEndButQueueContinues, false)
})

test('capReadingQueue 不超过 max 时复制原数组并保留位置', () => {
  const result = capReadingQueue(['a', 'b', 'c'], 'b', 5)
  assert.deepEqual(result.queue, ['a', 'b', 'c'])
  assert.equal(result.index, 1)
})

test('capReadingQueue 以当前书为中心裁剪，当前书缺失时退回 0', () => {
  const ids = Array.from({ length: 10 }, (_, i) => `b${i}`)
  const result = capReadingQueue(ids, 'b8', 4)
  assert.deepEqual(result.queue, ['b6', 'b7', 'b8', 'b9'])
  assert.equal(result.index, 2)

  const missing = capReadingQueue(ids, 'x', 4)
  assert.equal(missing.index, 0)
  assert.equal(missing.queue.length, 4)
})

test('capReadingQueue max<1 时返回空队列', () => {
  assert.deepEqual(capReadingQueue(['a'], 'a', 0), { queue: [], index: 0 })
})
