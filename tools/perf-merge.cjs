/**
 * 把「补测」的原始 JSON 合并进一份基线/优化后的主 JSON（按场景 id 覆盖）。
 *
 * 用法：
 *   node tools/perf-merge.cjs --base .tmp/perf/baseline-latest.json --add .tmp/perf/baseline-xxx.json
 *
 * 为什么需要：整轮跑完要二十多分钟，若只有某几组的就绪判定被修正，只补跑那几组更快，
 * 但报告必须来自同一份数据。合并只按 id 替换条目、追加备注，不做任何数值加工。
 */

const fs = require('node:fs')
const path = require('node:path')

const argv = process.argv.slice(2)
const arg = (name) => {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : null
}

const basePath = arg('--base')
const addPath = arg('--add')
if (basePath === null || addPath === null) {
  console.error('用法：node tools/perf-merge.cjs --base <主 json> --add <补测 json> [--add ...]')
  process.exit(1)
}

const read = (file) => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
const base = read(basePath)

const adds = []
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] === '--add') adds.push(read(argv[index + 1]))
}

const byId = new Map(base.entries.map((entry) => [entry.id, entry]))
let replaced = 0
let added = 0
for (const extra of adds) {
  for (const entry of extra.entries) {
    if (byId.has(entry.id)) replaced += 1
    else added += 1
    byId.set(entry.id, entry)
  }
  for (const note of extra.notes ?? []) {
    if (!base.notes.includes(note)) base.notes.push(note)
  }
}

base.entries = [...byId.values()]
base.mergedFrom = [...(base.mergedFrom ?? []), ...adds.map((extra) => extra.measuredAt)]
if (typeof adds[0]?.bootMs === 'number') base.bootMs = base.bootMs ?? adds[0].bootMs

fs.writeFileSync(path.resolve(basePath), `${JSON.stringify(base, null, 2)}\n`, 'utf8')
console.log(`[perf-merge] 覆盖 ${replaced} 条 / 新增 ${added} 条 → ${basePath}（共 ${base.entries.length} 条）`)
