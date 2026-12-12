#!/usr/bin/env node
/**
 * 看某个场景每轮采样值（判断是不是「首帧即满足 / 需要滚动」两种模式混在一起）。
 * 用法：node tools/perf-samples.cjs <report.json> <idPrefix>
 */
const fs = require('node:fs')
const file = process.argv[2]
const prefix = process.argv[3] || ''
const json = JSON.parse(fs.readFileSync(file, 'utf8'))
for (const e of json.entries || []) {
  if (!e.id.includes(prefix)) continue
  const vals = (e.samples || []).map((s) => (s.readyMs == null ? 'null' : s.readyMs.toFixed(1)))
  console.log(e.id.padEnd(36), vals.join(' / '), e.note ? `:: ${e.note}` : '')
}
