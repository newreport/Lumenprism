/**
 * 跨设备稳定键。
 *
 * 书的本地 id 是 `hash(sourceId + relPath)`，sourceId 每台设备都不一样
 * （同一个目录在 Windows 是 `D:\library`，在 Android 是 `/storage/...`），
 * 所以它**不能**拿来跨端对齐。跨端用的是：
 *
 *   sourceKey（挂在源上的逻辑名，用户可对齐）
 *     + 源内相对路径 relPath
 *     → 稳定书键
 *
 * 只要两台设备把同一批文件挂在「同名 sourceKey」下，同一本书就会算出同一个键。
 * sourceKey 的默认值由 `defaultSourceSyncKey()` 决定（见 sourceKey.ts），
 * 用户可以在挂载源里改；改完只需重新同步一次，不搬文件。
 */

/**
 * cyrb128：128 位非加密哈希，纯 JS、无依赖、跨语言可复刻。
 *
 * 这里只用来生成稳定的标识，不做安全用途；移动端用同样的四轮常量即可得到同样结果。
 * 取前 24 个十六进制字符（96 位），碰撞概率对书库规模可以忽略。
 */
export function stableHash(input: string): string {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ code, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ code, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ code, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ code, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  h1 ^= h2 ^ h3 ^ h4
  h2 ^= h1
  h3 ^= h1
  h4 ^= h1
  return [h1, h2, h3, h4]
    .map((value) => (value >>> 0).toString(16).padStart(8, '0'))
    .join('')
    .slice(0, 24)
}

/** 跨设备稳定书键。relPath 统一 `/` 分隔、不补前导斜杠。 */
export function bookSyncKey(sourceSyncKey: string, relPath: string): string {
  const normalizedSource = sourceSyncKey.trim().toLowerCase()
  const normalizedPath = relPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim()
  return stableHash(`${normalizedSource}\u0000${normalizedPath}`)
}

/** 页书签的墓碑键。 */
export function bookmarkSyncKey(bookKey: string, pageIndex: number): string {
  return `${bookKey}#${pageIndex}`
}

/**
 * 挂载源的默认跨设备逻辑名。
 *
 * 用「协议:显示名」而不是路径：路径天然是设备相关的（`D:\library` / `/storage/...`）。
 * 两台设备把同一个书库命名为同一个 label，就自动对齐；不想对齐时在挂载源里改 syncKey 即可。
 */
export function defaultSourceSyncKey(kind: string, label: string): string {
  return `${kind}:${label.trim()}`
}
