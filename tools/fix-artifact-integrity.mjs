/**
 * 修正产物的完整性级别（Windows）。
 *
 * 背景：在低完整性（Low IL）的构建代理 / 沙箱里，写出的 exe / dll 会继承工作目录的
 * `Mandatory Label\Low Mandatory Level`。Windows 的 Exploit Protection / Code Integrity
 * Guard 打开了「阻止低完整性映像」时，Medium 进程加载 Low 文件会被**静默拦下**
 * （事件日志：Security-Mitigations/KernelMode Id 6 “blocked from loading the
 * low-integrity binary”），表现就是「双击没反应、也没有任何弹窗」—— 很容易被误认成杀软报毒。
 *
 * 同样的坑也发生在 `node_modules/electron/dist`：只有 `electron.exe` 本身是 Medium，
 * 同目录的 `d3dcompiler_47.dll` / `vk_swiftshader.dll` / `dxcompiler.dll` / `dxil.dll`
 * 若是从低完整性环境解压出来的，开发模式（`npm run dev`）会整个起不来。
 *
 * 用法：
 *   node tools/fix-artifact-integrity.mjs dist
 *   node tools/fix-artifact-integrity.mjs dist dist-stock node_modules/electron/dist
 *   node tools/fix-artifact-integrity.mjs --check          # 只扫描项目内还有多少 Low 文件
 *
 * 传目录会递归处理；传单个文件只改该文件。
 * 改完会**复查**，仍有 Low 就以非零码退出并列出路径 —— 不再「打印成功但其实没改」。
 *
 * 幂等：普通开发机在 Medium IL 下构建，产物本来就是 Medium，这一步是空操作。
 * 没有 SeRelabel 权限的账号改不了标签，此时如实报告失败，不假装成功。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

if (process.platform !== 'win32') {
  console.log('[integrity] 非 Windows，跳过')
  process.exit(0)
}

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')

/** 用 icacls 列出一个目标下所有 Low Mandatory Level 的文件（含目录自身）。 */
function listLow(target) {
  // 必须传绝对路径：传相对路径时 icacls 回显的也是相对路径，下面的正则只认 `X:\` 开头。
  const absolute = path.resolve(target)
  let output = ''
  try {
    output = execFileSync('icacls', [absolute, '/T', '/C'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 256 * 1024 * 1024
    })
  } catch (error) {
    // icacls 遇到读不了的文件会非零退出，但已处理的部分仍写在 stdout 里。
    output = typeof error?.stdout === 'string' ? error.stdout : ''
  }
  /*
   * icacls 的排版很坑：路径写在 ACE 行的行首，而 `Mandatory Label\...` 那一行
   * **自己不带路径**，并且下一条路径往往直接接在它的行尾（没有换行）：
   *
   *   H:\a\dir Everyone:(I)(CI)(DENY)(DC)
   *                 S-1-4-...:(I)(OI)(CI)(W,D,DC)
   *                 Mandatory Label\Low Mandatory Level:(OI)(CI)(NW)H:\a\dir\b.dll S-1-4-...:(I)(W,D,DC)
   *                                                                               Mandatory Label\Low Mandatory Level:(I)(NW)
   *
   * 所以不能按行解析，必须在整段输出里按出现顺序扫：路径更新「当前归属」，
   * 遇到 Low 标签就把它记到最近那个路径头上。
   *
   * 路径按「盘符 + 反斜杠 + 一串非空白」取，因此**路径里带空格会被截断**。
   * 本仓库路径（`H:\AICache\Lumenprism`）没有空格；换仓库位置时留意这一点。
   */
  const low = []
  let current = null
  for (const match of output.matchAll(/([A-Za-z]:\\\S+)|(Low Mandatory Level)/g)) {
    if (match[1] !== undefined) {
      current = match[1]
    } else if (current !== null) {
      low.push(current)
    }
  }
  return low
}

if (checkOnly) {
  // 给了路径就只扫这些；没给就扫打包链路上的固定位置。
  const custom = args.filter((item) => !item.startsWith('--'))
  const roots =
    custom.length > 0
      ? custom
      : ['dist', 'dist-stock', 'out', 'node_modules/electron/dist', 'node_modules/@esbuild']
  let total = 0
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    const low = listLow(root)
    total += low.length
    if (low.length === 0) {
      console.log(`[integrity] ✓ ${root}：没有低完整性文件`)
      continue
    }
    console.log(`[integrity] ✗ ${root}：${low.length} 个低完整性文件`)
    for (const item of low.slice(0, 10)) console.log(`             ${item}`)
    if (low.length > 10) console.log(`             …… 其余 ${low.length - 10} 个`)
  }
  process.exit(total === 0 ? 0 : 1)
}

const targets = args.filter((item) => !item.startsWith('--'))
if (targets.length === 0) {
  console.error('[integrity] 未指定目标。用法：node tools/fix-artifact-integrity.mjs <路径…> | --check')
  process.exit(1)
}

let failed = false
for (const target of targets) {
  if (!fs.existsSync(target)) {
    console.error(`[integrity] 产物不存在：${target}`)
    failed = true
    continue
  }
  const stat = fs.statSync(target)
  const level = stat.isDirectory() ? '(OI)(CI)Medium' : 'Medium'
  let output = ''
  try {
    output = execFileSync('icacls', [target, '/setintegritylevel', level, '/T', '/C'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024
    })
  } catch (error) {
    output = `${error?.stdout ?? ''}\n${error?.stderr ?? ''}`
  }
  const done = output.match(/已成功处理 (\d+) 个文件/)
  const errors = output.match(/处理 (\d+) 个文件时失败/)

  // 改完必须复查：icacls 返回 0 不代表每个文件都改成功了。
  const remaining = listLow(target)
  if (remaining.length > 0) {
    failed = true
    console.error(`[integrity] ✗ ${target}：仍有 ${remaining.length} 个低完整性文件`)
    for (const item of remaining.slice(0, 10)) console.error(`             ${item}`)
    if (remaining.length > 10) console.error(`             …… 其余 ${remaining.length - 10} 个`)
    console.error('             账号可能没有 SeRelabel 权限；请在 Medium 完整性的终端里重新构建。')
    continue
  }
  const count = done ? `${done[1]} 个文件` : '全部'
  const failedCount = errors && errors[1] !== '0' ? `（${errors[1]} 个失败）` : ''
  console.log(`[integrity] ✓ ${target} → Medium Mandatory Level（${count}${failedCount}，复查无残留）`)
}

process.exit(failed ? 1 : 0)
