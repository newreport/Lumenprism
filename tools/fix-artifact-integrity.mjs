/**
 * 打包后修正产物的完整性级别（Windows）。
 *
 * 背景：在低完整性（Low IL）的构建代理 / 沙箱里，electron-builder 写出的 exe
 * 会继承工作目录的 `Mandatory Label\Low Mandatory Level`。Windows 的
 * Exploit Protection / Code Integrity Guard 打开了「阻止低完整性映像」时，
 * 双击会直接被拦下（事件日志：Security-Mitigations/KernelMode Id 6
 * “blocked from loading the low-integrity binary”），表现和杀毒软件拦截一样。
 *
 * 普通开发机在 Medium IL 下构建，产物本来就是 Medium，这一步是幂等的空操作。
 * 失败时不阻断打包：没有 SeRelabel 权限的账号改不了标签，但普通机器不需要改。
 *
 * 用法：node tools/fix-artifact-integrity.mjs dist/win-unpacked
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const dir = process.argv[2]
if (process.platform !== 'win32') {
  console.log('[integrity] 非 Windows，跳过')
  process.exit(0)
}
if (!dir || !fs.existsSync(dir)) {
  console.error(`[integrity] 产物目录不存在：${dir ?? '(未指定)'}`)
  process.exit(1)
}

try {
  execFileSync('icacls', [dir, '/setintegritylevel', '(OI)(CI)Medium', '/T'], {
    stdio: 'ignore',
  })
  console.log(`[integrity] ${dir} → Medium Mandatory Level`)
} catch (error) {
  console.warn(
    `[integrity] 未能调整完整性级别（普通开发机可忽略）：${error instanceof Error ? error.message : String(error)}`,
  )
}
