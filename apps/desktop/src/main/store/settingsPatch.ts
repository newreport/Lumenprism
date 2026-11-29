/**
 * 设置 patch 的白名单挑选（纯函数，无 Electron 依赖）。
 *
 * 从 ipc/settings.ts 里拆出来：`verify-theme` / `verify-settings` 要直接断言
 * 「每个 AppSettingsPayload 键都在白名单里」，而那个文件顶层 import 了 electron
 * 的 dialog，纯 node 下 import 会炸。
 *
 * `settings:set` 的白名单是三方契约（main / preload / renderer）：**漏一个字段，
 * 渲染层的写入会被静默丢弃**（改了不生效、没报错、没日志）。新增设置项时这里必须同步。
 * 这里只搬值、不校验 —— 校验统一在 SettingsStore.sanitizeSettings。
 */

import type { AppSettingsPayload } from '../../shared/ipc'

export function pickSettingsPatch(patchArg: unknown): Partial<AppSettingsPayload> {
  if (typeof patchArg !== 'object' || patchArg === null) throw new Error('参数 patch 无效')
  const raw = patchArg as Record<string, unknown>
  const patch: Partial<AppSettingsPayload> = {}
  if ('cacheDir' in raw) {
    patch.cacheDir = typeof raw['cacheDir'] === 'string' && (raw['cacheDir'] as string).length > 0 ? (raw['cacheDir'] as string) : null
  }
  if ('viewMode' in raw) patch.viewMode = raw['viewMode'] as AppSettingsPayload['viewMode']
  if ('sortKey' in raw) patch.sortKey = raw['sortKey'] as AppSettingsPayload['sortKey']
  if ('sortDir' in raw) patch.sortDir = raw['sortDir'] as AppSettingsPayload['sortDir']
  if ('sidebarCollapsed' in raw) patch.sidebarCollapsed = raw['sidebarCollapsed'] === true
  if ('locale' in raw) patch.locale = raw['locale'] as AppSettingsPayload['locale']
  if ('directoryLayout' in raw) {
    patch.directoryLayout = raw['directoryLayout'] as AppSettingsPayload['directoryLayout']
  }
  if ('readerZoom' in raw) patch.readerZoom = raw['readerZoom'] as AppSettingsPayload['readerZoom']
  if ('comicDirection' in raw) {
    patch.comicDirection = raw['comicDirection'] as AppSettingsPayload['comicDirection']
  }
  if ('novelDirection' in raw) {
    patch.novelDirection = raw['novelDirection'] as AppSettingsPayload['novelDirection']
  }
  if ('novelFontSize' in raw) {
    patch.novelFontSize = raw['novelFontSize'] as AppSettingsPayload['novelFontSize']
  }
  if ('novelTheme' in raw) patch.novelTheme = raw['novelTheme'] as AppSettingsPayload['novelTheme']
  if ('pageTurnAnimation' in raw) {
    patch.pageTurnAnimation = raw['pageTurnAnimation'] as AppSettingsPayload['pageTurnAnimation']
  }
  if ('groupCollapse' in raw) {
    patch.groupCollapse = raw['groupCollapse'] as AppSettingsPayload['groupCollapse']
  }
  if ('continuousScope' in raw) {
    patch.continuousScope = raw['continuousScope'] as AppSettingsPayload['continuousScope']
  }
  if ('shelfCardScale' in raw) {
    patch.shelfCardScale = raw['shelfCardScale'] as AppSettingsPayload['shelfCardScale']
  }
  if ('coverSizeMode' in raw) {
    patch.coverSizeMode = raw['coverSizeMode'] as AppSettingsPayload['coverSizeMode']
  }
  if ('folderCardCover' in raw) {
    patch.folderCardCover = raw['folderCardCover'] === true
  }
  if ('autoReadEnabled' in raw) {
    patch.autoReadEnabled = raw['autoReadEnabled'] === true
  }
  if ('autoReadComicIntervalMs' in raw) {
    patch.autoReadComicIntervalMs =
      raw['autoReadComicIntervalMs'] as AppSettingsPayload['autoReadComicIntervalMs']
  }
  if ('autoReadNovelIntervalMs' in raw) {
    patch.autoReadNovelIntervalMs =
      raw['autoReadNovelIntervalMs'] as AppSettingsPayload['autoReadNovelIntervalMs']
  }
  if ('folderNamePattern' in raw) {
    patch.folderNamePattern = raw['folderNamePattern'] as AppSettingsPayload['folderNamePattern']
  }
  if ('appTheme' in raw) patch.appTheme = raw['appTheme'] as AppSettingsPayload['appTheme']
  if ('accentColor' in raw) {
    patch.accentColor = raw['accentColor'] as AppSettingsPayload['accentColor']
  }
  if ('comicWarmth' in raw) patch.comicWarmth = raw['comicWarmth'] as number
  if ('comicBrightness' in raw) patch.comicBrightness = raw['comicBrightness'] as number
  return patch
}

/** 设置键的白名单。新增设置项时必须加到这里，否则 `pickSettingsPatch` 会丢掉它。 */
export const SETTINGS_PATCH_KEYS: ReadonlyArray<keyof AppSettingsPayload> = [
  'cacheDir',
  'viewMode',
  'sortKey',
  'sortDir',
  'sidebarCollapsed',
  'locale',
  'directoryLayout',
  'readerZoom',
  'comicDirection',
  'novelDirection',
  'novelFontSize',
  'novelTheme',
  'pageTurnAnimation',
  'groupCollapse',
  'continuousScope',
  'shelfCardScale',
  'coverSizeMode',
  'folderCardCover',
  'autoReadEnabled',
  'autoReadComicIntervalMs',
  'autoReadNovelIntervalMs',
  'folderNamePattern',
  'appTheme',
  'accentColor',
  'comicWarmth',
  'comicBrightness'
]
