/**
 * 缓存目录解析。
 *
 * 「缓存」与「数据」是两回事：
 *  - 数据（library.json / progress.json / settings.json）是**用户资产**，丢了就没了；
 *  - 缓存（封面缩略图、远程源首页图）是**可再生数据**，删了只是下次重新抽一遍。
 *
 * 把两者分开，用户才能：
 *  - 把几千张封面放到 SSD 上（随机读是真实瓶颈），书库留在机械盘；
 *  - 单独清空缓存而不动书库；
 *  - 换机器时只搬书库，缓存让目标机器自己重建。
 *
 * 解析优先级（自上而下）：
 *  1. 环境变量 `LUMENPRISM_CACHE_DIR`（脚本 / 高级用户强制指定）
 *  2. settings.json 里的 `cacheDir`（设置页里改的）
 *  3. 默认 `<数据目录>/cache`
 *
 * 与数据根不同，缓存目录**不写指针文件**：它只是一个路径设置，
 * 放在 settings.json 里跟着数据根走就够了 —— 换数据目录时缓存目录的
 * 「相对关系」保持不变（仍是新数据目录下的 cache/），除非用户显式指定了绝对路径。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import type { AppSettings } from './settingsStore'

const ENV_CACHE_DIR = 'LUMENPRISM_CACHE_DIR'
const CACHE_DIR_NAME = 'cache'

export interface CacheRootInfo {
  /** 实际生效的缓存根目录 */
  cacheDir: string
  /** 是否是用户自定义的位置（不是默认的 <数据目录>/cache） */
  isCustom: boolean
  /** 封面缩略图目录 */
  coversDir: string
  /** 远程源首页缓存目录 */
  remoteDir: string
  /** 解析来源：env / settings / default */
  source: 'env' | 'settings' | 'default'
  /** 目录不可用时的提示；正常为 null */
  warning: string | null
}

function ensureUsable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true })
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

export function resolveCacheRoot(
  dataDir: string,
  settings: AppSettings,
  env: NodeJS.ProcessEnv = process.env,
): CacheRootInfo {
  const notes: string[] = []

  const envDir = env[ENV_CACHE_DIR]
  if (typeof envDir === 'string' && envDir.trim().length > 0) {
    const target = path.resolve(envDir.trim())
    if (ensureUsable(target)) {
      return build(target, 'env', true, null)
    }
    notes.push(`环境变量 ${ENV_CACHE_DIR} 指向的目录不可用（${target}）`)
  }

  if (settings.cacheDir !== null) {
    const target = path.resolve(settings.cacheDir)
    if (ensureUsable(target)) {
      return build(target, 'settings', true, null)
    }
    notes.push(`设置的缓存目录不可用（${target}）`)
  }

  // 默认位置：跟着数据目录走。数据目录换了，缓存默认也跟着换，
  // 免得用户在旧盘上留一堆看不见的缓存。
  const target = path.join(path.resolve(dataDir), CACHE_DIR_NAME)
  if (!ensureUsable(target)) {
    return build(target, 'default', false, '缓存目录创建失败，封面可能无法显示')
  }
  return build(target, 'default', false, notes.length > 0 ? notes.join('；') : null)
}

function build(
  cacheDir: string,
  source: CacheRootInfo['source'],
  isCustom: boolean,
  warning: string | null,
): CacheRootInfo {
  return {
    cacheDir,
    isCustom,
    source,
    warning,
    coversDir: path.join(cacheDir, 'covers'),
    remoteDir: path.join(cacheDir, 'remote'),
  }
}

/**
 * 统计缓存目录占用。缓存可以随时重建，所以这个数字只用来告诉用户
 * 「清理缓存能腾出多少空间」，不需要精确到字节。
 */
export async function cacheSize(dir: string, depth = 2): Promise<{ count: number; bytes: number }> {
  if (depth < 0) return { count: 0, bytes: 0 }
  let dirents
  try {
    dirents = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch {
    return { count: 0, bytes: 0 }
  }
  let count = 0
  let bytes = 0
  for (const dirent of dirents) {
    const full = path.join(dir, dirent.name)
    if (dirent.isDirectory()) {
      const nested = await cacheSize(full, depth - 1)
      count += nested.count
      bytes += nested.bytes
      continue
    }
    if (!dirent.isFile()) continue
    try {
      bytes += (await fs.promises.stat(full)).size
      count += 1
    } catch {
      // 统计失败不影响展示
    }
  }
  return { count, bytes }
}
