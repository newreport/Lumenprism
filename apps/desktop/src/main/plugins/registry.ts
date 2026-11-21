/**
 * 插件目录扫描：把「磁盘上的目录」变成「带状态与原因的清单」。
 *
 * 设计要点：**扫不出来的插件也是一条数据**，不是异常。
 * 用户装了个坏插件，最需要的是「设置页里明确写着它为什么没加载」；
 * 如果这里抛异常，宿主只能整体降级成空列表 —— 一个坏插件把全部插件打死（REQ-11.8 ① 的反面）。
 *
 * 因此本文件的任何路径都不允许抛出：读文件失败、JSON 语法错、校验不通过，
 * 一律转成 `status: 'failed'` + 中文原因。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { validateManifest } from './manifest'
import type { PluginManifest, PluginStatus } from '../../shared/pluginApi'

/** 扫描结果的一条记录。 */
export interface PluginRecord {
  /** 插件 id。校验失败时退化为目录名（至少能在界面上指认是哪个目录坏了）。 */
  id: string
  /** 插件目录绝对路径。 */
  dir: string
  /**
   * 清单。校验失败时为**占位清单**（只有 id / 空文案 / 空权限）——
   * 类型上不给 `null` 是为了让上层（列表、详情、日志）不必到处判空；
   * 需要判断"这个插件能不能用"只看 `status`。
   */
  manifest: PluginManifest
  status: PluginStatus
  /** 面向用户的中文失败原因；`status !== 'failed'` 时为 null。 */
  error: string | null
}

/**
 * 校验失败时的占位清单。
 *
 * 只填最小可辨识信息：用户在列表里看到的是目录名与失败原因，
 * 而不是一个"存在但什么都没写"的幽灵条目。
 */
function placeholderManifest(dirName: string): PluginManifest {
  return {
    id: dirName,
    name: {},
    version: '0.0.0',
    apiVersion: 0,
    type: 'comic',
    main: '',
    permissions: [],
  }
}

/** 统一取可读 message（跨 realm / 非 Error 抛出物都兜住）。 */
function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

/**
 * 扫描若干插件根目录。
 *
 * 根目录不存在 / 不可读时返回空数组而不是抛错：插件目录是运行时才创建的，
 * 首启时它可能真的不存在，这不是故障。
 *
 * 同一 id 在多个根目录出现时**保留第一个**：内置插件先扫（播种到数据目录后只剩一份），
 * 用户手动放进另一个根的同名插件不覆盖它 —— 覆盖会让「我改的插件怎么不生效」变成玄学。
 */
export function scanPlugins(roots: string[]): PluginRecord[] {
  const records: PluginRecord[] = []
  const seen = new Set<string>()

  for (const root of roots) {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
    } catch {
      // 根目录不存在 / 无权限：没有插件，不报错
      continue
    }

    for (const entry of entries) {
      // 只认目录：`plugin-state.json` 这类文件必须被跳过
      if (!entry.isDirectory()) continue
      const dirName = entry.name
      const dir = path.join(root, dirName)

      let record: PluginRecord
      try {
        record = readOne(dir, dirName)
      } catch (error) {
        // 理论上 readOne 内部已经兜完，这里只是最后一道保险：
        // 任何漏网的异常都不能让整个扫描中断。
        record = {
          id: dirName,
          dir,
          manifest: placeholderManifest(dirName),
          status: 'failed',
          error: `读取插件失败：${messageOf(error)}`,
        }
      }

      if (seen.has(record.id)) continue
      seen.add(record.id)
      records.push(record)
    }
  }

  // 按 id 排序：设置页的顺序不能依赖文件系统的返回顺序（Windows/Linux 不一样，
  // 同一台机器上也会随目录增长而变）
  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return records
}

/** 读并校验一个插件目录。除极端 IO 外不抛异常。 */
function readOne(dir: string, dirName: string): PluginRecord {
  const manifestPath = path.join(dir, 'plugin.json')

  let source: string
  try {
    source = fs.readFileSync(manifestPath, 'utf8')
  } catch (error) {
    return {
      id: dirName,
      dir,
      manifest: placeholderManifest(dirName),
      status: 'failed',
      // 具体到"缺哪个文件"，用户才知道是自己漏拷了还是整个目录放错了
      error: `读取 plugin.json 失败：${messageOf(error)}`,
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch (error) {
    return {
      id: dirName,
      dir,
      manifest: placeholderManifest(dirName),
      status: 'failed',
      // JSON 语法错要原样带出解析器的提示（行号对插件作者最有用）
      error: `plugin.json 不是合法 JSON：${messageOf(error)}`,
    }
  }

  const result = validateManifest(parsed, dirName)
  if (!result.ok) {
    return {
      id: dirName,
      dir,
      manifest: placeholderManifest(dirName),
      status: 'failed',
      error: result.reason,
    }
  }

  return {
    id: result.manifest.id,
    dir,
    manifest: result.manifest,
    // 清单合法 ≠ 能跑：真正能否加载由 manager.activate 决定（入口文件缺失、语法错、activate 抛错）
    status: 'active',
    error: null,
  }
}
