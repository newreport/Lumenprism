/** 阅读器子组件向外暴露的命令式能力，统一由 ReaderView 调用。 */
export interface ReaderHandle {
  next(): void
  prev(): void
  goTo(index: number): void
  /**
   * 自动阅读专用（REQ-21）：前进一页。
   *
   * 与 `next()` 的**关键区别**：已经在末页时**什么都不做**并返回 `false`，
   * 绝不触发「翻过末页 → 切下一本」。
   *
   * 自动阅读到末尾要**停 + 提示**，不能把用户扔进下一本 ——
   * 那是「跨书连续阅读」（REQ-05）的语义，两件事必须分开。
   *
   * 可选：PDF 阅读器不实现它（自动阅读只覆盖漫画与小说）。
   */
  nextAuto?(): boolean
  /** PDF：由外壳顶栏开合左 / 右停靠面板。 */
  togglePanel?(side: 'left' | 'right'): void
}

export interface ReaderCommonProps {
  bookId: string
  pageCount: number
  initialPage: number
  zoom: number
  onPageChange(index: number): void
  /** PDF 的实际页数要等文档解析完才知道，先按扫描估算值渲染，拿到后回填外壳。 */
  onPageCount?(count: number): void
  /**
   * 「到达末尾」事件（REQ-05.3 / 05.9）。
   *
   * **只在「已读完判定」成立后才触发** —— 即末尾哨兵进入视口**且**停留满
   * 800ms。快速划过末页不会触发（停留不足）。
   * 触发一次后不再重复触发，直到离开末尾再回来。
   */
  onReachEnd?(): void
  /**
   * 「到达开头」事件（REQ-05.4 / 05.9）。
   *
   * 语义与 `onReachEnd` 对称：开头哨兵进入视口并停留满 800ms 才触发。
   */
  onReachStart?(): void
}

/** 等比页面的宽高比兜底值（宽 / 高），漫画常见 0.7 左右。 */
export const FALLBACK_ASPECT = 0.7
