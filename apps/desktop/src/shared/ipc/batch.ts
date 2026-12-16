import type { BookItem } from '@reader/core'

/** 批量文件操作里单本失败的原因；title 是给用户看的书名，不是 id。 */
export interface BatchFileOpFailure {
  bookId: string
  title: string
  message: string
}

/** 批量删除结果：磁盘删成功的 id 才进 deletedIds，失败逐本报，不假装全成功。 */
export interface BatchDeleteResult {
  deletedIds: string[]
  failed: BatchFileOpFailure[]
}

/** 批量移动结果：id 会随路径变化，moved 里是重建后的新条目。 */
export interface BatchMoveResult {
  moved: BookItem[]
  /** 本来就已在目标目录、没有产生磁盘操作的书数 */
  skipped: number
  failed: BatchFileOpFailure[]
  destination: string
}
