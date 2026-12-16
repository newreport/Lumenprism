/** B14-T88：自定义字体。url 是只读的 lpfont:// 地址，不是磁盘路径。 */
export interface CustomFontInfo {
  id: string
  name: string
  format: 'ttf' | 'otf' | 'woff2'
  size: number
  url: string
}
