/**
 * 顺序保留的轻量 XML 树。
 *
 * FB2 / DOCX 的正文都是「标签与文字交错」的结构：`<p>前<emphasis>中</emphasis>后</p>`
 * 一旦用对象映射解析，顺序与行内样式就丢了。这里把 fast-xml-parser 的
 * preserveOrder 结果整理成显式的节点树，后面的 FB2 / DOCX 解析器只面对一种形状。
 */

import { XMLParser } from 'fast-xml-parser'

export interface XmlNode {
  /** 本地名（去掉 `w:` / `xlink:` 这类前缀），比较时不必到处写命名空间 */
  tag: string
  /** 原始标签名，保留命名空间，取属性时用 */
  rawTag: string
  attrs: Record<string, string>
  children: XmlNode[]
  /** 直接文字节点的拼接（不含子元素文字） */
  text: string
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  preserveOrder: true,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  allowBooleanAttributes: true
})

function localName(raw: string): string {
  const colon = raw.indexOf(':')
  return colon >= 0 ? raw.slice(colon + 1) : raw
}

function convert(rawNodes: unknown[]): XmlNode[] {
  const out: XmlNode[] = []
  for (const rawNode of rawNodes) {
    if (typeof rawNode !== 'object' || rawNode === null) continue
    const record = rawNode as Record<string, unknown>
    const textValue = record['#text']
    if (typeof textValue === 'string') {
      out.push({
        tag: '#text',
        rawTag: '#text',
        attrs: {},
        children: [],
        text: textValue
      })
      continue
    }
    const keys = Object.keys(record).filter((key) => key !== ':@')
    if (keys.length === 0) continue
    const rawTag = keys[0] ?? ''
    // 处理指令（?xml）与注释没有正文，直接丢掉
    if (rawTag.startsWith('?') || rawTag.startsWith('!')) continue
    const attrsRaw = record[':@']
    const attrs: Record<string, string> = {}
    if (typeof attrsRaw === 'object' && attrsRaw !== null) {
      for (const [key, value] of Object.entries(attrsRaw as Record<string, unknown>)) {
        if (typeof value !== 'string') continue
        attrs[key.startsWith('@_') ? key.slice(2) : key] = value
      }
    }
    const childRaw = record[rawTag]
    const children = Array.isArray(childRaw) ? convert(childRaw) : []
    out.push({
      tag: localName(rawTag),
      rawTag,
      attrs,
      children,
      text: children
        .filter((child) => child.tag === '#text')
        .map((child) => child.text)
        .join('')
    })
  }
  return out
}

/** 解析 XML 并返回根元素；结构损坏时抛中文错误，不把第三方异常漏给用户。 */
export function parseXmlDocument(xml: string): XmlNode {
  let parsed: unknown
  try {
    parsed = parser.parse(xml)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    throw new Error(`XML 结构损坏，无法解析${message.length > 0 ? `：${message}` : ''}`)
  }
  if (!Array.isArray(parsed)) throw new Error('XML 结构损坏，无法解析')
  const roots = convert(parsed)
  const root = roots.find((node) => node.tag !== '#text')
  if (root === undefined) throw new Error('XML 没有根元素')
  return root
}

export function attr(node: XmlNode, name: string): string | null {
  if (node.attrs[name] !== undefined) return node.attrs[name] ?? null
  const local = localName(name)
  for (const [key, value] of Object.entries(node.attrs)) {
    if (localName(key) === local) return value
  }
  return null
}

export function child(node: XmlNode, tag: string): XmlNode | null {
  const local = localName(tag)
  return node.children.find((item) => item.tag === local) ?? null
}

export function children(node: XmlNode, tag: string): XmlNode[] {
  const local = localName(tag)
  return node.children.filter((item) => item.tag === local)
}

export function descendants(node: XmlNode, tag: string): XmlNode[] {
  const local = localName(tag)
  const out: XmlNode[] = []
  const walk = (current: XmlNode): void => {
    for (const item of current.children) {
      if (item.tag === local) out.push(item)
      walk(item)
    }
  }
  walk(node)
  return out
}

export function firstDescendant(node: XmlNode, tag: string): XmlNode | null {
  return descendants(node, tag)[0] ?? null
}

/** 递归拼接节点内所有文字（元素之间的空白保留交给调用方清理）。 */
export function textContent(node: XmlNode): string {
  let out = node.text
  for (const item of node.children) {
    if (item.tag === '#text') continue
    out += textContent(item)
  }
  return out
}

export function cleanXmlText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
}
