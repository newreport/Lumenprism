// @reader/core 单元测试入口（零新增依赖）。
// 1. 递归收集 src 与 test 目录下的 *.test.ts；
// 2. 用仓库已有的 esbuild 把每个测试文件打包成 ESM 到根 .tmp/core-tests；
// 3. 交给 Node 内置 test runner（node --test）执行。
//
// 用法：node packages/core/test/run-tests.mjs
// 失败时以非 0 退出码结束（透传 node --test 的退出码）。
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const coreRoot = resolve(here, '..')
const repoRoot = resolve(coreRoot, '../..')
const outDir = join(repoRoot, '.tmp', 'core-tests')

function collectTestFiles(dir) {
  if (!existsSync(dir)) return []
  const results = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (entry === 'node_modules' || entry === '.tmp') continue
      results.push(...collectTestFiles(full))
    } else if (entry.endsWith('.test.ts')) {
      results.push(full)
    }
  }
  return results
}

const entryPoints = [
  ...collectTestFiles(join(coreRoot, 'src')),
  ...collectTestFiles(join(coreRoot, 'test')),
]

if (entryPoints.length === 0) {
  console.error('[test:core] 未找到任何 *.test.ts 文件')
  process.exit(1)
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

await build({
  entryPoints,
  outdir: outDir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  entryNames: '[dir]/[name]',
  sourcemap: false,
  logLevel: 'warning',
  // core 只依赖 fast-xml-parser / fflate，直接打包；这里仅兜底外部原生模块。
  external: ['better-sqlite3', 'electron'],
})

function collectJsFiles(dir) {
  const files = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) files.push(...collectJsFiles(full))
    else if (entry.endsWith('.js')) files.push(full)
  }
  return files
}

// 根 package.json 是 CommonJS，显式声明产物目录为 ESM，避免 Node 重解析警告。
writeFileSync(join(outDir, 'package.json'), JSON.stringify({ type: 'module' }) + '\n')

const builtFiles = collectJsFiles(outDir)
console.log(`[test:core] 打包 ${entryPoints.length} 个测试文件 -> ${outDir}`)

const run = spawnSync(process.execPath, ['--test', ...builtFiles], {
  stdio: 'inherit',
  cwd: repoRoot,
})

process.exit(run.status ?? 1)
