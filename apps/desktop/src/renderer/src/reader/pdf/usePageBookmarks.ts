/**
 * 按书的页书签状态（对标 HomuraReader 的 PDF 书签）。
 *
 * 读走 IPC 取 SQLite 里的真值；切换先乐观更新再等服务端回包，
 * 失败回滚并抛出去，由调用方决定怎么提示。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeBookmarks, toggleBookmark, type PageBookmark } from '@reader/core'

export function usePageBookmarks(bookId: string, enabled: boolean) {
  const [list, setList] = useState<PageBookmark[]>([])
  const [loaded, setLoaded] = useState(false)
  const listRef = useRef<PageBookmark[]>([])
  listRef.current = list

  useEffect(() => {
    if (!enabled) {
      setList([])
      setLoaded(false)
      return undefined
    }
    let cancelled = false
    setLoaded(false)
    void window.reader.bookmarks
      .list(bookId)
      .then((marks) => {
        if (cancelled) return
        setList(normalizeBookmarks(marks))
        setLoaded(true)
      })
      .catch(() => {
        if (cancelled) return
        setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [bookId, enabled])

  const toggle = useCallback(
    async (pageIndex: number): Promise<boolean | null> => {
      const previous = listRef.current
      const optimistic = toggleBookmark(previous, pageIndex, Date.now())
      if (optimistic.added !== null) setList(optimistic.list)
      try {
        const result = await window.reader.bookmarks.toggle(bookId, pageIndex)
        setList(normalizeBookmarks(result.list))
        return result.added
      } catch (error) {
        setList(previous)
        throw error
      }
    },
    [bookId]
  )

  const has = useCallback(
    (pageIndex: number): boolean => list.some((item) => item.pageIndex === pageIndex),
    [list]
  )

  return { list, loaded, toggle, has }
}
