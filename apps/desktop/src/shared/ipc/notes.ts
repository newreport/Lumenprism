export interface NotesExportResult {
  target: 'obsidian' | 'notion'
  count: number
  /** 本地导出为文件路径；Notion 为页面 URL */
  location: string
  message: string
}
