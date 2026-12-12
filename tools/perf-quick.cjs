#!/usr/bin/env node
/**
 * 快看某个 qa-perf 结果 JSON 的关键行（按 group 打印 median / p95 / 节点数）。
 * 用途：基线落地后先扫一眼，别为了看一眼就跑整套完整报表。
 *
 * 用法：
 *   node tools/perf-quick.cjs .tmp/perf/r2/r2-baseline.json [groupFilter]
 */
const fs = require('node:fs')

const file = process.argv[2]
const only = process.argv[3]
if (!file) {
  console.error('usage: node tools/perf-quick.cjs <report.json> [group]')
  process.exit(1)
}
const report = JSON.parse(fs.readFileSync(file, 'utf8'))
const entries = report.entries || []
const fmt = (v) => (v == null ? 'null' : v.toFixed(1))

const groups = new Map()
for (const e of entries) {
  if (only && !e.group.includes(only)) continue
  if (!groups.has(e.group)) groups.set(e.group, [])
  groups.get(e.group).push(e)
}
for (const [group, list] of groups) {
  console.log(`\n=== ${group} (${list.length}) ===`)
  for (const e of list) {
    const nodes = e.samples?.[0]?.nodes
    console.log(
      `${e.id.padEnd(34)} ${String(e.label).padEnd(22)} ready=${fmt(e.ready?.median).padStart(8)} p95=${fmt(e.ready?.p95).padStart(8)} nodes=${nodes == null ? '-' : nodes}${e.note ? '  :: ' + e.note : ''}`
    )
  }
}
