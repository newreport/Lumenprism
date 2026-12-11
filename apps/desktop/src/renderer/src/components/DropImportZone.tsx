import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { describeImport } from '@reader/core'
import type { SourceRecord } from '@reader/core'
import type { ImportResult } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { ImportIcon } from './icons'
import { t } from '@/lib/i18n'
import { isWebMode } from '@/lib/webMode'

const EASE = [0.22, 1, 0.36, 1] as const
/** 上次选的导入目标：下次拖进来还是导到同一个书库 */
const TARGET_KEY = 'lp.import.targetSourceId'

/**
 * 拖拽导入：把文件 / 文件夹从资源管理器拖到窗口任何位置，松手就拷进书库并重扫。
 *
 * 拖放的识别靠 `dataTransfer.types` 里有没有 `Files`：应用内部没有自己的拖放
 * （书卡、图片都 `draggable={false}`），所以带 Files 的一定是来自系统外面的东西。
 * 全程 preventDefault：Electron 默认会「导航到被拖进来的文件」，那会把整个界面替换掉。
 *
 * dragenter / dragleave 在子元素间穿行时会成对连发，用计数器而不是布尔值判断
 * 「还在不在窗口里」，否则蒙层会一路闪烁。
 */
export function DropImportZone(): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)
  const refreshBooks = useAppStore((state) => state.refreshBooks)

  const [depth, setDepth] = useState(0)
  const depthRef = useRef(0)
  const [itemCount, setItemCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [sources, setSources] = useState<SourceRecord[]>([])
  const [targetId, setTargetId] = useState<string>('')
  const targetIdRef = useRef('')

  const localSources = sources.filter((source) => source.kind === 'local')

  const begin = useCallback((): void => {
    depthRef.current += 1
    setDepth(depthRef.current)
    if (depthRef.current === 1) {
      void window.reader.sources
        .list()
        .then((list) => {
          const local = list.filter((source) => source.kind === 'local')
          setSources(local)
          const remembered = localStorage.getItem(TARGET_KEY) ?? ''
          const chosen = local.find((source) => source.id === remembered)?.id ?? local[0]?.id ?? ''
          targetIdRef.current = chosen
          setTargetId(chosen)
        })
        .catch(() => undefined)
    }
  }, [])

  const end = useCallback((): void => {
    depthRef.current = Math.max(0, depthRef.current - 1)
    setDepth(depthRef.current)
  }, [])

  useEffect(() => {
    const hasFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files')

    const onDragEnter = (event: DragEvent): void => {
      if (!hasFiles(event)) return
      event.preventDefault()
      // Web 模式不弹导入蒙层：浏览器里拿不到磁盘路径，弹了也只是骗用户松手。
      if (isWebMode()) return
      setItemCount(event.dataTransfer?.items.length ?? 0)
      begin()
    }
    const onDragOver = (event: DragEvent): void => {
      if (!hasFiles(event)) return
      // 必须 preventDefault，否则浏览器不派发 drop、反而去「打开」这个文件
      event.preventDefault()
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy'
    }
    const onDragLeave = (event: DragEvent): void => {
      if (!hasFiles(event) && depthRef.current === 0) return
      event.preventDefault()
      end()
    }
    const onDrop = async (event: DragEvent): Promise<void> => {
      // 不管是不是文件都拦下：不能让 Electron 把拖进来的东西当页面打开
      event.preventDefault()
      const files = Array.from(event.dataTransfer?.files ?? [])
      depthRef.current = 0
      setDepth(0)
      if (files.length === 0) return
      if (isWebMode()) {
        // 浏览器里没有 webUtils，pathForFile 会抛错；给一句可读提示，不让异常冒到控制台。
        pushToast(t('import.toast.web-unsupported'), 'info')
        return
      }
      const paths = files
        .map((file) => {
          try {
            return window.reader.pathForFile(file)
          } catch {
            return ''
          }
        })
        .filter((path) => path !== '')
      if (paths.length === 0) {
        pushToast(t('import.toast.no-path'), 'error')
        return
      }
      const target = targetIdRef.current !== '' ? targetIdRef.current : undefined
      if (target === undefined && localSources.length === 0) {
        pushToast(t('import.toast.no-library'), 'error')
        return
      }
      setBusy(true)
      try {
        const result: ImportResult = await window.reader.library.importPaths(paths, target)
        localStorage.setItem(TARGET_KEY, result.sourceId)
        await refreshBooks()
        const tone = describeImport(result.summary)
        pushToast(tone.text, tone.tone)
        const firstFailure = result.entries.find((entry) => entry.status === 'failed')
        if (firstFailure !== undefined) {
          pushToast(`${firstFailure.source.split(/[\\/]/).pop() ?? firstFailure.source}：${firstFailure.message}`, 'info')
        }
      } catch (error) {
        pushToast(error instanceof Error ? error.message : t('import.toast.failed'), 'error')
      } finally {
        setBusy(false)
      }
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [begin, end, pushToast, refreshBooks, localSources.length])

  const target = localSources.find((source) => source.id === targetId) ?? null

  return (
    <>
      <AnimatePresence>
        {depth > 0 ? (
          <motion.div
            key="drop-import"
            data-testid="drop-import-overlay"
            data-target={targetId}
            data-count={itemCount}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed left-0 top-0 z-[90] flex h-screen w-screen bg-ink-900/30 p-3 "
          >
            <motion.div
              initial={{ scale: 0.97, y: 8 }}
              animate={{ scale: 1, y: 0 }}
              transition={{ duration: 0.26, ease: EASE }}
              className="flex h-full w-full flex-col items-center justify-center gap-4 rounded-panel border-2 border-ink-900 px-8 py-9 text-center shadow-l3"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-sub bg-accent-soft text-accent">
                <ImportIcon size={26} />
              </span>
              <p className="text-title-2 font-semibold tracking-tight text-ink-900">
                {itemCount > 0 ? t('import.drop-count', { count: itemCount }) : t('import.drop-title')}
              </p>
              <p className="text-footnote leading-relaxed text-ink-400">
                {t('import.drop-desc')}</p>
              <label className="flex w-full items-center gap-2 text-footnote text-ink-500">
                <span className="shrink-0">{t('import.target')}</span>
                <select
                  data-testid="drop-import-target"
                  value={targetId}
                  disabled={localSources.length <= 1}
                  onChange={(event) => {
                    targetIdRef.current = event.target.value
                    setTargetId(event.target.value)
                  }}
                  className="min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-2.5 py-1.5 text-footnote text-ink-900 disabled:opacity-70"
                >
                  {localSources.length === 0 ? <option value="">{t('import.no-library-suffix')}</option> : null}
                  {localSources.map((source) => (
                    <option key={source.id} value={source.id} title={source.uri}>
                      {source.label}
                    </option>
                  ))}
                </select>
              </label>
              {target === null ? (
                <p className="text-caption leading-relaxed text-amber-600">
                  {t('import.empty-hint')}</p>
              ) : (
                <p className="max-w-full truncate font-mono text-caption text-ink-300" title={target.uri}>
                  {target.uri}
                </p>
              )}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* 导入期间不挡界面：大文件夹可能要拷几十秒，这期间照样能翻书 */}
      <AnimatePresence>
        {busy ? (
          <motion.div
            key="import-busy"
            data-testid="drop-import-busy"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="pointer-events-none fixed inset-x-0 bottom-8 z-[90] flex justify-center"
          >
            <div className="flex items-center gap-2.5 rounded-pill border-2 border-ink-900 bg-surface px-4 py-2 text-footnote text-ink-700 shadow-l3 ">
              <ImportIcon size={14} className="animate-pulse" />
              {t('import.importing')}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  )
}

