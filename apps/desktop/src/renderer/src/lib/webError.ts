import { t } from './i18n'
import { isWebMode } from './webMode'

/**
 * Web 模式下把桥打标的网络失败换成可读文案。
 *
 * 桥现在**已经**把 `error.message` 换成了可读文案（按 `<html data-locale>` 取语言），
 * 所以渲染层直接展示 `error.message` 的那二十多处不用再逐个改造。这里保留按 `code`
 * 兜底映射：文案以渲染层自己的语言包为准（`t()` 走当前语言），与界面语言必然一致。
 *
 * 桥打标用的是 `error.code = 'LP_WEB_OFFLINE'`（常量出处在
 * `apps/desktop/src/preload/web/electron.ts` 的 `LP_WEB_ERROR_CODES`，渲染层
 * 不能 import preload，所以这里硬编码字面量）。
 *
 * 桌面端永远拿不到这个 code，`isWebMode()` 也为 false —— 桌面行为不变。
 *
 * @returns 需要替换的文案；不属于这种情况时返回 null（调用方照原逻辑走）
 */
export function webErrorMessage(error: unknown): string | null {
  if (!isWebMode()) return null
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  if (code === 'LP_WEB_OFFLINE') return t('web.offline')
  // 只读模式拦截：服务端 dispatch 抛 WebReadOnlyError（code 随 HTTP body 透传）。
  if (code === 'LP_WEB_READONLY') return t('web.readonly-blocked')
  return null
}
