/**
 * i18n 契约类型。
 *
 * 为什么 `Locale` 不放在 `@reader/core/types.ts`：
 *  - core 是**纯领域模型**（书 / 源 / 进度 / 合集），语言不是领域概念；
 *  - 架构 §5.1 已把 i18n 契约钉在 `shared/i18n/types.ts`（三端共享层）。
 * 任务表里「Locale 进 core」与 §5.1 冲突，按 §5.1 走。
 *
 * 这里**只有类型与常量**，`t()` 实现属于 M4.1，不要提前塞进来：
 * 现在任何一个渲染入口都还没接 i18n，先放实现会变成没人用的死代码。
 */

/** 支持的界面语言。值就是 BCP 47 标签，可直接喂 `Intl`。 */
export type Locale = 'en' | 'zh-Hans' | 'zh-Hant' | 'ja'

/**
 * 语言白名单，运行时校验用。
 *
 * `as const satisfies` 保证两件事同时成立：字面量类型不丢（类型层面可推导），
 * 且元素必须真的是 `Locale` —— 以后有人加语言忘了改 `Locale` 会当场编译报错。
 */
export const LOCALES = ['en', 'zh-Hans', 'zh-Hant', 'ja'] as const satisfies readonly Locale[]

/** 一个语言包的形状：文案键 → 译文。键用点分命名（'shelf.empty'）。 */
export type TranslationMap = Record<string, string>

/** 插值变量。数字也允许，省得调用方到处 String()。 */
export type Vars = Record<string, string | number>

/** 判断任意值是否是合法语言标签（文件读出来是 unknown，必须先过一遍）。 */
export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}
