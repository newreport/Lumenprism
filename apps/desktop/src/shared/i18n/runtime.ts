/**
 * i18n 运行时：持有「当前语言」，并把 `t()` 接到四份语言包上。
 *
 * 状态是**模块级单例**，因为三端各有一份模块实例：
 *  - renderer：启动时按 `settings.json` 的 locale 调 `setLocale()`，切换语言时再调一次；
 *  - main：`SettingsStore` 起来后调一次，之后随设置变更同步。
 * 两边不共享内存（不同 realm），但共享**同一套语言包**，所以词条永远一致。
 *
 * 为什么不用 React Context 做唯一真相：`t()` 还要在**非组件**代码里用
 * （store 里的 toast、`lib/format.ts`、主进程的对话框标题）。
 * Context 只能服务组件，两套真相一定会漂。这里用「模块状态 + useSyncExternalStore」
 * 的经典组合：非组件直接 `t()`，组件用 `useT()` 订阅语言变化。
 */

import { LOCALES } from './types'
import type { Catalogs, Locale, Translator, Vars } from './types'
import { detectLocaleFrom } from './locale'
import { translate } from './translate'

import en from './locales/en.json'
import zhHans from './locales/zh-Hans.json'
import zhHant from './locales/zh-Hant.json'
import ja from './locales/ja.json'

/**
 * 四份语言包。
 *
 * 用**静态 import** 而不是 fs 读盘 / fetch：主进程、渲染层、验证脚本三种运行环境
 * 里路径规则都不一样，静态 import 是唯一在三种环境下都成立的方式，
 * 也让打包器能把词条摇进产物（不会出现「装了包却没带词条」）。
 */
export const CATALOGS: Catalogs = {
  en: en as Record<string, string>,
  'zh-Hans': zhHans as Record<string, string>,
  'zh-Hant': zhHant as Record<string, string>,
  ja: ja as Record<string, string>,
}

/**
 * 模块初始化时的语言：能拿到 `navigator.language` 就先按它检测
 * （渲染层首帧就接近系统语言，避免「先英文再跳中文」的闪动）；
 * 主进程没有 navigator，退回 en，随后由 `setLocale(settings.locale)` 覆盖。
 */
function initialLocale(): Locale {
  try {
    const tag = typeof navigator !== 'undefined' && typeof navigator.language === 'string'
      ? navigator.language
      : ''
    if (tag.length > 0) return detectLocaleFrom(tag)
  } catch {
    // navigator 被策略禁用：退回 en，等 setLocale 覆盖
  }
  return 'en'
}

let currentLocale: Locale = initialLocale()

const listeners = new Set<() => void>()

/** 已经报过缺失的 key；集合本身保证「一个 key 只吵一次」，不刷爆控制台。 */
const reportedMissing = new Set<string>()

/** 关掉缺失报告（验证脚本 / 主进程退出阶段用）。 */
let missingKeyReporting = true

export function setMissingKeyReporting(enabled: boolean): void {
  missingKeyReporting = enabled
}

export function getLocale(): Locale {
  return currentLocale
}

/** 订阅语言变化（`useSyncExternalStore` 的 subscribe 签名）。 */
export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 切换语言。**非法值直接忽略**（保持当前语言），不抛错 ——
 * 它可能来自手改的 settings.json 或插件的越界调用，不该让界面崩掉。
 *
 * @returns 是否真的发生了变化（供调用方决定要不要落盘）
 */
export function setLocale(next: Locale): boolean {
  if (!(LOCALES as readonly string[]).includes(next)) return false
  if (next === currentLocale) return false
  currentLocale = next
  // 语言变了，之前报过的缺失 key 可能已经有翻译了：清一遍让下一轮重新报，
  // 否则「切到日语后发现某些词条缺失」这类问题在控制台里永远看不见。
  reportedMissing.clear()
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      // 一个订阅者抛错不能让其它组件收不到语言变化
      console.error('[i18n] locale listener failed', error)
    }
  }
  return true
}

/**
 * 取词条。缺词条时返回 key 本身，并在**首次**缺失时打一条警告。
 *
 * 警告里带 key 而不是「缺翻译」三个字：开发者要的是能直接 grep 到源码位置的东西。
 */
export const t: Translator = (key: string, vars?: Vars): string => {
  const text = translate(CATALOGS, currentLocale, key, vars)
  if (text === key && missingKeyReporting && !reportedMissing.has(key)) {
    reportedMissing.add(key)
    console.warn(`[i18n] missing key: ${key} (locale=${currentLocale})`)
  }
  return text
}

/** 指定语言取词条（不进模块状态；给「导出报告」「预览」这类场景用）。 */
export function tIn(locale: Locale, key: string, vars?: Vars): string {
  return translate(CATALOGS, locale, key, vars)
}

/** 某个 key 是否在**当前语言**（走完回退链）里有译文。 */
export function hasKey(key: string): boolean {
  return t(key) !== key
}

/**
 * 切换语言 + 同步 `<html lang>`。
 *
 * 为什么 DOM 同步放在共享层：它必须和 `setLocale` **在同一次调用里**完成，
 * 否则会出现「文案已经是日语、断词/字体栈还是英文」的一帧；
 * 而渲染层与 store 都只调这一个函数，就不需要各自记得补 DOM。
 *
 * 没有 DOM 的环境（主进程 / 验证脚本）会安全跳过 —— 这不是 error 路径，
 * 所以不用 try/catch 包整个函数，只用可选链判断存在性。
 */
export function applyLocale(next: Locale): void {
  setLocale(next)
  const doc = (globalThis as {
    document?: { documentElement?: { lang: string; dataset?: Record<string, string> } }
  }).document
  const root = doc?.documentElement
  if (root !== undefined && root !== null) {
    if (root.lang !== next) root.lang = next
    if (root.dataset !== undefined && root.dataset['locale'] !== next) root.dataset['locale'] = next
  }
}

/** 已报缺失的 key 快照（诊断用；验证脚本也会读它）。 */
export function reportedMissingKeys(): string[] {
  return [...reportedMissing]
}

/**
 * `Intl` 用的语言标签。
 *
 * `zh-Hans` / `zh-Hant` 本身就是合法 BCP 47 标签，直接传给 Intl 即可
 * （Chromium / Node 的 ICU 都认），不需要映射成 `zh-CN` / `zh-TW`。
 */
export function localeTag(locale: Locale = currentLocale): string {
  return locale
}
