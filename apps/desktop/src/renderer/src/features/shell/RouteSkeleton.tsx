/**
 * 路由切换骨架屏。
 *
 * 懒加载 chunk 还没到时显示。形状与 `PageScaffold` 的真实版面一致
 * （页头一条标题 + 一句说明，下面是卡片栅格），所以 chunk 到达后替换时
 * 画面不跳；也避免「先闪一行『加载中』文字，再被整页顶掉」的两次重排。
 *
 * 纯静态 + `animate-pulse`，不引入任何 JS 动画；`prefers-reduced-motion` 下
 * 全局规则会把动画归零。
 */
export function RouteSkeleton({ cards = 8 }: { cards?: number }): JSX.Element {
  return (
    <div className="h-full overflow-hidden bg-confetti" aria-hidden="true" data-testid="route-skeleton">
      <div className="mx-auto w-full max-w-[1180px] px-page pb-10 pt-6">
        <div className="border-b-2 border-ink-900 pb-4">
          <div className="h-7 w-44 animate-pulse rounded-pill bg-cream" />
          <div className="mt-2 h-4 w-72 animate-pulse rounded-pill bg-cream/70" />
        </div>
        <div className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-5">
          {Array.from({ length: cards }, (_, index) => (
            <div
              key={index}
              className="rounded-card border-2 border-ink-900 bg-surface p-2 shadow-hard-sm"
            >
              <div className="aspect-[2/3] animate-pulse rounded-panel bg-cream" />
              <div className="px-0.5 pb-0.5 pt-2.5">
                <div className="h-3 w-4/5 animate-pulse rounded-pill bg-cream" />
                <div className="mt-2 h-2 w-2/5 animate-pulse rounded-pill bg-cream/70" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
