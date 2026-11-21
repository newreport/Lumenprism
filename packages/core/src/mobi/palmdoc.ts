/**
 * PalmDOC LZ77 解压（compression = 2）。
 *
 * 为什么单独一个文件：这是整个 MOBI 链路里唯一「写错了也不报错、只出乱码」的算法，
 * 必须能被单测直接打进来（verify-mobi 的 A 组就是这么用的）。
 * 算法事实见 docs/MOBI-FORMAT.md §2，四个坑逐条对应下面的分支，改之前先读那份文档。
 */

/**
 * 解压一条 PalmDOC 记录。
 *
 * 输入必须是「已裁尾」的记录（见 trimTrailingEntries）：
 * 尾部那几字节是索引/对齐用的元数据，参与解压会被当成长度字段，解出垃圾。
 */
export function decompressPalmDoc(data: Uint8Array): Uint8Array {
  // 用可增长缓冲而不是 number[]：正文记录可能上万条，逐字节 push 进数组
  // 在 Hermes 上会被装箱成 double 数组，内存是字节的数倍。
  let capacity = Math.max(1024, data.length * 4)
  let out = new Uint8Array(capacity)
  let length = 0

  const ensure = (extra: number): void => {
    if (length + extra <= capacity) return
    while (length + extra > capacity) capacity *= 2
    const next = new Uint8Array(capacity)
    next.set(out.subarray(0, length))
    out = next
  }

  let p = 0
  const total = data.length
  while (p < total) {
    const c = data[p++] as number

    if (c >= 1 && c <= 8) {
      // 接下来 c 个字节是字面量
      const run = Math.min(c, total - p)
      ensure(run)
      for (let k = 0; k < run; k += 1) out[length++] = data[p++] as number
      continue
    }

    if (c < 0x80) {
      // 0x00 与 0x09..0x7F 都是单字节字面量。
      // ★ 坑 3：c === 0 不是「复制 8 个零」，就是一个零字节，否则 HTML 标签会被撕碎。
      ensure(1)
      out[length++] = c
      continue
    }

    if (c >= 0xc0) {
      // ★ 坑 1：0xC0..0xFF 表示「空格 + (c ^ 0x80)」两个字节。
      // 缺这一支会让 UTF-8 中文全花（每个高位字节都被当成回溯标记）。
      ensure(2)
      out[length++] = 0x20
      out[length++] = c ^ 0x80
      continue
    }

    // 0x80..0xBF：两字节回溯引用
    if (p >= total) break
    // ★ 坑 4：标记字节 c 在**高位**。写成 (data[p++] << 8) | c 会把距离算成
    // 完全不同的值，症状与「裁尾写错」几乎一致，极难定位。
    const code = (c << 8) | (data[p++] as number)
    // ★ 坑 2：距离是 11 位（0x07ff），不是 10 位（0x3ff）。
    const distance = (code >> 3) & 0x07ff
    const runLength = (code & 7) + 3

    ensure(runLength)
    if (distance > runLength) {
      // 不重叠：可以按切片一次拷完（等价 Python 的 o[-m : n-m]）
      const start = length - distance
      for (let k = 0; k < runLength; k += 1) {
        out[length++] = start + k >= 0 ? (out[start + k] as number) : 0
      }
    } else {
      // 允许重叠：每次都要重新取「当前末尾往回 distance 字节」，
      // 这样重复图案（比如一排空格）才能按预期自我复制。
      for (let k = 0; k < runLength; k += 1) {
        const index = length - distance
        out[length++] = index >= 0 ? (out[index] as number) : 0
      }
    }
  }

  return out.subarray(0, length)
}

/**
 * 裁掉文本记录尾部的附加数据（extraFlags）。
 *
 * 必须在**解压之前**做：这些字节是记录级索引 / 多字节对齐填充，
 * 解压器会把它们当压缩指令读，导致该记录末尾错位。
 *
 * extraFlags 的位含义（calibre 的 extra_data_flags）：
 *  - bit0：最后有 (lastByte & 3) + 1 字节的多字节重叠数据；
 *  - bit1..：每置一位，尾部就多一段「7 位变长整数 + 数据」的 trailer。
 */
export function trimTrailingEntries(data: Uint8Array, extraFlags: number): Uint8Array {
  if (extraFlags <= 0 || data.length === 0) return data

  let flags = extraFlags
  const multibyte = (flags & 1) !== 0
  let trailerCount = 0
  while (flags > 1) {
    if ((flags & 2) !== 0) trailerCount += 1
    flags >>= 1
  }

  let view = data
  for (let i = 0; i < trailerCount; i += 1) {
    // 尾部 4 字节里藏着 trailer 长度：7 位一组、大端拼接；
    // 遇到最高位为 1 的字节说明这是「长度字段的起点」，从头重算。
    const start = Math.max(0, view.length - 4)
    let size = 0
    for (let k = start; k < view.length; k += 1) {
      const byte = view[k] as number
      if ((byte & 0x80) !== 0) size = 0
      size = (size << 7) | (byte & 0x7f)
    }
    if (size <= 0 || size > view.length) break
    view = view.subarray(0, view.length - size)
  }

  if (multibyte && view.length > 0) {
    const last = view[view.length - 1] as number
    const drop = (last & 0x3) + 1
    if (drop <= view.length) view = view.subarray(0, view.length - drop)
  }

  return view
}
