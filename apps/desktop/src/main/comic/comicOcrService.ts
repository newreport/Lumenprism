/**
 * B13-T86：漫画 OCR（可选，按页调用）。
 *
 * 走 Windows 自带的 `Windows.Media.Ocr`：不下载模型、不联网，识别质量取决于系统
 * 已安装的语言包。非 Windows 或系统缺语言包时返回 `ok:false`，不抛异常打断阅读。
 *
 * 只在用户点「识别本页」时执行；临时 PNG 与脚本用完即删，不写入书库或挂载源。
 */

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ComicOcrLine, ComicOcrResult } from '../../shared/ipc'

const MAX_BYTES = 24 * 1024 * 1024
const TIMEOUT_MS = 25_000

const SCRIPT = String.raw`
param([string]$ImagePath, [string]$Language = 'zh-Hans')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
[Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
})[0]
function Await($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  $task.Result
}

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = $null
try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($Language)) } catch { }
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if ($null -eq $engine) {
  [pscustomobject]@{ error = '系统没有可用的 OCR 语言包（设置 → 时间和语言 → 语言 → 可选功能）' } | ConvertTo-Json -Compress
  exit 0
}

$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = @()
foreach ($line in $result.Lines) {
  $minX = [double]::MaxValue; $minY = [double]::MaxValue
  $maxX = 0.0; $maxY = 0.0
  foreach ($word in $line.Words) {
    $rect = $word.BoundingRect
    if ($rect.X -lt $minX) { $minX = $rect.X }
    if ($rect.Y -lt $minY) { $minY = $rect.Y }
    if (($rect.X + $rect.Width) -gt $maxX) { $maxX = $rect.X + $rect.Width }
    if (($rect.Y + $rect.Height) -gt $maxY) { $maxY = $rect.Y + $rect.Height }
  }
  if ($line.Text.Trim().Length -gt 0 -and $maxX -gt $minX) {
    $lines += [pscustomobject]@{
      text = $line.Text
      x = [math]::Round($minX, 1)
      y = [math]::Round($minY, 1)
      width = [math]::Round($maxX - $minX, 1)
      height = [math]::Round($maxY - $minY, 1)
    }
  }
}
[pscustomobject]@{
  width = $decoder.PixelWidth
  height = $decoder.PixelHeight
  lines = $lines
} | ConvertTo-Json -Depth 5 -Compress
`

let scriptPath: string | null = null

function ensureScript(): string {
  if (scriptPath !== null && fs.existsSync(scriptPath)) return scriptPath
  const dir = path.join(os.tmpdir(), 'lumenprism-ocr')
  fs.mkdirSync(dir, { recursive: true })
  scriptPath = path.join(dir, 'win-ocr.ps1')
  fs.writeFileSync(scriptPath, SCRIPT, 'utf8')
  return scriptPath
}

function failed(message: string): ComicOcrResult {
  return { ok: false, engine: 'none', width: 0, height: 0, lines: [], error: message }
}

function run(file: string, language: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        ensureScript(),
        '-ImagePath',
        file,
        '-Language',
        language
      ],
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error !== null) {
          reject(new Error(stderr.trim().slice(0, 300) || error.message))
          return
        }
        resolve(stdout)
      }
    )
  })
}

export class ComicOcrService {
  async recognize(
    data: ArrayBuffer,
    language: 'zh-Hans' | 'zh-Hant' | 'en' | 'ja'
  ): Promise<ComicOcrResult> {
    if (process.platform !== 'win32') return failed('当前系统不支持内置 OCR（仅 Windows）')
    if (data.byteLength === 0) return failed('页面为空')
    if (data.byteLength > MAX_BYTES) return failed('页面超过 24 MB，已跳过识别')

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `lumen-ocr-${randomUUID()}-`))
    const file = path.join(dir, 'page.png')
    try {
      fs.writeFileSync(file, Buffer.from(data))
      const stdout = await run(file, language)
      const text = stdout.trim().split('\n').pop() ?? ''
      const parsed = JSON.parse(text) as {
        error?: string
        width?: number
        height?: number
        lines?: ComicOcrLine[]
      }
      if (typeof parsed.error === 'string') return failed(parsed.error)
      const lines = Array.isArray(parsed.lines)
        ? parsed.lines.filter(
            (line): line is ComicOcrLine =>
              typeof line?.text === 'string' &&
              typeof line.x === 'number' &&
              typeof line.y === 'number' &&
              typeof line.width === 'number' &&
              typeof line.height === 'number'
          )
        : []
      return {
        ok: true,
        engine: 'windows-ocr',
        width: typeof parsed.width === 'number' ? parsed.width : 0,
        height: typeof parsed.height === 'number' ? parsed.height : 0,
        lines
      }
    } catch (reason) {
      return failed(reason instanceof Error ? reason.message : 'OCR 失败')
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // 临时目录清不掉不影响识别结果
      }
    }
  }
}
