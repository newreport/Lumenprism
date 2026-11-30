/**
 * 拖拽导入：把用户拖进窗口的文件 / 文件夹拷进某个本地书库目录，然后重扫那个源。
 *
 * 三条规矩（规则本体在 @reader/core 的 importer.ts，这里只做动作）：
 *   1. 路径本来就在书库里 → 整项跳过（拖自己的书不该把它再拷一份进去）；
 *   2. 目标位置已有同名同大小的文件 → 跳过那个文件（拖两次同一本书是零拷贝，合并文件夹也不打架）；
 *   3. 目标位置已有同名但大小不同的文件 → 新来的另起名字「书 (2).cbz」，不覆盖带着进度 / 标签的旧文件。
 *
 * 拷贝是「拷」不是「移」：拖进来的原件留在原地，用户删错了也还能从原处再拖一次。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import {
  extensionOfName,
  isImportableFileName,
  isInsideDir,
  planImportName,
  summarizeImport,
  type ImportEntryResult,
  type ImportSummary,
  type SourceRecord
} from '@reader/core'
import type { LibraryStore } from '../store/libraryStore'
import type { Scanner } from './scanner'
import type { ImportResult } from '../../shared/ipc'

interface CopyCounter {
  copiedFiles: number
  copiedBytes: number
  skippedFiles: number
}

/**
 * 递归拷一个文件夹。
 *
 * 目标已存在就往里合并：同名同大小的文件认为「已经有了」跳过；同名但大小不同的
 * 文件另起名字（不覆盖）；目标没有的直接拷。这样拖两次同一个文件夹，
 * 第二次是零拷贝。
 */
async function copyTree(from: string, to: string, counter: CopyCounter): Promise<void> {
  await fsp.mkdir(to, { recursive: true })
  const dirents = await fsp.readdir(from, { withFileTypes: true })
  // 重名让路以「这一层现在有什么」为准：源文件夹里同名的、目标里已有的都算
  const names = new Set<string>()
  for (const dirent of dirents) {
    if (dirent.isFile()) names.add(dirent.name)
  }
  for (const name of await existingNames(to)) names.add(name)
  for (const dirent of dirents) {
    const source = path.join(from, dirent.name)
    // 符号链接不跟：既防环，也避免把链接指向的东西整个拷进来
    if (dirent.isSymbolicLink()) continue
    if (dirent.isDirectory()) {
      await copyTree(source, path.join(to, dirent.name), counter)
      continue
    }
    if (!dirent.isFile()) continue
    const stat = await fsp.stat(source).catch(() => null)
    if (stat === null) continue
    // 先比「同名同大小」再谈让路：顺序反了会把已有的文件改名拷成一份副本
    const plain = path.join(to, dirent.name)
    const existing = await fsp.stat(plain).catch(() => null)
    if (existing !== null && existing.isFile() && existing.size === stat.size) {
      counter.skippedFiles += 1
      continue
    }
    if (existing !== null && (await hasRenamedTwin(to, dirent.name, stat.size))) {
      // 上次导入已经让过路（「书 (2).cbz」），这一次还是它：不再攒一个「(3)」
      counter.skippedFiles += 1
      continue
    }
    const dest =
      existing === null ? plain : path.join(to, planImportName(dirent.name, [...names]))
    names.add(path.basename(dest))
    await fsp.copyFile(source, dest)
    counter.copiedFiles += 1
    counter.copiedBytes += stat.size
  }
}

/** 目录里的直接子项名（读不到按空处理）。 */
async function existingNames(dir: string): Promise<string[]> {
  try {
    return (await fsp.readdir(dir)).map((entry) => entry)
  } catch {
    return []
  }
}

/** 让路后的名字：`书 (2).cbz`。用于认出「这就是上次让过路的同一个文件」。 */
function renamedTwinPattern(name: string): RegExp {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  return new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(\\d+\\)${ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
}

/** 目录里有没有「让过路的同一个文件」：`书 (n).cbz` 且大小相同。 */
async function hasRenamedTwin(dir: string, name: string, size: number): Promise<boolean> {
  const pattern = renamedTwinPattern(name)
  for (const candidate of await existingNames(dir)) {
    if (!pattern.test(candidate)) continue
    const stat = await fsp.stat(path.join(dir, candidate)).catch(() => null)
    if (stat !== null && stat.isFile() && stat.size === size) return true
  }
  return false
}

function messageOfError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class BookImporter {
  constructor(
    private readonly store: LibraryStore,
    private readonly scanner: Scanner
  ) {}

  /**
   * 把一组绝对路径导进书库。
   *
   * @param paths          用户拖进来的文件 / 文件夹的绝对路径（可以混着）
   * @param targetSourceId 指定导进哪个本地源；不传就用第一个本地源
   */
  async importPaths(paths: readonly string[], targetSourceId?: string): Promise<ImportResult> {
    const target = this.resolveTarget(targetSourceId)
    const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
    const targetDir = target.uri
    const entries: ImportEntryResult[] = []
    for (const source of [...new Set(paths.map((entry) => path.resolve(entry)))]) {
      entries.push(await this.importOne(source, targetDir, caseInsensitive))
    }
    const summary = summarizeImport(entries)
    const scan = summary.copiedFiles > 0 ? await this.scanner.scan(target.id) : null
    return { sourceId: target.id, targetDir, entries, summary, scan }
  }

  private resolveTarget(targetSourceId: string | undefined): SourceRecord {
    if (targetSourceId !== undefined) {
      const chosen = this.store.getSource(targetSourceId)
      if (chosen === null) throw new Error('要导入的书库目录已经不存在了，请重新选择')
      if (chosen.kind !== 'local') throw new Error('只能导入到本地书库目录，远程挂载是只读的')
      return chosen
    }
    const first = this.store.listSources().find((source) => source.kind === 'local')
    if (first === undefined) {
      throw new Error('还没有书库目录：请先在书架里添加一个本地文件夹，再把书拖进来')
    }
    return first
  }

  private async importOne(
    source: string,
    targetDir: string,
    caseInsensitive: boolean
  ): Promise<ImportEntryResult> {
    const entry: ImportEntryResult = {
      source,
      status: 'failed',
      relPath: '',
      copiedFiles: 0,
      copiedBytes: 0,
      skippedFiles: 0,
      message: ''
    }
    // 拖的就是书库里的东西：不动它（在书库根里拖来拖去不该长出副本）
    if (isInsideDir(source, targetDir, caseInsensitive)) {
      return { ...entry, status: 'skipped', message: '已经在书库里' }
    }
    const stat = await fsp.stat(source).catch(() => null)
    if (stat === null) return { ...entry, message: '读不到这个路径（可能已经被移动或删除）' }

    if (stat.isDirectory()) {
      const name = path.basename(source)
      const dest = path.join(targetDir, name)
      const counter: CopyCounter = { copiedFiles: 0, copiedBytes: 0, skippedFiles: 0 }
      try {
        await copyTree(source, dest, counter)
      } catch (error) {
        return { ...entry, message: messageOfError(error) }
      }
      // 一个文件都没拷新来：要么目标里都有了，要么源文件夹本来是空的
      if (counter.copiedFiles === 0) {
        return { ...entry, status: 'skipped', relPath: name, skippedFiles: counter.skippedFiles, message: counter.skippedFiles === 0 ? '文件夹里没有文件' : '书库里已经有了' }
      }
      return {
        ...entry,
        status: counter.skippedFiles > 0 ? 'merged' : 'copied',
        relPath: name,
        copiedFiles: counter.copiedFiles,
        copiedBytes: counter.copiedBytes,
        skippedFiles: counter.skippedFiles
      }
    }
    if (!stat.isFile()) return { ...entry, message: '不是文件也不是文件夹' }
    const name = path.basename(source)
    if (!isImportableFileName(name)) {
      const ext = extensionOfName(name)
      return { ...entry, message: ext === '' ? '文件没有扩展名，认不出格式' : `暂不支持 .${ext} 格式` }
    }
    try {
      // 同名同大小 = 书库里已经有这一本了：不重复拷（拖两次同一本书不该长出副本）；
      // 同名但大小不同才另起名字，不去盖掉带着进度 / 标签的旧文件
      const plain = path.join(targetDir, name)
      const sameName = await fsp.stat(plain).catch(() => null)
      if (sameName !== null && sameName.isFile() && sameName.size === stat.size) {
        return { ...entry, status: 'skipped', relPath: name, skippedFiles: 1, message: '书库里已经有了' }
      }
      // 上次导入已经让过路（「书 (2).cbz」），这次还是它：不再攒一个「(3)」
      if (sameName !== null && (await hasRenamedTwin(targetDir, name, stat.size))) {
        return { ...entry, status: 'skipped', relPath: name, skippedFiles: 1, message: '书库里已经有了' }
      }
      const dest = path.join(targetDir, planImportName(name, await existingNames(targetDir)))
      await fsp.copyFile(source, dest)
      return {
        ...entry,
        status: 'copied',
        relPath: path.basename(dest),
        copiedFiles: 1,
        copiedBytes: stat.size,
        skippedFiles: 0
      }
    } catch (error) {
      return { ...entry, message: messageOfError(error) }
    }
  }
}
