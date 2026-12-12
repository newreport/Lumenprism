#!/usr/bin/env node
/**
 * 第二轮性能报表：四份 JSON → 三列 markdown（基线 / 本轮 / 累计）。
 *
 * 三列口径：
 *   基线  = 本轮动手之前那一跑（本轮基线，r2-baseline.json）
 *   本轮  = 本轮优化之后那一跑（r2-after.json）
 *   累计  = 上一轮动手之前那一跑（r1-baseline.json）→ 本轮之后（r2-after.json）
 * 另附「上轮」列（r1-after.json）用来分清哪些是第一轮已经拿到的。
 *
 * 「不可比」规则（会话里定的）：同一场景两次测量都 < 20ms，或绝对值差 < 20ms，
 * 一律标「不可比」，不写成优化成果。
 *
 * 用法：
 *   node tools/perf-r2-report.cjs --dir .tmp/perf/r2 --out .tmp/perf/r2/r2-tables.md
 */
const fs = require('node:fs')
const path = require('node:path')

const args = process.argv.slice(2)
const getArg = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : fallback
}

const dir = getArg('--dir', path.join(__dirname, '..', '.tmp', 'perf', 'r2'))
const out = getArg('--out', path.join(dir, 'r2-tables.md'))
const NOISE_MS = 20

function load(name) {
  const file = path.join(dir, name)
  if (!fs.existsSync(file)) return null
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  const map = new Map()
  for (const e of json.entries || []) map.set(e.id, e)
  return { file: name, map, meta: json.meta || {} }
}

const r1b = load('r1-baseline.json')
const r1a = load('r1-after.json')
const r2b = load('r2-baseline.json')
const r2a = load('r2-after.json')

const fmt = (v) => (v == null ? '—' : v.toFixed(1))
function ratio(from, to) {
  if (from == null || to == null || to <= 0) return null
  return from / to
}
function verdict(base, next) {
  if (base == null || next == null) return '—'
  // 低于一帧（16.7ms）的测量只能说明「首帧就满足了」，不构成快慢结论
  if (base < NOISE_MS || next < NOISE_MS) return '一帧量级·不可比'
  const diff = base - next
  if (Math.abs(diff) < NOISE_MS) return '无变化'
  return diff > 0 ? `快 ${(base / next).toFixed(1)}×` : `慢 ${(next / base).toFixed(1)}×`
}

const ids = new Set()
for (const r of [r1b, r1a, r2b, r2a]) if (r) for (const id of r.map.keys()) ids.add(id)

const rows = []
for (const id of [...ids].sort()) {
  const e2b = r2b?.map.get(id)
  const e2a = r2a?.map.get(id)
  const e1b = r1b?.map.get(id)
  const e1a = r1a?.map.get(id)
  const group = (e2b || e2a || e1b || e1a)?.group ?? ''
  const label = (e2b || e2a || e1b || e1a)?.label ?? ''
  const base = e2b?.ready?.median ?? null
  const now = e2a?.ready?.median ?? null
  const cumFrom = e1b?.ready?.median ?? null
  rows.push({
    id,
    group,
    label,
    base,
    now,
    cumFrom,
    lastRound: e1a?.ready?.median ?? null,
    verdict: verdict(base, now),
    cumVerdict: verdict(cumFrom, now),
    note: e2a?.note || e2b?.note || ''
  })
}

const groups = []
for (const r of rows) if (!groups.includes(r.group)) groups.push(r.group)

let md = ''
md += '| 场景 | 基线 | 本轮 | 上轮 | 累计基线 | 本轮 vs 基线 | 累计 |\n'
md += '| --- | ---: | ---: | ---: | ---: | --- | --- |\n'
for (const g of groups) {
  const list = rows.filter((r) => r.group === g)
  md += `| **${g}** (${list.length}) | | | | | | |\n`
  for (const r of list) {
    md += `| ${r.label} | ${fmt(r.base)} | ${fmt(r.now)} | ${fmt(r.lastRound)} | ${fmt(r.cumFrom)} | ${r.verdict} | ${r.cumVerdict} |\n`
  }
}

fs.writeFileSync(out, md, 'utf8')
console.log(`wrote ${out} (${rows.length} rows, ${groups.length} groups)`)
if (!r2a) console.log('提示：r2-after.json 还不存在，本轮列为空。')
