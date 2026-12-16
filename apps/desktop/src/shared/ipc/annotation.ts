import type { Annotation } from '@reader/core'

/** 标注 + 书名：全局标注页要跨书展示，单书侧栏可以忽略 bookTitle。 */
export interface AnnotationWithBook extends Annotation {
  bookTitle: string
}

export interface AnnotationExportResult {
  path: string
  count: number
}
