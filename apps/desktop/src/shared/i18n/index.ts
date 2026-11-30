/**
 * i18n 共享层出口。三端（main / preload / renderer）都从这里取契约与运行时。
 *
 * 注意这里**不导出 React**：`shared/` 会被主进程的 tsconfig（`types: ["node"]`）
 * 一起编译，任何 React import 都会让主进程类型检查直接失败。
 * 组件用的 `useT()` 在 `renderer/src/lib/i18n.ts`。
 */
export * from './types'
export * from './locale'
export * from './translate'
export * from './runtime'
export * from './format'
