# 第七批（性能第二轮）验收一键跑
#
# 为什么是逐条跑：复合的 `npm run verify` 会被安全策略拦（AGENTS.md §3）。
# 为什么用 PowerShell 而不是 bash：本机只有 pwsh 5.1，没有 && / ||。
#
# 用法（仓库根）：
#   pwsh -File tools/accept-r2.ps1            # 全部
#   pwsh -File tools/accept-r2.ps1 -SkipQa    # 只跑静态校验，不跑 Electron QA
#
# 产物：.tmp/accept/r2-<时间戳>.log，最后打印 PASS/FAIL 汇总。

param(
  [switch]$SkipQa,
  [switch]$SkipExe
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dir = Join-Path $root '.tmp\accept'
New-Item -ItemType Directory -Force $dir | Out-Null
$log = Join-Path $dir "r2-$stamp.log"

$results = @()

function Step($name, $cmd) {
  Write-Host "`n===== $name =====" -ForegroundColor Cyan
  Add-Content -LiteralPath $log -Value "`n===== $name =====" -Encoding utf8
  $out = & cmd /c "$cmd 2>&1"
  $code = $LASTEXITCODE
  $out | ForEach-Object { Write-Host $_; Add-Content -LiteralPath $log -Value $_ -Encoding utf8 }
  $script:results += [pscustomobject]@{ Name = $name; Code = $code }
  return $code
}

# 1. 类型检查（core + desktop node/web + tools）
Step 'typecheck' 'npm run typecheck'

# 2. 纯 TS 断言脚本（core 纯逻辑 / 契约）
foreach ($v in @('theme', 'plugins', 'i18n', 'ui-kit', 'design-tokens', 'shelf-views')) {
  Step "verify:$v" "npm run verify:$v"
}

# 3. 本轮新增的 node 断言（不需要 Electron）
Step 'verify:incremental-write' 'npx tsx tools/verify-incremental-write.ts'
Step 'verify:remote-cache-keys' 'node tools/verify-remote-cache-keys.ts'

if (-not $SkipQa) {
  # 4. Electron QA（需要 `npm run sqlite:electron` 的 ABI）
  Step 'sqlite:electron' 'npm run sqlite:electron'
  Step 'qa-shelf-dom' 'node tools/qa-run-electron.cjs tools/qa-shelf-dom.cjs'
  Step 'qa-theme-plugin' 'node tools/qa-run-electron.cjs tools/qa-theme-plugin.cjs'
  Step 'qa-settings-smoke' 'node tools/qa-run-electron.cjs tools/qa-settings-smoke.cjs'
}

if (-not $SkipExe) {
  Step 'qa:exe' 'npm run qa:exe'
}

Write-Host "`n===== 汇总 =====" -ForegroundColor Cyan
$results | ForEach-Object {
  $tag = if ($_.Code -eq 0) { 'PASS' } else { "FAIL(exit=$($_.Code))" }
  $color = if ($_.Code -eq 0) { 'Green' } else { 'Red' }
  Write-Host ("{0,-30} {1}" -f $_.Name, $tag) -ForegroundColor $color
}
$fails = @($results | Where-Object { $_.Code -ne 0 })
Write-Host "`n日志：$log"
if ($fails.Count -gt 0) { exit 1 }
