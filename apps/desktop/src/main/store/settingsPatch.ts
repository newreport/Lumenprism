/**
 * 设置 patch 的白名单挑选（纯函数，无 Electron 依赖）。
 *
 * 从 ipc/settings.ts 里拆出来：`verify-theme` / `verify-settings` 要直接断言
 * 「每个 AppSettingsPayload 键都在白名单里」，而那个文件顶层 import 了 electron
 * 的 dialog，纯 node 下 import 会炸。
 *
 * `settings:set` 的白名单是三方契约（main / preload / renderer）：**漏一个字段，
 * 渲染层的写入会被静默丢弃**（改了不生效、没报错、没日志）。新增设置项时这里必须同步。
 * 例外是 `appLockEnabled`：它只能由 AppLockService 在验证 PIN 后修改，故意不在白名单里。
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
  if ('shelfFormat' in raw) patch.shelfFormat = raw['shelfFormat'] as AppSettingsPayload['shelfFormat']
  if ('shelfPageSize' in raw) patch.shelfPageSize = raw['shelfPageSize'] as AppSettingsPayload['shelfPageSize']
  if ('sortKey' in raw) patch.sortKey = raw['sortKey'] as AppSettingsPayload['sortKey']
  if ('sortDir' in raw) patch.sortDir = raw['sortDir'] as AppSettingsPayload['sortDir']
  if ('sidebarCollapsed' in raw) patch.sidebarCollapsed = raw['sidebarCollapsed'] === true
  if ('locale' in raw) patch.locale = raw['locale'] as AppSettingsPayload['locale']
  if ('shelfFormat' in raw) {
    patch.shelfFormat = raw['shelfFormat'] as AppSettingsPayload['shelfFormat']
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
  if ('shelfSceneQuality' in raw) {
    patch.shelfSceneQuality = raw['shelfSceneQuality'] as AppSettingsPayload['shelfSceneQuality']
  }
  if ('explodedGroupBy' in raw) {
    patch.explodedGroupBy = raw['explodedGroupBy'] as AppSettingsPayload['explodedGroupBy']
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
  if ('readerTextRules' in raw) {
    patch.readerTextRules = raw['readerTextRules'] as AppSettingsPayload['readerTextRules']
  }
  if ('appTheme' in raw) patch.appTheme = raw['appTheme'] as AppSettingsPayload['appTheme']
  if ('accentColor' in raw) {
    patch.accentColor = raw['accentColor'] as AppSettingsPayload['accentColor']
  }
  if ('themePlugin' in raw) {
    patch.themePlugin = raw['themePlugin'] as AppSettingsPayload['themePlugin']
  }
  if ('comicWarmth' in raw) patch.comicWarmth = raw['comicWarmth'] as number
  if ('comicBrightness' in raw) patch.comicBrightness = raw['comicBrightness'] as number
  if ('syncEnabled' in raw) patch.syncEnabled = raw['syncEnabled'] === true
  if ('syncUrl' in raw) patch.syncUrl = raw['syncUrl'] as AppSettingsPayload['syncUrl']
  if ('syncDir' in raw) patch.syncDir = raw['syncDir'] as AppSettingsPayload['syncDir']
  if ('syncUser' in raw) patch.syncUser = raw['syncUser'] as AppSettingsPayload['syncUser']
  if ('syncDeviceName' in raw) {
    patch.syncDeviceName = raw['syncDeviceName'] as AppSettingsPayload['syncDeviceName']
  }
  if ('syncIntervalMinutes' in raw) {
    patch.syncIntervalMinutes = raw['syncIntervalMinutes'] as AppSettingsPayload['syncIntervalMinutes']
  }
  if ('syncOnStart' in raw) patch.syncOnStart = raw['syncOnStart'] === true
  if ('aiEnabled' in raw) patch.aiEnabled = raw['aiEnabled'] === true
  if ('aiProvider' in raw) patch.aiProvider = raw['aiProvider'] as AppSettingsPayload['aiProvider']
  if ('aiBaseUrl' in raw) patch.aiBaseUrl = raw['aiBaseUrl'] as AppSettingsPayload['aiBaseUrl']
  if ('aiModel' in raw) patch.aiModel = raw['aiModel'] as AppSettingsPayload['aiModel']
  if ('translationBudgetChars' in raw)
    patch.translationBudgetChars =
      raw['translationBudgetChars'] as AppSettingsPayload['translationBudgetChars']
  if ('comicOcrEnabled' in raw) patch.comicOcrEnabled = raw['comicOcrEnabled'] === true
  if ('comicOcrLanguage' in raw)
    patch.comicOcrLanguage = raw['comicOcrLanguage'] as AppSettingsPayload['comicOcrLanguage']
  if ('dictionaryDir' in raw) {
    patch.dictionaryDir = raw['dictionaryDir'] as AppSettingsPayload['dictionaryDir']
  }
  if ('ttsEngine' in raw) patch.ttsEngine = raw['ttsEngine'] as AppSettingsPayload['ttsEngine']
  if ('ttsEdgeVoice' in raw) patch.ttsEdgeVoice = raw['ttsEdgeVoice'] as string
  if ('ttsOpenAiBaseUrl' in raw) patch.ttsOpenAiBaseUrl = raw['ttsOpenAiBaseUrl'] as string
  if ('ttsOpenAiModel' in raw) patch.ttsOpenAiModel = raw['ttsOpenAiModel'] as string
  if ('ttsOpenAiVoice' in raw) patch.ttsOpenAiVoice = raw['ttsOpenAiVoice'] as string
  if ('opdsServerEnabled' in raw) patch.opdsServerEnabled = raw['opdsServerEnabled'] === true
  if ('opdsPort' in raw) patch.opdsPort = raw['opdsPort'] as number
  if ('opdsBind' in raw) patch.opdsBind = raw['opdsBind'] as AppSettingsPayload['opdsBind']
  if ('opdsRequireAuth' in raw) patch.opdsRequireAuth = raw['opdsRequireAuth'] === true
  if ('opdsUser' in raw) patch.opdsUser = raw['opdsUser'] as string
  if ('notesObsidianDir' in raw) patch.notesObsidianDir = raw['notesObsidianDir'] as string
  if ('notesNotionEnabled' in raw) patch.notesNotionEnabled = raw['notesNotionEnabled'] === true
  if ('notesNotionParentId' in raw) {
    patch.notesNotionParentId = raw['notesNotionParentId'] as string
  }
  // 局域网 Web 访问：只搬值，端口 / bind / accessMode 的夹取统一在 sanitizeSettings。
  if ('webServerEnabled' in raw) patch.webServerEnabled = raw['webServerEnabled'] === true
  if ('webPort' in raw) patch.webPort = raw['webPort'] as number
  if ('webBind' in raw) patch.webBind = raw['webBind'] as AppSettingsPayload['webBind']
  if ('webAccessMode' in raw) {
    patch.webAccessMode = raw['webAccessMode'] === 'readonly' ? 'readonly' : 'full'
  }
  /*
   * appLockEnabled 故意不在白名单里：它只能由 AppLockService 在验证 PIN 后修改。
   * 若允许通用 settings:set 直接写，任何拿到渲染层执行权的脚本都能绕过 PIN 关锁。
   */
  return patch
}

/** 设置键的白名单。新增设置项时必须加到这里，否则 `pickSettingsPatch` 会丢掉它。 */
export const SETTINGS_PATCH_KEYS: ReadonlyArray<keyof AppSettingsPayload> = [
  'cacheDir',
  'shelfFormat',
  'sortKey',
  'sortDir',
  'sidebarCollapsed',
  'locale',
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
  'shelfSceneQuality',
  'explodedGroupBy',
  'folderCardCover',
  'autoReadEnabled',
  'autoReadComicIntervalMs',
  'autoReadNovelIntervalMs',
  'folderNamePattern',
  'readerTextRules',
  'appTheme',
  'accentColor',
  'themePlugin',
  'comicWarmth',
  'comicBrightness',
  'syncEnabled',
  'syncUrl',
  'syncDir',
  'syncUser',
  'syncDeviceName',
  'syncIntervalMinutes',
  'syncOnStart',
  'aiEnabled',
  'aiProvider',
  'aiBaseUrl',
  'aiModel',
  'translationBudgetChars',
  'comicOcrEnabled',
  'comicOcrLanguage',
  'dictionaryDir',
  'ttsEngine',
  'ttsEdgeVoice',
  'ttsOpenAiBaseUrl',
  'ttsOpenAiModel',
  'ttsOpenAiVoice',
  'opdsServerEnabled',
  'opdsPort',
  'opdsBind',
  'opdsRequireAuth',
  'opdsUser',
  'notesObsidianDir',
  'notesNotionEnabled',
  'notesNotionParentId',
  'webServerEnabled',
  'webPort',
  'webBind',
  'webAccessMode'
]
