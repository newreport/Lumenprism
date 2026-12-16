#!/usr/bin/env node
/**
 * app.asar 体积构成测量（纯读，不触发构建 / 打包 / Electron）。
 *
 * 用法：
 *   node tools/measure-asar.cjs [asarPath]
 *
 * 默认测量 dist/win-unpacked/resources/app.asar。
 *
 * 输出：
 *   1. 人类可读表格（总量、文件数、top20 文件、top 目录、顶层分类）；
 *   2. .tmp/asar-report.json（完整逐文件清单与聚合结果）。
 *
 * 另外会顺带测量：
 *   - 同目录 app.asar.unpacked/（asarUnpack 摊到磁盘的原生模块 / WASM）；
 *   - win-unpacked 根目录各条目（exe、locales、resources 等），
 *     因为 Chromium locales 不在 asar 内，electronLanguages 的收益要在这一层看。
 *
 * 注意：asar 头里记录的是文件逻辑字节数；归档实际大小还含头与对齐填充，
 * 两者都会打印，差额即头 + 填充。
 */

const fs = require('node:fs')
const path = require('node:path')
const asar = require('@electron/asar')

const REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_ASAR = path.join(
  REPO_ROOT,
  'dist',
  'win-unpacked',
  'resources',
  'app.asar'
)
const TMP_DIR = path.join(REPO_ROOT, '.tmp')
const OUT_JSON = path.join(TMP_DIR, 'asar-report.json')

const TOP_FILES = 20
const TOP_DIRS = 20

function formatBytes(bytes) {
  if (bytes == null || Number.isNaN(bytes)) return '-'
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 2)} ${units[unit]}`
}

function formatMiB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`
}

/**
 * 递归遍历 asar 头树。
 * @param {string} prefix 当前路径（用 / 分隔）
 * @param {object} node asar 头节点
 * @param {Array} out 文件清单
 */
function walkHeader(prefix, node, out) {
  const children = node.files
  if (!children) return
  for (const [name, child] of Object.entries(children)) {
    const rel = prefix ? `${prefix}/${name}` : name
    if (child.files) {
      walkHeader(rel, child, out)
    } else {
      out.push({
        path: rel,
        bytes: Number(child.size) || 0,
        unpacked: Boolean(child.unpacked),
        offset: child.offset || null
      })
    }
  }
}

/** 聚合到指定深度的目录（depth=1 即顶层 out / node_modules / package.json）。 */
function aggregateByDir(files, depth) {
  const map = new Map()
  for (const file of files) {
    const parts = file.path.split('/')
    const dirParts = parts.slice(0, Math.min(depth, parts.length - 1))
    const key = dirParts.length ? dirParts.join('/') : '(root)'
    const cur = map.get(key) || { path: key, bytes: 0, files: 0 }
    cur.bytes += file.bytes
    cur.files += 1
    map.set(key, cur)
  }
  return [...map.values()].sort((a, b) => b.bytes - a.bytes)
}

/** 顶层分类：out/、node_modules/、其它（package.json 等）。 */
function aggregateTopCategory(files) {
  const map = new Map()
  for (const file of files) {
    const top = file.path.split('/')[0] || '(root)'
    const category = top === 'out' ? 'out/' : top === 'node_modules' ? 'node_modules/' : '其它'
    const cur = map.get(category) || { category, bytes: 0, files: 0 }
    cur.bytes += file.bytes
    cur.files += 1
    map.set(category, cur)
  }
  return [...map.values()].sort((a, b) => b.bytes - a.bytes)
}

/** 递归统计磁盘目录（app.asar.unpacked / win-unpacked 顶层）。 */
function walkDisk(dir, baseRel, out) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      walkDisk(full, rel, out)
    } else if (entry.isFile()) {
      let size = 0
      try {
        size = fs.statSync(full).size
      } catch {
        size = 0
      }
      out.push({ path: rel, bytes: size })
    }
  }
}

function diskDirSizes(rootDir) {
  let entries
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return []
  }
  const rows = []
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name)
    if (entry.isDirectory()) {
      const files = []
      walkDisk(full, entry.name, files)
      rows.push({
        path: entry.name + '/',
        bytes: files.reduce((s, f) => s + f.bytes, 0),
        files: files.length
      })
    } else if (entry.isFile()) {
      rows.push({ path: entry.name, bytes: fs.statSync(full).size, files: 1 })
    }
  }
  return rows.sort((a, b) => b.bytes - a.bytes)
}

function printTable(title, rows, columns) {
  console.log(`\n== ${title} ==`)
  const header = columns.map((c) => c.label.padEnd(c.width || 0)).join('  ')
  console.log(header)
  console.log('-'.repeat(header.length))
  for (const row of rows) {
    console.log(
      columns
        .map((c) => {
          const value = c.format ? c.format(row[c.key]) : String(row[c.key] ?? '')
          return value.padEnd(c.width || 0)
        })
        .join('  ')
    )
  }
}

function main() {
  const asarPath = path.resolve(process.argv[2] || DEFAULT_ASAR)
  if (!fs.existsSync(asarPath)) {
    console.error(`[asar] 找不到 asar：${asarPath}`)
    console.error('[asar] 请先由主线程完成一次打包（本脚本不会触发打包）。')
    process.exitCode = 1
    return
  }

  const stat = fs.statSync(asarPath)
  const rawHeader = asar.getRawHeader(asarPath)
  const headerBytes = rawHeader.headerSize
  const files = []
  walkHeader('', rawHeader.header, files)

  const totalLogical = files.reduce((s, f) => s + f.bytes, 0)
  const unpackedFiles = files.filter((f) => f.unpacked)
  const packedFiles = files.filter((f) => !f.unpacked)
  const packedLogical = packedFiles.reduce((s, f) => s + f.bytes, 0)
  // 归档字节 = 头 + 打包文件（含对齐填充）；unpacked 文件只在头里登记，不占归档数据区。
  const headerAndPaddingBytes = stat.size - headerBytes - packedLogical

  const topFiles = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, TOP_FILES)
  const topDirsDepth1 = aggregateByDir(files, 1).slice(0, TOP_DIRS)
  const topDirsDepth2 = aggregateByDir(files, 2).slice(0, TOP_DIRS)
  const categories = aggregateTopCategory(files)

  // node_modules 按包（node_modules/<pkg> 或 @scope/<pkg>）聚合
  const pkgMap = new Map()
  for (const file of files) {
    const parts = file.path.split('/')
    let pkg = null
    if (parts[0] === 'node_modules') {
      if (parts[1] && parts[1].startsWith('@')) pkg = `node_modules/${parts[1]}/${parts[2]}`
      else pkg = `node_modules/${parts[1]}`
    }
    if (!pkg) continue
    const cur = pkgMap.get(pkg) || { path: pkg, bytes: 0, files: 0 }
    cur.bytes += file.bytes
    cur.files += 1
    pkgMap.set(pkg, cur)
  }
  const topPackages = [...pkgMap.values()].sort((a, b) => b.bytes - a.bytes).slice(0, TOP_DIRS)

  // asarUnpack 磁盘目录（与 asar 同目录的 app.asar.unpacked）
  const unpackedDir = `${asarPath}.unpacked`
  const unpackedDisk = fs.existsSync(unpackedDir) ? diskDirSizes(unpackedDir) : []
  const unpackedDiskTotal = unpackedDisk.reduce((s, r) => s + r.bytes, 0)

  // win-unpacked 根目录（locales / exe / resources 等）
  const resourcesDir = path.dirname(asarPath)
  const appRoot = path.dirname(resourcesDir)
  const appRootEntries = fs.existsSync(appRoot) ? diskDirSizes(appRoot) : []
  const appRootTotal = appRootEntries.reduce((s, r) => s + r.bytes, 0)

  const report = {
    generatedAt: new Date().toISOString(),
    asarPath: path.relative(REPO_ROOT, asarPath).replaceAll('\\', '/'),
    asarFileBytes: stat.size,
    asarHeaderBytes: headerBytes,
    logicalFileBytes: totalLogical,
    packedLogicalBytes: packedLogical,
    headerAndPaddingBytes,
    fileCount: files.length,
    unpackedHeaderFileCount: unpackedFiles.length,
    unpackedHeaderBytes: unpackedFiles.reduce((s, f) => s + f.bytes, 0),
    topFiles,
    topDirsDepth1,
    topDirsDepth2,
    categories,
    topPackages,
    unpackedDisk: {
      dir: path.relative(REPO_ROOT, unpackedDir).replaceAll('\\', '/'),
      exists: fs.existsSync(unpackedDir),
      totalBytes: unpackedDiskTotal,
      entries: unpackedDisk
    },
    appRoot: {
      dir: path.relative(REPO_ROOT, appRoot).replaceAll('\\', '/'),
      totalBytes: appRootTotal,
      entries: appRootEntries
    },
    files
  }

  fs.mkdirSync(TMP_DIR, { recursive: true })
  fs.writeFileSync(OUT_JSON, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

  console.log(`[asar] ${report.asarPath}`)
  console.log(`[asar] 归档实际大小 ${formatMiB(stat.size)}（${stat.size.toLocaleString('en-US')} B）`)
  console.log(
    `[asar] 头内文件逻辑合计 ${formatMiB(totalLogical)}（其中 unpacked ${formatMiB(
      unpackedFiles.reduce((s, f) => s + f.bytes, 0)
    )} 不占归档数据区）；打包文件 ${formatMiB(packedLogical)}，` +
      `头+对齐填充约 ${formatBytes(headerAndPaddingBytes)}；文件数 ${files.length}`
  )
  console.log(
    `[asar] 其中标记 unpacked 的文件 ${unpackedFiles.length} 个、逻辑 ${formatMiB(
      report.unpackedHeaderBytes
    )}（实际落盘在 app.asar.unpacked，不计入 asar 归档字节）`
  )

  printTable(
    `顶层分类（逻辑字节）`,
    categories,
    [
      { key: 'category', label: '分类', width: 16 },
      { key: 'files', label: '文件数', width: 10, format: (v) => String(v) },
      { key: 'bytes', label: '字节', width: 14, format: formatBytes },
      { key: 'bytes', label: 'MiB', width: 10, format: (v) => formatMiB(v) }
    ]
  )

  printTable(
    `Top ${TOP_FILES} 大文件（asar 内逻辑字节）`,
    topFiles,
    [
      { key: 'path', label: '路径', width: 72 },
      { key: 'bytes', label: '字节', width: 14, format: formatBytes },
      { key: 'bytes', label: 'MiB', width: 10, format: (v) => formatMiB(v) },
      { key: 'unpacked', label: 'unpacked', width: 10, format: (v) => (v ? 'yes' : '') }
    ]
  )

  printTable(
    `Top ${TOP_DIRS} 目录（深度 1）`,
    topDirsDepth1,
    [
      { key: 'path', label: '目录', width: 48 },
      { key: 'files', label: '文件数', width: 10, format: (v) => String(v) },
      { key: 'bytes', label: 'MiB', width: 10, format: (v) => formatMiB(v) }
    ]
  )

  printTable(
    `Top ${TOP_DIRS} node_modules 包`,
    topPackages,
    [
      { key: 'path', label: '包', width: 56 },
      { key: 'files', label: '文件数', width: 10, format: (v) => String(v) },
      { key: 'bytes', label: 'MiB', width: 10, format: (v) => formatMiB(v) }
    ]
  )

  if (unpackedDisk.exists) {
    printTable(
      `app.asar.unpacked 磁盘占用（${formatMiB(unpackedDiskTotal)}）`,
      unpackedDisk,
      [
        { key: 'path', label: '路径', width: 48 },
        { key: 'files', label: '文件数', width: 10, format: (v) => String(v) },
        { key: 'bytes', label: 'MiB', width: 10, format: (v) => formatMiB(v) }
      ]
    )
  }

  if (appRootEntries.length) {
    printTable(
      `win-unpacked 根目录（磁盘，合计 ${formatMiB(appRootTotal)}）`,
      appRootEntries,
      [
        { key: 'path', label: '条目', width: 48 },
        { key: 'files', label: '文件数', width: 10, format: (v) => String(v) },
        { key: 'bytes', label: 'MiB', width: 10, format: (v) => formatMiB(v) }
      ]
    )
  }

  console.log(`\n[asar] 完整逐文件清单已写入 ${path.relative(REPO_ROOT, OUT_JSON).replaceAll('\\', '/')}`)
}

main()
