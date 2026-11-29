/**
 * IPC 域：设置与缓存目录。
 *
 * `settings:set` 的白名单是三方契约（main / preload / renderer）：**漏一个字段，
 * 渲染层的写入会被静默丢弃**（改了不生效、没报错、没日志）。新增设置项时这里必须同步。
 * 这里只搬值、不校验 —— 校验统一在 SettingsStore.sanitizeSettings。
 */

import { dialog } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { AppSettingsPayload, CacheInfo, CacheMoveResult } from '../../shared/ipc'
import { IPC } from '../../shared/ipc'
import { cacheSize } from '../store/cacheRoot'
import { messageOf, requireString, type IpcContext, type IpcHandle } from './shared'

/** 缓存搬迁时的最大文件数：超过这个量级说明用户指错了目录 */
const CACHE_MOVE_MAX_FILES = 200000
/** 统计缓存体积时的最大递归深度（covers / remote 在第一、二层，够用） */
const CACHE_SIZE_DEPTH = 3

/**
 * 从渲染层 patch 里挑出 settings 白名单字段。
 *
 * 拆成纯函数是为了能被 `verify-settings` 直接断言「每个 AppSettingsPayload 键都在白名单里」——
 * 以前它埋在 1100 行的 handler 里，漏字段只能靠用户发现。
 */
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
  'folderNamePattern'
]

async function cacheInfoOf(cacheRoot: IpcContext['cacheRoot']): Promise<CacheInfo> {
  const stat = await cacheSize(cacheRoot.cacheDir, CACHE_SIZE_DEPTH)
  return {
    cacheDir: cacheRoot.cacheDir,
    coversDir: cacheRoot.coversDir,
    remoteDir: cacheRoot.remoteDir,
    isCustom: cacheRoot.isCustom,
    source: cacheRoot.source,
    fileCount: stat.count,
    totalBytes: stat.bytes,
    warning: cacheRoot.warning,
  }
}

export function registerSettingsHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { settings, cacheRoot } = context
  const { handle } = ipc

  handle(IPC.settingsGet, (): AppSettingsPayload => settings.get())

  handle(IPC.settingsSet, (patchArg): AppSettingsPayload => settings.patch(pickSettingsPatch(patchArg)))

  handle(IPC.cacheInfo, async (): Promise<CacheInfo> => cacheInfoOf(cacheRoot))

  handle(IPC.cacheChoose, async () => {
    const result = await dialog.showOpenDialog({
      title: '选择缓存目录',
      buttonLabel: '使用此目录',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    if (picked === undefined || picked.length === 0) return null
    return path.resolve(picked)
  })

  /**
   * 搬迁缓存到新目录。
   *
   * 缓存是可再生数据，所以搬迁失败**不影响书库**：
   * 最坏情况是新目录没拷全，封面下次重新抽一遍就行。
   * 因此这里走「复制 → 校验文件数 → 切设置」，而不是「移动」（移动失败会丢缓存）。
   */
  handle(IPC.cacheMove, async (targetArg): Promise<CacheMoveResult> => {
    const target = requireString(targetArg, 'targetDir')
    const targetDir = path.resolve(target)
    const sourceDir = cacheRoot.cacheDir
    if (targetDir === sourceDir) {
      return { ok: true, cacheDir: sourceDir, copiedFiles: 0, copiedBytes: 0, warnings: [] }
    }

    const warnings: string[] = []
    let copiedFiles = 0
    let copiedBytes = 0
    try {
      await fsp.mkdir(targetDir, { recursive: true })
      const entries = await fsp.readdir(sourceDir, { withFileTypes: true })
      if (entries.length > CACHE_MOVE_MAX_FILES) {
        warnings.push(`源缓存文件过多（${entries.length}），已跳过搬迁`)
      } else {
        for (const entry of entries) {
          const from = path.join(sourceDir, entry.name)
          const to = path.join(targetDir, entry.name)
          try {
            await fsp.cp(from, to, { recursive: true, force: true })
            copiedFiles += 1
          } catch (error) {
            warnings.push(`复制 ${entry.name} 失败：${messageOf(error)}`)
          }
        }
        // 统计体积只用于回报给用户，不作为成功判据
        const stat = await cacheSize(targetDir, CACHE_SIZE_DEPTH)
        copiedBytes = stat.bytes
      }
    } catch (error) {
      warnings.push(`缓存搬迁失败：${messageOf(error)}`)
    }

    // 设置先切：新目录成为缓存根。旧目录保留（不删用户数据）
    settings.patch({ cacheDir: targetDir })
    return { ok: warnings.length === 0, cacheDir: targetDir, copiedFiles, copiedBytes, warnings }
  })

  handle(IPC.cacheClear, async (): Promise<CacheInfo> => {
    // 只清 covers 与 remote 两个子目录，保留根目录本身
    for (const dir of [cacheRoot.coversDir, cacheRoot.remoteDir]) {
      try {
        await fsp.rm(dir, { recursive: true, force: true })
      } catch (error) {
        console.warn('[cache] 清理失败：', error)
      }
    }
    const stat = await cacheSize(cacheRoot.cacheDir, CACHE_SIZE_DEPTH)
    return {
      cacheDir: cacheRoot.cacheDir,
      coversDir: cacheRoot.coversDir,
      remoteDir: cacheRoot.remoteDir,
      isCustom: cacheRoot.isCustom,
      source: cacheRoot.source,
      fileCount: stat.count,
      totalBytes: stat.bytes,
      warning: null,
    }
  })
}
