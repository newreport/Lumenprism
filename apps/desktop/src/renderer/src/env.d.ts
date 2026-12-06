/// <reference types="vite/client" />

// 渲染进程全局兜底声明。
// preload 通过 contextBridge 暴露 window.reader，形状以 src/shared/ipc.ts 的 ReaderApi 为准。
// 主进程额外提供了 window.onMaximizedChange（加法能力，不在 ReaderApi 契约内），
// 需要时在调用点做窄类型断言，避免与 src/preload/index.d.ts 的全局声明冲突（TS2717）。
import type { ReaderApi } from '../../shared/ipc'

declare global {
  interface Window {
    reader: ReaderApi
  }

  // tsconfig.web.json 的 types 仅含 vite/client，未加载 @types/node，
  // 而 shared/ipc.ts 引用了 NodeJS.Platform。此处提供最小别名，避免跨进程契约文件报错。
  namespace NodeJS {
    type Platform = string
  }
}

export {}
