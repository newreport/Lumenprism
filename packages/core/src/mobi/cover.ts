/**
 * 封面提取。
 *
 * ★ 封面偏移的公式与正文图片**差 1**：
 *   - 正文图片：绝对记录 = recindex + firstResourceIndex − 1
 *   - 封面：    绝对记录 = firstResourceIndex + coverOffset（不加 −1）
 * 两套编号都来自 EXTH，差这一个 1 会让「封面」取到相邻的另一张图 ——
 * 实测 S2 的 coverOffset 减 1 后拿到的是 GIF 而不是封面 JPEG。
 */

import type { RangeReader } from '../provider'
import { readMobiHeader, readMobiSection, readMobiSections } from './header'
import { detectMobiImageKind } from './image'
import type { MobiHeader, MobiSection } from './types'

export async function mobiCoverBytes(
  read: RangeReader,
  header: MobiHeader,
  sections: MobiSection[],
): Promise<Uint8Array | null> {
  const coverOffset = header.coverOffset
  if (coverOffset === null || coverOffset < 0) return null

  const absolute = header.firstResourceIndex + coverOffset
  const bytes = await readMobiSection(read, sections, absolute)
  if (bytes === null) return null
  // 记录存在但不是图片 ⇒ 说明 coverOffset 不可信，宁可没有封面也别把垃圾递给渲染层
  return detectMobiImageKind(bytes) === null ? null : bytes
}

/** 便捷入口：只需要「给我封面」时不必手工走两趟头解析。 */
export async function readMobiCover(read: RangeReader, fileSize: number): Promise<Uint8Array | null> {
  const sections = await readMobiSections(read, fileSize)
  const header = await readMobiHeader(read, fileSize)
  return mobiCoverBytes(read, header, sections)
}
