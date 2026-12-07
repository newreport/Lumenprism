/**
 * IPC 域：设置与缓存目录。
 *
 * 这里只搬值、不校验 —— 校验统一在 SettingsStore.sanitizeSettings。
 * `settings:set` 的白名单见 store/settingsPatch.ts。
 */

import { app, BrowserWindow, dialog } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { AppSettingsPayload, CacheInfo, CacheMoveResult } from '../../shared/ipc'
import { IPC } from '../../shared/ipc'
import { cacheSize } from '../store/cacheRoot'
import { pickSettingsPatch } from '../store/settingsPatch'
import { messageOf, requireString, type IpcContext, type IpcHandle } from './shared'
import { t } from '../../shared/i18n'

/* 设置白名单是纯函数、不依赖 Electron，放在 store/settingsPatch.ts（验证脚本在纯 node
 * 下能直接 import 断言）。这里原样再导出，调用方的 import 路径不用改。 */
export { SETTINGS_PATCH_KEYS, pickSettingsPatch } from '../store/settingsPatch'

/** 缓存搬迁时的最大文件数：超过这个量级说明用户指错了目录 */
const CACHE_MOVE_MAX_FILES = 200000
/** 统计缓存体积时的最大递归深度（covers / remote 在第一、二层，够用） */
const CACHE_SIZE_DEPTH = 3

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

  handle(IPC.settingsSet, (patchArg): AppSettingsPayload => {
    const next = settings.patch(pickSettingsPatch(patchArg))
    // 主进程的语言已经在 patch 里同步了；窗口标题（任务栏 / 辅助工具会读）也跟着换
    for (const window of BrowserWindow.getAllWindows()) window.setTitle(t('app.title'))
    return next
  })

  handle(IPC.cacheInfo, async (): Promise<CacheInfo> => cacheInfoOf(cacheRoot))

  handle(IPC.cacheChoose, async () => {
    const result = await dialog.showOpenDialog({
      title: t('dialog.choose-cache-dir'),
      buttonLabel: t('dialog.use-this-folder'),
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
    /*
     * 只改设置不够：bootstrap 时的 cacheRoot、封面协议、RemotePageCache
     * 都持有旧目录的快照，不重建就仍在读旧目录（设置页却显示成功）。
     * 缓存搬迁不是高频操作，重启最可靠，也能保证协议/服务全部指向新根。
     * 先把结果回给渲染层（提示「即将重启」），再延迟重启。
     */
    settings.patch({ cacheDir: targetDir })
    if (warnings.length === 0) {
      setTimeout(() => {
        app.relaunch()
        app.quit()
      }, 800)
    }
    return {
      ok: warnings.length === 0,
      cacheDir: targetDir,
      copiedFiles,
      copiedBytes,
      warnings,
      restarting: warnings.length === 0
    }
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
