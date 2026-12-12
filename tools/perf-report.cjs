/**
 * 把 `.tmp/perf/*.json` 的原始测量渲染成 markdown 表（docs/PERF.md 用）。
 *
 * 只做「读 JSON → 出表」，不含任何手写数字：
 *   node tools/perf-report.cjs                      # 基线与优化后各一张表 + 对比
 *   node tools/perf-report.cjs --write docs/PERF.md # 直接写进文档（会保留手写段落标记）
 *
 * 口径：
 *  - 「首次」= 该场景只量 1 次的那一行（first-entry / runs=1）；没有就用中位数代替并标注；
 *  - 「二次」= 中位数（warm，N 次）；
 *  - p95 是 N 个样本的最近秩分位，N=5 时等于最大值；
 *  - 单位 ms，保留 1 位小数；「—」表示这次没测到（超时/跳过）。
 */

const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DIR = path.join(REPO, '.tmp', 'perf')

const GROUP_LABEL = {
  rail: '一级栏',
  settings: '设置页',
  library: '书库',
  continue: '续读页',
  organize: '整理页',
  stats: '统计页',
  theme: '主题切换',
  reader: '阅读器',
  remote: '远程挂载（WebDAV）'
}
const GROUP_ORDER = ['rail', 'settings', 'library', 'continue', 'organize', 'stats', 'theme', 'reader', 'remote']

function load(name) {
  const file = path.join(DIR, name)
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function fmt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (value < 10) return value.toFixed(1)
  return String(Math.round(value))
}

function delta(before, after) {
  if (typeof before !== 'number' || typeof after !== 'number') return '—'
  if (!Number.isFinite(before) || !Number.isFinite(after) || before <= 0) return '—'
  const ratio = before / after
  if (ratio >= 1) return `${ratio.toFixed(1)}× 快`
  return `${(1 / ratio).toFixed(1)}× 慢`
}

/** 一行对应的「首次」数字：优先同 id 的 .first 变体，其次 runs=1 的单跑样本，最后退回中位数。 */
function firstOf(report, entry) {
  const firstEntry = report.entries.find((item) => item.id === entry.id.replace('.warm.', '.first.'))
  if (firstEntry !== undefined && typeof firstEntry.ready.median === 'number') return firstEntry.ready.median
  if (entry.samples.length === 1 && typeof entry.samples[0].readyMs === 'number') return entry.samples[0].readyMs
  return entry.ready.median
}

function table(report, options = {}) {
  const lines = []
  lines.push('| 场景 | 首次 | 二次（中位） | p95 | 备注 |')
  lines.push('| --- | ---: | ---: | ---: | --- |')
  for (const group of GROUP_ORDER) {
    const entries = report.entries.filter((entry) => entry.group === group)
    if (entries.length === 0) continue
    lines.push(`| **${GROUP_LABEL[group] ?? group}** | | | | |`)
    for (const entry of entries) {
      if (options.compactWarmOnly === true && entry.id.includes('rail.first.')) continue
      const note = entry.note ?? ''
      const ipc = entry.kind === 'ipc' ? '（IPC 单次往返）' : ''
      lines.push(
        `| ${entry.label} | ${fmt(firstOf(report, entry))} | ${fmt(entry.ready.median)} | ${fmt(entry.ready.p95)} | ${ipc}${note} |`
      )
    }
  }
  return lines.join('\n')
}

function compare(baseline, after) {
  const lines = []
  lines.push('| 场景 | 优化前（中位） | 优化后（中位） | 变化 | 优化前 p95 | 优化后 p95 |')
  lines.push('| --- | ---: | ---: | --- | ---: | ---: |')
  const byId = new Map(baseline.entries.map((entry) => [entry.id, entry]))
  for (const entry of after.entries) {
    const before = byId.get(entry.id)
    if (before === undefined) continue
    lines.push(
      `| ${entry.label} | ${fmt(before.ready.median)} | ${fmt(entry.ready.median)} | ${delta(
        before.ready.median,
        entry.ready.median
      )} | ${fmt(before.ready.p95)} | ${fmt(entry.ready.p95)} |`
    )
  }
  return lines.join('\n')
}

function main() {
  const baseline = load('baseline-latest.json')
  const after = load('after-latest.json')
  if (baseline === null) {
    console.error('[perf-report] 缺 .tmp/perf/baseline-latest.json')
    process.exit(1)
  }
  const chunks = []
  chunks.push(`### 优化前基线（${baseline.measuredAt} / 每场景 ${baseline.runs} 次 / 首屏可交互 ${fmt(baseline.bootMs)}ms）`)
  chunks.push('')
  chunks.push(table(baseline))
  if (after !== null) {
    chunks.push('')
    chunks.push(`### 优化后实测（${after.measuredAt} / 每场景 ${after.runs} 次 / 首屏可交互 ${fmt(after.bootMs)}ms）`)
    chunks.push('')
    chunks.push(table(after))
    chunks.push('')
    chunks.push('### 逐场景对比（同 id 配对，中位数）')
    chunks.push('')
    chunks.push(compare(baseline, after))
  }
  const notes = [...(baseline.notes ?? []), ...((after && after.notes) ?? [])]
  if (notes.length > 0) {
    chunks.push('')
    chunks.push('### 测量备注（脚本判定 / 跳过原因）')
    chunks.push('')
    for (const note of notes) chunks.push(`- ${note}`)
  }
  const text = chunks.join('\n')
  console.log(text)

  const writeIndex = process.argv.indexOf('--write')
  if (writeIndex > 0) {
    const target = path.resolve(REPO, process.argv[writeIndex + 1])
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, `${text}\n`, 'utf8')
    console.log(`\n[perf-report] 已写入 ${target}`)
  }
}

main()
