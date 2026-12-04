import { LibraryHealthDialog } from '@/components/LibraryHealthDialog'
import { useAppStore } from '@/store/appStore'

/** 书库体检页：入口只在 书库 → 维护，设置页与页头不再重复。 */
export function HealthScreen({ onOpenBook }: { onOpenBook: (bookId: string) => void }): JSX.Element {
  const setView = useAppStore((state) => state.setView)
  return (
    <div className="h-full bg-confetti">
      <LibraryHealthDialog variant="page" onClose={() => setView('shelf')} onOpenBook={onOpenBook} />
    </div>
  )
}
