/**
 * Web 版浏览器返回守卫（仅 `isWebMode()` 时安装；桌面端不 import 副作用、不装监听）。
 *
 * 两层 history：
 *  1. 浏览器层：安装时 `pushState` 垫一个哨兵条目，让第一次系统返回先触发
 *     `popstate` 而不是直接离开站点；每次在应用内消化一次返回后重新垫上。
 *  2. 应用层：`routeBack` 路由栈（阅读器等子页面）与手机设置组两级状态。
 *
 * popstate 状态机：
 *  - 手机设置组详情（`mobileSettingsGroup !== null`）：先回设置组列表；
 *  - 阅读器等非主界面：`goBack()` 走自己的路由栈，栈空时兜底回书库；
 *  - 已在书库 / 续读 / 工作台（笔记·整理·统计）/ 设置主界面：第一次返回只 toast
 *    「再按一次退出」，`WEB_EXIT_WINDOW_MS` 内第二次才 `window.close()`，
 *    关不掉（非脚本打开的标签）就落 `about:blank` 空白页；超时后重新计数。
 *
 * 桌面窗口的关闭仍走 `window.reader.window.close()`（标题栏 / 锁屏 / 手机页头），
 * 本模块在桌面模式完全不运行，那条路径一个字节都不变。
 */
import { useAppStore } from '@/store/appStore'
import { LIBRARY_ALL } from '@/store/slices/scope'
import { currentTier } from './appTree'
import { decideWebBackAction } from './webBackDecision'
import { isWebMode } from './webMode'
import { t } from './i18n'

/** 双击退出的判定窗口：要求 500–2000ms，取上限 2000ms。 */
export const WEB_EXIT_WINDOW_MS = 2000

const BASE_STATE = { lpWebBackGuard: 'base' }

/**
 * 安装守卫。`onPendingChange` 在「已按一次、等待第二次」状态变化时回调，
 * 供挂载组件写 `data-exit-pending`（验收断言用）。返回清理函数。
 */
export function installWebBackGuard(onPendingChange?: (pending: boolean) => void): () => void {
  if (!isWebMode()) return () => undefined

  let disposed = false
  let lastExitAt = 0
  let pendingTimer: number | null = null

  const setPending = (value: boolean): void => {
    onPendingChange?.(value)
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer)
      pendingTimer = null
    }
    if (value) {
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null
        lastExitAt = 0
        onPendingChange?.(false)
      }, WEB_EXIT_WINDOW_MS)
    }
  }

  /** 浏览器已经 pop 掉哨兵，应用内消化返回后重新垫底，保证下一次返回仍由我们接管。 */
  const rearm = (): void => {
    try {
      window.history.pushState(BASE_STATE, '')
    } catch {
      // 受限 iframe / 特殊策略下 pushState 可能被禁：不影响应用内路由，
      // 只是浏览器返回可能直接离开页面（与未安装时一致）。
    }
  }

  const exitWeb = (): void => {
    // 脚本打开的标签 window.close() 生效；用户手动打开的标签通常被浏览器拒绝，
    // 紧接着落空白页作为兜底（任务明确要求 window.close() / 落空白页）。
    try {
      window.close()
    } catch {
      /* 浏览器拒绝关闭时走下面的空白页 */
    }
    window.location.replace('about:blank')
  }

  const onPopState = (): void => {
    if (disposed) return
    const state = useAppStore.getState()
    const action = decideWebBackAction({
      route: state.route,
      mobileSettingsGroup: state.mobileSettingsGroup,
      tier: currentTier()
    })

    if (action === 'close-settings-leaf') {
      // 手机设置组详情：先回组列表（只调既有 store action，不改设置页文件）。
      state.setMobileSettingsGroup(null)
      rearm()
      return
    }

    if (action === 'go-back') {
      // 阅读器等非主界面：走应用自己的路由栈回上一级；栈空时兜底回书库。
      const moved = state.goBack()
      if (!moved) state.replaceRoute({ name: 'library', scope: LIBRARY_ALL })
      rearm()
      return
    }

    // 主界面（书库 / 续读 / 工作台 / 设置；桌面树的笔记·整理·统计同为一级栏）：
    // 第一次 toast，窗口内第二次退出。
    const now = Date.now()
    if (lastExitAt !== 0 && now - lastExitAt <= WEB_EXIT_WINDOW_MS) {
      lastExitAt = 0
      setPending(false)
      exitWeb()
      return
    }
    lastExitAt = now
    setPending(true)
    state.pushToast(t('web.back.exit-again'), 'info')
    rearm()
  }

  rearm()
  window.addEventListener('popstate', onPopState)

  return () => {
    disposed = true
    window.removeEventListener('popstate', onPopState)
    if (pendingTimer !== null) window.clearTimeout(pendingTimer)
  }
}
