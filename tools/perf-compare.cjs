#!/usr/bin/env node
/**
 * 三列对比：任意多个 qa-perf 结果 JSON 并排打同一 id 的 ready.median。
 * 用法：node tools/perf-compare.cjs <a.json> <b.json> [c.json ...] [--ids=子串]
 */
const fs = require('node:fs')

const args = process.argv.slice(2)
const filterArg = args.find((a) => a.startsWith('--ids='))
const files = args.filter((a) => !a.startsWith('--ids='))
const filter = filterArg ? filterArg.slice('--ids='.length) : null
if (files.length < 2) {
  console.error('usage: node tools/perf-compare.cjs a.json b.json [c.json] [--ids=rail.]')
  process.exit(1)
}

const reports = files.map((f) => {
  const json = JSON.parse(fs.readFileSync(f, 'utf8'))
  const map = new Map()
  for (const e of json.entries || []) map.set(e.id, e)
  return { file: f, map }
})

const ids = new Set()
for (const r of reports) for (const id of r.map.keys()) ids.add(id)

const pad = (s, n) => String(s).padEnd(n)
const num = (v) => (v == null ? 'null' : v.toFixed(1))
const head = ['id', ...reports.map((r) => r.file.split(/[\\/]/).pop().slice(0, 22))]
console.log(head.map((h, i) => pad(h, i === 0 ? 34 : 14)).join(''))

for (const id of [...ids].sort()) {
  if (filter && !id.includes(filter)) continue
  const cells = reports.map((r) => {
    const e = r.map.get(id)
    return e ? num(e.ready?.median) : '-'
  })
  console.log(pad(id, 34) + cells.map((c) => pad(c, 14)).join(''))
}
