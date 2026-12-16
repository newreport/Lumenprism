/**
 * Windows 右下角托盘菜单。
 *
 * 手机 / 桌面把标题栏「更多」整套删掉后，本地 Electron 用户的窗口操作入口
 * 收敛到这里：显示 / 最小化 / 最大化（还原）/ 关闭 / 设置 / 退出。
 *
 * 设计约束：
 * - 只在主进程创建，Web 宿主没有主进程，不受影响；
 * - 任何失败都只打 `[tray]` 日志，绝不拖垮应用启动；
 * - 不改变关窗语义：「关闭窗口」就是 `win.close()`，与标题栏关闭按钮一致，
 *   不做「关闭即最小化到托盘」；`window-all-closed` 仍由 index.ts 决定退出。
 */

import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { IPC } from '../shared/ipc'
import { getLocale, subscribeLocale, tIn } from '../shared/i18n/runtime'
import type { Locale } from '../shared/i18n/types'
import { TRAY_ICON_DATA_URL } from './trayIcon'

export interface AppTray {
  /** 按当前窗口状态重建右键菜单（最大化 / 还原文案切换）。 */
  refresh(): void
  destroy(): void
}

/**
 * 创建托盘。`getMainWindow` 用 getter 而不是固定引用：窗口可能在启动后期才建好，
 * 也可能在极端情况下被重建（macOS activate；Windows 上 window-all-closed 即退出）。
 *
 * 文案全部走共享 i18n（`tray.*` 键 + `app.title`），语言由 `getLocale()` 决定；
 * 主进程在 `settingsStore.patch()` 里已经 `applyLocale()`，这里订阅 `subscribeLocale`
 * 在语言变化后**重建菜单 + 重设悬停提示** —— 托盘菜单是原生对象，不会跟着 React 重渲染。
 *
 * @returns 托盘句柄；图标解码失败 / 创建抛错时返回 null（调用方按无托盘继续）。
 */
export function createAppTray(getMainWindow: () => BrowserWindow | null): AppTray | null {
  /** 当前语言的取词器；`tIn` 是纯函数，不依赖渲染层 hook。 */
  const tr = (key: string): string => tIn(getLocale(), key)

  /** 上次打过日志的 locale：菜单因最大化等状态刷新时不必重复打日志。 */
  let lastLoggedLocale: Locale | null = null
  let tray: Tray
  try {
    const image = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL)
    if (image.isEmpty()) {
      console.warn('[tray] 内嵌图标解码为空，跳过托盘创建')
      return null
    }
    tray = new Tray(image)
  } catch (error) {
    console.warn('[tray] 创建失败（不影响主窗口与启动）：', error)
    return null
  }

  try {
    tray.setToolTip(tr('app.title'))
  } catch (error) {
    console.warn('[tray] 设置悬停提示失败：', error)
  }

  /** 取一个仍然存活的主窗口；已销毁 / 尚未创建时返回 null。 */
  const liveWindow = (): BrowserWindow | null => {
    const win = getMainWindow()
    if (win === null || win.isDestroyed()) return null
    return win
  }

  /** 显示并聚焦；最小化时先还原。与 second-instance 的 revealMainWindow 同语义。 */
  const showAndFocus = (): void => {
    const win = liveWindow()
    if (win === null) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  /**
   * 把「打开设置」事件发给渲染层。
   *
   * 窗口还在加载主帧时，preload 已注册 ipc 监听但渲染层 React 尚未挂载，
   * 直接 send 可能早于 App.tsx 的订阅；等 did-finish-load 再发一次。
   * 已加载完成则立即发。重复发送是幂等的（设置页路由替换 / 推送）。
   */
  const dispatchOpenSettings = (win: BrowserWindow): void => {
    const send = (): void => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(IPC.windowOpenSettings)
      }
    }
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', send)
    } else {
      send()
    }
  }

  const buildMenu = (): Menu => {
    const win = liveWindow()
    const maximized = win !== null && win.isMaximized()

    const template: MenuItemConstructorOptions[] = [
      {
        label: tr('tray.show-window'),
        click: () => {
          try {
            showAndFocus()
          } catch (error) {
            console.warn('[tray] 显示主窗口失败：', error)
          }
        },
      },
      {
        label: tr('tray.minimize'),
        click: () => {
          try {
            liveWindow()?.minimize()
          } catch (error) {
            console.warn('[tray] 最小化失败：', error)
          }
        },
      },
      maximized
        ? {
            label: tr('tray.restore'),
            click: () => {
              try {
                liveWindow()?.unmaximize()
              } catch (error) {
                console.warn('[tray] 还原窗口失败：', error)
              }
            },
          }
        : {
            label: tr('tray.maximize'),
            click: () => {
              try {
                liveWindow()?.maximize()
              } catch (error) {
                console.warn('[tray] 最大化窗口失败：', error)
              }
            },
          },
      {
        label: tr('tray.close-window'),
        click: () => {
          try {
            // 与标题栏关闭按钮同一路径：触发 close 事件（保存窗口状态），
            // 不做「关闭即最小化到托盘」。
            liveWindow()?.close()
          } catch (error) {
            console.warn('[tray] 关闭窗口失败：', error)
          }
        },
      },
      { type: 'separator' },
      {
        label: tr('tray.settings'),
        click: () => {
          try {
            showAndFocus()
            const target = liveWindow()
            if (target === null) return
            dispatchOpenSettings(target)
          } catch (error) {
            console.warn('[tray] 打开设置失败：', error)
          }
        },
      },
      { type: 'separator' },
      {
        label: tr('tray.quit'),
        click: () => {
          // 走正常退出流程：before-quit 里落盘进度 / 关闭服务。
          app.quit()
        },
      },
    ]

    return Menu.buildFromTemplate(template)
  }

  /**
   * 重建右键菜单。
   *
   * 托盘菜单是**原生对象**，React 重渲染带不动它，所以语言一变就必须
   * `setContextMenu()` 再设一次。日志里带 locale 与三条代表文案：
   * 排查「切了日语但托盘还是中文」时，先看这行就知道是没重建还是译文缺失。
   */
  const refresh = (): void => {
    try {
      tray.setContextMenu(buildMenu())
      tray.setToolTip(tr('app.title'))
      if (lastLoggedLocale !== getLocale()) {
        lastLoggedLocale = getLocale()
        console.info(
          `[tray] 菜单已重建 locale=${lastLoggedLocale} ` +
            `labels=${[tr('tray.show-window'), tr('tray.maximize'), tr('tray.quit')].join(' | ')}`,
        )
      }
    } catch (error) {
      console.warn('[tray] 刷新右键菜单失败：', error)
    }
  }

  refresh()

  // 语言变化 → 重建菜单（主进程 applyLocale 会触发 setLocale 的订阅者）。
  const unsubscribeLocale = subscribeLocale(refresh)

  // 左键单击托盘 = 显示并聚焦（Windows 上 click 即左键）。
  tray.on('click', () => {
    try {
      showAndFocus()
    } catch (error) {
      console.warn('[tray] 左键显示窗口失败：', error)
    }
  })

  // 最大化 / 还原时切换菜单项文案。
  const initialWin = liveWindow()
  if (initialWin !== null) {
    initialWin.on('maximize', refresh)
    initialWin.on('unmaximize', refresh)
  }

  return {
    refresh,
    destroy() {
      try {
        unsubscribeLocale()
      } catch {
        // 订阅已失效：忽略
      }
      try {
        tray.destroy()
      } catch (error) {
        console.warn('[tray] 销毁托盘失败：', error)
      }
    },
  }
}
