/**
 * 朗读引擎（B12 T78）：系统语音仍在渲染层，Edge / OpenAI 兼容合成放到主进程。
 *
 * 边界：
 *  - 主进程只负责「文字 → 一小段音频」，不缓存、不写用户目录，返回 data URL；
 *  - OpenAI key 只从 CredentialStore 读，不经过渲染层；
 *  - Edge TTS 走 Microsoft Read Aloud WebSocket（msedge-tts，MIT），
 *    未装依赖 / 网络失败都抛可读错误，绝不冒充「已可用」；
 *  - 每段限长，避免一次 IPC 把整章塞进 WebSocket / HTTP。
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts'
import type { TtsSynthesisResult, TtsStatus } from '../../shared/ipc'

const MAX_TTS_CHARS = 1800
const EDGE_TIMEOUT_MS = 45_000

export interface TtsSettings {
  engine: 'system' | 'edge' | 'openai'
  edgeVoice: string
  openAiBaseUrl: string
  openAiModel: string
  openAiVoice: string
}

export class TtsService {
  private readonly getSettings: () => TtsSettings
  private readonly getKey: () => string | null

  constructor(options: { settings: () => TtsSettings; getKey: () => string | null }) {
    this.getSettings = options.settings
    this.getKey = options.getKey
  }

  status(): TtsStatus {
    const settings = this.getSettings()
    const hasKey = this.getKey() !== null
    if (settings.engine === 'system') {
      return { engine: 'system', configured: true, hasOpenAiKey: hasKey, message: '使用系统语音' }
    }
    if (settings.engine === 'edge') {
      return {
        engine: 'edge',
        configured: true,
        hasOpenAiKey: hasKey,
        message: `Edge TTS · ${settings.edgeVoice}`,
      }
    }
    const configured = settings.openAiBaseUrl.length > 0 && hasKey
    return {
      engine: 'openai',
      configured,
      hasOpenAiKey: hasKey,
      message: configured
        ? `OpenAI 兼容 TTS · ${settings.openAiModel} / ${settings.openAiVoice}`
        : settings.openAiBaseUrl.length === 0
          ? '未填写 OpenAI 兼容 TTS 地址'
          : '未保存 OpenAI 兼容 TTS key',
    }
  }

  async synthesize(
    text: string,
    engineOverride?: 'system' | 'edge' | 'openai'
  ): Promise<TtsSynthesisResult> {
    const clean = text.replace(/\s+/g, ' ').trim()
    if (clean.length === 0) throw new Error('没有可朗读的文字')
    const input = clean.slice(0, MAX_TTS_CHARS)
    const settings = this.getSettings()
    const engine = engineOverride ?? settings.engine
    if (engine === 'system') {
      const audio = await this.synthesizeSystem(input)
      return { audio: `data:audio/wav;base64,${audio.toString('base64')}`, mime: 'audio/wav', chars: input.length }
    }
    if (engine === 'edge') {
      const audio = await this.synthesizeEdge(input, settings.edgeVoice)
      return { audio: `data:audio/mpeg;base64,${audio.toString('base64')}`, mime: 'audio/mpeg', chars: input.length }
    }
    const audio = await this.synthesizeOpenAi(input, settings)
    return {
      audio: `data:${audio.mime};base64,${audio.data.toString('base64')}`,
      mime: audio.mime,
      chars: input.length,
    }
  }

  /**
   * Windows 系统语音（SAPI）。
   *
   * 为什么不用渲染层的 `speechSynthesis`：Electron/Chromium 在这台机器上
   * `getVoices()` 恒为空（系统里明明装了 Huihui/Kangkang），
   * `speak()` 也不触发 `onstart`。这里直接调用 Windows PowerShell 5.1 的
   * `System.Speech`，用系统已安装的 SAPI 声音离线合成 WAV，再按 data URL 回传。
   * 非 Windows 平台明确报错，由渲染层决定是否降级到 Edge。
   */
  private async synthesizeSystem(input: string): Promise<Buffer> {
    if (process.platform !== 'win32') {
      throw new Error('系统语音合成只在 Windows 上可用')
    }
    const out = join(tmpdir(), `lumenprism-tts-${randomUUID()}.wav`)
    const payload = Buffer.from(input, 'utf8').toString('base64')
    const script = [
      "$ErrorActionPreference='Stop'",
      'Add-Type -AssemblyName System.Speech',
      `$text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}'))`,
      '$synth=New-Object System.Speech.Synthesis.SpeechSynthesizer',
      '$synth.Rate=0',
      `$synth.SetOutputToWaveFile('${out.replace(/'/g, "''")}')`,
      '$synth.Speak($text)',
      '$synth.Dispose()',
    ].join('\r\n')
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
          { windowsHide: true }
        )
        let stderr = ''
        const timer = setTimeout(() => {
          child.kill()
          reject(new Error('系统语音合成超时'))
        }, 30_000)
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8')
        })
        child.on('error', (error) => {
          clearTimeout(timer)
          reject(error)
        })
        child.on('close', (code) => {
          clearTimeout(timer)
          if (code === 0) resolve()
          else reject(new Error(stderr.trim().slice(0, 300) || `PowerShell 退出码 ${code}`))
        })
        child.stdin.end(script, 'utf8')
      })
      const data = await readFile(out)
      if (data.length === 0) throw new Error('系统语音返回空音频')
      return data
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`系统语音合成失败：${message}`)
    } finally {
      await unlink(out).catch(() => undefined)
    }
  }

  private async synthesizeEdge(input: string, voice: string): Promise<Buffer> {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 15_000, synthesisTimeoutMs: EDGE_TIMEOUT_MS })
    try {
      await tts.setMetadata(
        voice.trim().length > 0 ? voice.trim() : 'zh-CN-XiaoxiaoNeural',
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      )
      const { audioStream } = tts.toStream(input, { rate: 1, pitch: '+0Hz', volume: '+0%' })
      const chunks: Buffer[] = []
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          audioStream.destroy()
          reject(new Error('Edge TTS 合成超时'))
        }, EDGE_TIMEOUT_MS)
        audioStream.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })
        audioStream.on('end', () => {
          clearTimeout(timer)
          resolve()
        })
        audioStream.on('error', (error: unknown) => {
          clearTimeout(timer)
          reject(error instanceof Error ? error : new Error(String(error)))
        })
      })
      const data = Buffer.concat(chunks)
      if (data.length === 0) throw new Error('Edge TTS 返回空音频')
      return data
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Edge TTS 合成失败：${message}`)
    } finally {
      tts.close()
    }
  }

  private async synthesizeOpenAi(
    input: string,
    settings: TtsSettings,
  ): Promise<{ data: Buffer; mime: string }> {
    const baseUrl = settings.openAiBaseUrl.trim().replace(/\/+$/, '')
    if (baseUrl.length === 0) throw new Error('未配置 OpenAI 兼容 TTS 地址')
    const key = this.getKey()
    if (key === null) throw new Error('未保存 OpenAI 兼容 TTS key')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), EDGE_TIMEOUT_MS)
    try {
      const response = await fetch(`${baseUrl}/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: settings.openAiModel.trim().length > 0 ? settings.openAiModel.trim() : 'tts-1',
          input,
          voice: settings.openAiVoice.trim().length > 0 ? settings.openAiVoice.trim() : 'alloy',
          response_format: 'mp3',
        }),
        signal: controller.signal,
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(`HTTP ${response.status}${detail.length > 0 ? `：${detail.slice(0, 200)}` : ''}`)
      }
      const mime = response.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg'
      const data = Buffer.from(await response.arrayBuffer())
      if (data.length === 0) throw new Error('TTS 服务返回空音频')
      return { data, mime }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new Error('OpenAI 兼容 TTS 请求超时')
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`OpenAI 兼容 TTS 合成失败：${message}`)
    } finally {
      clearTimeout(timer)
    }
  }
}
