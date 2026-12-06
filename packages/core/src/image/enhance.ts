/**
 * 图像增强纯算法（waifu2x 插件的「算法后端」）。
 *
 * 为什么不用 Canvas / ImageData / sharp：
 *  - core 是主进程与渲染层共用的纯函数层，必须**零 DOM**：主进程里没有 `Canvas`，`OffscreenCanvas` 也不是所有
 *    运行环境都有；一旦 import 任何 DOM 类型，core 就不能再被主进程安全内联（见
 *    docs/v6-ARCHITECTURE.md §2.2：core 是打进 out/main/index.js 的）。
 *  - 也必须**零 npm 依赖**：core 只带 fflate。引原生模块（sharp / 各类 wasm）会带来
 *    「ABI 只坏在用户机器上」的问题，这正是本项目刻意躲开的一类故障。
 *  - 所以唯一的数据载体是 `Uint8ClampedArray`（RGBA，行优先）。宿主那边拿到的像素序是
 *    BGRA（nativeImage 的约定），通道交换放在宿主侧做 —— 只有宿主知道原生 API 的像素序。
 *
 * 为什么是这三个步骤、这个顺序：
 *   降噪 → 放大 → 锐化。
 *   先降噪再放大：放大是插值，会把孤立噪点摊成一片色斑，之后再降噪就得用更大的邻域、
 *   更重的参数，画面会糊。先降噪再放大，噪点在 1px 尺度上就被压掉了。
 *   最后锐化：插值必然损失高频，锐化是补偿；放在降噪之后否则锐化会把噪点一起放大。
 *
 * ── 性能是这个文件的硬约束 ──────────────────────────────────────────────
 * 这段代码跑在**主进程**里，一慢就把整个 IPC 卡住（每页处理期间的任何 invoke 都得排队，
 * 见 PRD REQ-12.16）。所以这里的每个循环都是按「每像素访问次数」算过的：
 *
 *  1. 三维卷积一律**可分离**（横一趟、纵一趟），O(n) 而不是每像素 16 次取样。
 *  2. 双三次在 2 倍时走**多相**专用路径（`bicubicScale2x`）：2 倍只有奇偶两个相位，
 *     权重退化成 8 个常量，一对输出像素共用 5 个源像素 / 5 行中间结果 ——
 *     内层没有任何表访问。非 2 的倍率才回落通用表路径（`buildAxisTable`），
 *     那是**冷路径**（真实调用只有 1 和 2）。
 *  3. 模糊/降噪/USM 的中间结果**不落整图**：`createBlurRows` 用 3 行环形缓冲，
 *     内存 O(width) 而不是 O(width × height)。
 *     这一条是最大的单项收益：旧写法给 8.6M 像素的图分配两块 104MB 的 Float32
 *     （横向 + 纵向中间结果），光分配 + 首次触页 + GC 就要两百多毫秒。
 *  4. 亮度平面同样走 3 行环形 + `Uint8Array`（1 字节/像素）。它只参与「这块平不平」的
 *     阈值比较，不需要精度；换成 8 位后 8 邻域读取的内存带宽降到 1/8。
 *  5. 模糊**只算 RGB**：alpha 在降噪与锐化里都是原样复制，多算一趟等于白花 25% 时间。
 *  6. 混合/锐化的公式**代数展开**（`src + (blur - src)*b` → `src*(1-b) + blur*b`，
 *     并把 b/9 预乘），每通道少一次减法、少一次乘法。
 *
 *  实测（1200×1800 输入、Windows / Node 22、跨 5 轮取最小；机器上还有并行任务）：
 *
 *    组合                        优化前      优化后
 *    scale=1 denoise=0             2ms        2ms
 *    scale=1 denoise=1           269ms       96ms
 *    scale=1 denoise=2           286ms       96ms
 *    scale=2 denoise=0           629ms      347ms   (8.64M 输出像素)
 *    scale=2 denoise=1          1018ms      441ms
 *    scale=2 denoise=2          1020ms      474ms
 *
 *   单阶段（优化前 → 优化后）：denoise(1x) 269→~70ms、bicubic(2x) 629→~220ms、
 *   USM(8.64M) 259→~170ms。
 *
 *  剩下的大头已经接近单线程 JS 的天花板：bicubic 在 8.64M 输出上约 2.2 G 次乘加/秒，
 *  USM 同量级。要继续往下压只有三条路：换语言/线程（utilityProcess / worker）、
 *  降低数学要求（换更便宜的核）、或减少输出像素（宿主的上限策略）。
 *
 * 仍然不等于"随便跑"：**要不要因为太慢而降低倍率是宿主的策略**，
 * 见 `apps/desktop/src/main/plugins/enhanceLimit.ts`（输出像素上限 + degraded 标记）。
 * 本文件只负责"给定参数，算出正确的图"，不掺任何性能降级逻辑 —— 那属于宿主，
 * 因为「多慢算不可接受」要跟界面提示、缓存策略一起决定，不是纯函数该操心的事。
 */

/** 一张 RGBA 位图。行优先，`data.length === width * height * 4`。 */
export interface RgbaImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

/**
 * 增强后端。
 * `algorithm` = 本文件的纯算法（双三次 + 降噪 + USM）；
 * `ai` = waifu2x 模型推理，宿主侧预留、本版本未启用（宿主会明确报错而不是假装成功）。
 */
export type EnhanceBackend = 'algorithm' | 'ai'

export interface EnhanceOptions {
  /** 放大倍率。只允许 1 / 2：阅读器排版按「原宽高 × scale」预留空间，其它值没有意义。 */
  scale: 1 | 2
  /** 降噪强度。0 = 不动，1 = 轻度，2 = 较强。 */
  denoise: 0 | 1 | 2
  /** 由哪个后端算。算法版忽略该字段，仅用于宿主与界面标注当前生效的后端。 */
  backend?: EnhanceBackend
}

/** 界面上的倍率选项。放这里而不是渲染层，是为了主进程校验、渲染层渲染共用一个真值来源。 */
export const ENHANCE_SCALE_OPTIONS: readonly [1, 2] = [1, 2]

/** 降噪强度上限（0..N）。设置项 max 与主进程校验都用它，避免两处写死不同数字。 */
export const ENHANCE_DENOISE_MAX = 2

/**
 * 定点权重的缩放因子（2^12 = 4096）。
 *
 * 为什么走定点而不是浮点：内层循环只有「整数乘 + 整数加 + 右移」，没有浮点乘加，
 * 中间结果也不会跑到 `Uint8ClampedArray` 的夹紧路径上去；4096 这个量级保证
 * 权重误差 < 1/4096 ≈ 0.024%（远低于 1/255 的量化台阶），而累加上限
 * `4 × 4096 × 296 ≈ 4.8M` 离 int32 溢出还差三个数量级。
 */
const WEIGHT_SHIFT = 12
const WEIGHT_ONE = 1 << WEIGHT_SHIFT
/** 右移前的四舍五入量。不加它的话每一趟都会向下取整，两趟叠加会让整幅图偏暗 0.5/255 */
const WEIGHT_ROUND = 1 << (WEIGHT_SHIFT - 1)
/** 定点权重的倒数。末尾统一乘它，把「整数权重」换回 0..255 的值域 */
const INV_WEIGHT_ONE = 1 / WEIGHT_ONE

/** 9 邻域和的倒数。写成乘法是为了省掉内层循环里的除法（除法在 JS 里比乘法慢一档） */
const INV9 = 1 / 9

/**
 * Catmull-Rom 三次核（a = -0.5）。
 *
 * 选它而不是 B-spline：B-spline 是低通，放大后整体发糊，还得再靠锐化补；
 * Catmull-Rom 保留高频，是「放大后看着还清楚」的那类插值，也是 waifu2x 论文里
 * 预放大步骤常用的核。
 *
 * 只在**建表**时调用（每输出列/行一次），不在内层循环里 —— 所以这里写得可读优先。
 */
function cubicKernel(t: number): number {
  const a = -0.5
  const x = t < 0 ? -t : t
  if (x <= 1) return (a + 2) * x * x * x - (a + 3) * x * x + 1
  if (x < 2) return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a
  return 0
}

/**
 * 取样下标夹紧。
 *
 * 必须夹紧而不是跳过：双三次的 taps 会伸到 -1 / w 这样的界外一格，
 * 若越界读到 `undefined`，`undefined` 参与乘法会变成 NaN，写回 Uint8ClampedArray
 * 后就是 0 —— 也就是每条边上出现一圈黑边。这是这类实现最常见的 bug（见断言 A-3）。
 */
function clampIndex(value: number, size: number): number {
  if (value < 0) return 0
  if (value > size - 1) return size - 1
  return value
}

/** 同尺寸深拷贝。返回副本而不是原引用：调用方（宿主）可能就地改结果。 */
function copyImage(src: RgbaImage): RgbaImage {
  return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) }
}

/** 单轴重采样表：目标下标 → 4 个源下标 + 4 个定点权重。 */
interface AxisTable {
  /** 定点权重，长度 `dstSize * 4`，每个目标的 4 个权重之和**恰好**是 `WEIGHT_ONE` */
  weight: Int32Array
  /** 对应的源下标（已夹紧），长度同上 */
  index: Int32Array
}

/**
 * 预计算单轴重采样表。
 *
 * 为什么预计算：权重只取决于「目标是第几个像素」，与另一个轴无关。逐像素现算意味着
 * 8.6M 输出像素要做 34M 次三次核求值（每次 4 次多项式乘加），实测那是双三次里最大的一块。
 * 预计算后内层只剩 4 次整数乘加 + 一次右移。
 *
 * 为什么权重归一化并把余数塞给最后一个 tap：核被截断后 4 个权重之和并不精确等于 1，
 * 不归一化会让整幅图偏亮/偏暗；归一到定点后又有整数化的余数，若不管它，
 * 每个像素的系统性偏差会累加成可见的色偏。所以 `w3 = WEIGHT_ONE - w0 - w1 - w2`，
 * 让 4 个权重之和**恒等于** 4096 —— DC 增益精确为 1。
 */
function buildAxisTable(srcSize: number, dstSize: number): AxisTable {
  const weight = new Int32Array(dstSize * 4)
  const index = new Int32Array(dstSize * 4)
  const step = srcSize / dstSize
  for (let d = 0; d < dstSize; d += 1) {
    // 目标像素中心映射回源坐标；-0.5 是把「像素中心在 i+0.5」的约定换成「在 i」
    const center = (d + 0.5) * step - 0.5
    const base = Math.floor(center)
    const w0 = cubicKernel(center - (base - 1))
    const w1 = cubicKernel(center - base)
    const w2 = cubicKernel(center - (base + 1))
    const raw3 = cubicKernel(center - (base + 2))
    const total = w0 + w1 + w2 + raw3
    const gain = total !== 0 ? WEIGHT_ONE / total : 0
    const q0 = Math.round(w0 * gain)
    const q1 = Math.round(w1 * gain)
    const q2 = Math.round(w2 * gain)
    const offset = d * 4
    weight[offset] = q0
    weight[offset + 1] = q1
    weight[offset + 2] = q2
    weight[offset + 3] = WEIGHT_ONE - q0 - q1 - q2
    index[offset] = clampIndex(base - 1, srcSize)
    index[offset + 1] = clampIndex(base, srcSize)
    index[offset + 2] = clampIndex(base + 1, srcSize)
    index[offset + 3] = clampIndex(base + 2, srcSize)
  }
  return { weight, index }
}

/**
 * 纵向合成时一次处理多少**目标行**。
 *
 * 为什么按条带而不是「整幅图一趟」：横向中间结果若整幅存下来，1200×1800 放大 2 倍就是
 * `2400 × 1800 × 4 通道 × 2 字节 = 34MB`；纵向合成一行要读 4 行、四行相隔 2400×4 个元素，
 * 远超 L3，实测那就是纵向趟最贵的地方。改成按 64 目标行一条带后，中间结果约 1.4MB，
 * 横向与纵向的访问都落在缓存里。
 *
 * 取值 64 是按「一条带的源行数 ≈ 32 + 4 个 taps 余量」估的：再大就会开始掉出 L2。
 */
const VERTICAL_STRIP_ROWS = 64

/**
 * Catmull-Rom 在 2 倍放大两个相位上的定点权重（缩放因子 1 << 12）。
 *
 * 为什么 2 倍只需要两组权重：目标像素中心映射回源坐标是 `(d + 0.5) / 2 - 0.5`，
 * 相邻两个目标像素的小数部分只在 **0.75 / 0.25** 之间交替（偶数目标 → 0.75，奇数 → 0.25），
 * 于是「每个目标列一套权重」退化成「奇偶两套权重」。这四对数就是 `cubicKernel` 在
 * 0.25 / 0.75 两个相位上的取值（负数来自三次核的负瓣，正是它比线性插值锐利的原因），
 * 每组之和恰好 4096 —— 与 `buildAxisTable` 归一化后的结果一致，输出 DC 增益精确为 1。
 *
 * 写成 8 个模块级常量而不是数组：内层循环里 `PHASE[0]` 这种索引会多一次属性访问 +
 * 边界检查，常量则直接被编译进机器指令。
 */
const EVEN_W0 = -96
const EVEN_W1 = 928
const EVEN_W2 = 3552
const EVEN_W3 = -288
const ODD_W0 = -288
const ODD_W1 = 3552
const ODD_W2 = 928
const ODD_W3 = -96

/**
 * 2 倍放大的专用快速路径（多相 + 单趟）。
 *
 * 为什么值得单独写一条：2 倍是**唯一**的真实路径（`enhanceImage` 只给 1 或 2），
 * 而通用表路径每个输出像素要从两张 `Int32Array` 里取 4 个下标 + 4 个权重。
 * 这里把「奇偶两个相位」摊开之后：
 *  - 每一对输出列（2m, 2m+1）共用 5 个源像素 —— 载入 5 次算 8 个数，通用写法是载入 8 次；
 *  - 每一对输出行（2m, 2m+1）共用 5 行横向结果 —— 同样是 5 次载入算 2 行；
 *  - 权重全是常量，内层没有任何表访问。
 *
 * 结构上只有 **5 行**横向结果的环形缓冲（`5 × dstWidth × 4 × 4B ≈ 192KB`，常驻 L2），
 * 一次滑一行，没有条带分块、没有整幅中间图。
 *
 * 为什么槽里存 Float32 而不是 Int16 定点：同进程交替实测 Float32 快 18% —— 内层的
 * `>> 12` 与 Int16 存储各是一次「浮点 → 整数」转换，两趟下来比多占一倍内存更贵。
 * 权重仍然是定点整数（乘完再统一乘 1/4096），所以没有任何浮点累积误差。
 *
 * 边界处理与通用路径一致：taps 越界一律**夹紧到边缘像素**，
 * 否则边界会读出 `undefined` → NaN → 黑边（断言 A-3 盯着这一点）。
 */
function bicubicScale2x(src: RgbaImage): RgbaImage {
  const { width, height, data } = src
  const dstWidth = width * 2
  const dstHeight = height * 2
  const rowStride = dstWidth * 4
  const srcRowStride = width * 4
  const result = new Uint8ClampedArray(rowStride * dstHeight)

  // 5 行横向结果环形槽：处理第 m 对输出行要用源行 m-2..m+2，滑一格刚好复用上 4 行
  const ring = new Float32Array(5 * rowStride)
  let computed = -1
  const lastX = width - 1
  const lastY = height - 1

  const horizontal = (sy: number): void => {
    const base = sy * srcRowStride
    const outBase = (sy % 5) * rowStride
    for (let m = 0; m < width; m += 1) {
      // 5 个源像素覆盖两个相位的全部 taps；两端夹紧（把判断留在循环里会把热路径拖慢一倍）
      const i2 = base + (m > 1 ? m - 2 : 0) * 4
      const i1 = base + (m > 0 ? m - 1 : 0) * 4
      const i0 = base + m * 4
      const i3 = base + (m < lastX ? m + 1 : lastX) * 4
      const i4 = base + (m < lastX - 1 ? m + 2 : lastX) * 4
      const o = outBase + m * 8

      // ── 偶数目标列 2m：taps [m-2, m-1, m, m+1] ──
      ring[o] = (EVEN_W0 * data[i2]! + EVEN_W1 * data[i1]! + EVEN_W2 * data[i0]! + EVEN_W3 * data[i3]!) * INV_WEIGHT_ONE
      ring[o + 1] = (EVEN_W0 * data[i2 + 1]! + EVEN_W1 * data[i1 + 1]! + EVEN_W2 * data[i0 + 1]! + EVEN_W3 * data[i3 + 1]!) * INV_WEIGHT_ONE
      ring[o + 2] = (EVEN_W0 * data[i2 + 2]! + EVEN_W1 * data[i1 + 2]! + EVEN_W2 * data[i0 + 2]! + EVEN_W3 * data[i3 + 2]!) * INV_WEIGHT_ONE
      ring[o + 3] = (EVEN_W0 * data[i2 + 3]! + EVEN_W1 * data[i1 + 3]! + EVEN_W2 * data[i0 + 3]! + EVEN_W3 * data[i3 + 3]!) * INV_WEIGHT_ONE

      // ── 奇数目标列 2m+1：taps [m-1, m, m+1, m+2] ──
      ring[o + 4] = (ODD_W0 * data[i1]! + ODD_W1 * data[i0]! + ODD_W2 * data[i3]! + ODD_W3 * data[i4]!) * INV_WEIGHT_ONE
      ring[o + 5] = (ODD_W0 * data[i1 + 1]! + ODD_W1 * data[i0 + 1]! + ODD_W2 * data[i3 + 1]! + ODD_W3 * data[i4 + 1]!) * INV_WEIGHT_ONE
      ring[o + 6] = (ODD_W0 * data[i1 + 2]! + ODD_W1 * data[i0 + 2]! + ODD_W2 * data[i3 + 2]! + ODD_W3 * data[i4 + 2]!) * INV_WEIGHT_ONE
      ring[o + 7] = (ODD_W0 * data[i1 + 3]! + ODD_W1 * data[i0 + 3]! + ODD_W2 * data[i3 + 3]! + ODD_W3 * data[i4 + 3]!) * INV_WEIGHT_ONE
    }
  }

  for (let m = 0; m < height; m += 1) {
    const rm2 = m > 1 ? m - 2 : 0
    const rm1 = m > 0 ? m - 1 : 0
    const rp1 = m < lastY ? m + 1 : lastY
    const rp2 = m < lastY - 1 ? m + 2 : lastY
    // 消费者自顶向下扫，所以这里只会把 computed 往前推；窗口跨 5 行、槽位也是 5 个，
    // 正好「滑出去的那行」就是「要被覆盖的那行」
    while (computed < rp2) {
      computed += 1
      horizontal(computed)
    }
    const s2 = (rm2 % 5) * rowStride
    const s1 = (rm1 % 5) * rowStride
    const s0 = (m % 5) * rowStride
    const t1 = (rp1 % 5) * rowStride
    const t2 = (rp2 % 5) * rowStride
    const outEven = m * 2 * rowStride
    const outOdd = outEven + rowStride

    for (let offset = 0; offset < rowStride; offset += 4) {
      // ── 偶数目标行 2m：taps [m-2, m-1, m, m+1] ──
      result[outEven + offset] = (EVEN_W0 * ring[s2 + offset]! + EVEN_W1 * ring[s1 + offset]! + EVEN_W2 * ring[s0 + offset]! + EVEN_W3 * ring[t1 + offset]!) * INV_WEIGHT_ONE
      result[outEven + offset + 1] = (EVEN_W0 * ring[s2 + offset + 1]! + EVEN_W1 * ring[s1 + offset + 1]! + EVEN_W2 * ring[s0 + offset + 1]! + EVEN_W3 * ring[t1 + offset + 1]!) * INV_WEIGHT_ONE
      result[outEven + offset + 2] = (EVEN_W0 * ring[s2 + offset + 2]! + EVEN_W1 * ring[s1 + offset + 2]! + EVEN_W2 * ring[s0 + offset + 2]! + EVEN_W3 * ring[t1 + offset + 2]!) * INV_WEIGHT_ONE
      result[outEven + offset + 3] = (EVEN_W0 * ring[s2 + offset + 3]! + EVEN_W1 * ring[s1 + offset + 3]! + EVEN_W2 * ring[s0 + offset + 3]! + EVEN_W3 * ring[t1 + offset + 3]!) * INV_WEIGHT_ONE

      // ── 奇数目标行 2m+1：taps [m-1, m, m+1, m+2] ──
      result[outOdd + offset] = (ODD_W0 * ring[s1 + offset]! + ODD_W1 * ring[s0 + offset]! + ODD_W2 * ring[t1 + offset]! + ODD_W3 * ring[t2 + offset]!) * INV_WEIGHT_ONE
      result[outOdd + offset + 1] = (ODD_W0 * ring[s1 + offset + 1]! + ODD_W1 * ring[s0 + offset + 1]! + ODD_W2 * ring[t1 + offset + 1]! + ODD_W3 * ring[t2 + offset + 1]!) * INV_WEIGHT_ONE
      result[outOdd + offset + 2] = (ODD_W0 * ring[s1 + offset + 2]! + ODD_W1 * ring[s0 + offset + 2]! + ODD_W2 * ring[t1 + offset + 2]! + ODD_W3 * ring[t2 + offset + 2]!) * INV_WEIGHT_ONE
      result[outOdd + offset + 3] = (ODD_W0 * ring[s1 + offset + 3]! + ODD_W1 * ring[s0 + offset + 3]! + ODD_W2 * ring[t1 + offset + 3]! + ODD_W3 * ring[t2 + offset + 3]!) * INV_WEIGHT_ONE
    }
  }

  return { width: dstWidth, height: dstHeight, data: result }
}

export function bicubicScale(src: RgbaImage, scale: number): RgbaImage {
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1
  const dstWidth = Math.max(1, Math.round(src.width * factor))
  const dstHeight = Math.max(1, Math.round(src.height * factor))

  // 同尺寸 / 空图：不插值，直接给副本（空图直接返回也避免了下面除以 0）
  if (factor === 1 || src.width === 0 || src.height === 0) {
    return copyImage(src)
  }

  // 2 倍走多相快速路径（唯一的真实路径，见 bicubicScale2x 的注释）。
  // 其它倍率（含 1.5 这种非整数）回落通用表路径：这是导出函数，不能对非 2 的倍率给出错误结果。
  if (factor === 2) return bicubicScale2x(src)

  const { width, height, data } = src
  const xTable = buildAxisTable(width, dstWidth)
  const yTable = buildAxisTable(height, dstHeight)
  const xWeight = xTable.weight
  const xIndex = xTable.index
  const yWeight = yTable.weight
  const yIndex = yTable.index
  const rowStride = dstWidth * 4
  const srcRowStride = width * 4

  const result = new Uint8ClampedArray(rowStride * dstHeight)

  for (let dyStart = 0; dyStart < dstHeight; dyStart += VERTICAL_STRIP_ROWS) {
    const dyEnd = Math.min(dstHeight, dyStart + VERTICAL_STRIP_ROWS)

    // 这一条带的目标行需要哪些源行：yTable 的 4 个 tap 单调不减，
    // 所以取第一条的 tap[0] 与最后一条的 tap[3] 就是闭区间 [srcStart, srcEnd]。
    const srcStart = yIndex[dyStart * 4]!
    const srcEnd = yIndex[(dyEnd - 1) * 4 + 3]!
    const srcRows = srcEnd - srcStart + 1

    // ── 横向：只算这一条带需要的源行 ──
    const strip = new Int16Array(srcRows * rowStride)
    for (let sy = srcStart; sy <= srcEnd; sy += 1) {
      const srcBase = sy * srcRowStride
      const outBase = (sy - srcStart) * rowStride
      for (let dx = 0; dx < dstWidth; dx += 1) {
        const t = dx * 4
        const w0 = xWeight[t]!
        const w1 = xWeight[t + 1]!
        const w2 = xWeight[t + 2]!
        const w3 = xWeight[t + 3]!
        // 4 个源偏移先算成绝对下标，循环体里只做加法和解引用
        const i0 = srcBase + xIndex[t]! * 4
        const i1 = srcBase + xIndex[t + 1]! * 4
        const i2 = srcBase + xIndex[t + 2]! * 4
        const i3 = srcBase + xIndex[t + 3]! * 4
        const out = outBase + t
        strip[out] =
          (w0 * data[i0]! + w1 * data[i1]! + w2 * data[i2]! + w3 * data[i3]! + WEIGHT_ROUND) >>
          WEIGHT_SHIFT
        strip[out + 1] =
          (w0 * data[i0 + 1]! +
            w1 * data[i1 + 1]! +
            w2 * data[i2 + 1]! +
            w3 * data[i3 + 1]! +
            WEIGHT_ROUND) >>
          WEIGHT_SHIFT
        strip[out + 2] =
          (w0 * data[i0 + 2]! +
            w1 * data[i1 + 2]! +
            w2 * data[i2 + 2]! +
            w3 * data[i3 + 2]! +
            WEIGHT_ROUND) >>
          WEIGHT_SHIFT
        strip[out + 3] =
          (w0 * data[i0 + 3]! +
            w1 * data[i1 + 3]! +
            w2 * data[i2 + 3]! +
            w3 * data[i3 + 3]! +
            WEIGHT_ROUND) >>
          WEIGHT_SHIFT
      }
    }

    // ── 纵向：合成本条带的目标行 ──
    for (let dy = dyStart; dy < dyEnd; dy += 1) {
      const t = dy * 4
      const w0 = yWeight[t]!
      const w1 = yWeight[t + 1]!
      const w2 = yWeight[t + 2]!
      const w3 = yWeight[t + 3]!
      const r0 = (yIndex[t]! - srcStart) * rowStride
      const r1 = (yIndex[t + 1]! - srcStart) * rowStride
      const r2 = (yIndex[t + 2]! - srcStart) * rowStride
      const r3 = (yIndex[t + 3]! - srcStart) * rowStride
      const outRow = dy * rowStride
      for (let offset = 0; offset < rowStride; offset += 4) {
        const o = outRow + offset
        // 写 Uint8ClampedArray 时它自己做四舍五入 + 夹紧，这里是全图唯一的量化点
        result[o] =
          (w0 * strip[r0 + offset]! +
            w1 * strip[r1 + offset]! +
            w2 * strip[r2 + offset]! +
            w3 * strip[r3 + offset]! +
            WEIGHT_ROUND) >>
          WEIGHT_SHIFT
        result[o + 1] =
          (w0 * strip[r0 + offset + 1]! +
            w1 * strip[r1 + offset + 1]! +
            w2 * strip[r2 + offset + 1]! +
            w3 * strip[r3 + offset + 1]! +
            WEIGHT_ROUND) >>
          WEIGHT_SHIFT
        result[o + 2] =
          (w0 * strip[r0 + offset + 2]! +
            w1 * strip[r1 + offset + 2]! +
            w2 * strip[r2 + offset + 2]! +
            w3 * strip[r3 + offset + 2]! +
            WEIGHT_ROUND) >>
          WEIGHT_SHIFT
        result[o + 3] =
          (w0 * strip[r0 + offset + 3]! +
            w1 * strip[r1 + offset + 3]! +
            w2 * strip[r2 + offset + 3]! +
            w3 * strip[r3 + offset + 3]! +
            WEIGHT_ROUND) >>
          WEIGHT_SHIFT
      }
    }
  }

  return { width: dstWidth, height: dstHeight, data: result }
}

/** 3×3 均值模糊的流式读取器（可分离：横一趟算好一整行的三邻和，纵一趟合成九邻和）。 */
interface Blur3Rows {
  /**
   * 取第 `y` 行需要的三行「横向三邻和」视图：`[上一行, 本行, 下一行]`。
   *
   * 九邻和 = `up[i] + mid[i] + down[i]`（值域 0..2295），乘 `INV9` 才是均值。
   * 直接把三行交给消费侧，而不是在这里先合成一整行：合成意味着每个元素多一次
   * 写 + 一次读（8.6M 像素 × 3 通道 = 5200 万次多余访存），实测占 USM 的三成。
   *
   * 返回的视图是内部环形缓冲，下一次调用会被覆盖 —— 调用方必须「用完即弃」。
   * `y` 必须**自顶向下递增**（降噪 / USM 都是单趟扫描）：环形缓冲只留 3 行，
   * 往回跳就会读到已被覆盖的行。
   */
  triple(y: number): readonly [Int16Array, Int16Array, Int16Array]
}

/**
 * 构造 3×3 均值模糊的流式读取器。
 *
 * 为什么流式：旧写法把「横向结果」和「纵向结果」各存一整幅 `Float32Array`
 * （8.6M 像素时是 104MB × 2），实测 USM 一步就要 259ms，其中绝大部分不是算，是
 * 分配 + 首次触页 + GC。改成 3 行环形后只占 `3 × width × 3 × 2B ≈ 21KB`（宽 1200 时），
 * 整块常驻 L1/L2，同一份代码在降噪与 USM 两处复用，也就保证了「参考图口径只有一处」。
 *
 * 为什么用「和」而不是「已除以 9 的均值」：整数和是精确的，除以 9 放到消费侧做一次乘法，
 * 中间不引入第二次取整误差（旧实现的横向 /3 是浮点，纵向再 /3，两次浮点除法比这更慢也更糊）。
 *
 * 不算 alpha：调用它的两个地方（降噪 / USM）都把 alpha 原样复制，
 * 在 8.6M 像素上省下整整一个通道的卷积。
 */
function createBlurRows(src: RgbaImage): Blur3Rows {
  const { width, height, data } = src
  const stride = width * 3
  // 3 行环形：每行存「左右邻域 + 自己」的和（0..765）
  const ring = new Int16Array(3 * stride)
  // 预建 3 个视图，避免每行都 subarray 一次（USM 在 8.6M 像素上要跑 3600 行）
  const views = [
    ring.subarray(0, stride),
    ring.subarray(stride, stride * 2),
    ring.subarray(stride * 2, stride * 3),
  ] as const
  const lastX = width - 1
  let computed = -1

  const horizontal = (y: number): void => {
    const out = views[y % 3]!
    const rowBase = y * width * 4
    for (let x = 0; x < width; x += 1) {
      // 边上的邻居必须夹紧（否则会读到相邻行的像素，或是 undefined → NaN → 黑边）
      const left = x > 0 ? x - 1 : 0
      const right = x < lastX ? x + 1 : lastX
      const midOffset = rowBase + x * 4
      const leftOffset = rowBase + left * 4
      const rightOffset = rowBase + right * 4
      const o = x * 3
      out[o] = data[leftOffset]! + data[midOffset]! + data[rightOffset]!
      out[o + 1] = data[leftOffset + 1]! + data[midOffset + 1]! + data[rightOffset + 1]!
      out[o + 2] = data[leftOffset + 2]! + data[midOffset + 2]! + data[rightOffset + 2]!
    }
  }

  return {
    triple(y: number): readonly [Int16Array, Int16Array, Int16Array] {
      const up = y > 0 ? y - 1 : 0
      const down = y < height - 1 ? y + 1 : height - 1
      // 先把需要的最大行算出来：消费者是自顶向下扫的，所以这只会往前推
      while (computed < down) {
        computed += 1
        horizontal(computed)
      }
      return [views[up % 3]!, views[y % 3]!, views[down % 3]!]
    },
  }
}

/** 感知亮度行的流式读取器（3 行环形，1 字节/像素）。 */
interface LumaRows {
  /** 取第 `y` 行的亮度（`Uint8Array`，长度 = 图宽）。缓冲复用，且要求 `y` 自顶向下递增。 */
  row(y: number): Uint8Array
}

/**
 * 构造亮度行的流式读取器。
 *
 * 为什么是 8 位定点 `(77r + 150g + 29b) >> 8` 而不是浮点 `0.299r + 0.587g + 0.114b`：
 * 亮度只用来判断「这一小块平不平」，阈值是 18 / 48，8 位定点带来的误差 < 1，
 * 对判定结果的影响可以忽略；而内存带宽降到浮点的 1/4，8 邻域读取是降噪里最热的循环。
 *
 * 为什么不用整幅亮度平面：2.16M 像素就是 2.16MB（8 位）/ 8.6MB（浮点），
 * 逐行扫描时这些数据只被复用 3 次就再也不碰，完全没必要整幅驻留。
 */
function createLumaRows(src: RgbaImage): LumaRows {
  const { width, height, data } = src
  const ring = new Uint8Array(3 * width)
  const views = [ring.subarray(0, width), ring.subarray(width, width * 2), ring.subarray(width * 2, width * 3)]
  const filled = [-1, -1, -1]

  const compute = (y: number): void => {
    const slot = y % 3
    const base = y * width * 4
    const out = views[slot]!
    for (let x = 0; x < width; x += 1) {
      const offset = base + x * 4
      out[x] = (77 * data[offset]! + 150 * data[offset + 1]! + 29 * data[offset + 2]!) >> 8
    }
    filled[slot] = y
  }

  return {
    row(y: number): Uint8Array {
      const slot = y % 3
      if (filled[slot] !== y) compute(y)
      return views[slot]!
    },
  }
}

/**
 * 图像降噪。
 *
 * 做法：3×3 均值做低频参考，再按「邻域是否平坦」决定要不要把当前像素拉向低频。
 *
 * 关键设计是**用邻域（不含自己）的亮度极差判断边缘**，而不是用「自己和均值差多少」：
 *  - 后者会把孤立噪点自己当成边缘（它当然和均值差很多）→ 噪点永远压不掉；
 *  - 前者对孤立噪点给出「邻居都一样 = 平坦」 → 大胆压平；对真边缘给出「邻居分两拨 = 有边界」
 *    → 保护。这条判断是「降噪但不糊边」的全部秘密。
 *
 * `strength === 0` 返回原尺寸副本，是恒等变换 —— 上层（宿主）用「字节完全相等」来判断
 * 「这一页其实不需要处理」，所以这里的恒等不能有任何数值漂移。
 */
export function denoiseImage(img: RgbaImage, strength: 0 | 1 | 2): RgbaImage {
  const level = strength === 1 ? 1 : strength === 2 ? 2 : 0
  if (level === 0 || img.width === 0 || img.height === 0) return copyImage(img)

  const { width, height, data } = img
  const blur = createBlurRows(img)
  const luma = createLumaRows(img)
  const out = new Uint8ClampedArray(data.length)

  // 强度决定「最多能压多少」；两个阈值决定「敢不敢压」
  const maxBlend = level === 2 ? 0.9 : 0.55
  /** 邻域亮度极差小于它 → 视为平坦，按 maxBlend 压平 */
  const flatSpread = 18
  /** 极差大于它 → 视为真边缘，一点不动；中间地带只给三成力度，避免边缘发毛 */
  const edgeSpread = 48
  /** 中间地带的力度。写成常量而不是内联 0.3，是为了让「平坦/过渡/边缘」三档一眼可比 */
  const softBlend = maxBlend * 0.3
  // 混合同样代数展开：`src + (blur - src)*b` = `src*(1-b) + blur*b`，
  // 把 b/9 也一并预先乘好，内层就只剩「两乘一加」，比原写法少一次减法与一次乘法
  const keepFlat = 1 - maxBlend
  const gainFlat = maxBlend * INV9
  const keepSoft = 1 - softBlend
  const gainSoft = softBlend * INV9

  const rowStride = width * 4
  for (let y = 0; y < height; y += 1) {
    const upY = y > 0 ? y - 1 : 0
    const downY = y < height - 1 ? y + 1 : height - 1
    const [blurUp, blurMid, blurDown] = blur.triple(y)
    const upLuma = luma.row(upY)
    const midLuma = luma.row(y)
    const downLuma = luma.row(downY)
    const rowBase = y * rowStride

    for (let x = 0; x < width; x += 1) {
      const left = x > 0 ? x - 1 : 0
      const right = x < width - 1 ? x + 1 : width - 1

      // 8 邻域的亮度极差（不含中心像素 —— 理由见函数注释）。
      // 展开成局部变量 + 手动比较，而不是 8 元 `Math.min(a,b,...,h)`：
      // 后者在 V8 里会走变参内置函数的慢路径，2M 像素上差距是几十毫秒。
      let minLuma = upLuma[left]!
      let maxLuma = minLuma
      const u1 = upLuma[x]!
      if (u1 < minLuma) minLuma = u1
      else if (u1 > maxLuma) maxLuma = u1
      const u2 = upLuma[right]!
      if (u2 < minLuma) minLuma = u2
      else if (u2 > maxLuma) maxLuma = u2
      const m0 = midLuma[left]!
      if (m0 < minLuma) minLuma = m0
      else if (m0 > maxLuma) maxLuma = m0
      const m1 = midLuma[right]!
      if (m1 < minLuma) minLuma = m1
      else if (m1 > maxLuma) maxLuma = m1
      const d0 = downLuma[left]!
      if (d0 < minLuma) minLuma = d0
      else if (d0 > maxLuma) maxLuma = d0
      const d1 = downLuma[x]!
      if (d1 < minLuma) minLuma = d1
      else if (d1 > maxLuma) maxLuma = d1
      const d2 = downLuma[right]!
      if (d2 < minLuma) minLuma = d2
      else if (d2 > maxLuma) maxLuma = d2

      const spread = maxLuma - minLuma
      const isFlat = spread <= flatSpread
      const blend = isFlat ? maxBlend : spread >= edgeSpread ? 0 : softBlend

      const offset = rowBase + x * 4
      // 只混 RGB，alpha 原样带过：透明边缘（PNG 贴图）被降噪改 alpha 会出现锯齿状硬边
      if (blend === 0) {
        out[offset] = data[offset]!
        out[offset + 1] = data[offset + 1]!
        out[offset + 2] = data[offset + 2]!
      } else {
        const blurOffset = x * 3
        const keep = isFlat ? keepFlat : keepSoft
        const gain = isFlat ? gainFlat : gainSoft
        // 九邻和在这里才乘 gain：整数和精确，除以 9 只做一次
        out[offset] = data[offset]! * keep + (blurUp[blurOffset]! + blurMid[blurOffset]! + blurDown[blurOffset]!) * gain
        out[offset + 1] =
          data[offset + 1]! * keep +
          (blurUp[blurOffset + 1]! + blurMid[blurOffset + 1]! + blurDown[blurOffset + 1]!) * gain
        out[offset + 2] =
          data[offset + 2]! * keep +
          (blurUp[blurOffset + 2]! + blurMid[blurOffset + 2]! + blurDown[blurOffset + 2]!) * gain
      }
      out[offset + 3] = data[offset + 3]!
    }
  }

  return { width, height, data: out }
}

/**
 * USM 锐化（unsharp mask）：`out = src + amount * (src - blur)`。
 *
 * 通道独立处理、alpha 不动。`amount <= 0` 直接返回副本 —— 同样是为了「恒等 = 逐字节相等」
 * 这个可断言的契约，而不是返回原引用。
 *
 * 模糊复用 `createBlurRows`（与降噪同一份实现）：两处若各写一份，「参考图」的口径迟早会跑偏，
 * 而 USM 与降噪的参数是相互配合调的，口径一偏就等于两个参数一起失准。
 *
 * 注意：对 0/255 硬台阶，输出会被 clamped 掉一部分（255 加不上去），
 * 所以「锐化让对比变大」只有在中间调上才观察得到。这是算法固有性质，不是缺陷。
 */
export function unsharpMask(img: RgbaImage, amount: number): RgbaImage {
  const strength = Number.isFinite(amount) && amount > 0 ? amount : 0
  if (strength === 0 || img.width === 0 || img.height === 0) return copyImage(img)

  const { width, height, data } = img
  const blur = createBlurRows(img)
  const out = new Uint8ClampedArray(data.length)
  const rowStride = width * 4
  // `src + a*(src - blur)` 代数展开成 `src*(1+a) - (a/9)*sum`：
  // 每通道少一次减法、少一次乘法，8.6M 像素上就是 5000 万次运算。
  const srcGain = 1 + strength
  const blurGain = strength * INV9

  for (let y = 0; y < height; y += 1) {
    const [blurUp, blurMid, blurDown] = blur.triple(y)
    const rowBase = y * rowStride
    for (let x = 0; x < width; x += 1) {
      const offset = rowBase + x * 4
      const blurOffset = x * 3
      out[offset] = data[offset]! * srcGain - (blurUp[blurOffset]! + blurMid[blurOffset]! + blurDown[blurOffset]!) * blurGain
      out[offset + 1] =
        data[offset + 1]! * srcGain -
        (blurUp[blurOffset + 1]! + blurMid[blurOffset + 1]! + blurDown[blurOffset + 1]!) * blurGain
      out[offset + 2] =
        data[offset + 2]! * srcGain -
        (blurUp[blurOffset + 2]! + blurMid[blurOffset + 2]! + blurDown[blurOffset + 2]!) * blurGain
      out[offset + 3] = data[offset + 3]!
    }
  }
  return { width, height, data: out }
}

/**
 * 完整增强流程：降噪 → 放大 → 锐化。
 *
 * `scale === 1 && denoise === 0` 是**严格恒等**（连锐化都不做）：
 *  - 用户把倍率设成 1x、降噪设成 0 时，他要的就是原图。此时任何像素改动都违背意图；
 *  - 渲染层要靠「输出字节 == 输入字节」判断这一页其实不需要替换，做一个多余的锐化
 *    会让它白白换成一张更大的 JPEG（体积涨、观感反而更脏）。
 *
 * `backend` 在这里**故意不参与计算**：算法版就是算法版。AI 后端能否启用取决于宿主
 * 是否拿到模型文件、是否装得下推理运行时 —— 那是宿主（apiBridge）的判断，不归纯函数管。
 */
export function enhanceImage(src: RgbaImage, opts: EnhanceOptions): RgbaImage {
  const scale = opts.scale === 2 ? 2 : 1
  const denoise = opts.denoise === 2 ? 2 : opts.denoise === 1 ? 1 : 0

  // 恒等路径提前返回：否则会先复制一份（denoise=0 的副本）再被 bicubicScale 复制第二份，
  // 在 8.6M 像素上是白白多搬 34MB 内存
  if (scale === 1 && denoise === 0) return copyImage(src)

  // denoise=0 时直接把 src 当输入：下游函数都只读入参、返回新缓冲，
  // 不会让调用方拿到的原图被改（A-6 的「不改输入」断言盯着这一点）
  const base = denoise === 0 ? src : denoiseImage(src, denoise)

  // 1x 时**不要**再过 bicubicScale：它同尺寸下是 copyImage，而 unsharpMask 本来就要写一整块
  // 新缓冲、也从不改入参，多这一次 34MB 复制纯粹是白花（实测 12ms）。
  if (scale === 1) return unsharpMask(base, 0.45)

  // 放大后的图高频被插值抹平，锐化要更狠一点；1x 只是降噪过，轻一些就够
  return unsharpMask(bicubicScale(base, 2), 0.7)
}
