/**
 * novel-tts —— 内置小说朗读插件（D1 沙箱，零依赖 CJS）。
 *
 * 真正的语音合成、逐字高亮、跟随翻页由宿主渲染层完成：
 * D1 沙箱拿不到 DOM，也拿不到 `speechSynthesis`，在插件里“播放音频”是做不到的。
 * 本文件只负责生命周期与能力探测，避免把不可用的引擎写成可用。
 *
 * 引擎现状：系统语音（Windows SAPI / CPU）。GPU、核显推理需要额外的模型与运行时，
 * 没装模型时 status 会如实返回 `gpu: false`，宿主不会把 CPU 合成标成 GPU。
 */

'use strict'

const VERSION = '1.0.0'

module.exports = (api) => {
  function readSetting(key, fallback) {
    try {
      const value = api.settings.get(key)
      return value === undefined || value === null ? fallback : value
    } catch (_) {
      return fallback
    }
  }

  return {
    activate() {
      try {
        api.log(
          'info',
          'novel-tts 已启用：语速 ' +
            String(readSetting('rate', 1)) +
            'x，逐字高亮 ' +
            (readSetting('highlight', true) ? '开' : '关'),
        )
      } catch (_) {
        // 日志失败不阻断阅读
      }
    },
    deactivate() {},
    commands: {
      status() {
        return {
          version: VERSION,
          engine: 'system-speech',
          gpu: false,
          igpu: false,
          cpu: true,
          // 宿主自己读 speechSynthesis 判断；这里只报告“插件没能力做本地神经推理”
          reason: '未随包分发 TTS 模型与推理运行时，回落到系统语音'
        }
      }
    }
  }
}
