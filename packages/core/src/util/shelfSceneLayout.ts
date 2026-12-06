/**
 * 3D 书库布局内核（P3）。
 *
 * 这一层只算**几何**，不碰 DOM、不碰 three.js、不读设置：
 * 封面流平面、书堆螺旋、炸开偏移、矩形树图四件事全部是纯函数，
 * 可在 node 里直接断言（`tools/verify-shelf-scene.ts`）。
 *
 * 为什么单独一层：
 *  - 第二批的 Canvas 与第一批的 DOM 矩形树图必须共用同一份「书在哪」；
 *    如果各自摆一遍，降级前后位置会跳，验收也没法钉住「面积 = 书数」。
 *  - WebGL 不可用时矩形树图是等价物，布局正确性不能依赖浏览器。
 *
 * 坐标系一律是「书架局部坐标」：x 向右、y 向下、z 向屏幕里（负数更近）。
 * 角度是绕 Y 轴的度数，0 表示封面正对镜头。
 */

export interface ShelfSceneRect {
  x: number
  y: number
  width: number
  height: number
}

export interface ShelfSceneViewport {
  width: number
  height: number
}

export interface CoverFlowPlane {
  /** 在书架里的原始序号，从 0 开始 */
  index: number
  x: number
  z: number
  /** 绕 Y 轴角度（度），左负右正 */
  rotateY: number
  width: number
  height: number
  focused: boolean
}

export interface CoverFlowLayout {
  /** 可见窗口的闭区间；空书架时 start = 0、end = -1 */
  start: number
  end: number
  planes: CoverFlowPlane[]
}

export interface ShelfSceneClusterInput {
  id: string
  count: number
}

export interface ShelfSceneCluster extends ShelfSceneClusterInput {
  /** 书堆中心 */
  x: number
  y: number
  /** 书堆半径（俯视） */
  radius: number
  /** 面积，按规格 ∝ √n */
  area: number
}

export interface ExplodeOffset {
  x: number
  y: number
  z: number
  /** 单本绕 Y 轴角度（度） */
  rotateY: number
}

export interface TreemapItem {
  id: string
  count: number
}

export interface TreemapTile extends ShelfSceneRect {
  id: string
  index: number
  count: number
}

/** 封面基准尺寸（规格 4.3.3）。 */
export const COVER_FLOW_COVER_WIDTH = 200
export const COVER_FLOW_COVER_HEIGHT = 300
/** 相邻封面的横向间距。 */
export const COVER_FLOW_SPACING = 170
/** 两侧封面向外斜翻的角度。 */
export const COVER_FLOW_ANGLE = 52
/** 焦点左右各最多取几本；规格上限是 9 个平面。 */
export const COVER_FLOW_MAX_PER_SIDE = 4
/** 每个平面除了投影宽度外再留的安全边（像素）。 */
const COVER_FLOW_SAFE_MARGIN = 2

/** 书堆面积常量：面积 = CLUSTER_AREA_PER_BOOK × √n。 */
export const CLUSTER_AREA_PER_BOOK = 1000
export const CLUSTER_MIN_RADIUS = 12
/** 书堆之间的额外空隙（像素）。 */
const CLUSTER_GAP = 16
/** 黄金角（弧度），Vogel 螺旋。 */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

/** 与 locale 无关的稳定 id 比较：同一输入在任何机器上排序一致。 */
function compareId(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

function clampIndex(value: number, count: number): number {
  if (!Number.isFinite(value) || count <= 0) return 0
  return Math.min(count - 1, Math.max(0, Math.round(value)))
}

function projectedHalfWidth(width: number, angleDeg: number): number {
  const rad = (Math.abs(angleDeg) * Math.PI) / 180
  return (width * Math.cos(rad)) / 2 + Math.sin(rad) * 2
}

/**
 * 封面流：返回可见窗口与每个可见平面的位置。
 *
 * - 中间一本 x = 0、角度 0；
 * - 两侧每本横向 170px、向外斜翻 52°、越远 z 越浅；
 * - 一次可见 5–7 本（窗口越宽，两侧各多给一本，最多 9 个平面）；
 * - 只返回视口内的平面，其余不产出 —— 渲染层最多 9 个平面。
 */
export function layoutCoverFlow(
  count: number,
  focusIndex: number,
  viewport: ShelfSceneViewport
): CoverFlowLayout {
  const total = Math.max(0, Math.floor(count))
  if (total === 0) return { start: 0, end: -1, planes: [] }
  const focus = clampIndex(focusIndex, total)
  const width = viewport.width > 0 ? viewport.width : COVER_FLOW_SPACING * 4

  /*
   * 320px 一档：1280 宽给到左右各 3 本（7 个平面），1440 以上给到 4 本（9 个）。
   * 下限 2 保证窄窗口至少 5 本，上限 4 与规格的「最多 9 个平面」对齐。
   */
  const perSide = Math.min(
    COVER_FLOW_MAX_PER_SIDE,
    Math.max(2, Math.floor(width / 360))
  )
  const from = Math.max(0, focus - perSide)
  const to = Math.min(total - 1, focus + perSide)
  const halfViewport = width / 2
  const planes: CoverFlowPlane[] = []

  for (let index = from; index <= to; index += 1) {
    const delta = index - focus
    const angle = delta === 0 ? 0 : delta < 0 ? COVER_FLOW_ANGLE : -COVER_FLOW_ANGLE
    const x = delta * COVER_FLOW_SPACING
    const half = projectedHalfWidth(COVER_FLOW_COVER_WIDTH, angle)
    // 焦点永远保留；两侧只保留真正落进视口的。
    if (delta !== 0 && Math.abs(x) - half - COVER_FLOW_SAFE_MARGIN > halfViewport) continue
    planes.push({
      index,
      x,
      z: -Math.abs(delta) * 70,
      rotateY: angle,
      width: COVER_FLOW_COVER_WIDTH,
      height: COVER_FLOW_COVER_HEIGHT,
      focused: index === focus
    })
  }

  if (planes.length === 0) {
    planes.push({
      index: focus,
      x: 0,
      z: 0,
      rotateY: 0,
      width: COVER_FLOW_COVER_WIDTH,
      height: COVER_FLOW_COVER_HEIGHT,
      focused: true
    })
  }

  return {
    start: planes[0]?.index ?? focus,
    end: planes[planes.length - 1]?.index ?? focus,
    planes
  }
}

/**
 * 书堆布局：黄金角螺旋，面积 ∝ √n。
 *
 * 为什么是 √n：规格 4.3.4 要求「面积跟书数开方成正比」——书多的堆更显眼，
 * 但不是线性膨胀，避免一个 8000 本的目录把整屏吞掉。
 *
 * 位置用 Vogel 螺旋：第 i 个点放在 r = step·√i、θ = i·黄金角。
 * 这是一张均匀密度为 1/(π·step²) 的平面采样，只要 step ≥ 最大书堆直径，
 * 任意两点的距离就大于直径，天然不重叠；同时顺序只由 i 决定，完全确定性。
 *
 * 返回顺序与输入顺序一致（不过按大小重排），调用方拿到的 index 可直接对回数据。
 */
export function layoutClusters(clusters: readonly ShelfSceneClusterInput[]): ShelfSceneCluster[] {
  const total = clusters.length
  if (total === 0) return []

  const areas = clusters.map((cluster) => {
    const count = Math.max(0, Math.floor(cluster.count))
    return CLUSTER_AREA_PER_BOOK * Math.sqrt(count)
  })
  const radii = areas.map((area) => Math.max(CLUSTER_MIN_RADIUS, Math.sqrt(area / Math.PI)))

  const maxDiameter = radii.reduce((max, radius) => Math.max(max, radius * 2), 0)
  const step = maxDiameter * 1.12 + CLUSTER_GAP

  /*
   * 大堆先落位：排序只影响「谁在中心」，不影响确定性（同输入同排序）。
   * 同 count 时用 id 兜底，避免 JS 排序不稳定导致同输入的次序漂移。
   */
  const order = clusters
    .map((cluster, index) => ({ index, count: Math.max(0, Math.floor(cluster.count)), id: cluster.id }))
    .sort((left, right) => right.count - left.count || compareId(left.id, right.id))

  const placed: Array<ShelfSceneCluster | null> = new Array(total).fill(null)
  for (let slot = 0; slot < order.length; slot += 1) {
    const entry = order[slot] as { index: number; count: number; id: string }
    const angle = slot * GOLDEN_ANGLE
    const distance = step * Math.sqrt(slot)
    placed[entry.index] = {
      id: clusters[entry.index]?.id ?? '',
      count: entry.count,
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance,
      radius: radii[entry.index] ?? CLUSTER_MIN_RADIUS,
      area: areas[entry.index] ?? 0
    }
  }

  return placed.map(
    (cluster, index) =>
      cluster ?? {
        id: clusters[index]?.id ?? '',
        count: Math.max(0, Math.floor(clusters[index]?.count ?? 0)),
        x: 0,
        y: 0,
        radius: radii[index] ?? CLUSTER_MIN_RADIUS,
        area: areas[index] ?? 0
      }
  )
}

/**
 * 炸开偏移：把一本从书堆里推到它自己的位置。
 *
 * 350ms 的插值由渲染层做（从书堆中心到 offset），这里只给终点。
 * 用同一张 Vogel 螺旋把 n 本铺在书堆半径内，书与书之间保持大致均匀；
 * z 给一点点随机感（按序号奇偶前后错开），不引入 Math.random —— 必须可复现。
 */
export function explodeOffset(cluster: ShelfSceneCluster, bookIndex: number): ExplodeOffset {
  const count = Math.max(1, Math.floor(cluster.count))
  const index = Math.min(count - 1, Math.max(0, Math.floor(bookIndex)))
  if (index === 0) return { x: 0, y: 0, z: 0, rotateY: 0 }

  const angle = index * GOLDEN_ANGLE
  /*
   * √(i/n) 把点铺满整个圆盘：i = n 时正好落在半径上。
   * 书堆半径本身已经按 √n 算过，这里不再乘一次。
   */
  const distance = cluster.radius * Math.sqrt(index / count)
  return {
    x: Math.cos(angle) * distance,
    y: Math.sin(angle) * distance,
    z: index % 2 === 0 ? 6 : -6,
    rotateY: ((index * 37) % 31) - 15
  }
}

interface WeightedTreemapItem {
  index: number
  id: string
  count: number
}

function emptyTile(item: WeightedTreemapItem, origin: ShelfSceneRect): TreemapTile {
  return {
    id: item.id,
    index: item.index,
    count: item.count,
    x: origin.x,
    y: origin.y,
    width: 0,
    height: 0
  }
}

/**
 * 矩形树图：无 WebGL 时的 DOM 等价物，面积严格 = 书数。
 *
 * 用二分切分而不是 squarify：同输入的结果不依赖浮点累积顺序，
 * 每层只在较长边上下刀，20,000 个元素也是 O(n log n)，并且天然无重叠。
 * 视觉上不如 squarify 紧凑，但「面积 = 书数」与确定性是硬要求，优先保证。
 */
export function treemap(items: readonly TreemapItem[], rect: ShelfSceneRect): TreemapTile[] {
  const total = items.length
  if (total === 0) return []

  const normalized = items.map((item, index) => ({
    index,
    id: item.id,
    count: Math.max(0, Math.floor(item.count))
  }))
  const positive = normalized.filter((item) => item.count > 0)
  const output: TreemapTile[] = normalized.map((item) => emptyTile(item, rect))
  if (positive.length === 0 || rect.width <= 0 || rect.height <= 0) return output

  const weightTotal = positive.reduce((sum, item) => sum + item.count, 0)
  const areaScale = (rect.width * rect.height) / weightTotal

  // 大块先切：同 count 用 id 稳定排序，避免同输入两次结果不同。
  const order = positive
    .slice()
    .sort((left, right) => right.count - left.count || compareId(left.id, right.id))

  interface Slice {
    start: number
    end: number
    rect: ShelfSceneRect
  }
  const stack: Slice[] = [{ start: 0, end: order.length, rect }]

  while (stack.length > 0) {
    const slice = stack.pop() as Slice
    const length = slice.end - slice.start
    if (length <= 0) continue

    if (length === 1) {
      const item = order[slice.start] as WeightedTreemapItem
      output[item.index] = {
        id: item.id,
        index: item.index,
        count: item.count,
        x: slice.rect.x,
        y: slice.rect.y,
        width: slice.rect.width,
        height: slice.rect.height
      }
      continue
    }

    let sliceWeight = 0
    for (let index = slice.start; index < slice.end; index += 1) {
      sliceWeight += (order[index] as WeightedTreemapItem).count
    }

    // 按累计权重找对半的位置；至少给左右各留一个，避免单点权重过大时切不动。
    let split = slice.start + 1
    let leftWeight = 0
    for (let index = slice.start; index < slice.end - 1; index += 1) {
      const candidate = order[index] as WeightedTreemapItem
      leftWeight += candidate.count
      split = index + 1
      if (leftWeight * 2 >= sliceWeight) break
    }

    const ratio = sliceWeight > 0 ? leftWeight / sliceWeight : 0.5
    const vertical = slice.rect.width >= slice.rect.height
    if (vertical) {
      const leftWidth = slice.rect.width * ratio
      stack.push({
        start: slice.start,
        end: split,
        rect: { x: slice.rect.x, y: slice.rect.y, width: leftWidth, height: slice.rect.height }
      })
      stack.push({
        start: split,
        end: slice.end,
        rect: {
          x: slice.rect.x + leftWidth,
          y: slice.rect.y,
          width: slice.rect.width - leftWidth,
          height: slice.rect.height
        }
      })
    } else {
      const topHeight = slice.rect.height * ratio
      stack.push({
        start: slice.start,
        end: split,
        rect: { x: slice.rect.x, y: slice.rect.y, width: slice.rect.width, height: topHeight }
      })
      stack.push({
        start: split,
        end: slice.end,
        rect: {
          x: slice.rect.x,
          y: slice.rect.y + topHeight,
          width: slice.rect.width,
          height: slice.rect.height - topHeight
        }
      })
    }
  }

  // areaScale 只用于「面积 = 书数」的口径说明；实际几何已按权重比例切分。
  void areaScale
  return output
}
