/**
 * 插件宿主 API（`api` 对象）的构造。
 *
 * 这是**唯一**把宿主能力交给插件的地方，也就是全部安全边界的落点：
 *  - 未声明权限的方法**根本不注入**（插件里 `api.x` 是 `undefined`，而不是一个"调用会报错"的函数）；
 *  - 声明了但被用户拒绝的，方法存在但**调用前就被拦截**并抛 `PluginPermissionError`（REQ-13.2：
 *    不静默失败、不返回 undefined、不假装成功）；
 *  - 所有文件访问都过 `resolveInside`，插件只能读写自己目录。
 *
 * 为什么这里可以 import electron：`nativeImage` 是解码/编码图片的唯一可靠途径（主进程没有 DOM），
 * 而 manager / manifest / sandbox / registry / paths 必须保持零 electron 才能在纯 Node 里被断言。
 * 依赖方向是单向的：apiBridge → manager，反过来不成立（manager 通过构造参数拿 createApi）。
 *
 * ⚠️ 已知边界：插件命令在主进程里执行，`api.*` 都是**同步**宿主调用。
 *  - 命令返回永不 resolve 的 Promise：manager.invoke 有 30s 上限，会返回 code=timeout；
 *  - 命令里写同步死循环：会阻塞事件循环，任何 AbortSignal / setTimeout 都进不来，
 *    界面直接失去响应，只能禁用插件后重启（vm 的 timeout 只覆盖顶层脚本执行）。
 * 彻底解决需要把命令搬进 worker_threads / utilityProcess，并把 api 改成消息往返；
 * 在那之前，这条限制必须在设置页对用户明说（plugins.trust.blocking-note）。
 */

import { nativeImage } from 'electron'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { enhanceImage, type EnhanceBackend, type RgbaImage } from '@reader/core'
import type { PluginConfigValue, PluginLogEntry, PluginPermission } from '../../shared/pluginApi'
import type { PluginManager } from './manager'
import type { PluginRecord } from './registry'
import { resolveInside } from './paths'
import { planEnhanceScale } from './enhanceLimit'
import { PluginHostError } from './sandbox'

/** `api.net.fetch` 单次响应上限：插件是第三方代码，不能让它把主进程内存读爆。 */
const MAX_PLUGIN_FETCH_BYTES = 32 * 1024 * 1024

/** `api.fs` 的形状。分读/写两组，因为它们由两个权限分别控制。 */
export interface PluginFsApi {
  read?(relative: string): Uint8Array
  exists?(relative: string): boolean
  write?(relative: string, bytes: Uint8Array): void
  mkdir?(relative: string): void
  remove?(relative: string): void
}

/** `api.image` 的形状。`enhance` 需要解码 + 编码两个权限才注入。 */
export interface PluginImageApi {
  decodeSize?(bytes: Uint8Array): { width: number; height: number }
  enhance?(payload: unknown): {
    data: Uint8Array
    width: number
    height: number
    backend: EnhanceBackend
    /** 是否因输出过大被降到 1x（见 enhanceLimit.ts）。界面必须能说明这件事。 */
    degraded: boolean
  }
}

/** 插件拿到的宿主 API。字段是可选的：未声明权限的命名空间/方法不会出现。 */
export interface PluginHostApi {
  plugin: { id: string; version: string; type: string; dir: string }
  log(level: PluginLogEntry['level'], message: string): void
  settings: {
    get(key?: string): PluginConfigValue | Record<string, PluginConfigValue> | null
    set(key: string, value: PluginConfigValue): void
  }
  hashes?: { of(bytes: Uint8Array): string }
  fs?: PluginFsApi
  image?: PluginImageApi
  net?: {
    fetch(
      url: string,
      init?: unknown,
    ): Promise<{ ok: boolean; status: number; headers: Record<string, string>; body: Uint8Array }>
  }
  ui: { openDialog(schema: unknown): Promise<boolean> }
  /** 宿主转发的 core 纯函数。本轮为空对象：dedupe 下沉到 core 时再挂。 */
  core: Record<string, unknown>
}

/**
 * 就地交换红蓝通道（BGRA ⇄ RGBA）。
 *
 * `nativeImage.toBitmap()` 给的是 **BGRA** 像素序（Skia 的约定），而 core 的 `RgbaImage`
 * 是 RGBA。不换，插件拿到的图会红蓝互换 —— 画面看着"颜色怪"，但错误发生在哪一层极难定位
 * （毕竟宽高、通道数都对）。
 *
 * 两个约束：
 *  - **一次线性遍历**、循环体内无分支：8.6M 像素上任何多余判断都是实打实的毫秒；
 *  - **不复制**：整图复制一次 34MB 就是几十毫秒，而这两个缓冲都是"本次调用独占"的
 *    （输入是 toBitmap() 刚给的，输出是 enhanceImage 新分配的，见其"从不返回入参引用"），
 *    就地改是安全的，也省掉一次大块内存搬运与 GC 压力。
 */
function swapRedBlue(pixels: Uint8ClampedArray): void {
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const red = pixels[i]!
    pixels[i] = pixels[i + 2]!
    pixels[i + 2] = red
  }
}

/** 取可读 message（插件传进来的错误可能是字符串、对象、跨 realm 的 Error）。 */
function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.length > 0) return message
  }
  return String(error)
}

/** 判断"看着像字节数组"。跨 realm 的 `instanceof Uint8Array` 会失败，所以用结构化判断。 */
function isByteArray(value: unknown): value is Uint8Array {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as { byteLength?: unknown; length?: unknown }
  return typeof candidate.byteLength === 'number' && typeof candidate.length === 'number'
}

export interface CreatePluginApiOptions {
  record: PluginRecord
  manager: PluginManager
  /** 数据根目录（本轮只用于日志，保留给将来的插件级数据目录）。 */
  dataDir: string
}

/**
 * 构造一个插件的 `api` 对象。
 *
 * 每个插件拿到的是**独立对象**：方法闭包里绑定的是自己的 id 与目录，
 * 插件之间无法通过 api 偷看对方的设置或文件。
 */
export function createPluginApi(opts: CreatePluginApiOptions): PluginHostApi {
  const { record, manager } = opts
  const manifest = record.manifest
  const id = manifest.id
  const declared = new Set<PluginPermission>(manifest.permissions)

  /** 插件目录内的相对路径 → 绝对路径。越界一律抛可识别错误，交给 invoke 包成 `invalid`。 */
  const inside = (relative: unknown): string => {
    if (typeof relative !== 'string' || relative.length === 0) {
      throw new PluginHostError('invalid', '路径参数必须是非空相对路径')
    }
    const resolved = resolveInside(record.dir, relative)
    if (resolved === null) {
      // 这条日志很重要：越界请求是"插件在试图碰不该碰的东西"的唯一可见痕迹
      manager.log(id, 'warn', `拒绝越界路径访问：${relative}`)
      throw new PluginHostError('invalid', `路径越界：${relative}（插件只能访问自己的目录）`)
    }
    return resolved
  }

  const api: PluginHostApi = {
    plugin: {
      id,
      version: manifest.version,
      type: manifest.type,
      dir: record.dir,
    },

    log(level, message) {
      // 只收三个级别：插件日志是给用户看的，不是调试器，多余的级别没有渲染意义
      const safeLevel: PluginLogEntry['level'] = level === 'warn' || level === 'error' ? level : 'info'
      manager.log(id, safeLevel, typeof message === 'string' ? message : messageOf(message))
    },

    settings: {
      get(key) {
        // 不带 key = 拿整份快照（插件 activate 时一次性读全部设置）
        if (key === undefined) return manager.settingSnapshot(id)
        return manager.settingValue(id, key)
      },
      set(key, value) {
        // 设置项只影响插件自己：不需要额外权限（REQ-11.14）
        manager.setSettingValue(id, key, value)
      },
    },

    ui: {
      async openDialog(schema) {
        // 对话框宿主（声明式 schema → 宿主渲染）在 M6 落地。这里**故意**只记日志并返回 false：
        // 假装成功会让插件以为用户点了"确认"，而实际上什么都没发生。
        manager.log(id, 'warn', `api.ui.openDialog 尚未启用（M6），已忽略：${JSON.stringify(schema)?.slice(0, 120) ?? ''}`)
        return false
      },
    },

    core: {},
  }

  // ── 哈希（hash.read）──────────────────────────────────────────────────────
  if (declared.has('hash.read')) {
    api.hashes = {
      of(bytes) {
        manager.requirePermission(id, 'hash.read')
        if (!isByteArray(bytes)) throw new PluginHostError('invalid', 'api.hashes.of 需要 Uint8Array')
        return crypto.createHash('md5').update(Buffer.from(bytes)).digest('hex')
      },
    }
  }

  // ── 文件（fs.read:self / fs.write:self 分开授予）────────────────────────
  const fsApi: PluginFsApi = {}
  if (declared.has('fs.read:self')) {
    fsApi.read = (relative) => {
      manager.requirePermission(id, 'fs.read:self')
      const target = inside(relative)
      try {
        return new Uint8Array(fs.readFileSync(target))
      } catch (error) {
        throw new PluginHostError('invalid', `读取文件失败（${relative}）：${messageOf(error)}`)
      }
    }
    fsApi.exists = (relative) => {
      // exists 不需要 requirePermission 之外的副作用，但权限还是要过一遍：
      // "文件在不在"本身就是信息泄露（比如探测用户目录里有没有某个文件）
      manager.requirePermission(id, 'fs.read:self')
      const target = inside(relative)
      try {
        return fs.existsSync(target)
      } catch {
        return false
      }
    }
  }
  if (declared.has('fs.write:self')) {
    fsApi.write = (relative, bytes) => {
      manager.requirePermission(id, 'fs.write:self')
      const target = inside(relative)
      if (!isByteArray(bytes)) throw new PluginHostError('invalid', 'api.fs.write 需要 Uint8Array')
      try {
        // 顺手建父目录：插件写 cache/x.jpg 时不该被"目录不存在"绊住，
        // 而 fs.write:self 的范围已经被 inside() 限制死了，不存在"建到别人家"的风险
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, Buffer.from(bytes))
      } catch (error) {
        throw new PluginHostError('invalid', `写入文件失败（${relative}）：${messageOf(error)}`)
      }
    }
    fsApi.mkdir = (relative) => {
      manager.requirePermission(id, 'fs.write:self')
      const target = inside(relative)
      try {
        fs.mkdirSync(target, { recursive: true })
      } catch (error) {
        throw new PluginHostError('invalid', `创建目录失败（${relative}）：${messageOf(error)}`)
      }
    }
    fsApi.remove = (relative) => {
      manager.requirePermission(id, 'fs.write:self')
      const target = inside(relative)
      try {
        fs.rmSync(target, { recursive: true, force: true })
      } catch (error) {
        throw new PluginHostError('invalid', `删除失败（${relative}）：${messageOf(error)}`)
      }
    }
  }
  if (Object.keys(fsApi).length > 0) api.fs = fsApi

  // ── 图片（image.decode / image.encode）─────────────────────────────────
  const imageApi: PluginImageApi = {}
  if (declared.has('image.decode')) {
    imageApi.decodeSize = (bytes) => {
      manager.requirePermission(id, 'image.decode')
      if (!isByteArray(bytes)) throw new PluginHostError('invalid', 'api.image.decodeSize 需要 Uint8Array')
      const image = nativeImage.createFromBuffer(Buffer.from(bytes))
      if (image.isEmpty()) throw new PluginHostError('invalid', '无法解码图片数据（格式不支持或数据损坏）')
      const size = image.getSize()
      return { width: size.width, height: size.height }
    }
  }
  if (declared.has('image.decode') && declared.has('image.encode')) {
    imageApi.enhance = (payload) => {
      manager.requirePermission(id, 'image.decode')
      manager.requirePermission(id, 'image.encode')

      const input = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {}
      const data = input['data']
      if (!isByteArray(data) || data.length === 0) {
        throw new PluginHostError('invalid', 'api.image.enhance 需要非空的 data（图片字节）')
      }
      const scale = input['scale'] === 2 || input['scale'] === '2' ? 2 : 1
      const rawDenoise = Number(input['denoise'])
      const denoise = rawDenoise === 2 ? 2 : rawDenoise === 1 ? 1 : 0
      const backend: EnhanceBackend = input['backend'] === 'ai' ? 'ai' : 'algorithm'

      // ⚠️ AI 后端是**预留接口，本版本未启用**。必须明确报错而不是"用算法结果冒充 AI"：
      // 界面会标注当前是算法增强还是 AI 增强，冒充等于对用户撒谎（REQ-12.16 / REQ-12.18）。
      if (backend === 'ai') {
        throw new PluginHostError('invalid', 'AI 增强后端尚未启用（本版本仅提供算法增强）')
      }

      const source = nativeImage.createFromBuffer(Buffer.from(data))
      if (source.isEmpty()) throw new PluginHostError('invalid', '无法解码图片数据（格式不支持或数据损坏）')

      const size = source.getSize()
      const bitmap = source.toBitmap()
      const expectedLength = size.width * size.height * 4
      if (bitmap.length < expectedLength) {
        throw new PluginHostError('invalid', '图片位图数据不完整，已放弃增强')
      }

      // 直接在这块 BGRA 缓冲上换通道（零拷贝）。只取前 expectedLength 个字节：
      // 万一底层给了带 padding 的更长缓冲，多出来的字节不能当作像素参与运算。
      const rgbaData = new Uint8ClampedArray(bitmap.buffer, bitmap.byteOffset, expectedLength)
      swapRedBlue(rgbaData)
      const rgba: RgbaImage = { width: size.width, height: size.height, data: rgbaData }

      // 输出过大的页面自动降到 1x：主进程被一次增强卡住 600ms 以上，
      // 代价是所有 IPC（翻页、进度落盘）一起排队。降级**必须**通过 degraded 告知用户，
      // 否则就是"我选了 2x 却没生效"的赖账（见 enhanceLimit.ts 的实测数字）。
      const plan = planEnhanceScale({ width: size.width, height: size.height, scale })
      if (plan.degraded) {
        manager.log(
          id,
          'warn',
          `页面过大（${size.width}×${size.height}，2x 后 ${size.width * 2}×${size.height * 2} 超过上限），已按 1x 处理`,
        )
      }

      const enhanced = enhanceImage(rgba, { scale: plan.scale, denoise, backend })
      // 结果缓冲也是本次调用独占的（enhanceImage 从不返回入参引用），同样就地换回 BGRA，
      // 再用 Buffer.from(ArrayBuffer, offset, length) 做零拷贝视图交给 nativeImage
      swapRedBlue(enhanced.data)
      const encoded = nativeImage.createFromBitmap(
        Buffer.from(enhanced.data.buffer, enhanced.data.byteOffset, enhanced.data.byteLength),
        { width: enhanced.width, height: enhanced.height },
      )
      const jpeg = encoded.toJPEG(92)
      if (jpeg.length === 0) throw new PluginHostError('invalid', '增强结果编码失败')

      return {
        data: new Uint8Array(jpeg),
        width: enhanced.width,
        height: enhanced.height,
        backend: 'algorithm',
        degraded: plan.degraded,
      }
    }
  }
  if (Object.keys(imageApi).length > 0) api.image = imageApi

  // ── 网络（net.fetch）───────────────────────────────────────────────────
  if (declared.has('net.fetch')) {
    api.net = {
      async fetch(url, init) {
        manager.requirePermission(id, 'net.fetch')
        if (typeof url !== 'string' || url.length === 0) {
          throw new PluginHostError('invalid', 'api.net.fetch 需要 url')
        }
        try {
          // 用 Node 全局 fetch：主进程不受页面 CSP 约束，也不需要额外依赖
          const response = await fetch(url, (init ?? undefined) as RequestInit | undefined)
          const declared = Number(response.headers.get('content-length') ?? '')
          if (Number.isFinite(declared) && declared > MAX_PLUGIN_FETCH_BYTES) {
            throw new PluginHostError(
              'invalid',
              `网络响应过大（${declared} 字节，上限 ${MAX_PLUGIN_FETCH_BYTES} 字节）`
            )
          }
          const buffer = await response.arrayBuffer()
          // content-length 可能缺失 / 撒谎：读回后再核一次，别让插件把主进程内存吃光
          if (buffer.byteLength > MAX_PLUGIN_FETCH_BYTES) {
            throw new PluginHostError(
              'invalid',
              `网络响应过大（${buffer.byteLength} 字节，上限 ${MAX_PLUGIN_FETCH_BYTES} 字节）`
            )
          }
          const headers: Record<string, string> = {}
          response.headers.forEach((value, key) => {
            headers[key] = value
          })
          // 返回普通对象而不是 Response：插件在另一个 realm 里，拿不到宿主的 Response 原型链，
          // 直接给纯数据能让插件的行为在任何地方都一致
          return { ok: response.ok, status: response.status, headers, body: new Uint8Array(buffer) }
        } catch (error) {
          throw new PluginHostError('invalid', `网络请求失败：${messageOf(error)}`)
        }
      },
    }
  }

  return api
}
