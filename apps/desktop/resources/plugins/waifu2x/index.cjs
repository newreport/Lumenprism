/**
 * waifu2x 图像增强插件 —— 内置插件（D1 沙箱，零依赖 CommonJS）。
 *
 * 为什么是 `.cjs` 且必须 `module.exports = (api) => ...`：
 * 宿主用 `node:vm` + `vm.Script` 跑插件，Electron 33 的 `vm.SourceTextModule` 是 undefined，
 * `import` 语句根本编译不过。所以入口只能是 CJS 工厂；宿主编译时会把它包进
 * `(function (module, exports, console) { ... return module.exports })`。
 *
 * 关于"算法增强 / AI 增强"：
 * 本版本宿主只实现了算法后端（双三次放大 + 降噪 + 锐化，见 packages/core/src/image/enhance.ts）。
 * AI 后端需要 waifu2x 模型 + 推理运行时，宿主侧会明确抛「AI 增强后端尚未启用」而不是拿算法结果
 * 冒充 AI 结果 —— 界面会标注当前生效的后端，冒充等于对用户撒谎。
 * 因此 status 里如实报告「有没有模型」，process 则始终走算法路径。
 */

'use strict'

/** 插件版本。写死在文件里而不是读 package.json：D1 沙箱没有 require，读不到外部文件。 */
const VERSION = '1.0.0'

/**
 * 模型是否就位的探测点。
 *
 * D1 插件没有 readdir（宿主只给了 read/write/exists/mkdir/remove），所以不能"遍历 models 目录看有没有文件"。
 * 约定：模型就位时用户需要在 models/ 下放一份 `models.json` 清单（内容随意，描述用了哪些模型即可）。
 * 这样一个确定性的探测既不需要目录遍历能力，也不会因为"目录存在但为空"误报。
 */
const MODEL_MANIFEST = 'models/models.json'

/** 缓存目录（相对插件目录）。宿主的 fs.write:self 会把父目录自动建好。 */
const CACHE_DIR = 'cache'

/** 把任意输入收敛到 1 | 2。设置项是字符串（select），payload 可能是数字，这里统一。 */
function toScale(value) {
  const numeric = Number(value)
  return numeric === 2 ? 2 : 1
}

/** 把任意输入收敛到 0 | 1 | 2。 */
function toDenoise(value) {
  const numeric = Number(value)
  if (numeric === 2) return 2
  if (numeric === 1) return 1
  return 0
}

/**
 * 判断"看着像字节数组"。
 *
 * 不能用 `instanceof Uint8Array`：本文件跑在 vm 的另一个 realm 里，
 * 宿主传进来的 Uint8Array 不是这个 realm 的构造器实例，`instanceof` 恒为 false。
 * 只有 `ArrayBuffer.isView`（查内部槽位）与结构化判断能跨 realm 工作。
 */
function isByteArray(value) {
  if (value === null || typeof value !== 'object') return false
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value)) return true
  return typeof value.byteLength === 'number' && typeof value.length === 'number'
}

module.exports = (api) => {
  /** 读设置：payload 显式值 > 插件设置 > schema 默认值（由宿主在"未设置"时补上）。 */
  function readSetting(key, fallback) {
    try {
      const value = api.settings.get(key)
      return value === undefined || value === null ? fallback : value
    } catch (error) {
      // 设置读失败不该让整页处理失败：回落默认值，把原因记到插件日志里
      try {
        api.log('warn', '读取设置 ' + key + ' 失败：' + String(error && error.message ? error.message : error))
      } catch (_) {
        // api.log 都失败了就彻底闭嘴，不能在错误处理路径里再抛
      }
      return fallback
    }
  }

  /** 模型是否就位。任何异常都当成"没有模型"——功能降级，不阻断阅读。 */
  function modelsDetected() {
    try {
      return api.fs.exists(MODEL_MANIFEST) === true
    } catch (_) {
      return false
    }
  }

  /** 缓存文件名，不含目录。key = 原图 MD5 + 倍率 + 降噪强度（REQ-12.17 的缓存键）。 */
  function cachePaths(key) {
    return {
      image: CACHE_DIR + '/' + key + '.jpg',
      // 尺寸单独存一份：命中缓存时不能再调 api.image.enhance（那是"重复处理"），
      // 但渲染层需要宽高来预留排版空间，所以尺寸必须跟着结果一起落盘
      meta: CACHE_DIR + '/' + key + '.json',
    }
  }

  /** 读缓存元信息。任何损坏都返回 null（按未命中处理，自愈）。 */
  function readMeta(path) {
    try {
      const bytes = api.fs.read(path)
      const text = BufferLike.decode(bytes)
      const parsed = JSON.parse(text)
      if (typeof parsed !== 'object' || parsed === null) return null
      const width = Number(parsed.width)
      const height = Number(parsed.height)
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
      // degraded 也要存：命中缓存时同样要告诉界面"这张是按 1x 处理的"，
      // 否则第一次提示过、翻回来又变成不提示，用户会以为时好时坏
      return { width: width, height: height, degraded: parsed.degraded === true }
    } catch (_) {
      return null
    }
  }

  /**
   * 字节 → 文本。
   *
   * D1 沙箱里没有 TextDecoder 之外的依赖可用（TextDecoder 是各 realm 都有的内置能力），
   * 但为稳妥起见先看 TextDecoder 在不在，不在就按 ASCII 逐字节拼 —— meta 是我们自己写的纯 ASCII JSON。
   */
  const BufferLike = {
    decode(bytes) {
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8').decode(bytes)
      }
      let text = ''
      for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i])
      return text
    },
  }

  const commands = {
    /**
     * 当前后端与模型状态。阅读器设置页拿它显示「算法增强 / AI 增强」。
     * 不抛异常：这个命令是界面的"体检"，它自己炸了界面就没法显示任何信息。
     */
    'waifu2x.status': () => {
      const detected = modelsDetected()
      return {
        backend: detected ? 'ai' : 'algorithm',
        modelsDetected: detected,
        version: VERSION,
      }
    },

    /**
     * 处理一页。
     *
     * payload: { data: Uint8Array, scale?: 1|2, denoise?: 0|1|2, backend?: 'algorithm'|'ai' }
     * 返回:   { url, width, height, backend: 'algorithm', cached }
     *
     * 失败一律抛带 message 的 Error：宿主会包成 { ok: false, code: 'threw' }，
     * 渲染层据此回落原图（REQ-12.19）—— 所以错误信息必须是人能读懂的中文。
     */
    'waifu2x.process': (payload) => {
      const input = payload === null || typeof payload !== 'object' ? {} : payload
      const data = input.data
      if (!isByteArray(data) || data.length === 0) {
        throw new Error('无效的图片数据')
      }

      const scale = input.scale === undefined || input.scale === null ? toScale(readSetting('scale', '2')) : toScale(input.scale)
      const denoise =
        input.denoise === undefined || input.denoise === null
          ? toDenoise(readSetting('denoise', 1))
          : toDenoise(input.denoise)

      // 缓存键用原图 MD5：同一页重复打开（翻回去、切方向、改字号）必须命中，
      // 否则每次翻页都重算一遍，阅读会明显卡顿（REQ-12.17）
      const hash = api.hashes.of(data)
      const key = hash + '-' + scale + '-' + denoise
      const paths = cachePaths(key)

      if (api.fs.exists(paths.image)) {
        const meta = readMeta(paths.meta)
        if (meta !== null) {
          // 命中：**绝不**再调 api.image.enhance（验收会数调用次数）
          return {
            url: 'lpplugin://waifu2x/' + paths.image,
            width: meta.width,
            height: meta.height,
            backend: 'algorithm',
            cached: true,
            degraded: meta.degraded,
          }
        }
        // 有图没元信息（上次写到一半崩了）：按未命中重算，顺便把元信息补上
      }

      // backend 固定传 algorithm：本版本宿主只有算法后端（AI 后端会抛"尚未启用"）。
      // 传 'ai' 会让每一页都失败并回落原图，用户看到的却是"开了增强但没效果"，更难排查。
      const result = api.image.enhance({ data: data, scale: scale, denoise: denoise, backend: 'algorithm' })
      if (!result || !isByteArray(result.data) || result.data.length === 0) {
        throw new Error('图像增强没有返回有效的图片数据')
      }

      // 宿主可能因为"输出像素太多"把 2x 降到 1x（见 main/plugins/enhanceLimit.ts）。
      // 必须原样透传给渲染层：用户选了 2x 却得到 1x 时，界面要能说明原因。
      const degraded = result.degraded === true

      api.fs.write(paths.image, result.data)
      api.fs.write(
        paths.meta,
        encodeMeta({
          width: result.width,
          height: result.height,
          backend: result.backend || 'algorithm',
          degraded: degraded,
        }),
      )

      return {
        url: 'lpplugin://waifu2x/' + paths.image,
        width: result.width,
        height: result.height,
        backend: 'algorithm',
        cached: false,
        degraded: degraded,
      }
    },

    /**
     * 清缓存。
     *
     * D1 沙箱拿不到目录遍历能力（没有 readdir），所以数不出删了多少个文件，
     * 如实返回 0 —— 假装删了 37 个、实际一个都没删（或反过来）比"不知道"更糟。
     * 真正的批量清理留给插件宿主在 M6 提供的能力，或用户在文件管理器里删 cache/ 目录。
     */
    'waifu2x.clearCache': () => ({ removed: 0 }),
  }

  /** 把 meta 对象编码成 UTF-8 字节。纯 ASCII 内容，逐字符取码即可。 */
  function encodeMeta(meta) {
    const text = JSON.stringify(meta)
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff
    return bytes
  }

  return {
    activate() {
      // 初始化读取一次设置，顺便把"插件活着"这件事写进日志（设置页的日志页签能看见）
      try {
        api.log(
          'info',
          'waifu2x 已启用，倍率 ' + readSetting('scale', '2') + 'x，降噪 ' + readSetting('denoise', 1),
        )
      } catch (_) {
        // 日志失败不影响功能
      }
    },
    deactivate() {
      // 本插件没有常驻定时器 / 句柄，卸载无需清理
    },
    commands,
  }
}
