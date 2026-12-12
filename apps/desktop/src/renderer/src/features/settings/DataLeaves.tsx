import { DataSection } from '@/components/DataSection'
import { CacheSection } from '@/components/CacheSection'

/**
 * 存储。
 *
 * 2026-12 重排后这里只留「数据落在哪、占多少」：
 * 备份与恢复、多设备同步都在「导入与导出」，应用锁 / 运行日志 / 关于搬到「关于与更新」。
 */
export function DataLocLeaf(): JSX.Element {
  return <DataSection part="location" />
}

export function DataCacheLeaf(): JSX.Element {
  return <CacheSection />
}
