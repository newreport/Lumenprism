/**
 * Slice：图像增强（waifu2x 插件）的运行时镜像。
 *
 * 真值在插件自己的 config.json；这里只是只读镜像（见 types.ts 的 `EnhanceState`）。
 */

import type { StateCreator } from 'zustand'
import type { PluginConfigValue, PluginDetail, PluginInvokeResult } from '../../../../shared/pluginApi'
import type { AppState } from '../appStore'
import type { EnhanceState } from '../types'
import { errorText } from '../types'
import { t } from '../../../../shared/i18n'

export interface EnhanceSlice {
  /**
   * 图像增强的运行时镜像（**不落盘**）。
   *
   * 阅读器（comicPageSource）同步读它决定「这张图要不要送去增强」，
   * 设置面板（ImageEnhanceSettings）读写它显示当前档位与后端。
   */
  enhance: EnhanceState
  /**
   * 从插件宿主重建增强镜像（插件是否存在 / 是否启用 / 三个参数 / 后端）。
   *
   * 失败时把 `active` 置 false 并**静默**：插件系统不可用不能拖垮阅读器 ——
   * 用户最多是「增强没生效」，绝不能变成「打不开书」。
   */
  hydrateEnhance(): Promise<void>
  /**
   * 改增强参数：逐项写进插件设置（真值在插件的 config.json），成功后重建镜像。
   *
   * 只传要改的字段。`scale` 落盘前转成字符串（schema 是 select），读回来再转数字。
   */
  setEnhance(patch: Partial<Pick<EnhanceState, 'enabled' | 'scale' | 'denoise'>>): Promise<void>
}

/** waifu2x 的插件 id（manifest 里写死，三处一致：manifest / 宿主 / 这里）。 */
export const ENHANCE_PLUGIN_ID = 'waifu2x'

/** 无插件 / 插件不可用时的中性镜像。 */
export function idleEnhance(revision = 0): EnhanceState {
  return {
    active: false,
    enabled: false,
    scale: 2,
    denoise: 1,
    backend: 'algorithm',
    aiReady: false,
    revision
  }
}

/** 从 `detail.settings` 里读一个键的当前值；不存在返回 undefined。 */
function settingValueOf(detail: PluginDetail, key: string): PluginConfigValue | undefined {
  const entry = detail.settings.find((item) => item.schema.key === key)
  return entry?.value ?? undefined
}

/** 布尔设置项：只认真正的 true/false，其它一律用兜底值。 */
function settingBoolean(detail: PluginDetail, key: string, fallback: boolean): boolean {
  const value = settingValueOf(detail, key)
  return typeof value === 'boolean' ? value : fallback
}

/** `scale` 是 select（值是字符串 '1' / '2'），这里统一收敛成数字。 */
function settingScale(detail: PluginDetail, fallback: 1 | 2): 1 | 2 {
  const numeric = Number(settingValueOf(detail, 'scale'))
  if (numeric === 1) return 1
  if (numeric === 2) return 2
  return fallback
}

/** `denoise` 是 number（0–2），非法值一律回到兜底。 */
function settingDenoise(detail: PluginDetail, fallback: 0 | 1 | 2): 0 | 1 | 2 {
  const numeric = Number(settingValueOf(detail, 'denoise'))
  if (numeric === 0) return 0
  if (numeric === 1) return 1
  if (numeric === 2) return 2
  return fallback
}

/** 把 `waifu2x.status` 的 unknown 结果收窄成需要的两个字段；形状不对返回 null。 */
function readEnhanceStatus(
  result: unknown
): { backend: 'algorithm' | 'ai'; modelsDetected: boolean } | null {
  if (result === null || typeof result !== 'object') return null
  const record = result as { backend?: unknown; modelsDetected?: unknown }
  const backend = record.backend === 'ai' ? 'ai' : 'algorithm'
  return { backend, modelsDetected: record.modelsDetected === true }
}

export const createEnhanceSlice: StateCreator<AppState, [], [], EnhanceSlice> = (set, get) => ({
  // 插件清单要等 App.tsx 挂载后的 hydrateEnhance() 才拿到，先给中性值：
  // active=false 时阅读器完全不碰增强，取图路径与「没有这个插件」时一模一样。
  enhance: idleEnhance(),

  async hydrateEnhance() {
    /**
     * 写回镜像时决定 `revision` 是否 +1。
     *
     * 只有**影响渲染结果**的字段（active / enabled / scale / denoise / backend）
     * 变化才作废已渲染页的缓存；仅 `aiReady` 变化（模型装上或删掉）不该让
     * 整个阅读区重新取一遍图 —— 那是白屏一下换不来任何画面差异。
     */
    const commit = (next: Omit<EnhanceState, 'revision'>): void => {
      const current = get().enhance
      const changed =
        current.active !== next.active ||
        current.enabled !== next.enabled ||
        current.scale !== next.scale ||
        current.denoise !== next.denoise ||
        current.backend !== next.backend
      set({
        enhance: { ...next, revision: changed ? current.revision + 1 : current.revision }
      })
    }

    try {
      const list = await window.reader.plugins.list()
      const item = list.find((plugin) => plugin.id === ENHANCE_PLUGIN_ID)
      // 不存在 / 被停用 / 加载失败：都是「增强不可用」，镜像回到中性值。
      if (!item || item.status !== 'active') {
        commit(idleEnhance())
        return
      }
      const detail = await window.reader.plugins.detail(ENHANCE_PLUGIN_ID)
      if (detail === null) {
        commit(idleEnhance())
        return
      }
      const enabled = settingBoolean(detail, 'enabled', false)
      const scale = settingScale(detail, 2)
      const denoise = settingDenoise(detail, 1)

      // status 只是「体检」：它失败不该把插件判成不可用，按算法后端显示即可。
      let backend: EnhanceState['backend'] = 'algorithm'
      let aiReady = false
      try {
        const result: PluginInvokeResult = await window.reader.plugins.invoke(
          ENHANCE_PLUGIN_ID,
          'waifu2x.status',
          null
        )
        if (result.ok) {
          const status = readEnhanceStatus(result.result)
          if (status !== null) {
            backend = status.backend
            aiReady = status.modelsDetected && status.backend === 'ai'
          }
        }
      } catch {
        // 体检失败：保持「算法增强」。真实失败原因在设置页里看得见。
        backend = 'algorithm'
        aiReady = false
      }

      commit({ active: true, enabled, scale, denoise, backend, aiReady })
    } catch {
      // 插件系统整个不可用（主进程还没起 / IPC 未注册）：静默降级，
      // 阅读器照常按原图渲染。这里**不能** pushToast —— 每进一次阅读器弹一次错太吵。
      commit(idleEnhance())
    }
  },

  async setEnhance(patch) {
    try {
      // 逐项写：只写用户真的改了的键，避免每次改倍率都顺手把 denoise 重写一遍
      // （插件宿主会把每次写入记进日志，无谓写入会让日志被噪声淹掉）。
      if (patch.enabled !== undefined) {
        await window.reader.plugins.setSetting(ENHANCE_PLUGIN_ID, 'enabled', patch.enabled)
      }
      if (patch.scale !== undefined) {
        // schema 是 select：值域是字符串 '1' / '2'。传数字会被宿主的类型校验收紧成
        // 默认值 —— 用户点 2x 却存成 1x 这种 bug 只在改一处忘记 String() 时出现。
        await window.reader.plugins.setSetting(ENHANCE_PLUGIN_ID, 'scale', String(patch.scale))
      }
      if (patch.denoise !== undefined) {
        await window.reader.plugins.setSetting(ENHANCE_PLUGIN_ID, 'denoise', patch.denoise)
      }
      // 用宿主返回值重建镜像：宿主会夹紧数值，本地乐观更新会让滑杆「弹回去」。
      await get().hydrateEnhance()
    } catch (error) {
      get().pushToast(errorText(error, t('enhance.toast.save-failed')), 'error')
    }
  }
})
