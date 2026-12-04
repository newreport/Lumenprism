/**
 * 在「项目内临时目录」下跑一条命令。
 *
 * 为什么需要：Windows 上系统 `%TEMP%` 可能被安全软件 / 索引服务占用，
 * esbuild 写完临时文件再删会拿到 EPERM（实测 `vite:esbuild-transpile` 直接
 * 报 `Access is denied`，整个 `npm run build` 失败）。把 TEMP/TMP 指到仓库
 * 内的 `.tmp/build-temp`，构建就不再受系统临时目录影响，失败残留也不会污染
 * 用户目录（`.tmp/` 本来就不入库）。
 *
 * 用法：node tools/run-with-local-temp.mjs <command> [args...]
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..')
const tempDir = path.join(repoRoot, '.tmp', 'build-temp')
mkdirSync(tempDir, { recursive: true })

const [command, ...args] = process.argv.slice(2)
if (command === undefined) {
  console.error('[build] 用法：node tools/run-with-local-temp.mjs <command> [args...]')
  process.exit(2)
}

const child = spawn(command, args, {
  stdio: 'inherit',
  cwd: repoRoot,
  env: { ...process.env, TEMP: tempDir, TMP: tempDir },
  // Windows 上 npm 是 .cmd，必须过 shell 才能解析
  shell: process.platform === 'win32',
})

child.on('exit', (code, signal) => {
  if (signal !== null) {
    console.error(`[build] 子进程被信号 ${signal} 终止`)
    process.exit(1)
  }
  process.exit(code ?? 1)
})

child.on('error', (error) => {
  console.error('[build] 子进程启动失败：', error)
  process.exit(1)
})
