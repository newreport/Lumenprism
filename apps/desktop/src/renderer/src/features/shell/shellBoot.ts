/**
 * 两棵树共用的启动与路由副作用（第十一批）。
 *
 * `desktop` 树（`AppShell`）与 `mobile` 树（`MobileShell`）必须是**同一套**语义：
 * 锁屏、首屏 load、语言、动效开关、书库范围折叠、历史前进后退回到书库、
 * 阅读器按 route.bookId 重开。这些如果各写一份，两棵树迟早会分叉 ——
 * 比如手机上锁了、桌面没锁，或者手机不折叠旧 scope。
 *
 * 只放「两棵树都要」的：键盘快捷键、空闲预热、壳层 DOM 仍留在各自壳里。
 */
import { useEffect, useRef, useState } from 'react'
import type { AppLockStatus } from '../../../../shared/ipc'
import { applyLocale, t, useLocale } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { normalizeLibraryScope } from '@/store/slices/scope'
import { setAppReducedMotion } from '@/lib/motion'

export interface ShellBootState {
  lockChecked: boolean
  lockStatus: AppLockStatus | null
  setLockStatus: (status: AppLockStatus | null) => void
  /** 正在按 route.bookId 重开书的那本书 id（渲染层据此显示 `reader-reopening` 占位）。 */
  reopening: string | null
}

export function useShellBoot(): ShellBootState {
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const session = useAppStore((state) => state.session)
  const load = useAppStore((state) => state.load)
  const openBook = useAppStore((state) => state.openBook)
  const replaceRoute = useAppStore((state) => state.replaceRoute)
  const applyLibraryScope = useAppStore((state) => state.applyLibraryScope)
  const pushGlobalToast = useAppStore((state) => state.pushToast)
  const hydrateEnhance = useAppStore((state) => state.hydrateEnhance)
  const locale = useAppStore((state) => state.locale)
  const reduceMotion = useAppStore((state) => state.reduceMotion)

  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null)
  const [lockChecked, setLockChecked] = useState(false)
  const reopeningRef = useRef<string | null>(null)
  const [reopening, setReopening] = useState<string | null>(null)

  useLocale()

  useEffect(() => {
    applyLocale(locale)
  }, [locale])

  // 设置页开关写进动效模块：运行中切换立即生效，不用重启。
  useEffect(() => {
    setAppReducedMotion(reduceMotion)
  }, [reduceMotion])

  // v2.2：书库范围只有「书源 › 分类」。历史里的跨书源 / 标签 / 合集范围
  // 在这里一次性折叠，避免首帧出现「全部书源」的旧总览。
  useEffect(() => {
    if (route.name !== 'library') return
    const next = normalizeLibraryScope(route.scope, sources)
    if (next === route.scope) return
    replaceRoute({ name: 'library', scope: next })
  }, [replaceRoute, route, sources])

  // 历史前进 / 后退回到书库时，用 route 上的 scope 恢复筛选镜像。
  useEffect(() => {
    if (route.name === 'library') applyLibraryScope(route.scope)
  }, [applyLibraryScope, route])

  useEffect(() => {
    let alive = true
    void window.reader.appLock
      .status()
      .then((status) => {
        if (alive) setLockStatus(status)
      })
      .catch(() => {
        if (alive) setLockStatus(null)
      })
      .finally(() => {
        if (alive) setLockChecked(true)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    void load()
    void hydrateEnhance()
  }, [load, hydrateEnhance])

  /**
   * 路由进了 reader，但会话还是旧书 / 没有会话时，按 route.bookId 重开。
   * 典型场景：关书后点标题栏「前进」，历史里的 reader 路由指向一本已关闭的书。
   * 切档时两棵树都会各自跑一次：`session.book.id === route.bookId` 时直接短路。
   */
  useEffect(() => {
    if (route.name !== 'reader') return
    if (session?.book.id === route.bookId) return
    const bookId = route.bookId
    if (reopeningRef.current === bookId) return
    reopeningRef.current = bookId
    setReopening(bookId)
    let alive = true
    void window.reader.library
      .get(bookId)
      .then(async (book) => {
        if (!alive) return
        if (book === null) {
          pushGlobalToast(t('health.book-missing'), 'error')
          replaceRoute({ name: 'library', scope: { kind: 'all' } })
          return
        }
        const opened = await openBook(book)
        if (!opened && alive) replaceRoute({ name: 'library', scope: { kind: 'all' } })
      })
      .catch((reason: unknown) => {
        if (alive) {
          pushGlobalToast(reason instanceof Error ? reason.message : String(reason), 'error')
          replaceRoute({ name: 'library', scope: { kind: 'all' } })
        }
      })
      .finally(() => {
        if (reopeningRef.current === bookId) reopeningRef.current = null
        if (alive) setReopening((current) => (current === bookId ? null : current))
      })
    return () => {
      alive = false
    }
  }, [openBook, pushGlobalToast, replaceRoute, route, session?.book.id])

  return { lockChecked, lockStatus, setLockStatus, reopening }
}
