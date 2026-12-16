/** B13-T86：漫画 OCR。坐标是相对原图像素的矩形。 */
export interface ComicOcrLine {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface ComicOcrResult {
  ok: boolean
  engine: 'windows-ocr' | 'none'
  width: number
  height: number
  lines: ComicOcrLine[]
  error?: string
}
