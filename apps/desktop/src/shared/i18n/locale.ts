/**
 * 系统语言 → 应用语言的**纯函数**映射（PRD REQ-08.6）。
 *
 * 为什么要「注入」检测结果而不是在 settingsStore 里直接调 `app.getLocale()`：
 * `settingsStore` 会被 `tools/verify-*.ts` 在**纯 node** 下 import，
 * 一旦它顶层 import electron 就整条验证链直接炸。
 * 所以检测函数由 main/index.ts 注入，这里只保留可单测的纯逻辑。
 *
 * 规则（REQ-08.6 原文）：
 *   简体（zh-CN / zh-SG / zh-Hans*） → zh-Hans
 *   繁体（zh-TW / zh-HK / zh-MO / zh-Hant*） → zh-Hant
 *   日语（ja*）                      → ja
 *   其它一切                         → en
 */

import type { Locale } from './types'

/**
 * 把任意系统语言标签转成本应用支持的 `Locale`。
 *
 * @param systemLocale 例如 `app.getLocale()` 的返回值：`zh-CN`、`zh-TW`、`ja-JP`、`en-US`
 *
 * 注意判断顺序：先看 `hant` 再看地区码 —— `zh-Hant-TW` 这类标签里两者都命中，
 * 结论一致；但 `zh-Hans-HK`（极少见）会落到「繁体」，因为地区优先于文字，
 * 这与系统对用户的呈现习惯一致。
 */
export function detectLocaleFrom(systemLocale: string): Locale {
  const tag = typeof systemLocale === 'string' ? systemLocale.toLowerCase().trim() : ''

  if (tag.startsWith('zh')) {
    // 繁体：显式 hant，或港澳台地区码
    if (tag.includes('hant') || /(^|[-_])(tw|hk|mo)([-_]|$)/.test(tag)) return 'zh-Hant'
    return 'zh-Hans'
  }
  if (tag.startsWith('ja')) return 'ja'
  return 'en'
}
