/**
 * 给「静态接线断言」用的源码读取器。
 *
 * verify-* 有一类断言是读源码文本证明「handler 真的调了某个函数」（纯函数测试抓不到漏接线）。
 * `main/ipc.ts` 与 `store/appStore.ts` 按域拆成目录之后，这类断言需要把多份文件拼回来读。
 * 拼接顺序与拆分前文件内的段落顺序一致，所以 `sliceBetween(a, b)` 这类跨段切片仍然成立。
 *
 * ⚠️ 这是**读取路径**的唯一真值：以后再拆 / 再并，只改这里，verify 脚本本身不动。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'

const MAIN_IPC_FILES = [
  'sources.ts',
  'library.ts',
  'settings.ts',
  'reading.ts',
  'data.ts',
  'window.ts'
] as const

const STORE_SLICE_FILES = [
  'toast.ts',
  'scan.ts',
  'sources.ts',
  'library.ts',
  'session.ts',
  'preferences.ts',
  'organization.ts',
  'enhance.ts',
  'progress.ts'
] as const

function readAll(repo: string, rels: readonly string[]): string {
  return rels
    .map((rel) => fs.readFileSync(path.join(repo, rel), 'utf8'))
    .join('\n')
    .concat('\n')
}

/** 主进程全部 IPC handler 源码（按拆分前的段落顺序拼接）。 */
export function readIpcSource(repo: string): string {
  return readAll(
    repo,
    MAIN_IPC_FILES.map((name) => path.join('apps/desktop/src/main/ipc', name))
  )
}

/** 渲染层 store 全部 slice 源码（组合顺序见 store/appStore.ts）。 */
export function readStoreSource(repo: string): string {
  return readAll(
    repo,
    ['apps/desktop/src/renderer/src/store/appStore.ts'].concat(
      STORE_SLICE_FILES.map((name) => path.join('apps/desktop/src/renderer/src/store/slices', name))
    )
  )
}
