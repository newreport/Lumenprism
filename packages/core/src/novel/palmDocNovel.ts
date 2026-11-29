/**
 * 纯 PalmDOC（`.prc` / `.pdb`）→ NovelSource。
 *
 * 没有 MOBI 头就意味着没有 EXTH / 封面 / guide 目录，能拿到的只有一整段正文。
 * 所以这条链路直接把解压文本交给通用文本装配线（切章靠「第 N 章」惯例 + 编码探测），
 * 不伪造封面，也不假装有目录。
 */

import type { RangeReader } from '../provider'
import { readPalmDocHeader, readPalmDocSections, readPalmDocText } from '../mobi/palmDocContainer'
import { decodeText } from './encoding'
import { buildTextNovelSource } from './textFile'
import type { NovelSource } from './types'

export async function createPalmDocNovelSource(args: {
  name: string
  size: number
  range: RangeReader
}): Promise<NovelSource> {
  const sections = await readPalmDocSections(args.range, args.size)
  const header = await readPalmDocHeader(args.range, sections)
  const bytes = await readPalmDocText(args.range, sections, header)
  const decoded = decodeText(bytes)
  if (decoded.text.trim().length === 0) {
    throw new Error('这本 PalmDOC 解压后没有正文')
  }
  return buildTextNovelSource({
    name: args.name,
    text: decoded.text,
    encoding: decoded.encoding,
    format: 'mobi'
  })
}
