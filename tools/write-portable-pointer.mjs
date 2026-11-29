/**
 * 打包后补写便携指针：把程序的数据根指到项目 `data/`。
 *
 * 为什么必须放在打包之后：
 *  - electron-builder 每次都会清空 `dist/win-unpacked`，用户书库放在里面等于每次打包
 *    都被连根删掉（本项目的真实事故）。
 *  - `data/` 不在 appOutDir 里，打包不会碰它；`win-unpacked/bootstrap.json` 是便携
 *    指针（优先级高于 userData 里的旧指针），重新生成即可。
 *  - 绝对路径只写在本地产物里，不进源码（AGENTS 禁止把用户磁盘路径写进仓库）。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'

const root = process.cwd()
const appDir = path.join(root, 'dist', 'win-unpacked')
const dataDir = path.join(root, 'data')
const pointer = path.join(appDir, 'bootstrap.json')

if (!fs.existsSync(appDir)) {
  console.error(`[pointer] 找不到程序目录：${appDir}，先执行打包`)
  process.exit(1)
}
if (!fs.existsSync(dataDir)) {
  console.error(`[pointer] 找不到数据目录：${dataDir}`)
  process.exit(1)
}

fs.writeFileSync(
  pointer,
  JSON.stringify({ version: 1, dataDir, migratedFrom: null }, null, 2),
  'utf8'
)
console.log(`[pointer] ${pointer} -> ${dataDir}`)
