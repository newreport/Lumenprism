/**
 * verify:shelf-scene —— 3D 书库布局内核断言（P3 第一批）。
 *
 * 覆盖四组：
 *   A 确定性     —— 同输入两次，逐项相等（含浮点）
 *   B 无重叠     —— 封面流相邻平面不穿插；书堆包围盒两两不相交；树图矩形不互相盖住
 *   C 数量守恒   —— 输入 N 本 → 输出覆盖全部 N 本，不丢不重（树图 / 书堆 / 封面窗口）
 *   D 性能       —— 20,000 个元素在 50ms 内算完
 *
 * 纯 node，不启动 Electron，不读真实数据。
 */

import {
  CLUSTER_MIN_RADIUS,
  COVER_FLOW_COVER_WIDTH,
  explodeOffset,
  layoutClusters,
  layoutCoverFlow,
  treemap,
  type ShelfSceneClusterInput,
  type ShelfSceneRect,
  type TreemapItem
} from '@reader/core'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
    return
  }
  failures += 1
  console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
}

function hashText(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** 合成树图数据：count 用哈希生成，不依赖随机数，重跑同结果。 */
function makeTreemapItems(count: number): TreemapItem[] {
  const items: TreemapItem[] = []
  for (let index = 0; index < count; index += 1) {
    items.push({ id: `book-${String(index).padStart(5, '0')}`, count: 1 + (hashText(`b${index}`) % 17) })
  }
  return items
}

function makeClusters(count: number): ShelfSceneClusterInput[] {
  const clusters: ShelfSceneClusterInput[] = []
  for (let index = 0; index < count; index += 1) {
    clusters.push({ id: `cluster-${String(index).padStart(5, '0')}`, count: 1 + (hashText(`c${index}`) % 97) })
  }
  return clusters
}

function overlaps(left: ShelfSceneRect, right: ShelfSceneRect): boolean {
  const eps = 1e-6
  return (
    left.x + left.width > right.x + eps &&
    right.x + right.width > left.x + eps &&
    left.y + left.height > right.y + eps &&
    right.y + right.height > left.y + eps
  )
}

/* ───────────────────────── A 确定性 ───────────────────────── */

const coverInput = { count: 40, focus: 19, viewport: { width: 1280, height: 820 } }
const coverA = layoutCoverFlow(coverInput.count, coverInput.focus, coverInput.viewport)
const coverB = layoutCoverFlow(coverInput.count, coverInput.focus, coverInput.viewport)
check('A1 封面流确定性', JSON.stringify(coverA) === JSON.stringify(coverB))

const clustersInput = makeClusters(120)
const clustersA = layoutClusters(clustersInput)
const clustersB = layoutClusters(clustersInput)
check('A2 书堆确定性', JSON.stringify(clustersA) === JSON.stringify(clustersB))

const treemapRect = { x: 0, y: 0, width: 960, height: 640 }
const treemapInput = makeTreemapItems(180)
const treemapA = treemap(treemapInput, treemapRect)
const treemapB = treemap(treemapInput, treemapRect)
check('A3 树图确定性', JSON.stringify(treemapA) === JSON.stringify(treemapB))

const firstCluster = clustersA[0]
const explodeA = firstCluster === undefined ? null : explodeOffset(firstCluster, 7)
const explodeB = firstCluster === undefined ? null : explodeOffset(firstCluster, 7)
check('A4 炸开偏移确定性', JSON.stringify(explodeA) === JSON.stringify(explodeB))

/* ───────────────────────── B 无重叠 ───────────────────────── */

const projectedWidth = (angle: number): number => {
  const rad = (Math.abs(angle) * Math.PI) / 180
  return COVER_FLOW_COVER_WIDTH * Math.cos(rad) + Math.sin(rad) * 4
}
let coverOverlap = false
for (let index = 1; index < coverA.planes.length; index += 1) {
  const left = coverA.planes[index - 1]
  const right = coverA.planes[index]
  if (left === undefined || right === undefined) continue
  const gap = right.x - left.x - (projectedWidth(left.rotateY) + projectedWidth(right.rotateY)) / 2
  if (gap < -1e-6) coverOverlap = true
}
check('B1 封面流相邻平面不穿插', !coverOverlap)

let clusterOverlap = ''
for (let left = 0; left < clustersA.length && clusterOverlap === ''; left += 1) {
  for (let right = left + 1; right < clustersA.length; right += 1) {
    const a = clustersA[left]
    const b = clustersA[right]
    if (a === undefined || b === undefined) continue
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    if (distance + 1e-6 < a.radius + b.radius) {
      clusterOverlap = `${a.id} / ${b.id} :: ${distance.toFixed(3)} < ${(a.radius + b.radius).toFixed(3)}`
      break
    }
  }
}
check('B2 书堆包围盒两两不相交', clusterOverlap === '', clusterOverlap)

let treemapOverlap = ''
for (let left = 0; left < treemapA.length && treemapOverlap === ''; left += 1) {
  for (let right = left + 1; right < treemapA.length; right += 1) {
    const a = treemapA[left]
    const b = treemapA[right]
    if (a === undefined || b === undefined) continue
    if (overlaps(a, b)) {
      treemapOverlap = `${a.id} / ${b.id}`
      break
    }
  }
}
check('B3 树图矩形不互相覆盖', treemapOverlap === '', treemapOverlap)

/* ───────────────────────── C 数量守恒 ───────────────────────── */

const treemapIds = new Set(treemapA.map((tile) => tile.id))
check(
  'C1 树图不丢不重',
  treemapA.length === treemapInput.length &&
    treemapIds.size === treemapInput.length &&
    treemapInput.every((item) => treemapIds.has(item.id)),
  `${treemapA.length}/${treemapInput.length}`
)

const clusterIds = new Set(clustersA.map((cluster) => cluster.id))
check(
  'C2 书堆不丢不重',
  clustersA.length === clustersInput.length &&
    clusterIds.size === clustersInput.length &&
    clustersInput.every((cluster) => clusterIds.has(cluster.id))
)

// 封面流只返回视口窗口：逐个焦点扫一遍，并集必须覆盖全部 N 本。
const covered = new Set<number>()
for (let focus = 0; focus < coverInput.count; focus += 1) {
  const layout = layoutCoverFlow(coverInput.count, focus, coverInput.viewport)
  const seen = new Set<number>()
  for (const plane of layout.planes) {
    if (seen.has(plane.index)) {
      covered.add(-1)
    }
    seen.add(plane.index)
    covered.add(plane.index)
  }
}
const coverComplete =
  !covered.has(-1) && covered.size === coverInput.count && [...covered].every((index) => index >= 0 && index < coverInput.count)
check('C3 封面流窗口覆盖全部书籍且无重复', coverComplete, `${covered.size}/${coverInput.count}`)

const areaByCount = [1, 4, 9, 16].map((count) => {
  const cluster = layoutClusters([
    { id: 'x', count },
    { id: 'y', count: 100_000 }
  ])[0]
  return cluster?.area ?? 0
})
const areaRatios = areaByCount.map((area) => area / (areaByCount[0] ?? 1))
check(
  'C4 书堆面积 ∝ √n',
  Math.abs((areaRatios[0] ?? 0) - 1) < 1e-9 &&
    Math.abs((areaRatios[1] ?? 0) - 2) < 1e-9 &&
    Math.abs((areaRatios[2] ?? 0) - 3) < 1e-9 &&
    Math.abs((areaRatios[3] ?? 0) - 4) < 1e-9,
  areaRatios.map((value) => value.toFixed(3)).join(' / ')
)

const smallCluster = layoutClusters([{ id: 'solo', count: 1 }])[0]
check(
  'C5 单本书堆仍有最小半径',
  smallCluster !== undefined && smallCluster.radius >= CLUSTER_MIN_RADIUS
)

/* ───────────────────────── D 性能 ───────────────────────── */

const perfItems = makeTreemapItems(20_000)
const perfClusters = makeClusters(20_000)

const treemapStart = performance.now()
treemap(perfItems, { x: 0, y: 0, width: 1920, height: 1080 })
const treemapMs = performance.now() - treemapStart

const clusterStart = performance.now()
layoutClusters(perfClusters)
const clusterMs = performance.now() - clusterStart

check('D1 20,000 元素树图 < 50ms', treemapMs < 50, `${treemapMs.toFixed(2)}ms`)
check('D2 20,000 元素书堆 < 50ms', clusterMs < 50, `${clusterMs.toFixed(2)}ms`)

if (failures > 0) {
  console.log(`\n${failures} 项失败`)
  process.exitCode = 1
} else {
  console.log('\n全部通过')
}
