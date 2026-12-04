import { useEffect } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'

/**
 * 阅读时长采集。
 *
 * 统计口径（与设置页说明一致）：**阅读器打开、窗口可见**的时间才算。
 * 窗口最小化 / 切到别的应用时 `document.visibilityState` 变 `hidden`，
 * 计时立即暂停并结算已累计的秒数，不会把挂机时间算成阅读。
 *
 * 上报节奏：
 * - 连续阅读每 60 秒结算一次，`startedAt = now - 已累计秒数`，跨午夜也不会把
 *   整段时长算到前一天；
 * - 窗口隐藏、组件卸载、页面关闭时补报剩余秒数（`< 5s` 的碎片丢弃，
 *   避免来回切窗口刷出一堆 1 秒会话把「连续天数」撑起来）。
 *
 * 会话 id 由主进程按 `设备:开始时间:随机` 生成，天然幂等去重；
 * 这里不需要重试队列，失败只记日志 —— 统计数据丢一条不影响阅读。
 */
const FLUSH_SECONDS = 60
const MIN_SECONDS = 5

export function useReadingSession(bookId: string | undefined): void {
  const pushToast = useAppStore((state) => state.pushToast)
  useEffect(() => {
    if (!bookId || typeof window === 'undefined') return
    const api = window.reader?.reading
    if (!api?.recordSession) return

    let pending = 0
    let goalNotified = false
    let visibility = document.visibilityState === 'visible' ? 'visible' : 'hidden'

    const flush = (): void => {
      if (pending < MIN_SECONDS) {
        pending = 0
        return
      }
      const seconds = pending
      const endedAt = Date.now()
      const startedAt = endedAt - seconds * 1000
      pending = 0
      void api
        .recordSession({ bookId, startedAt, endedAt, seconds })
        .then((result) => {
          if (!result.goalMet || goalNotified) return
          goalNotified = true
          pushToast(t('stats.goal.toast', { minutes: result.dailyMinutes }), 'success')
        })
        .catch((error: unknown) => console.warn('[reading] 记录阅读时长失败', error))
    }

    const tick = window.setInterval(() => {
      if (visibility !== 'visible') return
      pending += 1
      if (pending >= FLUSH_SECONDS) flush()
    }, 1000)

    const onVisibility = (): void => {
      const next = document.visibilityState === 'visible' ? 'visible' : 'hidden'
      if (next === visibility) return
      visibility = next
      if (next === 'hidden') flush()
    }

    const onPageHide = (): void => flush()

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', onPageHide)

    return () => {
      window.clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onPageHide)
      flush()
    }
  }, [bookId, pushToast])
}
