export function SkeletonCard({ index }: { index: number }): JSX.Element {
  return (
    <div
      className="rounded-card border border-ink-900/[0.03] bg-surface p-2 shadow-hard-sm"
      style={{ animationDelay: `${index * 90}ms` }}
    >
      <div className="aspect-[2/3] animate-pulse rounded-panel bg-paper-200/80" />
      <div className="px-0.5 pb-0.5 pt-2.5">
        <div className="h-3 w-4/5 animate-pulse rounded-full bg-paper-200" />
        <div className="mt-2 h-2 w-2/5 animate-pulse rounded-full bg-paper-200/70" />
      </div>
    </div>
  )
}
