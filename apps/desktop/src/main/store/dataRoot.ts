/**
 * 数据根目录解析（便携优先）。
 *
 * 书库、封面都放在「数据根」里。默认就在**程序目录下的 `data/`**，
 * 这样解压即用、U 盘一拷就走，用户也能自己看到并直接改这些文件。
 *
 * 解析优先级（自上而下，命中即停）：
 *  1. 环境变量 `LUMENPRISM_DATA_DIR`（脚本/高级用户强制指定）
 *  2. 便携指针 `<程序目录>/bootstrap.json`（普通 JSON，允许用户手改 dataDir）
 *  3. 旧指针 `<userData>/bootstrap.json`（兼容存量用户，绝不主动删除或改写）
 *  4. 默认：有程序目录 → `<程序目录>/data`；否则退回 userData（旧行为）
 *
 * 指针文件**永远不跟着数据目录走**，否则数据目录一改，下次启动就找不到
 * 「数据目录在哪」这件事本身了。
 *
 * 容错原则：
 *  - 指针存在但目标不可用（移动硬盘拔了、权限变了）→ 回退默认位置并给出 warning，
 *    绝不修改指针：用户只是暂时没插盘，改指针等于丢了他的自定义设置。
 *  - 写入指针用 tmp + rename，避免断电留下半个 JSON 让下次启动回退默认位置。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import type { DataRootSource } from '../../shared/ipc'

export type { DataRootSource }

const CONFIG_FILE_NAME = 'bootstrap.json'
const DATA_DIR_NAME = 'data'
const CONFIG_VERSION = 1
/** 允许用户/脚本强制指定数据根的变量名 */
const ENV_DATA_DIR = 'LUMENPRISM_DATA_DIR'

export interface DataRootInfo {
  /** 当前实际生效的数据根目录 */
  dataDir: string
  /** 未自定义时的默认位置：有程序目录时是 `<程序目录>/data`，否则 userData */
  defaultDir: string
  isCustom: boolean
  /** 当前生效的指针文件位置（迁移/补写都写它） */
  configPath: string
  /** 上次迁移的来源目录 */
  migratedFrom: string | null
  /** 指针指向的目录不可用时的提示；正常为 null */
  warning: string | null
  /** 当前数据根是按哪条规则定下来的 */
  source: DataRootSource
  /** 便携默认位置 `<程序目录>/data`；无法判定程序目录时为 null */
  portableDir: string | null
  /** 便携指针文件 `<程序目录>/bootstrap.json`；无程序目录时 null */
  portableConfigPath: string | null
}

export interface ResolveOptions {
  /** 程序所在目录：打包后 = path.dirname(app.getPath('exe'))；开发期 = 仓库根 */
  appDir?: string
  /** 仅作调用方诊断用；是否便携由 appDir 是否存在决定（不传 appDir 即旧行为） */
  isPackaged?: boolean
  /** 默认读 process.env；测试可注入 */
  env?: NodeJS.ProcessEnv
}

/** 写指针的时机：启动补写 or 迁移后切换。两者策略不同，见 pointerTargetFor。 */
export type PointerWriteReason = 'bootstrap' | 'migrate'

export interface WriteRootPointerOptions {
  /** 新数据根；缺省用 info.dataDir */
  dataDir?: string
  /** 迁移来源；缺省用 info.migratedFrom */
  migratedFrom?: string | null
  /** 缺省 'bootstrap' */
  reason?: PointerWriteReason
}

interface BootstrapFile {
  version: number
  dataDir: string
  migratedFrom: string | null
}

export function bootstrapPathOf(dir: string): string {
  return path.join(dir, CONFIG_FILE_NAME)
}

/** Windows 大小写不敏感，比较路径先统一。 */
function samePath(left: string, right: string): boolean {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function readPointer(configPath: string): BootstrapFile | null {
  try {
    const raw = fs.readFileSync(configPath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as Record<string, unknown>
    const dataDir = record['dataDir']
    if (typeof dataDir !== 'string' || dataDir.trim().length === 0) return null
    const migratedFrom = record['migratedFrom']
    return {
      version: typeof record['version'] === 'number' ? record['version'] : CONFIG_VERSION,
      dataDir,
      migratedFrom: typeof migratedFrom === 'string' && migratedFrom.length > 0 ? migratedFrom : null,
    }
  } catch {
    // 文件不存在 / 结构损坏都视作「没有自定义目录」，用默认位置启动即可
    return null
  }
}

/** 目录存在且可写才算可用；顺手创建，失败则判定不可用。 */
function ensureUsable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const stats = fs.statSync(dir)
    if (!stats.isDirectory()) return false
    fs.accessSync(dir, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

function normalizeAppDir(opts: ResolveOptions | undefined): string | null {
  const raw = opts?.appDir
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  return path.resolve(trimmed)
}

/**
 * 读环境变量里的数据根。绝对路径直接用；相对路径按程序目录（再退化到 cwd）解析，
 * 这样 `set LUMENPRISM_DATA_DIR=data` 在便携场景下也符合直觉。
 */
function readEnvDir(env: NodeJS.ProcessEnv, appDir: string | null): string | null {
  const raw = env[ENV_DATA_DIR]
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  if (path.isAbsolute(trimmed)) return path.resolve(trimmed)
  return path.resolve(appDir ?? process.cwd(), trimmed)
}

/** 多条提示合成一行；fallback 为 true 时补一句「已回退默认位置」。 */
function composeWarning(notes: string[], fallback: boolean): string | null {
  const parts = notes.filter((note) => note.length > 0)
  if (parts.length === 0) return null
  return parts.join('；') + (fallback ? '，已回退默认位置' : '')
}

interface BaseDir {
  dir: string
  source: DataRootSource
  configPath: string
  notes: string[]
}

/**
 * 默认位置。有程序目录就优先 `<程序目录>/data`（便携），
 * 程序目录不可写（装进 Program Files 之类）时退回 userData 并留下提示。
 *
 * 只在「真的要用默认位置」时才调用 —— 指针 / 环境变量生效时不该顺手造目录。
 */
function resolveBaseDir(
  userData: string,
  portableDir: string | null,
  portableConfigPath: string | null,
  legacyConfigPath: string,
): BaseDir {
  if (portableDir !== null && portableConfigPath !== null && ensureUsable(portableDir)) {
    return { dir: portableDir, source: 'portable-default', configPath: portableConfigPath, notes: [] }
  }
  const notes: string[] = []
  if (portableDir !== null) notes.push(`程序目录不可写（${portableDir}），已改用系统目录`)
  fs.mkdirSync(userData, { recursive: true })
  return { dir: userData, source: 'userdata-default', configPath: legacyConfigPath, notes }
}

export function resolveDataRoot(userDataDir: string, opts?: ResolveOptions): DataRootInfo {
  const userData = path.resolve(userDataDir)
  const appDir = normalizeAppDir(opts)
  const portableDir = appDir === null ? null : path.join(appDir, DATA_DIR_NAME)
  const portableConfigPath = appDir === null ? null : bootstrapPathOf(appDir)
  const legacyConfigPath = bootstrapPathOf(userData)
  const notes: string[] = []

  /**
   * 「未自定义时的默认位置」。纯计算、不碰磁盘：旧指针或环境变量生效时，
   * 在程序目录里造一个空的 data/ 只会让用户以为书丢了。
   */
  const defaultDirPeek = portableDir ?? userData
  /** 默认位置真的要用到时才算 + 建目录（含程序目录不可写的回退）。 */
  let baseCache: BaseDir | null = null
  const base = (): BaseDir => {
    if (baseCache === null) {
      baseCache = resolveBaseDir(userData, portableDir, portableConfigPath, legacyConfigPath)
    }
    return baseCache
  }

  const makeInfo = (
    source: DataRootSource,
    dataDir: string,
    configPath: string,
    migratedFrom: string | null,
    warning: string | null,
    defaultDir: string,
  ): DataRootInfo => ({
    dataDir,
    defaultDir,
    isCustom: !samePath(dataDir, defaultDir),
    configPath,
    migratedFrom,
    warning,
    source,
    portableDir,
    portableConfigPath,
  })

  // ── 1) 环境变量：最高优先级，脚本与高级用户手里的一票否决权 ────────────
  const envDir = readEnvDir(opts?.env ?? process.env, appDir)
  if (envDir !== null) {
    if (ensureUsable(envDir)) {
      const declared = readPointer(portableConfigPath ?? legacyConfigPath)
      return makeInfo(
        'env',
        envDir,
        portableConfigPath ?? legacyConfigPath,
        declared?.migratedFrom ?? null,
        composeWarning(notes, false),
        defaultDirPeek,
      )
    }
    notes.push(`环境变量 ${ENV_DATA_DIR} 指向的目录不可用（${envDir}）`)
  }

  // ── 2) 便携指针（用户可手改的那份）─────────────────────────────────────
  if (portableConfigPath !== null) {
    const pointer = readPointer(portableConfigPath)
    if (pointer !== null) {
      const candidate = path.resolve(pointer.dataDir)
      if (ensureUsable(candidate)) {
        return makeInfo(
          'portable-pointer',
          candidate,
          portableConfigPath,
          pointer.migratedFrom,
          composeWarning(notes, false),
          defaultDirPeek,
        )
      }
      notes.push(`便携指针指向的目录不可用（${candidate}）`)
      const fallback = base()
      return makeInfo(
        'portable-pointer',
        fallback.dir,
        fallback.configPath,
        pointer.migratedFrom,
        composeWarning([...notes, ...fallback.notes], true),
        fallback.dir,
      )
    }
  }

  // ── 3) 旧指针：存量用户的数据都在它指的地方，绝不抢方向 ────────────────
  const legacyPointer = readPointer(legacyConfigPath)
  if (legacyPointer !== null) {
    const candidate = path.resolve(legacyPointer.dataDir)
    if (ensureUsable(candidate)) {
      return makeInfo(
        'legacy-pointer',
        candidate,
        legacyConfigPath,
        legacyPointer.migratedFrom,
        composeWarning(notes, false),
        defaultDirPeek,
      )
    }
    notes.push(`原数据目录不可用（${candidate}）`)
    const fallback = base()
    return makeInfo(
      'legacy-pointer',
      fallback.dir,
      legacyConfigPath,
      legacyPointer.migratedFrom,
      composeWarning([...notes, ...fallback.notes], true),
      fallback.dir,
    )
  }

  // ── 4) 默认位置 ─────────────────────────────────────────────────────────
  const fallback = base()
  return makeInfo(
    fallback.source,
    fallback.dir,
    fallback.configPath,
    null,
    composeWarning([...notes, ...fallback.notes], notes.length > 0),
    fallback.dir,
  )
}

/**
 * 这次该写哪张指针？返回 null 表示「不写」。
 *
 *  - 环境变量生效时不写：写了也不起作用，反而给出错误的心理预期。
 *  - 旧指针生效时，启动阶段**不新建便携指针**（否则下次启动就会跳到便携默认，
 *    抢走旧指针的方向）；但迁移必须改旧指针，否则重启后还读老目录。
 *  - 便携体系（默认 or 指针）一律写 `<程序目录>/bootstrap.json`。
 */
export function pointerTargetFor(info: DataRootInfo, reason: PointerWriteReason = 'bootstrap'): string | null {
  switch (info.source) {
    case 'env':
      return null
    case 'legacy-pointer':
      return reason === 'migrate' ? info.configPath : null
    case 'portable-pointer':
    case 'portable-default':
      return info.portableConfigPath ?? info.configPath
    case 'userdata-default':
    default:
      return info.configPath
  }
}

/** tmp + rename 原子写，断电不会留下半个 JSON。 */
function writePointerFile(configPath: string, dataDir: string, migratedFrom: string | null): void {
  const target = path.resolve(dataDir)

  fs.mkdirSync(target, { recursive: true })
  fs.mkdirSync(path.dirname(configPath), { recursive: true })

  const payload: BootstrapFile = {
    version: CONFIG_VERSION,
    dataDir: target,
    migratedFrom: migratedFrom === null ? null : path.resolve(migratedFrom),
  }

  const tempPath = `${configPath}.tmp`
  fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), 'utf8')
  fs.renameSync(tempPath, configPath)
}

/**
 * 按当前数据根的策略写指针。返回实际写入的文件路径；不写则返回 null。
 * 启动补写与迁移切换都走这一个函数，策略只有这一处。
 */
export function writeRootPointer(info: DataRootInfo, options?: WriteRootPointerOptions): string | null {
  const reason = options?.reason ?? 'bootstrap'
  const target = pointerTargetFor(info, reason)
  if (target === null) return null

  const dataDir = options?.dataDir === undefined ? info.dataDir : options.dataDir
  const migratedFrom = options?.migratedFrom === undefined ? info.migratedFrom : options.migratedFrom
  writePointerFile(target, dataDir, migratedFrom)
  return target
}

/**
 * 兼容旧调用：直接写 `<userData>/bootstrap.json`。
 * 新代码请用 resolveDataRoot + writeRootPointer —— 只有它知道便携指针在哪。
 */
export function writeDataRoot(userDataDir: string, dataDir: string, migratedFrom: string | null): void {
  writePointerFile(bootstrapPathOf(path.resolve(userDataDir)), dataDir, migratedFrom)
}
