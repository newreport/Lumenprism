import { ReadingStatsDialog } from '@/components/ReadingStatsDialog'
import { useAppStore } from '@/store/appStore'

/** 统计一级页：P0 直接把现有统计页组件铺成整页，P1 再拆热力图 / 目标 / 成就分区。 */
export function StatsScreen(): JSX.Element {
  const setView = useAppStore((state) => state.setView)
  return (
    <div className="h-full bg-confetti">
      <ReadingStatsDialog variant="page" onClose={() => setView('shelf')} />
    </div>
  )
}
