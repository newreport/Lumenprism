/**
 * 渲染层 store 的共享类型。
 *
 * 各 slice 的状态与 action 类型定义在各自的 `slices/*.ts` 里（就近原则）；
 * 这里只放**跨 slice 共用**的领域类型，避免 slice 之间互相 import。
 */

import type { BookItem } from '@reader/core'
import type { OpenBookResult } from '../../../shared/ipc'
import { webErrorMessage } from '../lib/webError'

export type ViewMode = 'shelf' | 'reader' | 'settings' | 'stats' | 'health' | 'organize'

/** 右侧管理面板：标签树 / 合集。'none' = 不显示。 */
export type PanelMode = 'none' | 'tags' | 'collections'

export interface ToastAction {
  label: string
  onSelect(): void
}

export interface ToastMessage {
  id: number
  text: string
  tone: 'info' | 'success' | 'error'
  /** 可选操作按钮，用于「无法识别」这类需要当场改判的提示 */
  actions?: ToastAction[]
}

export interface ReadingSession {
  book: BookItem
  open: OpenBookResult
  /**
   * 跨书连续阅读队列：书库当前排序结果的书 ID 序列（REQ-05.1）。
   *
   * 长度 === 书架当前可见书数（`visibleBooks.length`），顺序就是排序结果。
   * 注意这是**整个**队列 —— 「只在同分组内连续」是**导航时**的过滤
   * （`continuousScope`），不是队列本身的属性：范围设置随时可改，
   * 序列不必重算。
   */
  queue: string[]
  /** 当前书在队列中的下标；不在队列里（例如书被删了）为 -1 */
  queueIndex: number
  /**
   * 打开时的落点口径（REQ-05.3 / 05.4 / 05.6）。
   *
   * - `progress`（默认）：落在书自己的已存进度，缺省 0；
   * - `last`：落在末尾。**只在「切到上一本」且目标书没有任何进度**时用 ——
   *   刚读完上一本时，它的进度本来就等于末页，两种口径同值；
   *   真正没读过时，落在末尾才是「回上一本的末尾看」的心智。
   *
   * 有一条例外要守住：**绝不用 `last` 覆盖用户已存进度**。
   */
  landing: 'progress' | 'last'
}

/**
 * 阅读器「图像增强」的运行时镜像（由内置插件 waifu2x 提供）。
 *
 * ⚠️ 它**不是** settings.json 的字段，也不该是：增强参数的真值存在**插件自己的
 * config.json**（插件宿主负责落盘与夹紧）。渲染层只持有一份只读镜像，供阅读器
 * 取图时同步读取 —— 所以 `main/store/settingsStore.ts` 与 `AppSettingsPayload`
 * 里都没有它，加进去反而会变成两份互相覆盖的真值。
 */
export interface EnhanceState {
  /** 插件是否存在且已启用（false 时阅读器完全不碰增强） */
  active: boolean
  /** 插件设置里的总开关 */
  enabled: boolean
  /** 增强倍率：1 = 只降噪锐化，2 = 放大一倍 */
  scale: 1 | 2
  /** 降噪强度 0–2 */
  denoise: 0 | 1 | 2
  /** 当前实际生效的后端（插件报什么就是什么，渲染层不猜） */
  backend: 'algorithm' | 'ai'
  /** AI 后端是否真的可用（模型是否就绪） */
  aiReady: boolean
  /**
   * 参数变更计数：每变一次 +1。
   *
   * 阅读器（comicPageSource）把它当缓存世代号：它一变，已渲染页的解码结果
   * 与在途请求全部作废并重取，用户改完倍率/降噪能立刻看到新参数的效果。
   */
  revision: number
}

/** 把异常收敛成一句可读文案；空消息回落到 fallback。 */
export function errorText(error: unknown, fallback: string): string {
  const web = webErrorMessage(error)
  if (web !== null) return web
  if (error instanceof Error && error.message.trim()) return error.message
  if (typeof error === 'string' && error.trim()) return error
  return fallback
}
