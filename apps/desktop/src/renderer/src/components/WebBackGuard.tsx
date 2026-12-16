import { useEffect, useState } from 'react'
import { installWebBackGuard } from '@/lib/webBackGuard'
import { isWebMode } from '@/lib/webMode'

/**
 * Web 返回守卫的挂载点。
 *
 * 桌面模式：渲染 null、effect 直接返回，不 pushState、不监听 popstate，
 * 桌面窗口关闭行为（`window.reader.window.close()`）完全不受影响。
 *
 * 隐藏标记只供验收读取：`data-exit-pending="true"` 表示已按第一次返回、
 * 正在等待第二次退出确认。
 */
export function WebBackGuard(): JSX.Element | null {
  const [exitPending, setExitPending] = useState(false)

  useEffect(() => {
    if (!isWebMode()) return undefined
    // 已登录（Cookie 有效）时服务端直接给应用，不会经过登录页；
    // 这里把地址栏 / 历史里残留的直达 token 片段抹掉，避免长期留在浏览器历史。
    try {
      if (/(^|[#&?])[/]?p=[^&]+/.test(window.location.hash)) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search)
      }
    } catch {
      /* 受限环境忽略 */
    }
    return installWebBackGuard(setExitPending)
  }, [])

  if (!isWebMode()) return null

  return (
    <div
      data-testid="web-back-guard"
      data-exit-pending={exitPending ? 'true' : 'false'}
      hidden
      aria-hidden="true"
    />
  )
}
