/**
 * 插件的**声明式 UI schema**（架构 §2.11）。
 *
 * 核心原则：插件不碰 DOM、不碰 React，只交一份数据描述「我要一个这样的设置项」，
 * 宿主负责渲染。好处是可校验、可搜索、可统一套主题，插件也无法注入任意代码。
 *
 * 本文件只有类型，没有渲染实现 —— 设置页在 M5.3 落地。
 */

import type { Locale } from '../i18n/types'

/** 一个配置项能存的值。对象不在内：插件配置要能被 JSON 直接落盘且可比较。 */
export type PluginConfigValue = string | number | boolean | string[] | null

/** 设置项的控件类型。 */
export type PluginSettingType = 'number' | 'boolean' | 'string' | 'select'

/**
 * 本地化文案：至少给一个语言的键。
 *
 * 用 `Partial` 而不是要求全语言：插件作者只写自己会的语言，
 * 缺的由宿主回退（回退链在 M4.1 定义，通常是 zh-Hans → en）。
 */
export type LocalizedText = Partial<Record<Locale, string>>

/** 单个设置项。字段按 `type` 分为三组，互不干扰。 */
export interface PluginSettingSchema {
  /** 配置键。同一插件内唯一，落盘时就是它在 JSON 里的键名。 */
  key: string
  type: PluginSettingType
  /** 归属分组 id，对应 `PluginSettingsGroup.id`；宿主按它分节渲染。 */
  group: string
  title: LocalizedText
  description?: LocalizedText

  // ── type === 'number' ──
  min?: number
  max?: number
  /** 步进值。不填由宿主按 1 处理。 */
  step?: number
  /** 小数位数。不填按整数处理。 */
  precision?: number

  // ── type === 'select' ──
  options?: { value: string; label: LocalizedText }[]

  // ── type === 'string' ──
  placeholder?: LocalizedText
  maxLength?: number

  /**
   * 默认值。**必填**。
   *
   * 不是可选的：配置缺失时宿主拿它补，界面才不会出现「空行 / undefined」。
   * 让它是必填，插件作者在写的时候就不得不把默认行为想清楚 ——
   * 这比运行时兜底更省事。
   */
  default: PluginConfigValue
}

/** 设置页里的一节。`order` 小的排前面，不填按声明顺序。 */
export interface PluginSettingsGroup {
  id: string
  title: LocalizedText
  description?: LocalizedText
  order?: number
}

// ── 声明式控件集（PRD §6.3 / REQ-11.9）────────────────────────────────────
//
// 为什么是「控件枚举」而不是「插件返回 React 组件」：让插件返回组件 = 把 React 交给第三方
// 代码 = 任意代码执行（能读 window.reader、能改 DOM、能把任何东西发出去）。声明式 schema
// 让插件**只能表达"要显示什么"，不能表达"要执行什么代码"** —— 交互一律通过 `command`
// 回传到沙箱执行，渲染层永远不执行插件提供的函数。
//
// 控件集刻意保持封闭：渲染层只需实现这 10 个，插件也不能要求宿主实现新控件。

/**
 * 一个声明式控件。
 *
 * 每个带 `command` 的控件都是「用户操作 → 宿主把 command 回传沙箱」，宿主只负责显示
 * 与收集输入；插件拿不到任何事件回调，也拿不到 DOM 节点。
 */
export type WidgetSchema =
  | { type: 'text'; text: LocalizedText; tone?: 'default' | 'muted' | 'danger' }
  | { type: 'heading'; text: LocalizedText; level?: 1 | 2 | 3 }
  | {
      type: 'button'
      id: string
      label: LocalizedText
      command: string
      style?: 'primary' | 'ghost' | 'danger'
      disabled?: boolean
    }
  | {
      type: 'input'
      id: string
      label: LocalizedText
      value?: string
      placeholder?: LocalizedText
      command?: string
    }
  | { type: 'checkbox'; id: string; label: LocalizedText; checked: boolean; command?: string }
  | { type: 'progress'; id: string; label?: LocalizedText; value: number; max?: number }
  | {
      type: 'list'
      id: string
      items: { id: string; title: LocalizedText; subtitle?: LocalizedText }[]
    }
  | {
      type: 'table'
      id: string
      // ⚠️ 注意列名是 `title` 而不是 PRD §6.3 示例代码里的 `label`：
      // schema 是契约，types 里这两种写法只能留一个，这里以 §6.1 / 本类型定义为准。
      columns: { key: string; title: LocalizedText }[]
      rows: LocalizedText[][]
    }
  | { type: 'separator' }
  | { type: 'spacer'; size?: number }

/**
 * 一个面板的内容：标题 + 一串控件。
 *
 * `id` 与 manifest 的 `contributes.panels[].id` 对应 —— 宿主按 id 找到挂载点，
 * 插件推上来的数据才有地方落。
 */
export interface WidgetPanelSchema {
  id: string
  title: LocalizedText
  widgets: WidgetSchema[]
}
