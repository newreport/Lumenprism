/**
 * i18n 契约类型。
 *
 * 为什么 `Locale` 不放在 `@reader/core/types.ts`：
 *  - core 是**纯领域模型**（书 / 源 / 进度 / 合集），语言不是领域概念；
 *  - 架构 §5.1 已把 i18n 契约钉在 `shared/i18n/types.ts`（三端共享层）。
 *
 * 本文件只放**类型与常量**：`t()` 的实现见 `translate.ts` / `runtime.ts`。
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

/** 四份语言包：每个 `Locale` 都必须有。 */
export type Catalogs = Record<Locale, TranslationMap>

/**
 * 取词条的函数形状。
 *
 * `t` 的返回**永远是字符串**：缺词条回退链走完后仍缺就返回 key 本身
 * （绝不返回空串 —— 空串在界面上表现为「按钮凭空消失」，比露出 key 难查得多）。
 * `vars` 用来做 `{name}` 插值；同时带 `count` 时按 `Intl.PluralRules` 选 `#one` / `#other` 变体。
 */
export type Translator = (key: string, vars?: Vars) => string

/**
 * 语言名（**用该语言自己的写法**，即 endonym）。
 *
 * 语言选择器里绝不能出现「简体中文 / Traditional Chinese / 日本語」混排 ——
 * 用户切到自己不认识的语言时，要能凭「這串字我認得」找回来。
 */
export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  ja: '日本語'
}

/** 判断任意值是否是合法语言标签（文件读出来是 unknown，必须先过一遍）。 */
export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}
