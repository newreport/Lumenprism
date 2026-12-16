/**
 * 渲染层唯一 store（zustand）。
 *
 * 按 **slice 模式** 组合：每个领域一个 `StateCreator`，各自独立文件、独立可测；
 * 这里只做装配，不写任何业务分支。
 *
 *   toast         通知（所有 slice 都靠它报错）
 *   scan          扫描状态 / 进度 / 暂停
 *   sources       挂载源列表与挂载 / 移除
 *   library       书库 + 改判 / 元信息 / 文件操作 + 首屏 load()
 *   session       阅读会话与跨本连续阅读
 *   route         导航状态机（唯一的页面真值 + back / forward）
 *   overlay       浮层栈（Menu / Popover / Sheet / Dialog）
 *   preferences   与 settings.json 对应的偏好
 *   organization  标签树 / 合集 / 面板 / 标签筛选
 *   enhance       waifu2x 运行时镜像
 *   progress      阅读进度回写
 *   mobile        双树共享的移动壳状态（三合一页 / 设置组 / 滚动记忆 / 页码镜像）
 *
 * `useAppStore` 仍是**单一实例**：组件里 `useAppStore((s) => s.xxx)` 的写法零改动，
 * 跨 slice 调用（如 library.load() 里调 scan 的订阅、toast 的报错）走 `get()`。
 */

import { create } from 'zustand'
import type { ToastSlice } from './slices/toast'
import { createToastSlice } from './slices/toast'
import type { ScanSlice } from './slices/scan'
import { createScanSlice } from './slices/scan'
import type { SourcesSlice } from './slices/sources'
import { createSourcesSlice } from './slices/sources'
import type { LibrarySlice } from './slices/library'
import { createLibrarySlice } from './slices/library'
import type { SessionSlice } from './slices/session'
import { createSessionSlice } from './slices/session'
import type { RouteSlice } from './slices/route'
import { createRouteSlice } from './slices/route'
import type { ScopeSlice } from './slices/scope'
import { createScopeSlice } from './slices/scope'
import type { OverlaySlice } from './slices/overlay'
import { createOverlaySlice } from './slices/overlay'
import type { PreferencesSlice } from './slices/preferences'
import { createPreferencesSlice } from './slices/preferences'
import type { OrganizationSlice } from './slices/organization'
import { createOrganizationSlice } from './slices/organization'
import type { EnhanceSlice } from './slices/enhance'
import { createEnhanceSlice } from './slices/enhance'
import type { ProgressSlice } from './slices/progress'
import { createProgressSlice } from './slices/progress'
import type { MobileSlice } from './slices/mobile'
import { createMobileSlice } from './slices/mobile'

export type AppState = ToastSlice &
  ScanSlice &
  SourcesSlice &
  LibrarySlice &
  SessionSlice &
  RouteSlice &
  ScopeSlice &
  OverlaySlice &
  PreferencesSlice &
  OrganizationSlice &
  EnhanceSlice &
  ProgressSlice &
  MobileSlice

export const useAppStore = create<AppState>()((...a) => ({
  ...createToastSlice(...a),
  ...createScanSlice(...a),
  ...createSourcesSlice(...a),
  ...createLibrarySlice(...a),
  ...createSessionSlice(...a),
  ...createRouteSlice(...a),
  ...createScopeSlice(...a),
  ...createOverlaySlice(...a),
  ...createPreferencesSlice(...a),
  ...createOrganizationSlice(...a),
  ...createEnhanceSlice(...a),
  ...createProgressSlice(...a),
  ...createMobileSlice(...a)
}))

export type { ViewMode, PanelMode, ToastAction, ToastMessage, ReadingSession, EnhanceState } from './types'
export { errorText } from './types'
