import { t } from './i18n'
import { isWebMode } from './webMode'

/**
 * Web 模式下把桥打标的网络失败换成可读文案。
 *
 * 浏览器里 `fetch` 失败时 `error.message` 是 `Failed to fetch` 这类英文技术文案，
 * 直接展示给用户等于没解释；桥给它打了 `error.code = 'LP_WEB_OFFLINE'`（常量出处
 * 在 `apps/desktop/src/preload/web/electron.ts` 的 `LP_WEB_ERROR_CODES`，渲染层
 * 不能 import preload，所以这里硬编码字面量）。
 *
 * 桌面端永远拿不到这个 code，`isWebMode()` 也为 false —— 桌面行为不变。
 *
 * @returns 需要替换的文案；不属于这种情况时返回 null（调用方照原逻辑走）
 */
export function webErrorMessage(error: unknown): string | null {
  if (!isWebMode()) return null
  if (typeof error !== 'object' || error === null) return null
  if ((error as { code?: unknown }).code !== 'LP_WEB_OFFLINE') return null
  return t('web.offline')
}
