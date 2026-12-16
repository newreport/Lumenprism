/**
 * 数据根是按哪条规则定下来的（与主进程 store/dataRoot.ts 的解析优先级一一对应）：
 *  - env：环境变量 LUMENPRISM_DATA_DIR 强制指定
 *  - portable-pointer：程序目录下的 bootstrap.json 指定
 *  - legacy-pointer：userData 下的旧 bootstrap.json 指定（存量用户）
 *  - portable-default：默认就在程序目录下的 data/
 *  - userdata-default：无程序目录（或程序目录不可写）时用 userData
 */
export type DataRootSource =
  | 'env'
  | 'portable-pointer'
  | 'legacy-pointer'
  | 'portable-default'
  | 'userdata-default'

/** 本地数据位置与占用。设置页据此展示「数据库在哪」。 */
export interface DataLocationInfo {
  /** 当前实际生效的数据根目录 */
  dataDir: string
  /** 当前生效的指针文件路径（迁移时只改它） */
  configPath: string
  /** 未自定义时的默认位置（有程序目录时是 `<程序目录>\data`） */
  defaultDir: string
  /** 是否使用了自定义目录 */
  isCustom: boolean
  /** 当前数据根是怎么定下来的 */
  source: DataRootSource
  /** 便携默认位置 `<程序目录>\data`；无法判定程序目录时为 null */
  portableDir: string | null
  /** 便携指针文件 `<程序目录>\bootstrap.json`；无程序目录时 null */
  portableConfigPath: string | null
  /** library.json 的快照版本 */
  schemaVersion: number
  bookCount: number
  sourceCount: number
  coverCount: number
  coverBytes: number
  /** 数据根目录总占用（含封面、日志） */
  totalBytes: number
  /** 书库文件本体：按书目记录的大小汇总（含远程源的书） */
  libraryBytes: number
  /** 书库文件按类型拆分：漫画 / 小说 / 未识别（unsupported） */
  libraryBytesByKind: { comic: number; novel: number; unsupported: number }
  /** 书库条目数按类型拆分，和上面的字节数同口径 */
  bookCountByKind: { comic: number; novel: number; unsupported: number }
  /** SQLite 数据库本体 + WAL */
  databaseBytes: number
  /** backups 目录 */
  backupBytes: number
  /** 上次迁移的来源目录，可提示用户手动清理 */
  migratedFrom: string | null
  /** 旧目录是否真的还存在（已手动清掉就不要再提示） */
  migratedFromExists: boolean
  /** 解析数据根时的异常提示（指针目标不可用、程序目录不可写…）；正常为 null */
  warning: string | null
}

export interface MigrationProgress {
  phase: 'preparing' | 'copying' | 'verifying' | 'switching' | 'done' | 'failed'
  copiedFiles: number
  totalFiles: number
  copiedBytes: number
  totalBytes: number
  currentFile: string
  message?: string
}

export interface MigrationResult {
  ok: boolean
  /** 迁移后新的数据根目录 */
  dataDir: string
  copiedFiles: number
  copiedBytes: number
  /** 旧的 library.json 备份位置（迁移前自动留档） */
  backupFile: string | null
  warnings: string[]
}
