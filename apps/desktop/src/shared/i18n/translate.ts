/**
 * 翻译核心：**纯函数**，不持有任何状态、不碰 DOM / Node / Electron。
 *
 * 拆成独立文件是为了能被 `tools/verify-i18n.ts` 直接单元测试：
 * 「回退链」「插值」「复数」这三件事出错的后果都是「界面上露 key / 露 {}」，
 * 靠肉眼看四份 JSON 是查不出来的。
 */

import type { Catalogs, Locale, Vars } from './types'

/**
 * 缺词条时的**首选**回退语言。
 *
 * PRD REQ-08.1 原文：`key 缺失时回退 en → zh-Hans`。之所以不是「回退到最全的那份」，
 * 是因为英文词条是团队唯一的共同可读语言 —— 缺翻译时让人能立刻看懂，比好看重要。
 */
export const FALLBACK_LOCALE: Locale = 'en'

/**
 * 回退链：当前语言 → en → zh-Hans → key 本身。
 *
 * 去重很关键：`zh-Hans` 自己的链不能是 `[zh-Hans, en, zh-Hans]`，
 * 否则查表次数翻倍且顺序语义模糊。
 */
export function fallbackChain(locale: Locale): Locale[] {
  const chain: Locale[] = [locale]
  if (FALLBACK_LOCALE !== locale) chain.push(FALLBACK_LOCALE)
  if (locale !== 'zh-Hans' && FALLBACK_LOCALE !== 'zh-Hans') chain.push('zh-Hans')
  return chain
}

/**
 * `{name}` 插值。
 *
 * 三条刻意的取舍：
 *  1. **未知变量原样保留**（`{foo}` 留着）—— 静默吞掉会让人以为文案里少了一截，
 *     留着 `{foo}` 反而一眼能看出「调用点传错参数名」。
 *  2. **`{{` / `}}` 转义**：文案里要真的写一对大括号时写成 `{{` `}}`。
 *  3. **只替换一遍**：变量值里的 `{}` 不再被二次展开，避免用户输入（书名里带 `{x}`）
 *     把模板撑坏。
 */
export function interpolate(template: string, vars?: Vars): string {
  if (vars === undefined) {
    return template.replace(/\{\{/g, '{').replace(/\}\}/g, '}')
  }
  return template
    // 先把转义对换成两个不会出现在文案里的私用码位，避免被后面的占位符规则吃掉
    .replace(/\{\{/g, '\u0000')
    .replace(/\}\}/g, '\u0001')
    .replace(/\{(\w+)\}/g, (whole, name: string) => {
      const value = vars[name]
      return value === undefined ? whole : String(value)
    })
    .replace(/\u0000/g, '{')
    .replace(/\u0001/g, '}')
}

/**
 * 复数变体键。
 *
 * 约定：`key#one` / `key#other` / `key#few` …（`Intl.PluralRules` 的 category 原样做后缀）。
 * 为什么用 `#` 而不是 `.one`：点分号段是**命名空间**，`shelf.count.one` 会和
 * 真有一层叫 `one` 的层级撞车；`#` 在 key 里不会出现，扫源码的脚本也能一眼区分
 * 「基础 key」与「变体」。
 */
export function pluralKey(key: string, locale: Locale, count: number): string | null {
  if (!Number.isFinite(count)) return null
  let category = 'other'
  try {
    category = new Intl.PluralRules(locale).select(count)
  } catch {
    category = 'other'
  }
  return category === 'other' ? `${key}#other` : `${key}#${category}`
}

/**
 * 按回退链解析出最终模板串。
 *
 * 复数变体的尝试顺序（每个语言依次）：
 *   `<locale>#<category>` → `<locale>#other` → `<locale>` → 下一个语言 …
 * 这样即使日语 / 中文没有 `one` 形态，也不会掉到 key 上。
 */
export function resolveTemplate(
  catalogs: Catalogs,
  locale: Locale,
  key: string,
  vars?: Vars,
): string | undefined {
  const count = vars?.['count']
  const numericCount = typeof count === 'number' ? count : null
  for (const candidate of fallbackChain(locale)) {
    const catalog = catalogs[candidate]
    if (catalog === undefined) continue
    if (numericCount !== null) {
      const variant = pluralKey(key, candidate, numericCount)
      if (variant !== null && typeof catalog[variant] === 'string') return catalog[variant]
      if (typeof catalog[`${key}#other`] === 'string') return catalog[`${key}#other`]
    }
    const direct = catalog[key]
    if (typeof direct === 'string' && direct.length > 0) return direct
  }
  return undefined
}

/**
 * 运行时缺词条告警（开发期）。
 *
 * 回退到 key 本身是硬约束（见 `translate` 注释），但**只有回退不够**：第十二批
 * 主题画廊整组 36 条 key 没进语言包，界面把 `settings.appearance.theme-gallery.icon.clay`
 * 印了整整一个批次才被发现。这里在非生产构建里把「哪个 key 缺了」当场打到控制台，
 * 同一个 key 只报一次，避免一屏几百次刷屏。
 *
 * 生产构建（`NODE_ENV === 'production'`）静默：用户不该在控制台看到开发噪音。
 */
const warnedKeys = new Set<string>()

function isProduction(): boolean {
  // 不直接引用 `process`：这份代码同时被渲染进程（web tsconfig，无 node 类型）打包。
  const runtime = globalThis as { process?: { env?: Record<string, string | undefined> } }
  return runtime.process?.env?.['NODE_ENV'] === 'production'
}

function warnMissingKey(key: string, locale: Locale): void {
  if (typeof console === 'undefined' || typeof console.warn !== 'function') return
  if (isProduction()) return
  if (warnedKeys.has(key)) return
  warnedKeys.add(key)
  console.warn(`[i18n] missing key: ${key} (locale=${locale})`)
}

/**
 * 完整翻译：解析模板 → 插值 → 缺词条时返回 key 本身。
 *
 * 返回 key 而不是空串是**硬约束**（架构 §3.3）：空串会让按钮消失、面板塌陷，
 * 而露出 key 是「看得见的缺陷」，能被验收脚本和用户同时发现。
 */
export function translate(
  catalogs: Catalogs,
  locale: Locale,
  key: string,
  vars?: Vars,
): string {
  const template = resolveTemplate(catalogs, locale, key, vars)
  if (template === undefined) {
    warnMissingKey(key, locale)
    return key
  }
  return interpolate(template, vars)
}
