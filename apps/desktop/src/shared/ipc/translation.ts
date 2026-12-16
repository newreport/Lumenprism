/** B13-T85：一章译文。原文不在这里 —— 这里只存模型输出。 */
export interface TranslationChapterRecord {
  /** 章节的稳定 key（渲染层用 String(index) / 章节 id 都可以，只要同一本书内稳定） */
  chapterKey: string
  title: string
  text: string
  sourceChars: number
  model: string
  translatedAt: string
}

export interface TranslationBookState {
  bookId: string
  updatedAt: string
  chapters: TranslationChapterRecord[]
  totalChars: number
}
