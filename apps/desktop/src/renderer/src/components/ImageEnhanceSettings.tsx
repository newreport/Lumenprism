import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { readableError } from '@/reader/shared/hooks'

interface EnhanceCompare {
  originalUrl: string
  enhancedUrl: string
  originalSize: string
  enhancedSize: string
  backend: string
  cached: boolean
  degraded: boolean
  elapsedMs: number
  /** 对照素材：当前页 / 内置示例图（设置页没有当前页时用后者） */
  sourceLabel: string
}

/**
 * 没有当前页时（设置 → 插件）用的内置示例图。
 *
 * 为什么需要：只在阅读器里给对照，用户「在插件页打开开关」时仍然看不到证据；
 * 这张图是确定性生成的细线 + 渐变，2x 放大和锐化的差别肉眼可辨，
 * 也不依赖用户的书库/文件。
 */
async function createSamplePage(): Promise<{ data: Uint8Array; mediaType: string }> {
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 680
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('无法创建示例画布')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height)
  gradient.addColorStop(0, '#1f2937')
  gradient.addColorStop(1, '#94a3b8')
  context.fillStyle = gradient
  context.fillRect(36, 36, 408, 180)
  context.fillStyle = '#0f172a'
  context.font = '600 28px system-ui, sans-serif'
  context.fillText('waifu2x 对照示例', 56, 110)
  context.font = '14px system-ui, sans-serif'
  context.fillText('细线 / 文字 / 渐变：放大后应更锐利', 56, 146)
  context.strokeStyle = '#111827'
  context.lineWidth = 1
  for (let y = 250; y < 640; y += 6) {
    context.beginPath()
    context.moveTo(40, y)
    context.lineTo(440, y + 2)
    context.stroke()
  }
  context.fillStyle = '#111827'
  context.font = '13px system-ui, sans-serif'
  for (let line = 0; line < 8; line += 1) {
    context.fillText('The quick brown fox jumps over the lazy dog. 0123456789', 44, 280 + line * 34)
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (blob === null) throw new Error('示例图导出失败')
  return { data: new Uint8Array(await blob.arrayBuffer()), mediaType: 'image/png' }
}

/**
 * 阅读器「图像增强」区块（waifu2x 插件的前端门面）。
 *
 * ── 为什么放在阅读器里，而不是只放设置页 ─────────────────────────────────
 * 「这张图要不要增强、放大几倍」是**看着画面调**的参数：在设置页调完再退回
 * 书架进阅读器，看不到即时效果。所以阅读器的漫画工具条上有一个折叠面板，
 * 面板里就是这个组件；设置页的插件栏（PluginSettingsSection）也渲染同一批
 * 参数（那份是按插件 schema 通用渲染的，这里是给阅读场景做的专用精简版）。
 *
 * 2026-11-22 增加「效果对照」：只给开关不给证据，用户无法判断增强到底有没有跑。
 * 这里直接拿**当前页**原图跑一次插件，左右并排展示原图 / 增强图，并标出
 * 尺寸、后端、耗时、是否命中缓存 —— 开了没效果时，一眼能看出是没生效还是
 * 这张图本来就看不出差别。
 *
 * `previewBookId / previewPageIndex` 只有阅读器会传；设置页不传，对照区自动隐藏。
 */
export function ImageEnhanceSettings({
  previewBookId,
  previewPageIndex
}: {
  previewBookId?: string
  previewPageIndex?: number
} = {}): JSX.Element {
  const enhance = useAppStore((state) => state.enhance)
  const hydrateEnhance = useAppStore((state) => state.hydrateEnhance)
  const setEnhance = useAppStore((state) => state.setEnhance)

  /**
   * `waifu2x.status` 的失败原因。
   *
   * 为什么组件自己再调一次 status：store 里的镜像只存「算出来的结论」
   * （backend / aiReady），没有地方放错误文案 —— 而「增强不可用」必须把
   * 具体原因告诉用户，否则用户只会看到控件变灰、不知道为什么。
   */
  const [statusError, setStatusError] = useState<string | null>(null)
  const [probing, setProbing] = useState(false)

  useEffect(() => {
    // 插件不可用时根本不发请求：省一次必然失败的 IPC，也不会闪一下错误提示
    if (!enhance.active) {
      setStatusError(null)
      return
    }
    let cancelled = false
    setProbing(true)
    window.reader.plugins
      .invoke('waifu2x', 'waifu2x.status', null)
      .then(
        (result) => {
          if (cancelled) return
          setStatusError(result.ok ? null : result.error)
        },
        (error: unknown) => {
          if (cancelled) return
          setStatusError(readableError(error, '无法读取增强插件状态'))
        }
      )
      .finally(() => {
        if (!cancelled) setProbing(false)
      })
    return () => {
      cancelled = true
    }
  }, [enhance.active])

  /** 面板打开时对齐一次镜像：插件可能刚在设置页被改过 */
  useEffect(() => {
    void hydrateEnhance()
  }, [hydrateEnhance])

  /* ---------------------------- 效果对照（原图 / 增强） ---------------------------- */
  const [compare, setCompare] = useState<EnhanceCompare | null>(null)
  const [compareError, setCompareError] = useState<string | null>(null)
  const [comparing, setComparing] = useState(false)
  const [compareNonce, setCompareNonce] = useState(0)
  /** 当前预览持有的 blob URL：换图 / 卸载时必须 revoke，否则翻几页就漏一堆 */
  const compareUrlsRef = useRef<string[]>([])
  const releaseCompareUrls = (): void => {
    for (const url of compareUrlsRef.current) URL.revokeObjectURL(url)
    compareUrlsRef.current = []
  }

  useEffect(() => {
    if (!enhance.active || !enhance.enabled) {
      releaseCompareUrls()
      setCompare(null)
      setCompareError(null)
      setComparing(false)
      return
    }
    let cancelled = false
    setComparing(true)
    setCompareError(null)
    // 参数刚改完立刻跑会连打三次（开关 / 倍率 / 降噪各一次），压一拍再发
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          /**
           * 素材来源：阅读器传了当前页就用当前页；设置页没有当前页，
           * 用内置示例图 —— 否则「插件页打开了开关」没有任何可验证的证据。
           */
          const page =
            previewBookId !== undefined && previewPageIndex !== undefined
              ? await window.reader.pages.getPage(previewBookId, previewPageIndex)
              : null
          const source = page ?? (await createSamplePage())
          const sourceLabel = page === null ? '示例图' : '当前页'
          const data = new Uint8Array(source.data)
          const originalUrl = URL.createObjectURL(
            new Blob([data], { type: source.mediaType || 'image/jpeg' })
          )
          if (cancelled) {
            URL.revokeObjectURL(originalUrl)
            return
          }
          releaseCompareUrls()
          compareUrlsRef.current = [originalUrl]

          const startedAt = performance.now()
          const response = await window.reader.plugins.invoke('waifu2x', 'waifu2x.process', {
            data,
            scale: enhance.scale,
            denoise: enhance.denoise
          })
          if (cancelled) return
          if (!response.ok) {
            setCompare(null)
            setCompareError(`${response.code}: ${response.error}`)
            return
          }
          const result = response.result as {
            url?: unknown
            width?: unknown
            height?: unknown
            backend?: unknown
            cached?: unknown
            degraded?: unknown
          }
          if (typeof result?.url !== 'string' || result.url.length === 0) {
            setCompare(null)
            setCompareError('插件返回没有图像地址')
            return
          }
          const elapsedMs = Math.round(performance.now() - startedAt)
          const measure = async (url: string): Promise<string> => {
            const image = new Image()
            image.src = url
            try {
              await image.decode()
            } catch {
              // 解码失败不拦预览：尺寸未知就显示 ?
            }
            return image.naturalWidth > 0 ? `${image.naturalWidth}×${image.naturalHeight}` : '?'
          }
          const originalSize = await measure(originalUrl)
          if (cancelled) return
          const enhancedSize =
            typeof result.width === 'number' && typeof result.height === 'number' && result.width > 0
              ? `${result.width}×${result.height}`
              : await measure(result.url)
          if (cancelled) return
          setCompare({
            originalUrl,
            enhancedUrl: result.url,
            originalSize,
            enhancedSize,
            backend: result.backend === 'ai' ? 'AI' : '算法',
            cached: result.cached === true,
            degraded: result.degraded === true,
            elapsedMs,
            sourceLabel
          })
        } catch (error) {
          if (!cancelled) {
            setCompare(null)
            setCompareError(readableError(error, '无法生成对照图'))
          }
        } finally {
          if (!cancelled) setComparing(false)
        }
      })()
    }, 260)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    enhance.active,
    enhance.enabled,
    enhance.scale,
    enhance.denoise,
    previewBookId,
    previewPageIndex,
    compareNonce
  ])

  useEffect(() => {
    return () => releaseCompareUrls()
  }, [])

  const unavailable = statusError !== null
  /**
   * 控件统一禁用条件：**只有**「后端探测失败」才禁用。
   *
   * 刻意不因为「总开关关着」而禁用倍率/降噪：参数是持久化的偏好，
   * 先调好档位再打总开关是很自然的顺序；把控件灰掉会逼用户按特定顺序操作。
   */
  const controlsDisabled = unavailable

  const backendText =
    unavailable
      ? '增强不可用'
      : enhance.backend === 'ai' && enhance.aiReady
        ? 'AI 增强'
        : '算法增强'
  const backendHint = unavailable
    ? statusError
    : probing
      ? '正在检测后端…'
      : enhance.backend === 'ai' && enhance.aiReady
        ? // `status.backend === 'ai'` 只表示「模型就位」，当前版本实际仍走算法路径
          // （宿主对 backend:'ai' 会明确抛「尚未启用」）。所以小字不能写成「已启用」。
          '已检测到模型（当前仍走算法路径）'
        : '双三次放大 + 降噪锐化'

  return (
    <section
      data-testid="reader-enhance"
      data-enhance-active={enhance.active ? 'true' : 'false'}
      className="rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">图像增强</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-300">由插件 waifu2x 提供</p>
        </div>
      </div>

      {!enhance.active ? (
        // 未安装 / 未启用：只留一句话，不放一堆点了没反应的控件
        <p className="mt-3 text-[12px] leading-relaxed text-ink-500">
          未安装或未启用 waifu2x 插件，可在 设置 → 插件 中启用。
        </p>
      ) : (
        <div className="mt-3 space-y-4">
          {/* 总开关 */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-ink-900">启用图像增强</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-ink-300">
                关闭时阅读器显示原图，不改动任何文件
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enhance.enabled}
              aria-label="启用图像增强"
              data-testid="enhance-enabled"
              disabled={controlsDisabled}
              onClick={() => void setEnhance({ enabled: !enhance.enabled })}
              className={cn(
                'relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-40',
                enhance.enabled
                  ? 'border-ink-900 bg-ink-900'
                  : 'border-ink-100 bg-paper-100 hover:border-ink-300'
              )}
            >
              <span
                className={cn(
                  'absolute top-[3px] h-4 w-4 rounded-full bg-surface shadow-sm transition-all',
                  enhance.enabled ? 'left-[25px]' : 'left-[3px]'
                )}
              />
            </button>
          </div>

          {/* 增强模式（scale 是 select：落盘是字符串 '1' / '2'，store 里是数字） */}
          <div>
            <p className="text-[12.5px] font-medium text-ink-900">增强模式</p>
            <div
              role="radiogroup"
              aria-label="增强模式"
              className="mt-2 flex flex-wrap gap-2"
            >
              {(
                [
                  { value: 1 as const, testId: 'enhance-scale-1', label: '1x（只降噪锐化）' },
                  { value: 2 as const, testId: 'enhance-scale-2', label: '2x（放大一倍）' }
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={enhance.scale === option.value}
                  data-testid={option.testId}
                  disabled={controlsDisabled}
                  onClick={() => void setEnhance({ scale: option.value })}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    enhance.scale === option.value
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700',
                    'disabled:cursor-not-allowed disabled:opacity-40'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {/*
              预期管理：超大页面由插件主动降级成 1x（`degraded === true`），但「降级」
              是**每页**的局部事实，不是全局后端状态 —— 所以它不进 enhance-backend，
              只在这里常驻提示一句。否则用户选 2x 后遇到一张没被放大的页，
              会以为开关没生效。
            */}
            <p className="mt-2 text-[10.5px] leading-relaxed text-ink-300">
              超大页面会自动按 1x 处理
            </p>
          </div>

          {/* 降噪强度（denoise 0–2） */}
          <div>
            <p className="text-[12.5px] font-medium text-ink-900">降噪强度</p>
            <div
              role="radiogroup"
              aria-label="降噪强度"
              className="mt-2 flex flex-wrap gap-2"
            >
              {(
                [
                  { value: 0 as const, label: '0 · 关闭' },
                  { value: 1 as const, label: '1 · 标准' },
                  { value: 2 as const, label: '2 · 强力' }
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={enhance.denoise === option.value}
                  data-testid={`enhance-denoise-${option.value}`}
                  disabled={controlsDisabled}
                  onClick={() => void setEnhance({ denoise: option.value })}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    enhance.denoise === option.value
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700',
                    'disabled:cursor-not-allowed disabled:opacity-40'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* 当前后端：算法增强 / AI 增强，取不到就如实说不可用 */}
          <div className="flex items-start gap-2 border-t border-ink-100/70 pt-3">
            <span
              className={cn(
                'mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full',
                unavailable
                  ? 'bg-[#c0303a]'
                  : enhance.backend === 'ai' && enhance.aiReady
                    ? 'bg-accent'
                    : 'bg-emerald-400'
              )}
            />
            <div className="min-w-0">
              <p
                data-testid="enhance-backend"
                className={cn(
                  'text-[12px] font-medium',
                  unavailable ? 'text-rose-deep' : 'text-ink-700'
                )}
              >
                {backendText}
              </p>
              <p className="mt-0.5 break-words text-[11px] leading-relaxed text-ink-300">
                {backendHint}
              </p>
            </div>
          </div>

          {/* 效果对照：有当前页用当前页，没有就用内置示例图。 */}
          <div data-testid="enhance-compare" className="border-t border-ink-100/70 pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-medium text-ink-900">
                  效果对照
                  <span className="ml-1.5 text-[10.5px] font-normal text-ink-300">
                    {previewBookId !== undefined && previewPageIndex !== undefined ? '当前页' : '示例图'}
                  </span>
                </p>
                <button
                  type="button"
                  data-testid="enhance-compare-refresh"
                  disabled={!enhance.enabled || comparing}
                  onClick={() => setCompareNonce((value) => value + 1)}
                  className="rounded-full border border-ink-100 bg-surface/70 px-2.5 py-1 text-[10.5px] font-medium text-ink-500 transition-colors hover:border-ink-300 hover:text-ink-700 disabled:opacity-40"
                >
                  {comparing ? '处理中…' : '重新对照'}
                </button>
              </div>
              {!enhance.enabled ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-300">
                  开启上方开关后，这里会用当前页（没有当前页时用示例图）生成原图 / 增强的并排对照。
                </p>
              ) : compareError !== null ? (
                <p
                  data-testid="enhance-compare-error"
                  className="mt-1.5 break-words rounded-lg bg-rose-soft px-2.5 py-2 text-[11px] leading-relaxed text-rose-deep"
                >
                  对照失败：{compareError}
                </p>
              ) : (
                <>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {[
                      { key: 'original', label: '原图', url: compare?.originalUrl, size: compare?.originalSize },
                      { key: 'enhanced', label: '增强后', url: compare?.enhancedUrl, size: compare?.enhancedSize }
                    ].map((item) => (
                      <div key={item.key} className="min-w-0">
                        <div className="flex h-[132px] items-center justify-center overflow-hidden rounded-lg bg-paper-100">
                          {item.url ? (
                            <img
                              src={item.url}
                              alt={item.label}
                              className="max-h-full max-w-full object-contain"
                              draggable={false}
                            />
                          ) : (
                            <span className="text-[10.5px] text-ink-300">
                              {comparing ? '生成中…' : '暂无'}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 truncate text-center text-[10.5px] text-ink-300">
                          {item.label}
                          {item.size ? ` · ${item.size}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                  {compare !== null ? (
                    <p
                      data-testid="enhance-compare-meta"
                      className="mt-2 text-[10.5px] leading-relaxed text-ink-400"
                    >
                      {compare.backend} · {compare.elapsedMs} ms
                      {compare.cached ? ' · 命中缓存' : ''}
                      {compare.degraded ? ' · 已按 1x 处理' : ''}
                      {' · '}左为原图，右为插件实际输出
                    </p>
                  ) : null}
                </>
              )}
            </div>

          <p className="text-[10.5px] leading-relaxed text-ink-300">
            增强结果由插件缓存，重复翻页不会重复计算；失败时自动回落原图。
          </p>
        </div>
      )}
    </section>
  )
}
