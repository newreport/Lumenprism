#!/usr/bin/env node
/**
 * 渲染层产物 chunk 体积测量（纯 Node，不触发构建）。
 *
 * 扫描 apps/desktop/out/renderer/assets 下的 *.js / *.css：
 *   - 每个文件的字节数（按体积降序）
 *   - 总量
 *   - 大于阈值（默认 20 KiB = 20 * 1024 字节）的文件清单
 * 结果写入 .tmp/chunks.json，并在终端打印前 15 行摘要。
 *
 * 用法：node tools/measure-chunks.cjs
 */

const fs = require('node:fs')
const path = require('node:path')

const REPO_ROOT = path.resolve(__dirname, '..')
const ASSETS_DIR = path.join(REPO_ROOT, 'apps', 'desktop', 'out', 'renderer', 'assets')
const TMP_DIR = path.join(REPO_ROOT, '.tmp')
const OUT_JSON = path.join(TMP_DIR, 'chunks.json')
const THRESHOLD_BYTES = 20 * 1024
const SUMMARY_LINES = 15

function formatBytes(bytes) {
  return `${bytes.toLocaleString('en-US')} B (${(bytes / 1024).toFixed(1)} KiB)`
}

function main() {
  if (!fs.existsSync(ASSETS_DIR)) {
    console.error(`[chunks] 产物目录不存在：${ASSETS_DIR}`)
    console.error('[chunks] 请先由主线程完成一次构建（本脚本不会触发构建）。')
    process.exitCode = 1
    return
  }

  const entries = fs.readdirSync(ASSETS_DIR, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const ext = path.extname(entry.name).toLowerCase()
    if (ext !== '.js' && ext !== '.css') continue
    const fullPath = path.join(ASSETS_DIR, entry.name)
    const stat = fs.statSync(fullPath)
    files.push({ name: entry.name, ext, bytes: stat.size })
  }

  files.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))

  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0)
  const largeFiles = files.filter((file) => file.bytes > THRESHOLD_BYTES)

  const result = {
    generatedAt: new Date().toISOString(),
    assetsDir: path.relative(REPO_ROOT, ASSETS_DIR).replaceAll('\\', '/'),
    thresholdBytes: THRESHOLD_BYTES,
    fileCount: files.length,
    totalBytes,
    files,
    largeFiles
  }

  fs.mkdirSync(TMP_DIR, { recursive: true })
  fs.writeFileSync(OUT_JSON, `${JSON.stringify(result, null, 2)}\n`, 'utf8')

  const lines = []
  lines.push(
    `[chunks] ${files.length} 个 js/css 文件，合计 ${formatBytes(totalBytes)}；` +
      `大于 20 KiB 的 ${largeFiles.length} 个`
  )
  for (const file of files) {
    const flag = file.bytes > THRESHOLD_BYTES ? ' *' : '  '
    lines.push(`${flag} ${file.name}  ${formatBytes(file.bytes)}`)
  }
  lines.push(`[chunks] 完整结果已写入 ${path.relative(REPO_ROOT, OUT_JSON).replaceAll('\\', '/')}`)

  console.log(lines.slice(0, SUMMARY_LINES).join('\n'))
  if (lines.length > SUMMARY_LINES) {
    console.log(`... 其余 ${lines.length - SUMMARY_LINES} 行见 .tmp/chunks.json`)
  }
}

main()
