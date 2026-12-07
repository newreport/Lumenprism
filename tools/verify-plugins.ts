/**
 * v6 插件系统验收（`npm run verify:plugins`）。
 *
 * 覆盖七组，全部在**纯 Node** 里跑（esbuild bundle → node 执行，`--external:electron`）：
 *
 *   A 组 · core 增强算法（packages/core/src/image/enhance.ts 的纯函数）
 *   B 组 · manifest 六条校验（每条一个正例 + 一个反例）
 *   C 组 · D1 沙箱（vm 里没有 require/process/fetch，超时可中断，dispose 后失效）
 *   D 组 · registry 容错（坏插件不影响好插件）
 *   E 组 · 路径穿越（resolveInside / resolvePluginAsset）
 *   F 组 · 内置 waifu2x 插件真跑（用假 api 注入沙箱）
 *   G 组 · 契约一致性（权限集合 / IPC 通道 / CSP / 渲染层不 import 插件入口）
 *   H 组 · manager 装配链路（真 manager + 真沙箱，apiBridge 用假实现注入）
 *
 * 约定与其它 verify 脚本一致：失败即 `process.exit(1)`；每条断言独立、可定位。
 * 若某条断言暴露出实现有 bug，**修实现**而不是改断言；只有断言本身算错时才改断言（并在注释里写明）。
 *
 * 运行：npm run verify:plugins
 */

import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'

import {
  ENHANCE_DENOISE_MAX,
  ENHANCE_SCALE_OPTIONS,
  bicubicScale,
  denoiseImage,
  enhanceImage,
  unsharpMask,
  type RgbaImage,
} from '../packages/core/src/image/enhance'
import {
  PLUGIN_API_VERSION,
  PLUGIN_PERMISSIONS,
  validateManifest,
} from '../apps/desktop/src/main/plugins/manifest'
import { loadD1Module, type PluginModuleInstance } from '../apps/desktop/src/main/plugins/sandbox'
import { scanPlugins, type PluginRecord } from '../apps/desktop/src/main/plugins/registry'
import { PluginManager } from '../apps/desktop/src/main/plugins/manager'
import { MAX_ENHANCE_PIXELS, planEnhanceScale } from '../apps/desktop/src/main/plugins/enhanceLimit'
import {
  pluginConfigPath,
  pluginCacheDir,
  pluginStatePath,
  resolveInside,
  resolvePluginAsset,
} from '../apps/desktop/src/main/plugins/paths'
import { IPC } from '../apps/desktop/src/shared/ipc'

let failures = 0
let passes = 0
let skips = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function skip(name: string, reason: string): void {
  skips += 1
  console.log(`SKIP ${name} :: ${reason}`)
}

/** 统一取可读 message（跨 realm 的错误没有 `instanceof Error`）。 */
function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.length > 0) return message
  }
  return String(error)
}

/** 执行并捕获异常的 code / message。返回 null 表示"居然没抛"。 */
function catchError(fn: () => unknown): { code: string; message: string } | null {
  try {
    fn()
    return null
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
    return { code: typeof code === 'string' ? code : 'unknown', message: messageOf(error) }
  }
}

const ROOT = process.cwd()
const PLUGIN_API_DIR_CANDIDATES = [
  path.join(ROOT, 'apps/desktop/src/shared/pluginApi'),
  path.join(ROOT, 'packages/pluginApi/src'),
]
const pluginApiDir = PLUGIN_API_DIR_CANDIDATES.find((dir) => fs.existsSync(dir))

// ════════════════════════════════════════════════════════════════════════════
// M5-1 / M5-2：设置项 schema 的 default 必填 + 骨架文件齐全
// ════════════════════════════════════════════════════════════════════════════

if (pluginApiDir === undefined) {
  skip(
    'M5-1 PluginSettingSchema.default 是必填字段',
    'SKIP: pluginApi not implemented yet（M5 未开工）',
  )
  skip('M5-2 pluginApi 目录骨架文件齐全（types.ts / ui.ts）', 'SKIP: pluginApi not implemented yet')
} else {
  // ── M5-1 设置项 schema 的 default 必须必填 ────────────────────────────
  //
  // ⚠️ 必须选**声明**它的文件，不能选「提到它」的文件：
  //    types.ts 里只有 `settings?: PluginSettingSchema[]` 这种引用，
  //    按「提到」去挑会挑错文件，然后把「找不到 default」误报成缺陷。
  const candidates = ['ui.ts', 'types.ts'].map((file) => path.join(pluginApiDir, file))
  const declaresSchema = /export\s+(?:interface|type)\s+PluginSettingSchema\b/
  const schemaFile = candidates.find(
    (file) => fs.existsSync(file) && declaresSchema.test(fs.readFileSync(file, 'utf8')),
  )

  if (schemaFile === undefined) {
    skip(
      'M5-1 PluginSettingSchema.default 是必填字段',
      `在 ${pluginApiDir} 下找不到 PluginSettingSchema 声明`,
    )
  } else {
    const source = fs.readFileSync(schemaFile, 'utf8')
    // 只取 PluginSettingSchema 自己的花括号体，避免匹配到别的接口里的 default
    const start = declaresSchema.exec(source)
    const from = start === null ? 0 : (start.index ?? 0)
    let depth = 0
    let body = ''
    let opened = false
    for (let i = from; i < source.length; i += 1) {
      const char = source[i]
      if (char === '{') {
        depth += 1
        opened = true
        body += char
        continue
      }
      if (char === '}') {
        depth -= 1
        body += char
        if (opened && depth === 0) break
        continue
      }
      if (opened) body += char
    }

    // 抓 `default` 的属性声明：`default:` 必填；`default?:` 可选 → 失败
    const declaration = /(?:^|\n)\s*default(\?)?\s*:/.exec(body)
    const optional = declaration !== null && declaration[1] === '?'
    check(
      'M5-1 PluginSettingSchema.default 是必填字段（不能是 default?）',
      declaration !== null && !optional,
      declaration === null
        ? `在 ${path.basename(schemaFile)} 的 PluginSettingSchema 里找不到 default 字段`
        : `${path.basename(schemaFile)} 声明=${declaration[0].trim()}`,
    )
  }

  // ── M5-2 骨架文件齐全 ────────────────────────────────────────────────
  const required = ['types.ts', 'ui.ts']
  const missing = required.filter((file) => !fs.existsSync(path.join(pluginApiDir, file)))
  check(
    'M5-2 pluginApi 目录骨架文件齐全（types.ts / ui.ts）',
    missing.length === 0,
    missing.length === 0 ? pluginApiDir : `缺少=${missing.join(',')}`,
  )
}

// ════════════════════════════════════════════════════════════════════════════
// A 组 · core 增强算法
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── A 组 · core 增强算法 ──')

/** 造图。`paint` 返回 [r, g, b, a]。 */
function makeImage(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number, number],
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = paint(x, y)
      const offset = (y * width + x) * 4
      data[offset] = r
      data[offset + 1] = g
      data[offset + 2] = b
      data[offset + 3] = a
    }
  }
  return { width, height, data }
}

function pixelAt(img: RgbaImage, x: number, y: number): [number, number, number, number] {
  const offset = (y * img.width + x) * 4
  return [img.data[offset] ?? 0, img.data[offset + 1] ?? 0, img.data[offset + 2] ?? 0, img.data[offset + 3] ?? 0]
}

function sameBytes(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

const gradient = makeImage(6, 5, (x, y) => [x * 30, y * 40, (x + y) * 20, 255])

// A-1 scale=1 + denoise=0 = 恒等（尺寸一致、像素逐个相等、且是**副本**不是原引用）
{
  const out = enhanceImage(gradient, { scale: 1, denoise: 0 })
  const identical = sameBytes(out.data, gradient.data)
  const separateBuffer = out.data !== gradient.data
  check(
    'A-1 scale=1/denoise=0 输出原尺寸且逐像素相等（恒等变换）',
    out.width === gradient.width && out.height === gradient.height && identical && separateBuffer,
    `in=${gradient.width}x${gradient.height} out=${out.width}x${out.height} 像素相等=${identical} 独立副本=${separateBuffer}`,
  )
}

// A-2 scale=2 = 2 倍尺寸，且宽高比与原图**完全一致**（渲染层靠它保证替换图片后排版不跳）
{
  const src = makeImage(7, 5, (x, y) => [x * 20, y * 20, 128, 255])
  const out = enhanceImage(src, { scale: 2, denoise: 0 })
  // 用交叉相乘比较宽高比，避免浮点除法带来的假阴性
  const ratioKept = out.width * src.height === out.height * src.width
  check(
    'A-2 scale=2 输出严格 2 倍且宽高比不变',
    out.width === src.width * 2 && out.height === src.height * 2 && ratioKept,
    `in=${src.width}x${src.height} out=${out.width}x${out.height} 宽高比保持=${ratioKept}`,
  )
}

// A-3 双三次放大不得产生全黑/全透边缘（把边界取样夹紧，而不是读越界成 undefined → NaN → 0）
//
// 判据为什么是「alpha ≥ 250 且亮度 > 200」而不是「alpha 严格 === 255」：
// 三次核带负瓣（a = -0.5），在**二值 alpha 的硬边**上，四角会因为负瓣从内侧取样而比 255
// 差 1/255（实测 254）。这是插值的数学性质，不是越界读成 undefined 的黑洞（那会得到 0/0）。
// 用 250 做门槛才是在断言"没有黑洞"，用 255 会把舍入伪影误报成缺陷。
{
  const size = 8
  const frame = makeImage(size, size, (x, y) => {
    const isBorder = x === 0 || y === 0 || x === size - 1 || y === size - 1
    return isBorder ? [255, 255, 255, 255] : [0, 0, 0, 0]
  })
  const out = bicubicScale(frame, 2)
  let badEdges = 0
  const inspect = (x: number, y: number): void => {
    const [r, g, b, a] = pixelAt(out, x, y)
    const luma = 0.299 * r + 0.587 * g + 0.114 * b
    if (a < 250 || luma <= 200) badEdges += 1
  }
  for (let x = 0; x < out.width; x += 1) {
    inspect(x, 0)
    inspect(x, out.height - 1)
  }
  for (let y = 0; y < out.height; y += 1) {
    inspect(0, y)
    inspect(out.width - 1, y)
  }
  check(
    'A-3 双三次放大四条边不出现黑洞/透明边（边界取样夹紧）',
    badEdges === 0,
    `out=${out.width}x${out.height} 异常边缘像素=${badEdges}`,
  )
}

// A-4 降噪：纯色 + 孤立噪点，强度 2 应把噪点拉回纯色（偏差缩小 ≥ 50%）
{
  const base = 120
  const noisy = makeImage(16, 16, (x, y) => {
    if (x === 8 && y === 8) return [220, 30, 30, 255]
    return [base, base, base, 255]
  })
  const out = denoiseImage(noisy, 2)
  const before = pixelAt(noisy, 8, 8)
  const after = pixelAt(out, 8, 8)
  const deviation = (pixel: [number, number, number, number]): number =>
    Math.abs(pixel[0] - base) + Math.abs(pixel[1] - base) + Math.abs(pixel[2] - base)
  const beforeDev = deviation(before)
  const afterDev = deviation(after)
  check(
    'A-4 降噪（强度 2）把孤立噪点拉回纯色（偏差缩小 ≥ 50%）',
    beforeDev > 0 && afterDev <= beforeDev * 0.5,
    `偏差 ${beforeDev} → ${afterDev}`,
  )
}

// A-5 锐化：黑白台阶的跨界对比必须变大（用中间调，避免 0/255 被 clamp 掩盖效果）
{
  const step = makeImage(16, 16, (x) => (x < 8 ? [60, 60, 60, 255] : [200, 200, 200, 255]))
  const out = unsharpMask(step, 0.8)
  const left = pixelAt(out, 7, 8)[0]
  const right = pixelAt(out, 8, 8)[0]
  const before = 200 - 60
  const after = right - left
  check(
    'A-5 USM 锐化让台阶边缘对比变大',
    after > before,
    `跨界差 ${before} → ${after}（左=${left} 右=${right}）`,
  )
}

// A-6 纯函数：同输入两次结果逐字节相等，且**不改输入**
{
  const src = makeImage(9, 7, (x, y) => [x * 10, y * 10, (x * y) % 255, 255])
  const snapshot = new Uint8ClampedArray(src.data)
  const first = enhanceImage(src, { scale: 2, denoise: 1 })
  const second = enhanceImage(src, { scale: 2, denoise: 1 })
  const deterministic = sameBytes(first.data, second.data)
  const inputUntouched = sameBytes(src.data, snapshot)
  check(
    'A-6 enhanceImage 是纯函数（两次结果一致、不改输入）',
    deterministic && inputUntouched,
    `结果一致=${deterministic} 输入未变=${inputUntouched}`,
  )
}

// A-7 导出的常量与核心语义一致（设置项范围与主进程校验共用一份真值）
check(
  'A-7 ENHANCE_SCALE_OPTIONS / ENHANCE_DENOISE_MAX 与实现一致',
  ENHANCE_SCALE_OPTIONS.length === 2 &&
    ENHANCE_SCALE_OPTIONS[0] === 1 &&
    ENHANCE_SCALE_OPTIONS[1] === 2 &&
    ENHANCE_DENOISE_MAX === 2,
  `scale=${ENHANCE_SCALE_OPTIONS.join('/')} denoiseMax=${ENHANCE_DENOISE_MAX}`,
)

// ════════════════════════════════════════════════════════════════════════════
// B 组 · manifest 六条校验（每条一个正例 + 一个反例）
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── B 组 · manifest 六条校验 ──')

function baseManifest(): Record<string, unknown> {
  return {
    id: 'waifu2x',
    name: { 'zh-Hans': '图像增强' },
    version: '1.0.0',
    apiVersion: PLUGIN_API_VERSION,
    type: 'comic',
    main: 'index.cjs',
    permissions: ['library.read'],
  }
}

/** 造一份"在基础清单上打补丁"的 manifest（补丁值为 undefined 的键会被删掉）。 */
function manifestWith(patch: Record<string, unknown>): Record<string, unknown> {
  const next = { ...baseManifest() }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next
}

function rejects(manifest: Record<string, unknown>, keyword: string, dir = 'waifu2x'): { ok: boolean; reason: string } {
  const result = validateManifest(manifest, dir)
  if (result.ok) return { ok: false, reason: '意外通过了校验' }
  return { ok: result.reason.includes(keyword), reason: result.reason }
}

// ① id 合法且 === 目录名
check('B-1a 合法清单通过校验', validateManifest(baseManifest(), 'waifu2x').ok, 'id=waifu2x')
{
  const result = rejects(baseManifest(), 'id', 'another-dir')
  check('B-1b 目录名与 id 不一致 → 拒绝且原因含 id', result.ok, result.reason)
}
{
  const result = rejects(manifestWith({ id: 'Waifu2x' }), 'id')
  check('B-1c id 含大写 → 拒绝（大小写不敏感文件系统会造成两个身份）', result.ok, result.reason)
}
{
  const result = rejects(manifestWith({ id: 'x' }), 'id')
  check('B-1d id 过短 → 拒绝', result.ok, result.reason)
}

// ② apiVersion 在宿主支持区间内
{
  const result = rejects(manifestWith({ apiVersion: PLUGIN_API_VERSION + 1 }), 'apiVersion')
  check('B-2a apiVersion 高于宿主 → 拒绝且原因含 apiVersion', result.ok, result.reason)
}
{
  const result = rejects(manifestWith({ apiVersion: 0 }), 'apiVersion')
  check('B-2b apiVersion 低于最低支持版本 → 拒绝', result.ok, result.reason)
}
{
  const result = rejects(manifestWith({ apiVersion: 1.5 }), 'apiVersion')
  check('B-2c apiVersion 非整数 → 拒绝', result.ok, result.reason)
}

// ③ type ∈ {comic, novel}
check(
  'B-3a type=novel 通过校验',
  validateManifest(manifestWith({ type: 'novel' }), 'waifu2x').ok,
  'type=novel',
)
{
  const result = rejects(manifestWith({ type: 'pdf' }), 'type')
  check('B-3b type 越界 → 拒绝且原因含 type', result.ok, result.reason)
}

// ④ main 相对路径、不越界、必须是 .cjs
check('B-4a main=index.cjs 通过校验', validateManifest(baseManifest(), 'waifu2x').ok, 'main=index.cjs')
{
  const result = rejects(manifestWith({ main: '../evil.cjs' }), '越界')
  check('B-4b main 含 .. 穿越 → 拒绝且原因含「越界」', result.ok, result.reason)
}
{
  const result = rejects(manifestWith({ main: '/abs/index.cjs' }), 'main')
  check('B-4c main 是绝对路径 → 拒绝', result.ok, result.reason)
}
{
  const result = rejects(manifestWith({ main: 'index.js' }), 'cjs')
  check('B-4d main=.js → 拒绝（D1 只跑 CommonJS，原因里写明 .cjs）', result.ok, result.reason)
}
{
  const result = rejects(manifestWith({ main: 'index.mjs' }), 'cjs')
  check('B-4e main=.mjs → 拒绝（Electron 33 的 vm 跑不了 ESM）', result.ok, result.reason)
}

// ⑤ permissions 全在白名单内；缺省 = 仅 library.read
{
  const result = rejects(manifestWith({ permissions: ['root'] }), '权限')
  check('B-5a 未知权限 root → 拒绝且原因含「权限」', result.ok, result.reason)
}
{
  const parsed = validateManifest(manifestWith({ permissions: undefined }), 'waifu2x')
  const ok = parsed.ok && JSON.stringify(parsed.manifest.permissions) === JSON.stringify(['library.read'])
  check('B-5b 缺 permissions → 通过且默认为 [library.read]', ok, parsed.ok ? JSON.stringify(parsed.manifest.permissions) : parsed.reason)
}
{
  const result = rejects(manifestWith({ permissions: 'library.read' }), 'permissions')
  check('B-5c permissions 不是数组 → 拒绝', result.ok, result.reason)
}
{
  // 九项白名单必须都能通过（防止白名单写漏一项导致合法插件被拒）
  const all = validateManifest(manifestWith({ permissions: [...PLUGIN_PERMISSIONS] }), 'waifu2x')
  check(
    'B-5d 九项权限全部被接受',
    all.ok && all.manifest.permissions.length === PLUGIN_PERMISSIONS.length,
    all.ok ? `共 ${all.manifest.permissions.length} 项` : all.reason,
  )
}

// ⑥ contributes.*.id 本插件内唯一 + settings[].default 必填
{
  const manifest = manifestWith({
    contributes: {
      readerTools: [{ id: 'dup', title: { 'zh-Hans': '按钮' }, command: 'a.b', placement: 'footer' }],
      panels: [{ id: 'dup', title: { 'zh-Hans': '面板' }, command: 'a.c', placement: 'reader' }],
    },
  })
  const result = rejects(manifest, '唯一')
  check('B-6a contributes 里 id 重复 → 拒绝且原因含「唯一」', result.ok, result.reason)
}
{
  const manifest = manifestWith({
    contributes: {
      settings: [{ key: 'threshold', type: 'number', group: 'g', title: { 'zh-Hans': '阈值' }, min: 0, max: 1 }],
      settingsGroups: [{ id: 'g', title: { 'zh-Hans': '基本' } }],
    },
  })
  const result = rejects(manifest, 'default')
  check('B-6b 设置项缺 default → 拒绝', result.ok, result.reason)
}
{
  const manifest = manifestWith({
    contributes: {
      settings: [
        { key: 'threshold', type: 'number', group: 'g', title: { 'zh-Hans': '阈值' }, min: 0, max: 1, default: 0.9 },
        { key: 'threshold', type: 'boolean', group: 'g', title: { 'zh-Hans': '重复' }, default: false },
      ],
      settingsGroups: [{ id: 'g', title: { 'zh-Hans': '基本' } }],
    },
  })
  const result = rejects(manifest, '唯一')
  check('B-6c 设置项 key 重复 → 拒绝（settings 的 id 就是 key）', result.ok, result.reason)
}
{
  const manifest = manifestWith({
    contributes: {
      settings: [
        { key: 'mode', type: 'select', group: 'g', title: { 'zh-Hans': '模式' }, default: 'a', options: [{ value: 'a', label: { 'zh-Hans': 'A' } }] },
      ],
      settingsGroups: [{ id: 'g', title: { 'zh-Hans': '基本' } }],
    },
  })
  check('B-6d 完整的 contributes（工具条/面板/设置/分组）通过校验', validateManifest(manifest, 'waifu2x').ok, 'contributes 全字段')
}
{
  const result = rejects(manifestWith({ name: {} }), 'name')
  check('B-6e name 没有任何语言文案 → 拒绝（设置页会出现无名条目）', result.ok, result.reason)
}

// ════════════════════════════════════════════════════════════════════════════
// C 组 · D1 沙箱
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── C 组 · D1 沙箱 ──')

/** 从实例里取命令函数（取不到就是测试代码写错了，直接抛）。 */
function commandOf(
  instance: PluginModuleInstance,
  name: string,
): (payload: unknown) => unknown | Promise<unknown> {
  const fn = instance.commands?.[name]
  if (fn === undefined) throw new Error(`插件里没有命令 ${name}`)
  return fn
}

{
  const code = `module.exports = (api) => ({
    commands: {
      probe: () => ({
        requireType: typeof require,
        processType: typeof process,
        fetchType: typeof fetch,
        bufferType: typeof Buffer,
        moduleType: typeof module
      })
    }
  })`
  const loaded = loadD1Module({ code, filename: 'probe/index.cjs', api: {} })
  const instance = loaded.factory({})
  const result = commandOf(instance, 'probe')(null) as Record<string, string>
  check(
    'C-1 沙箱内没有 require / process / fetch / Buffer',
    result['requireType'] === 'undefined' &&
      result['processType'] === 'undefined' &&
      result['fetchType'] === 'undefined' &&
      result['bufferType'] === 'undefined',
    JSON.stringify(result),
  )
  loaded.dispose()
}

{
  // 经典逃逸手法：从对象字面量拿到构造函数再拿 Function，用它去够 process
  const code = `module.exports = () => ({
    commands: { escape: () => ({}).constructor.constructor('return process')() }
  })`
  const loaded = loadD1Module({ code, filename: 'escape/index.cjs', api: {} })
  const instance = loaded.factory({})
  const caught = catchError(() => commandOf(instance, 'escape')(null))
  check(
    'C-2 ({ }).constructor.constructor("return process")() 必须抛错',
    caught !== null,
    caught === null ? '居然逃出沙箱' : `${caught.code}: ${caught.message}`,
  )
  loaded.dispose()
}

{
  const code = `module.exports = (api) => ({ commands: { echo: (x) => x, sum: (x) => x.a + x.b } })`
  const loaded = loadD1Module({ code, filename: 'normal/index.cjs', api: {} })
  const instance = loaded.factory({})
  const echoed = commandOf(instance, 'echo')('x')
  const summed = commandOf(instance, 'sum')({ a: 2, b: 3 })
  check('C-3 正常 CJS 工厂可加载：factory(api) → 实例 → commands 可调用', echoed === 'x' && summed === 5, `echo=${String(echoed)} sum=${String(summed)}`)
  loaded.dispose()
}

{
  // 顶层死循环：runInContext 的 timeout 必须能把它掐掉，且宿主脚本本身不被拖死
  const started = Date.now()
  const caught = catchError(() =>
    loadD1Module({ code: 'while (true) {}', filename: 'loop/index.cjs', api: {}, timeoutMs: 300 }),
  )
  const elapsed = Date.now() - started
  check(
    'C-4 死循环插件 → 超时中断（≤ 2×timeout）且宿主未卡死',
    caught !== null && caught.code === 'timeout' && elapsed <= 600,
    caught === null ? `没有超时，耗时 ${elapsed}ms` : `code=${caught.code} 耗时=${elapsed}ms`,
  )
}

{
  const code = `module.exports = () => { throw new Error('插件炸了') }`
  const loaded = loadD1Module({ code, filename: 'throw/index.cjs', api: {} })
  const caught = catchError(() => loaded.factory({}))
  check(
    'C-5 插件抛异常 → 错误被捕获且 code 可识别（threw）',
    caught !== null && caught.code === 'threw' && caught.message.includes('插件炸了'),
    caught === null ? '没有抛错' : `${caught.code}: ${caught.message}`,
  )
  loaded.dispose()
}

{
  const code = `module.exports = () => ({ commands: { ping: () => 'pong' } })`
  const loaded = loadD1Module({ code, filename: 'dispose/index.cjs', api: {} })
  const instance = loaded.factory({})
  const before = commandOf(instance, 'ping')(null)
  loaded.dispose()
  const caught = catchError(() => commandOf(instance, 'ping')(null))
  check(
    'C-6 dispose() 之后调用实例命令 → 抛错（卸载后旧引用必须失效）',
    before === 'pong' && caught !== null,
    `dispose 前=${String(before)} dispose 后=${caught === null ? '仍可调用' : caught.message}`,
  )
}

// ════════════════════════════════════════════════════════════════════════════
// D 组 · registry 容错
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── D 组 · registry 容错 ──')

const fixtureRoot = path.join(ROOT, '.tmp', 'verify-plugins-fixtures')
fs.rmSync(fixtureRoot, { recursive: true, force: true })
fs.mkdirSync(fixtureRoot, { recursive: true })

function writePluginDir(dirName: string, manifestText: string): void {
  const dir = path.join(fixtureRoot, dirName)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), manifestText, 'utf8')
}

writePluginDir(
  'good',
  JSON.stringify({
    id: 'good',
    name: { 'zh-Hans': '好插件' },
    version: '1.0.0',
    apiVersion: PLUGIN_API_VERSION,
    type: 'comic',
    main: 'index.cjs',
    permissions: [],
  }),
)
// JSON 语法错（故意留一个尾逗号之外的硬错误）
writePluginDir('bad-json', '{ "id": "bad-json", oops }')
// 目录名 bad-id，manifest 里写 another → 必须拒绝
writePluginDir(
  'bad-id',
  JSON.stringify({
    id: 'another',
    name: { 'zh-Hans': '名字不一致' },
    version: '1.0.0',
    apiVersion: PLUGIN_API_VERSION,
    type: 'comic',
    main: 'index.cjs',
    permissions: [],
  }),
)

{
  let records: ReturnType<typeof scanPlugins> = []
  const caught = catchError(() => {
    records = scanPlugins([fixtureRoot])
  })
  const badJson = records.find((record) => record.id === 'bad-json')
  check(
    'D-1 plugin.json 语法错 → status=failed 且不抛异常',
    caught === null && records.length === 3 && badJson !== undefined && badJson.status === 'failed',
    caught !== null ? `扫描抛异常：${caught.message}` : `扫描到 ${records.length} 个，bad-json=${badJson?.status ?? 'missing'}`,
  )
  check(
    'D-1b 语法错的失败原因带出解析器提示（便于插件作者定位）',
    badJson !== undefined && badJson.error !== null && badJson.error.includes('JSON'),
    badJson?.error ?? '无原因',
  )
}

{
  const records = scanPlugins([fixtureRoot])
  const mismatch = records.find((record) => record.id === 'bad-id')
  check(
    'D-2 目录名与 id 不一致 → failed 且 error 含 id',
    mismatch !== undefined && mismatch.status === 'failed' && (mismatch.error ?? '').includes('id'),
    mismatch?.error ?? 'missing',
  )
}

{
  // REQ-11.8 ①：一个坏插件不能把好插件一起打死
  const records = scanPlugins([fixtureRoot])
  const good = records.find((record) => record.id === 'good')
  const failedCount = records.filter((record) => record.status === 'failed').length
  check(
    'D-3 三个插件的目录里 1 好 2 坏 → 好的仍 active（坏插件不影响好插件）',
    good !== undefined && good.status === 'active' && failedCount === 2,
    `good=${good?.status ?? 'missing'} failed=${failedCount}`,
  )
}

{
  // 根目录不存在时返回空数组而不是抛错（首启时插件目录可能还不存在）
  const caught = catchError(() => scanPlugins([path.join(fixtureRoot, 'not-exist')]))
  check('D-4 插件根目录不存在 → 返回空列表且不抛错', caught === null, caught === null ? 'ok' : caught.message)
}

// 清理测试用目录：`.tmp` 里留垃圾会干扰后续 verify 脚本的"目录快照"类断言
fs.rmSync(fixtureRoot, { recursive: true, force: true })

// ════════════════════════════════════════════════════════════════════════════
// E 组 · 路径穿越
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── E 组 · 路径穿越 ──')

const pathsRoot = path.join(ROOT, '.tmp', 'verify-plugins-paths')

check(
  'E-1 resolveInside(root, "../x") → null',
  resolveInside(pathsRoot, '../x') === null,
  String(resolveInside(pathsRoot, '../x')),
)
check(
  'E-2 resolvePluginAsset(root, "waifu2x", "../../etc/passwd") → null',
  resolvePluginAsset(pathsRoot, 'waifu2x', '../../etc/passwd') === null,
  String(resolvePluginAsset(pathsRoot, 'waifu2x', '../../etc/passwd')),
)
{
  const resolved = resolvePluginAsset(pathsRoot, 'waifu2x', 'cache/a.jpg')
  const expectedPrefix = path.join(path.resolve(pathsRoot), 'waifu2x') + path.sep
  check(
    'E-3 resolvePluginAsset(root, "waifu2x", "cache/a.jpg") 落在插件目录内',
    resolved !== null && resolved.startsWith(expectedPrefix),
    String(resolved),
  )
}
{
  // pluginId 含 `/`（穿越）或大写（大小写不敏感文件系统会造成两个身份）都要拒
  const slash = resolvePluginAsset(pathsRoot, 'waifu2x/../other', 'a.png')
  const upper = resolvePluginAsset(pathsRoot, 'Waifu2x', 'a.png')
  check(
    'E-4 pluginId 含 / 或大写 → null',
    slash === null && upper === null,
    `slash=${String(slash)} upper=${String(upper)}`,
  )
}
{
  // 编码过的穿越（%2e%2e%2f）必须在解码之后被抓住
  const encoded = resolvePluginAsset(pathsRoot, 'waifu2x', '%2e%2e%2f%2e%2e%2fetc%2fpasswd')
  check('E-5 百分号编码的 ../ 穿越 → null', encoded === null, String(encoded))
}
{
  // 三个路径函数各司其职（也顺手钉住约定：config/cache 必须都在插件目录内）
  const dir = path.join(pathsRoot, 'waifu2x')
  const okPaths =
    pluginConfigPath(dir) === path.join(dir, 'config.json') &&
    pluginCacheDir(dir) === path.join(dir, 'cache') &&
    pluginStatePath(pathsRoot) === path.join(pathsRoot, 'plugin-state.json')
  check('E-6 config / cache / plugin-state 路径约定正确', okPaths, pluginStatePath(pathsRoot))
}

// ════════════════════════════════════════════════════════════════════════════
// F 组 · 内置 waifu2x 插件真跑（假 api 注入沙箱）
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── F 组 · 内置 waifu2x 插件 ──')

const waifu2xDir = path.join(ROOT, 'apps/desktop/resources/plugins/waifu2x')
const waifu2xManifestPath = path.join(waifu2xDir, 'plugin.json')

/** 假 api：记录写盘与 enhance 调用次数，用来断言"二次打开不重复处理"（REQ-12.17）。 */
interface FakeApi {
  api: Record<string, unknown>
  files: Map<string, Uint8Array>
  enhanceCalls: () => number
}

function createFakeApi(options: { models?: boolean; enhanceError?: Error; degrade?: boolean } = {}): FakeApi {
  const files = new Map<string, Uint8Array>()
  let enhanceCalls = 0
  const defaults: Record<string, unknown> = { enabled: false, scale: '2', denoise: 1 }

  const api: Record<string, unknown> = {
    plugin: { id: 'waifu2x', version: '1.0.0', type: 'comic', dir: waifu2xDir },
    log: (): void => {},
    settings: {
      get: (key?: string): unknown => (key === undefined ? { ...defaults } : (defaults[key] ?? null)),
      set: (): void => {},
    },
    hashes: {
      of: (bytes: Uint8Array): string =>
        crypto.createHash('md5').update(Buffer.from(bytes)).digest('hex'),
    },
    fs: {
      exists: (relative: string): boolean =>
        files.has(relative) || (options.models === true && relative === 'models/models.json'),
      read: (relative: string): Uint8Array => {
        const value = files.get(relative)
        if (value === undefined) throw new Error(`ENOENT: ${relative}`)
        return value
      },
      write: (relative: string, bytes: Uint8Array): void => {
        files.set(relative, bytes)
      },
      mkdir: (): void => {},
      remove: (relative: string): void => {
        files.delete(relative)
      },
    },
    image: {
      decodeSize: (): { width: number; height: number } => ({ width: 320, height: 480 }),
      enhance: (payload: { scale?: number; denoise?: number }): Record<string, unknown> => {
        enhanceCalls += 1
        if (options.enhanceError !== undefined) throw options.enhanceError
        // 放大 2 倍的结果：宽高必须是入参 scale 的体现，否则插件返回的 url/尺寸会错
        const scale = payload.scale === 2 ? 2 : 1
        return {
          data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
          width: 320 * scale,
          height: 480 * scale,
          backend: 'algorithm',
          degraded: options.degrade === true,
        }
      },
    },
    ui: { openDialog: async (): Promise<boolean> => false },
    core: {},
  }

  return { api, files, enhanceCalls: () => enhanceCalls }
}

/** 把 waifu2x 装进沙箱，返回实例（每个用例一个独立实例，缓存互不干扰）。 */
function loadWaifu2x(fake: FakeApi): PluginModuleInstance {
  const code = fs.readFileSync(path.join(waifu2xDir, 'index.cjs'), 'utf8')
  const loaded = loadD1Module({ code, filename: 'waifu2x/index.cjs', api: fake.api })
  return loaded.factory(fake.api)
}

/** 统一 await（插件命令可能是同步返回，await 对非 Promise 也成立）。 */
async function callCommand(
  instance: PluginModuleInstance,
  name: string,
  payload?: unknown,
): Promise<unknown> {
  const fn = commandOf(instance, name)
  return await fn(payload)
}

{
  const raw = JSON.parse(fs.readFileSync(waifu2xManifestPath, 'utf8')) as unknown
  // 目录名必须是 waifu2x：这条同时验证"内置插件目录名 === id"
  const result = validateManifest(raw, path.basename(waifu2xDir))
  check(
    'F-1 内置 waifu2x 的 plugin.json 通过 manifest 校验',
    result.ok,
    result.ok ? `id=${result.manifest.id} permissions=${result.manifest.permissions.length} 项` : result.reason,
  )
}

{
  const fake = createFakeApi()
  const status = (await callCommand(loadWaifu2x(fake), 'waifu2x.status')) as Record<string, unknown>
  check(
    'F-2 无 models/ 时 status → backend=algorithm, modelsDetected=false',
    status['backend'] === 'algorithm' && status['modelsDetected'] === false,
    JSON.stringify(status),
  )
}

{
  const fake = createFakeApi({ models: true })
  const status = (await callCommand(loadWaifu2x(fake), 'waifu2x.status')) as Record<string, unknown>
  check(
    'F-3 有模型清单时 status → backend=ai（界面据此标注 AI 增强条件已具备）',
    status['backend'] === 'ai' && status['modelsDetected'] === true,
    JSON.stringify(status),
  )
}

const samplePage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])

{
  const fake = createFakeApi()
  const instance = loadWaifu2x(fake)
  const result = (await callCommand(instance, 'waifu2x.process', { data: samplePage })) as Record<string, unknown>
  const jpgWritten = [...fake.files.keys()].some((key) => key.startsWith('cache/') && key.endsWith('.jpg'))
  check(
    'F-4 process 首次 → cached=false，url 走 lpplugin://waifu2x/cache/，且缓存真的落盘',
    result['cached'] === false &&
      typeof result['url'] === 'string' &&
      (result['url'] as string).startsWith('lpplugin://waifu2x/cache/') &&
      jpgWritten,
    `cached=${String(result['cached'])} url=${String(result['url'])} 写盘=${[...fake.files.keys()].join(',')}`,
  )

  // F-5 REQ-12.17 的核心断言：同一页第二次打开必须命中缓存，且**不再调 enhance**
  const callsBefore = fake.enhanceCalls()
  const again = (await callCommand(instance, 'waifu2x.process', { data: samplePage })) as Record<string, unknown>
  const callsAfter = fake.enhanceCalls()
  check(
    'F-5 同样的输入再来一次 → cached=true 且 enhance 调用次数不增加',
    again['cached'] === true && callsBefore === callsAfter,
    `cached=${String(again['cached'])} enhance 调用 ${callsBefore} → ${callsAfter}`,
  )
}

{
  const instance = loadWaifu2x(createFakeApi())
  const caught = catchError(() => commandOf(instance, 'waifu2x.process')(null))
  check(
    'F-6 data 传 null → 抛可读错误（渲染层据此回落原图）',
    caught !== null && caught.message.includes('无效的图片数据'),
    caught === null ? '没有抛错' : caught.message,
  )
}

{
  // F-7 增强失败必须一路抛出去，不能被插件吞掉（否则渲染层以为处理成功，显示一张裂图）
  const failing = createFakeApi({ enhanceError: new Error('解码失败') })
  const instance = loadWaifu2x(failing)
  const caught = catchError(() => commandOf(instance, 'waifu2x.process')({ data: samplePage }))
  check(
    'F-7 底层增强抛错 → process 也抛错（不吞异常）',
    caught !== null && caught.message.includes('解码失败'),
    caught === null ? '没有抛错' : caught.message,
  )
}

{
  // clearCache 在 D1 里没有目录遍历能力，必须如实返回 0 而不是假装删了
  const result = (await callCommand(loadWaifu2x(createFakeApi()), 'waifu2x.clearCache')) as Record<string, unknown>
  check('F-8 clearCache 如实返回 { removed: 0 }', result['removed'] === 0, JSON.stringify(result))
}

// ── 降级上限（enhanceLimit.ts）：超过 12M 输出像素的页必须能被降到 1x ──
//
// 边界用例单独列出来：这类"差一点点才降级"的逻辑最容易写错（>, >= 混淆、
// 用输入像素而不是输出像素比较），而且写错后只在超大页上才暴露。
{
  // 1600×2000 @2x → 3200×4000 = 12.8M，超过 12M 上限 → 必须降级
  const big = planEnhanceScale({ width: 1600, height: 2000, scale: 2 })
  check(
    'F-9 1600×2000 @2x（12.8M 输出 > 上限）→ 降到 1x 且 degraded=true',
    big.scale === 1 && big.degraded === true && big.width === 1600 && big.height === 2000,
    `scale=${big.scale} out=${big.width}x${big.height} degraded=${big.degraded}`,
  )
}
{
  // 上限从 8M 提到 12M 的直接后果：1200×1800 的 2x（8.64M）不再降级。
  // 这条断言是刻意加的 —— 上限调整会让原本降级的页恢复 2x，这是用户可见的行为变化，
  // 必须被钉住，否则下次有人改常量时不会知道自己改变了哪些页的观感。
  const page = planEnhanceScale({ width: 1200, height: 1800, scale: 2 })
  check(
    'F-9b 1200×1800 @2x（8.64M 输出 ≤ 新上限 12M）→ 正常按 2x 处理',
    page.scale === 2 && page.degraded === false && page.width === 2400 && page.height === 3600,
    `scale=${page.scale} out=${page.width}x${page.height} degraded=${page.degraded}`,
  )
}
{
  const normal = planEnhanceScale({ width: 1000, height: 1500, scale: 2 })
  check(
    'F-10 1000×1500 @2x（6M 输出 < 上限）→ 正常放大，degraded=false',
    normal.scale === 2 && normal.degraded === false && normal.width === 2000 && normal.height === 3000,
    `scale=${normal.scale} out=${normal.width}x${normal.height} degraded=${normal.degraded}`,
  )
}
{
  // 正好等于上限：必须**不**降级（上限是"含"的闭区间，写成 > 而不是 >= 是刻意的）。
  // 1500×2000 @2x → 3000×4000 = 12,000,000 像素，恰好压线。
  const edge = planEnhanceScale({ width: 1500, height: 2000, scale: 2 })
  const edgePixels = 3000 * 4000
  check(
    'F-11 输出正好等于 MAX_ENHANCE_PIXELS → 不降级（上限含边界）',
    edgePixels === MAX_ENHANCE_PIXELS && edge.degraded === false && edge.scale === 2,
    `输出像素=${edgePixels} 上限=${MAX_ENHANCE_PIXELS} degraded=${edge.degraded}`,
  )
}
{
  // 压线 +1 像素就必须降级：把「差一点点」的判据钉在一个像素的粒度上
  const over = planEnhanceScale({ width: 1500, height: 2001, scale: 2 })
  check(
    'F-11b 输出比上限多一点点（3000×4002 = 12,006,000）→ 降级',
    over.degraded === true && over.scale === 1,
    `scale=${over.scale} degraded=${over.degraded}`,
  )
}
{
  const huge = planEnhanceScale({ width: 4000, height: 6000, scale: 2 })
  const oneX = planEnhanceScale({ width: 1200, height: 1800, scale: 1 })
  check(
    'F-12 超大页（4000×6000 @2x = 96M）降级；scale=1 永不降级',
    huge.degraded === true && huge.scale === 1 && oneX.degraded === false && oneX.scale === 1,
    `huge degraded=${huge.degraded} 1x degraded=${oneX.degraded}`,
  )
}
{
  // 降级标记必须一路透传到渲染层（首算 false / 降级 true 都要；命中缓存时也要保持）
  const degradedFake = createFakeApi({ degrade: true })
  const instance = loadWaifu2x(degradedFake)
  const first = (await callCommand(instance, 'waifu2x.process', { data: samplePage })) as Record<string, unknown>
  const second = (await callCommand(instance, 'waifu2x.process', { data: samplePage })) as Record<string, unknown>
  check(
    'F-13 宿主降级时 process 返回 degraded=true，且命中缓存后仍然为 true',
    first['degraded'] === true && second['cached'] === true && second['degraded'] === true,
    `首次 degraded=${String(first['degraded'])} 二次 cached=${String(second['cached'])} degraded=${String(second['degraded'])}`,
  )
}

// ════════════════════════════════════════════════════════════════════════════
// H 组 · manager 装配链路（真 manager + 真沙箱 + 假 api）
//
// 为什么需要这一组：F 组只证明了「插件自己能被跑起来」，manager 才是把
// 「扫描 → 加载 → 设置 → 权限 → 命令分发」串起来的那个部件（本文件、约 600 行）。
// apiBridge 需要 electron 无法直接进来，但**注入假 createApi** 之后 manager 是纯逻辑，
// 可以完整断言：设置夹取、config.json 落盘、启停即时生效、权限拒绝、命令错误码。
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── H 组 · manager 装配链路 ──')

const managerRoot = path.join(ROOT, '.tmp', 'verify-plugins-manager')
fs.rmSync(managerRoot, { recursive: true, force: true })
fs.mkdirSync(managerRoot, { recursive: true })
fs.cpSync(waifu2xDir, path.join(managerRoot, 'waifu2x'), { recursive: true })

/** 假的能力工厂：签名与 apiBridge.createPluginApi 一致，但不碰 nativeImage。 */
function createFakeApiFactory(store: Map<string, Uint8Array>, counter: { enhance: number }) {
  return (record: PluginRecord, manager: PluginManager): unknown => {
    const id = record.manifest.id
    return {
      plugin: { id, version: record.manifest.version, type: record.manifest.type, dir: record.dir },
      log: (level: string, message: string): void => manager.log(id, level === 'warn' || level === 'error' ? level : 'info', message),
      settings: {
        get: (key?: string): unknown =>
          key === undefined ? manager.settingSnapshot(id) : manager.settingValue(id, key),
        set: (key: string, value: unknown): void => manager.setSettingValue(id, key, value),
      },
      hashes: {
        of: (bytes: Uint8Array): string => crypto.createHash('md5').update(Buffer.from(bytes)).digest('hex'),
      },
      fs: {
        // 读写都真的过权限闸门：这一组要验证的就是「未授权 → 抛可识别错误」这条链路
        exists: (relative: string): boolean => {
          manager.requirePermission(id, 'fs.read:self')
          return store.has(relative)
        },
        read: (relative: string): Uint8Array => {
          const value = store.get(relative)
          if (value === undefined) throw new Error(`ENOENT: ${relative}`)
          return value
        },
        write: (relative: string, bytes: Uint8Array): void => {
          manager.requirePermission(id, 'fs.write:self')
          store.set(relative, bytes)
        },
        mkdir: (): void => {},
        remove: (relative: string): void => {
          manager.requirePermission(id, 'fs.write:self')
          store.delete(relative)
        },
      },
      image: {
        decodeSize: (): { width: number; height: number } => ({ width: 320, height: 480 }),
        enhance: (payload: { scale?: number }): Record<string, unknown> => {
          counter.enhance += 1
          const scale = payload.scale === 2 ? 2 : 1
          return { data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 320 * scale, height: 480 * scale, backend: 'algorithm' }
        },
      },
      ui: { openDialog: async (): Promise<boolean> => false },
      core: {},
    }
  }
}

{
  const store = new Map<string, Uint8Array>()
  const counter = { enhance: 0 }
  const manager = new PluginManager({
    pluginsRoot: managerRoot,
    dataDir: managerRoot,
    createApi: createFakeApiFactory(store, counter),
  })
  await manager.init()

  const list = manager.list()
  const detail = manager.detail('waifu2x')
  check(
    'H-1 init 后 waifu2x 被加载为 active，设置项带着 schema 默认值',
    list.length === 1 &&
      list[0]?.status === 'active' &&
      detail !== null &&
      detail.settings.length === 3 &&
      detail.settings.find((item) => item.schema.key === 'scale')?.value === '2',
    `列表=${list.map((item) => `${item.id}:${item.status}`).join(',')} 设置=${detail?.settings.length ?? 0} 项`,
  )

  // 设置项越界值必须被夹到 schema 范围，并立刻落到插件目录的 config.json
  const clamped = await manager.setSetting('waifu2x', 'denoise', 5)
  const denoiseValue = clamped?.settings.find((item) => item.schema.key === 'denoise')?.value
  const configText = fs.readFileSync(path.join(managerRoot, 'waifu2x', 'config.json'), 'utf8')
  check(
    'H-2 setSetting 把越界值夹到 max 并写入 config.json（不污染宿主 settings.json）',
    denoiseValue === 2 && configText.includes('"denoise": 2'),
    `denoise=${String(denoiseValue)} config=${configText.replace(/\s+/g, ' ')}`,
  )

  // REQ-11.11：禁用 → 命令立刻不可用；启用 → 立刻恢复，全程不重启
  const disabled = await manager.setEnabled('waifu2x', false)
  const disabledInvoke = await manager.invoke('waifu2x', 'waifu2x.status', null)
  const enabled = await manager.setEnabled('waifu2x', true)
  const enabledInvoke = await manager.invoke('waifu2x', 'waifu2x.status', null)
  check(
    'H-3 禁用/启用即时生效（disabled 时 invoke 返回 code=disabled，启用后恢复）',
    disabled?.status === 'disabled' &&
      disabledInvoke.ok === false &&
      disabledInvoke.code === 'disabled' &&
      enabled?.status === 'active' &&
      enabledInvoke.ok === true,
    `禁用后=${disabledInvoke.ok ? 'ok' : disabledInvoke.code} 启用后=${enabledInvoke.ok ? 'ok' : enabledInvoke.code}`,
  )

  // 整条链路：manager.invoke → 沙箱命令 → 假 api → 缓存落盘 → 二次命中
  const page = new Uint8Array([1, 2, 3, 4])
  const first = await manager.invoke('waifu2x', 'waifu2x.process', { data: page })
  const enhanceAfterFirst = counter.enhance
  const second = await manager.invoke('waifu2x', 'waifu2x.process', { data: page })
  const firstResult = first.ok ? (first.result as { cached?: boolean; url?: string }) : null
  const secondResult = second.ok ? (second.result as { cached?: boolean }) : null
  check(
    'H-4 经 manager 调 process：首次算图并落缓存，二次命中且不再算图',
    firstResult?.cached === false &&
      (firstResult.url ?? '').startsWith('lpplugin://waifu2x/cache/') &&
      secondResult?.cached === true &&
      counter.enhance === enhanceAfterFirst,
    `enhance 调用 ${enhanceAfterFirst} → ${counter.enhance}`,
  )

  // REQ-13.2：永久拒绝写权限后，写操作在调用链路上被拦住并返回可识别 code
  manager.grant('waifu2x', 'fs.write:self', 'deny')
  const denied = await manager.invoke('waifu2x', 'waifu2x.process', { data: new Uint8Array([7, 7, 7]) })
  check(
    'H-5 永久拒绝 fs.write:self 后写操作返回 code=permission（不静默失败）',
    denied.ok === false && denied.code === 'permission',
    denied.ok ? '居然成功了' : denied.error,
  )

  const missingCommand = await manager.invoke('waifu2x', 'waifu2x.nope', null)
  manager.disposeAll()
  const afterDispose = await manager.invoke('waifu2x', 'waifu2x.status', null)
  check(
    'H-6 不存在的命令 → not-found；disposeAll 后 → not-found（旧引用立刻失效）',
    missingCommand.ok === false &&
      missingCommand.code === 'not-found' &&
      afterDispose.ok === false &&
      afterDispose.code === 'not-found',
    `未知命令=${missingCommand.ok ? 'ok' : missingCommand.code} 卸载后=${afterDispose.ok ? 'ok' : afterDispose.code}`,
  )
}

fs.rmSync(managerRoot, { recursive: true, force: true })

// ── H-7 悬挂命令：等待上限必须生效 ──────────────────────────────────────
{
  const hangRoot = path.join(ROOT, '.tmp', 'verify-plugins-hang')
  fs.rmSync(hangRoot, { recursive: true, force: true })
  fs.mkdirSync(path.join(hangRoot, 'hang'), { recursive: true })
  fs.writeFileSync(
    path.join(hangRoot, 'hang', 'plugin.json'),
    JSON.stringify({
      id: 'hang',
      name: { 'zh-Hans': '悬挂样例' },
      version: '1.0.0',
      apiVersion: PLUGIN_API_VERSION,
      type: 'comic',
      main: 'index.cjs',
      permissions: ['library.read'],
    }),
    'utf8',
  )
  fs.writeFileSync(
    path.join(hangRoot, 'hang', 'index.cjs'),
    "module.exports = () => ({ commands: { 'hang.wait': () => new Promise(() => {}) } })",
    'utf8',
  )
  const hangManager = new PluginManager({
    pluginsRoot: hangRoot,
    dataDir: hangRoot,
    createApi: () => ({}),
    commandTimeoutMs: 120,
  })
  await hangManager.init()
  const started = Date.now()
  const hung = await hangManager.invoke('hang', 'hang.wait', null)
  const elapsed = Date.now() - started
  check(
    'H-7 悬挂命令到上限返回 code=timeout（不把调用方永远挂住）',
    hung.ok === false && hung.code === 'timeout' && elapsed >= 100 && elapsed < 1000,
    `code=${hung.ok ? 'ok' : hung.code} 耗时=${elapsed}ms`,
  )
  hangManager.disposeAll()
  fs.rmSync(hangRoot, { recursive: true, force: true })
}

// ════════════════════════════════════════════════════════════════════════════
// G 组 · 契约一致性（防文档漂移）
// ════════════════════════════════════════════════════════════════════════════

console.log('\n── G 组 · 契约一致性 ──')

/**
 * 从 `shared/ipc.ts` 的 `interface PluginsApi` 里抽出方法名。
 *
 * 为什么抽而不是列一份常量：列一份等于把「当前实现的快照」抄进断言里 —— 加一个通道时
 * 那份常量不会自己更新，于是要么漏测（G-5 漏掉 `openDir` 就是这么来的），要么变成一个
 * 必须手改的「恰好 N 个」（G-2 上一版）。**契约本身就在这个接口上，断言应该从契约推导。**
 *
 * 解析上两个坑（都被咬过）：
 *  - 先剥注释再匹配：注释里出现 `xxx(` 的概率不低，G-3 第一版就是被解释 CSP 的那段注释打红的；
 *  - 只认「行首缩进 + 标识符 + `(`」，所以 `Promise<PluginDetail | null>` 这类泛型、
 *    以及形参行 `id: string,` 都不会被误认成方法。
 */
function pluginsApiMethods(): string[] | null {
  let source: string
  try {
    source = fs.readFileSync(path.join(ROOT, 'apps/desktop/src/shared/ipc.ts'), 'utf8')
  } catch {
    return null
  }
  const start = source.indexOf('export interface PluginsApi {')
  if (start < 0) return null
  const bodyStart = source.indexOf('{', start) + 1
  // 顶层右花括号顶格（文件格式如此），嵌套对象类型会缩进，所以 `\n}` 不会误判
  const bodyEnd = source.indexOf('\n}', bodyStart)
  if (bodyEnd < 0 || bodyEnd <= bodyStart) return null
  const body = source
    .slice(bodyStart, bodyEnd)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
  const names: string[] = []
  for (const match of body.matchAll(/(?:^|\n)\s*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/g)) {
    const name = match[1]
    if (name !== undefined && !names.includes(name)) names.push(name)
  }
  return names.length > 0 ? names : null
}

/**
 * 接口方法名 → 通道名。规则只有一条：驼峰转短横线并加 `plugins:` 前缀
 * （`setEnabled` → `plugins:set-enabled`）。断言里不再出现任何硬编码的通道名，
 * 否则「加通道」这件事就会分散在三处（接口 / IPC 常量 / 断言）。
 */
function channelOfMethod(method: string): string {
  return `plugins:${method.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)}`
}

{
  // G-1 类型真值 vs 运行时真值。**双向**比较：只查一侧会漏掉「manifest 多了一个」。
  //
  // 【通用规则】断言里出现「恰好 N 个」时，先问这个 N 是**契约**还是**当前实现的快照**：
  //  · 契约（下文这九项权限、设置页的 dock 栏）→ 保留数字，并在注释里写明「这是对外承诺，
  //    改它等于改契约」，让它红的时候人知道该去找谁拍板；
  //  · 快照（通道数、preload 方法数）→ **必须从源推导**，否则下一个人会顺手把 9 改成 10，
  //    断言就被训练成「改一下就过」的东西 —— 那比没有断言更糟。
  //
  // 这里的 `9` 属于前者：九项权限是冻结的对外能力清单（权限面板、plugin.json、授权状态文件
  // 都以它为准），增删一项等于改产品契约，必须人来决定。
  // 与 G-2/G-5 的「个数」不同 —— 那两个是实现的快照，所以改成从 PluginsApi 推导了。
  if (pluginApiDir === undefined) {
    skip('G-1 PluginPermission 成员集合 === PLUGIN_PERMISSIONS', 'pluginApi 目录不存在')
  } else {
    const typesSource = fs.readFileSync(path.join(pluginApiDir, 'types.ts'), 'utf8')
    // 行尾可能是 CRLF：只认 `\n\n` 会在 Windows 检出上解析出 0 项（假红）
    const union = /export\s+type\s+PluginPermission\s*=\s*([\s\S]*?)(?:\r?\n){2}/.exec(typesSource)
    const declared = new Set<string>()
    if (union !== null) {
      for (const match of (union[1] ?? '').matchAll(/'([a-z.:]+)'/g)) {
        if (match[1] !== undefined) declared.add(match[1])
      }
    }
    const runtime = new Set<string>(PLUGIN_PERMISSIONS)
    const onlyInTypes = [...declared].filter((name) => !runtime.has(name))
    const onlyInRuntime = [...runtime].filter((name) => !declared.has(name))
    check(
      'G-1 shared/pluginApi 的 PluginPermission === main/plugins/manifest 的 PLUGIN_PERMISSIONS（双向）',
      declared.size === 9 && onlyInTypes.length === 0 && onlyInRuntime.length === 0,
      declared.size !== 9
        ? `从 types.ts 解析出 ${declared.size} 项（期望 9）`
        : `仅类型有=${onlyInTypes.join(',') || '-'} 仅运行时=${onlyInRuntime.join(',') || '-'}`,
    )
  }
}

{
  // G-2 通道集合 === PluginsApi 的方法集合（**双向**），外加两条与个数无关的性质：
  //  · 通道值不重复 —— 复制粘贴时最容易出现的错，重复会让两次调用打到同一个 handler；
  //  · 前缀统一 —— 渲染层的日志/报错靠 `plugins:` 前缀区分是谁在调。
  //
  // 为什么不写「恰好 N 个」：N 是当前实现的快照，不是契约。上一版写死 8，加了 openDir 就红；
  // 改成 9 只是把同一颗雷埋回去。契约是「接口上有哪些方法」，所以这里从源码推导。
  const methods = pluginsApiMethods()
  if (methods === null) {
    skip('G-2 IPC.plugins 的通道集合 === PluginsApi 的方法集合', '解析不到 PluginsApi 接口')
  } else {
    const channels = Object.values(IPC.plugins)
    const unique = new Set(channels)
    const prefixed = channels.every((channel) => channel.startsWith('plugins:'))
    const expected = new Set<string>(methods.map(channelOfMethod))
    // 显式标成 Set<string>：IPC.plugins 的值是字面量联合类型，直接 new Set(channels)
    // 会推成 `Set<'plugins:list' | ...>`，`has(推导出的字符串)` 就通不过类型检查
    const actual = new Set<string>(channels)
    const missing = [...expected].filter((channel) => !actual.has(channel))
    const extra = [...actual].filter((channel) => !expected.has(channel))
    check(
      'G-2 IPC.plugins 的通道集合 === PluginsApi 的方法集合（双向推导，不写死个数）',
      unique.size === channels.length && prefixed && missing.length === 0 && extra.length === 0,
      `方法 ${methods.length} 个 / 通道 ${channels.length} 个（去重 ${unique.size}），前缀=${prefixed}，` +
        `缺少通道=[${missing.join(',') || '-'}] 多余通道=[${extra.join(',') || '-'}]`,
    )
  }
}

{
  // G-3 CSP：img-src 只加了一项 lpplugin:，绝不能顺手放行 file:
  //
  // ⚠️ 必须先取 `<meta ... Content-Security-Policy ...>` 标签里的 content 属性再解析：
  //    直接对整份 HTML 抓 `img-src(...)` 会命中注释里解释 CSP 的那段文字（第一版就踩了这个坑）。
  const html = fs.readFileSync(path.join(ROOT, 'apps/desktop/src/renderer/index.html'), 'utf8')
  const metaTag = /<meta[^>]*Content-Security-Policy[^>]*>/i.exec(html)?.[0] ?? ''
  const cspContent = /content="([^"]*)"/i.exec(metaTag)?.[1] ?? ''
  const segment = /img-src([^;]*);/.exec(cspContent)?.[1] ?? ''
  check(
    'G-3 index.html 的 img-src 含 lpplugin: 且不含 file:',
    cspContent.length > 0 && segment.includes('lpplugin:') && !segment.includes('file:'),
    `img-src=${segment.trim() || '(未解析到 img-src)'}`,
  )
}

{
  // G-4 REQ-11.4 的机器化断言：渲染层不得 import/require 插件入口（.cjs）
  const rendererDir = path.join(ROOT, 'apps/desktop/src/renderer')
  const files: string[] = []
  const walk = (dir: string): void => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (/\.(?:ts|tsx|js|mjs|cjs|html)$/.test(entry.name)) files.push(full)
    }
  }
  walk(rendererDir)

  // 两种写法都查：动态 import( / require(，以及静态 import ... from '*.cjs'
  const offenders = files.filter((file) => {
    const source = fs.readFileSync(file, 'utf8')
    return /\b(?:import\s*\(|require\s*\()[^)]*\.cjs/.test(source) || /\bfrom\s+['"][^'"]*\.cjs['"]/.test(source)
  })
  check(
    'G-4 渲染层不存在对插件入口（.cjs）的 import() / require()',
    offenders.length === 0,
    offenders.length === 0 ? `扫描 ${files.length} 个文件` : `违例=${offenders.map((file) => path.basename(file)).join(',')}`,
  )
}

{
  // G-5 preload 把接口上的方法都暴露了：少一个就是"渲染层调不通且没有报错"。
  // 方法清单同样从 `PluginsApi` 推导 —— 上一版是手写的 8 个名字，加了 `openDir` 之后
  // 它仍然是"8 个里都找到了"所以 PASS，等于这条断言对新方法**天生失效**。
  const methods = pluginsApiMethods()
  if (methods === null) {
    skip('G-5 preload 暴露了 PluginsApi 的全部方法', '解析不到 PluginsApi 接口')
  } else {
    const preload = fs.readFileSync(path.join(ROOT, 'apps/desktop/src/preload/index.ts'), 'utf8')
    const missing = methods.filter((method) => !new RegExp(`\\b${method}\\s*\\(`).test(preload))
    check(
      'G-5 preload 暴露了 PluginsApi 的全部方法（清单从接口推导）',
      missing.length === 0,
      missing.length === 0 ? `接口上的 ${methods.length} 个方法都在` : `缺少=${missing.join(',')}`,
    )
  }
}

{
  // G-6 「打开插件目录」的 handler **不能有参数形参**。
  //
  // 这条断言盯的不是"有没有校验"，而是"结构上有没有入口"：一旦 handler 接受路径参数，
  // 这条通道就变成"任意目录打开"，而校验是可以写错的（少一个 resolve / 少一个 startsWith）。
  // 判据直接抓源码里的形参表 —— 比跑一次 openPath 更可靠（跑起来会真的弹文件管理器）。
  const source = fs.readFileSync(path.join(ROOT, 'apps/desktop/src/main/plugins/ipc.ts'), 'utf8')
  // 形参表必须是空的：`async ()` / `()` 都行，允许后面跟返回类型注解；
  // 只要中间出现任何形参（例如 `(target)`），`\(\s*\)` 就匹配不上 → 红
  const handlerMatch = /handle\(IPC\.plugins\.openDir,\s*(?:async\s*)?\(\s*\)\s*(?::[^=]+)?=>/.exec(source)
  check(
    'G-6 plugins:open-dir 的 handler 不接受任何参数（结构上不存在"指定目录"的入口）',
    handlerMatch !== null,
    handlerMatch === null ? 'handler 带了形参或没找到' : '形参为空',
  )
}

// ── 汇总 ────────────────────────────────────────────────────────────────

console.log(`\n═══ 汇总（plugins）═══`)
console.log(`通过 ${passes} / 失败 ${failures} / 跳过 ${skips}`)

if (failures > 0) {
  console.log(`\n${failures} 项未通过`)
  process.exit(1)
}
console.log('\n无失败')
