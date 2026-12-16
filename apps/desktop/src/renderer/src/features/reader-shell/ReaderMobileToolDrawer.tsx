/**
 * 触控档「⋯」工具抽屉（WP-D 重写）。
 *
 * 实现已迁移到 `./touch/TouchReaderToolDrawer`：自动阅读（开关 + 间隔滑块）
 * 首屏置顶，−/+ 步进删除；本文件保留具名导出与 props 契约，供 ReaderShellView 引用。
 */
export { TouchReaderToolDrawer as ReaderMobileToolDrawer } from './touch/TouchReaderToolDrawer'
export type { TouchReaderToolDrawerProps as ReaderMobileToolDrawerProps } from './touch/TouchReaderToolDrawer'
