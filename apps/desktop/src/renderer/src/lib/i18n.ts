/**
 * 渲染层的 i18n 入口：把共享层的运行时接到 React 上。
 *
 * 两种取词方式，按场景选：
 *  - **整棵组件树**：直接 `t(...)`。根组件（`App`）用 `useLocale()` 订阅了运行时，
 *    而当前组件树没有 `React.memo` 节点 —— 一次 `setLocale()` 就会整树重渲染，
 *    所以组件里读 `t()` 拿到的已经是新语言。
 *  - **需要独立订阅的子树**：`const t = useT()`（设置栏、语言选择器就走这条）。
 *    以后给某个子树加 `React.memo` 时，那棵子树必须改用 `useT()`，否则切语言后
 *    它会停在旧文案。
 *  - **非组件**（store action、`lib/*`、事件回调）：直接 `t(...)` ——
 *    读模块当前语言，切语言后新产生的文案自然是新语言。
 */

import { useMemo, useSyncExternalStore } from 'react'
import {
  applyLocale as applySharedLocale,
  getLocale,
  subscribeLocale,
  t as runtimeT,
} from '../../../shared/i18n'
import type { Locale, Translator, Vars } from '../../../shared/i18n'

export { t, tIn, hasKey, LOCALES, LOCALE_LABELS, isLocale } from '../../../shared/i18n'
export type { Locale, Translator, Vars } from '../../../shared/i18n'

/**
 * 订阅当前界面语言的 hook。
 *
 * `useSyncExternalStore` 而不是 Context：语言是**全局单例**，
 * Context 需要一个 Provider 包住整棵树，而 `t()` 还得在非组件代码里用 ——
 * 两套真相一定会漂。这里语言只有一处，组件只是「订阅者」。
 */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale)
}

/**
 * 需要独立订阅语言的组件用 `t`。
 *
 * 返回值随语言变化而变（依赖 `locale`），因此拿它渲染的文案一定跟着切。
 * 用 `useMemo` 保证同一语言下 `t` 的引用稳定：把它塞进 `useEffect` 依赖数组时
 * 不会每帧重跑。普通组件可以直接用模块级 `t()`（根组件已订阅）。
 */
export function useT(): Translator {
  const locale = useLocale()
  return useMemo<Translator>(
    () => (key: string, vars?: Vars) => {
      // 切语言的同一个 tick 里 useSyncExternalStore 已给出新 locale；
      // 这里仍然走运行时（保持单一真相），locale 只是用来触发 memo 失效。
      void locale
      return runtimeT(key, vars)
    },
    [locale],
  )
}

/**
 * 把 store 里的语言推给运行时（`<html lang>` 也一并更新）。
 *
 * 只在两处调用：启动加载完设置之后、以及用户切换语言时。
 * 幂等 —— 同值不通知订阅者，所以可以放心多调。
 */
export function applyLocale(locale: Locale): void {
  applySharedLocale(locale)
}
