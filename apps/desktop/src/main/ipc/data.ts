/**
 * IPC 域：数据位置与迁移、系统目录打开。
 */

import { app, BrowserWindow, dialog, shell } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { DataLocationInfo, MigrationProgress, MigrationResult } from '../../shared/ipc'
import { IPC } from '../../shared/ipc'
import type { IpcMainInvokeEvent } from 'electron'
import { writeRootPointer } from '../store/dataRoot'
import { DATABASE_FILE } from '../store/sqliteStore'
import { migrateDataRoot } from '../store/migrateStore'
import { messageOf, requireString, type IpcContext, type IpcHandle } from './shared'
import { t } from '../../shared/i18n'

/** 统计数据根占用时的最大递归深度（covers 在第二层，够用） */
const SIZE_SCAN_MAX_DEPTH = 3

/** 数据根占用：限深递归，跳过符号链接（防环）。 */
async function directorySize(dir: string, depth: number): Promise<number> {
  if (depth > SIZE_SCAN_MAX_DEPTH) return 0
  let dirents
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink()) continue
    const full = path.join(dir, dirent.name)
    if (dirent.isDirectory()) {
      total += await directorySize(full, depth + 1)
      continue
    }
    if (!dirent.isFile()) continue
    try {
      total += (await fsp.stat(full)).size
    } catch {
      // 统计失败不影响设置页展示
    }
  }
  return total
}

export function registerDataHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { store, covers, dataRoot } = context
  const { handle, handleWithEvent } = ipc

  const sendMigrationProgress = (event: IpcMainInvokeEvent, progress: MigrationProgress): void => {
    if (event.sender.isDestroyed()) return
    try {
      event.sender.send(IPC.dataMigrationProgress, progress)
    } catch {
      // 窗口在迁移过程中被关掉：进度没人收，迁移本身继续
    }
  }

  handleWithEvent(IPC.openFolder, async (event, folderArg): Promise<void> => {
    if (typeof folderArg !== 'string' || folderArg.trim() === '') throw new Error('目录路径无效')
    const resolved = path.resolve(folderArg)
    const stat = await fsp.stat(resolved).catch(() => null)
    if (stat === null || !stat.isDirectory()) throw new Error('目录不存在或不是文件夹')
    // 只允许从本窗口触发，避免别的 webContents 借这个通道乱开目录
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win === null) throw new Error('窗口无效')
    const failure = await shell.openPath(resolved)
    if (failure !== '') throw new Error(failure)
  })

  handle(IPC.dataInfo, async (): Promise<DataLocationInfo> => {
    const { bookCount, sourceCount } = store.stats()
    const coverStats = await covers.stats()
    // 只统计书库自身的占用：把 Electron 的 Cache/GPUCache 算进来会让设置页卡住，
    // 而且那个体积和「我的数据在哪」没有关系。
    const snapshotBytes = await fsp
      .stat(path.join(dataRoot.dataDir, 'library.json'))
      .then((stats) => stats.size)
      .catch(() => 0)
    const backupBytes = await directorySize(path.join(dataRoot.dataDir, 'backups'), 0).catch(() => 0)
    // 磁盘占用分三段给用户看（书库文件 / 封面缓存 / 数据），各自能单独打开、单独清：
    // 只给一个总数时用户不知道「到底是谁占了地方」。
    // 书库文件按书目记录的大小汇总（含远程源的书，它们不在本机，但用户关心的是「我的书多大」）；
    // 不去遍历源目录 —— 几千本时会把设置页卡住，而且远程源根本不该被遍历。
    const libraryBytes = store.listBooks().reduce((sum, book) => sum + book.sizeBytes, 0)
    const databaseBytes = (
      await Promise.all(
        [DATABASE_FILE, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`].map((name) =>
          fsp.stat(path.join(dataRoot.dataDir, name)).then((stats) => stats.size).catch(() => 0)
        )
      )
    ).reduce((sum, size) => sum + size, 0)
    const totalBytes = snapshotBytes + backupBytes + coverStats.bytes + databaseBytes
    const migratedFromExists =
      dataRoot.migratedFrom !== null &&
      (await fsp
        .stat(dataRoot.migratedFrom)
        .then((stats) => stats.isDirectory())
        .catch(() => false))
    return {
      dataDir: dataRoot.dataDir,
      configPath: dataRoot.configPath,
      defaultDir: dataRoot.defaultDir,
      isCustom: dataRoot.isCustom,
      source: dataRoot.source,
      portableDir: dataRoot.portableDir,
      portableConfigPath: dataRoot.portableConfigPath,
      schemaVersion: store.schemaVersion,
      bookCount,
      sourceCount,
      coverCount: coverStats.count,
      coverBytes: coverStats.bytes,
      libraryBytes,
      databaseBytes,
      backupBytes,
      totalBytes,
      migratedFrom: dataRoot.migratedFrom,
      migratedFromExists,
      warning: dataRoot.warning,
    }
  })

  handle(IPC.dataChooseLocation, async () => {
    const result = await dialog.showOpenDialog({
      title: t('dialog.choose-data-dir'),
      buttonLabel: t('dialog.use-this-folder'),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    if (picked === undefined || picked.length === 0) return null
    return path.resolve(picked)
  })

  handleWithEvent(IPC.dataMigrate, async (event, targetArg): Promise<MigrationResult> => {
    const targetDir = requireString(targetArg, 'targetDir')
    const fromDir = dataRoot.dataDir
    // 环境变量优先级最高，迁移后写了指针也压不过它；与其让用户对着「重启还在老地方」发呆，不如直接说清
    if (dataRoot.source === 'env') {
      throw new Error('当前数据位置由环境变量 LUMENPRISM_DATA_DIR 指定，清掉这个变量后才能迁移')
    }

    try {
      // 先落盘：拷贝的必须是最新快照，而不是 150ms 防抖窗口里的旧状态
      store.flush()

      const result = await migrateDataRoot({
        fromDir,
        toDir: targetDir,
        onProgress: (progress) => sendMigrationProgress(event, progress),
      })

      sendMigrationProgress(event, {
        phase: 'switching',
        copiedFiles: result.copiedFiles,
        totalFiles: result.copiedFiles,
        copiedBytes: result.copiedBytes,
        totalBytes: result.copiedBytes,
        currentFile: '',
        message: '正在切换数据目录指针',
      })

      // 指针写到哪由数据根策略决定（便携 / 旧指针 / 环境变量覆盖不写）
      writeRootPointer(dataRoot, { dataDir: result.dataDir, migratedFrom: fromDir, reason: 'migrate' })

      sendMigrationProgress(event, {
        phase: 'done',
        copiedFiles: result.copiedFiles,
        totalFiles: result.copiedFiles,
        copiedBytes: result.copiedBytes,
        totalBytes: result.copiedBytes,
        currentFile: '',
        message: '迁移完成，重启后生效',
      })

      return result
    } catch (error) {
      sendMigrationProgress(event, {
        phase: 'failed',
        copiedFiles: 0,
        totalFiles: 0,
        copiedBytes: 0,
        totalBytes: 0,
        currentFile: '',
        message: messageOf(error),
      })
      throw error
    }
  })

  handle(IPC.dataRelaunch, () => {
    app.relaunch()
    setTimeout(() => app.exit(0), 120)
  })
}
