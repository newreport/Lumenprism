/**
 * 同步载荷的校验与合并（纯函数）。
 *
 * 合并是**可交换、可重复**的：A 合并 B 与 B 合并 A 得到同一份内容，
 * 同一份载荷再合并一次不会变。这一点是跨设备同步能收敛的前提，
 * 也是 verify:sync 主要断言的东西。
 */

import type {
  SyncAnnotation,
  SyncBookState,
  SyncBookmark,
  SyncMergeResult,
  SyncMergeStats,
  SyncPayload,
  SyncProgressEntry,
  SyncSession,
  SyncSetting,
  SyncTombstone
} from './types'
import { SYNC_FORMAT, SYNC_VERSION } from './types'
import type { AnnotationColor, AnnotationKind, AnnotationRect } from '../annotations'
import { isAnnotationColor, isAnnotationKind } from '../annotations'

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** 单个数组字段的条数上限：异常载荷（或被篡改的云端文件）不该把内存吃穿 */
const MAX_SYNC_ENTRIES = 50000

/** 解析云端拿到的 JSON；结构不对就抛可读错误，绝不把半个载荷写进库。 */
export function parseSyncPayload(raw: unknown): SyncPayload {
  if (!isObject(raw)) throw new Error('同步文件格式不对：根节点不是对象')
  if (raw['format'] !== SYNC_FORMAT) throw new Error('同步文件格式不对：不是 Lumenprism 同步包')
  const version = num(raw['version'], 0)
  if (!Number.isInteger(version) || version < 1) throw new Error('同步文件版本无效')
  if (version > SYNC_VERSION) {
    throw new Error(`同步文件版本 ${version} 高于本机支持的 ${SYNC_VERSION}，请先升级应用`)
  }
  for (const field of ['books', 'progress', 'bookmarks', 'annotations', 'tombstones', 'sessions', 'settings']) {
    const value = raw[field]
    if (Array.isArray(value) && value.length > MAX_SYNC_ENTRIES) {
      throw new Error(`同步文件条目过多：${field} 有 ${value.length} 条，超过上限 ${MAX_SYNC_ENTRIES}`)
    }
  }
  const device = isObject(raw['device']) ? raw['device'] : {}
  const books: SyncBookState[] = []
  for (const item of Array.isArray(raw['books']) ? raw['books'] : []) {
    if (!isObject(item) || typeof item['key'] !== 'string' || item['key'].length === 0) continue
    books.push({
      key: item['key'],
      title: typeof item['title'] === 'string' ? item['title'] : undefined,
      author: typeof item['author'] === 'string' || item['author'] === null ? (item['author'] as string | null) : undefined,
      series: typeof item['series'] === 'string' || item['series'] === null ? (item['series'] as string | null) : undefined,
      status: typeof item['status'] === 'string' || item['status'] === null ? (item['status'] as string | null) : undefined,
      tags: Array.isArray(item['tags']) ? strArray(item['tags']) : undefined,
      tagIds: Array.isArray(item['tagIds']) ? strArray(item['tagIds']) : undefined,
      favorite: typeof item['favorite'] === 'boolean' ? item['favorite'] : undefined,
      kind:
        item['kind'] === null || item['kind'] === 'comic' || item['kind'] === 'novel' || item['kind'] === 'unsupported'
          ? (item['kind'] as SyncBookState['kind'])
          : undefined,
      meta: isObject(item['meta']) || item['meta'] === null ? (item['meta'] as SyncBookState['meta']) : undefined,
      coverCustom:
        typeof item['coverCustom'] === 'number' || item['coverCustom'] === null
          ? (item['coverCustom'] as number | null)
          : undefined,
      updatedAt: num(item['updatedAt'], 0),
      deviceId: str(item['deviceId'])
    })
  }
  const progress: SyncProgressEntry[] = []
  for (const item of Array.isArray(raw['progress']) ? raw['progress'] : []) {
    if (!isObject(item) || typeof item['key'] !== 'string' || item['key'].length === 0) continue
    progress.push({
      key: item['key'],
      permille: Math.max(0, Math.min(1000, Math.round(num(item['permille'], 0)))),
      pageIndex: Math.max(0, Math.round(num(item['pageIndex'], 0))),
      charOffset: Math.max(0, Math.round(num(item['charOffset'], 0))),
      updatedAt: num(item['updatedAt'], 0),
      deviceId: str(item['deviceId'])
    })
  }
  const bookmarks: SyncBookmark[] = []
  for (const item of Array.isArray(raw['bookmarks']) ? raw['bookmarks'] : []) {
    if (!isObject(item) || typeof item['key'] !== 'string' || item['key'].length === 0) continue
    const pageIndex = Math.round(num(item['pageIndex'], -1))
    if (pageIndex < 0) continue
    bookmarks.push({
      key: item['key'],
      pageIndex,
      title: str(item['title']),
      createdAt: num(item['createdAt'], 0)
    })
  }
  const annotations: SyncAnnotation[] = []
  for (const item of Array.isArray(raw['annotations']) ? raw['annotations'] : []) {
    if (!isObject(item) || typeof item['id'] !== 'string' || item['id'].length === 0) continue
    if (typeof item['key'] !== 'string' || item['key'].length === 0) continue
    if (!isAnnotationKind(item['kind']) || !isAnnotationColor(item['color'])) continue
    const pageIndex =
      typeof item['pageIndex'] === 'number' && Number.isFinite(item['pageIndex'])
        ? Math.max(0, Math.round(item['pageIndex']))
        : null
    const rects: AnnotationRect[] = []
    for (const rect of Array.isArray(item['rects']) ? item['rects'] : []) {
      if (!isObject(rect)) continue
      const values = ['x', 'y', 'width', 'height'].map((key) => num(rect[key], Number.NaN))
      if (values.some((value) => !Number.isFinite(value))) continue
      const [x, y, width, height] = values as [number, number, number, number]
      if (width <= 0 || height <= 0) continue
      rects.push({
        pageIndex: Math.max(0, Math.round(num(rect['pageIndex'], pageIndex ?? 0))),
        x: Math.min(1, Math.max(0, x)),
        y: Math.min(1, Math.max(0, y)),
        width: Math.min(1, Math.max(0, width)),
        height: Math.min(1, Math.max(0, height))
      })
    }
    annotations.push({
      id: item['id'],
      key: item['key'],
      kind: item['kind'] as AnnotationKind,
      color: item['color'] as AnnotationColor,
      pageIndex,
      chapterId: typeof item['chapterId'] === 'string' ? item['chapterId'] : null,
      chapterIndex:
        typeof item['chapterIndex'] === 'number' && Number.isFinite(item['chapterIndex'])
          ? Math.max(0, Math.round(item['chapterIndex']))
          : null,
      chapterTitle: str(item['chapterTitle']),
      startOffset:
        typeof item['startOffset'] === 'number' && Number.isFinite(item['startOffset'])
          ? Math.max(0, Math.round(item['startOffset']))
          : null,
      endOffset:
        typeof item['endOffset'] === 'number' && Number.isFinite(item['endOffset'])
          ? Math.max(0, Math.round(item['endOffset']))
          : null,
      quote: str(item['quote']),
      note: str(item['note']),
      rects,
      createdAt: num(item['createdAt'], 0),
      updatedAt: num(item['updatedAt'], 0),
      deviceId: str(item['deviceId'])
    })
  }
  const tombstones: SyncTombstone[] = []
  for (const item of Array.isArray(raw['tombstones']) ? raw['tombstones'] : []) {
    if (!isObject(item) || typeof item['key'] !== 'string') continue
    if (item['entity'] !== 'bookmark' && item['entity'] !== 'annotation') continue
    tombstones.push({
      entity: item['entity'],
      key: item['key'],
      deletedAt: num(item['deletedAt'], 0),
      deviceId: str(item['deviceId'])
    })
  }
  const sessions: SyncSession[] = []
  for (const item of Array.isArray(raw['sessions']) ? raw['sessions'] : []) {
    if (!isObject(item) || typeof item['id'] !== 'string' || item['id'].length === 0) continue
    if (typeof item['key'] !== 'string' || item['key'].length === 0) continue
    sessions.push({
      id: item['id'],
      key: item['key'],
      startedAt: num(item['startedAt'], 0),
      endedAt: num(item['endedAt'], 0),
      seconds: Math.max(0, Math.round(num(item['seconds'], 0))),
      pagesRead: Math.max(0, Math.round(num(item['pagesRead'], 0))),
      deviceId: str(item['deviceId'])
    })
  }
  const settings: SyncSetting[] = []
  for (const item of Array.isArray(raw['settings']) ? raw['settings'] : []) {
    if (!isObject(item) || typeof item['key'] !== 'string' || item['key'].length === 0) continue
    settings.push({
      key: item['key'],
      value: item['value'],
      updatedAt: num(item['updatedAt'], 0)
    })
  }
  return {
    format: SYNC_FORMAT,
    version,
    schema: Math.round(num(raw['schema'], 0)),
    generatedAt: num(raw['generatedAt'], 0),
    device: {
      id: str(device['id']),
      name: str(device['name']),
      platform: str(device['platform'])
    },
    books,
    progress,
    bookmarks,
    annotations,
    tombstones,
    sessions,
    settings
  }
}

/** 空载荷，用于「本机还没有任何阅读状态」。 */
export function emptySyncPayload(device: SyncPayload['device'], schema = 0): SyncPayload {
  return {
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    schema,
    generatedAt: 0,
    device,
    books: [],
    progress: [],
    bookmarks: [],
    annotations: [],
    tombstones: [],
    sessions: [],
    settings: []
  }
}

/**
 * 后写者胜：返回 true 表示 a 比 b 新。
 *
 * 时间相同 → deviceId 字典序；deviceId 也相同（同一台设备重装 / 时钟回拨）
 * 时再比一次内容指纹，否则 (a,b) 和 (b,a) 都判 false，合并结果取决于参数顺序，
 * 两端会算出不同的胜者（违反文件头声明的交换律）。指纹相同即内容相同，取谁等价。
 */
function isNewer(aTime: number, aDevice: string, bTime: number, bDevice: string, aTie = '', bTie = ''): boolean {
  if (aTime !== bTime) return aTime > bTime
  if (aDevice !== bDevice) return aDevice > bDevice
  return aTie > bTie
}

function mergeBook(a: SyncBookState, b: SyncBookState): SyncBookState {
  return isNewer(a.updatedAt, a.deviceId, b.updatedAt, b.deviceId, JSON.stringify(a), JSON.stringify(b)) ? a : b
}

function mergeProgress(a: SyncProgressEntry, b: SyncProgressEntry): SyncProgressEntry {
  return isNewer(a.updatedAt, a.deviceId, b.updatedAt, b.deviceId, JSON.stringify(a), JSON.stringify(b)) ? a : b
}

function mergeSetting(a: SyncSetting, b: SyncSetting): SyncSetting {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b
  // 设置没有 deviceId，时间相同时用序列化结果做确定性兜底
  return JSON.stringify(a.value) >= JSON.stringify(b.value) ? a : b
}

function mergeTombstone(a: SyncTombstone, b: SyncTombstone): SyncTombstone {
  if (a.deletedAt !== b.deletedAt) return a.deletedAt > b.deletedAt ? a : b
  return a.deviceId >= b.deviceId ? a : b
}

function bookmarkKeyOf(bookmark: SyncBookmark): string {
  return `${bookmark.key}#${bookmark.pageIndex}`
}

/**
 * 合并两份载荷。`local` 与 `remote` 的地位对等，先后顺序不影响结果。
 *
 * 返回的 `payload.device/generatedAt` 取 local 的（它描述「本机视角」），
 * 内容部分才是合并结果。
 */
export function mergeSyncPayloads(local: SyncPayload, remote: SyncPayload): SyncMergeResult {
  const stats: SyncMergeStats = {
    booksFromRemote: 0,
    booksKeptLocal: 0,
    progressFromRemote: 0,
    progressKeptLocal: 0,
    bookmarksFromRemote: 0,
    bookmarksRemovedByTombstone: 0,
    annotationsFromRemote: 0,
    annotationsRemovedByTombstone: 0,
    sessionsFromRemote: 0,
    settingsFromRemote: 0,
    tombstonesFromRemote: 0,
    conflicts: 0
  }

  const books = new Map<string, SyncBookState>()
  for (const item of local.books) books.set(item.key, item)
  for (const item of remote.books) {
    const existing = books.get(item.key)
    if (existing === undefined) {
      books.set(item.key, item)
      stats.booksFromRemote += 1
      continue
    }
    const winner = mergeBook(existing, item)
    if (winner === item) {
      books.set(item.key, item)
      stats.booksFromRemote += 1
      if (existing.updatedAt !== item.updatedAt) stats.conflicts += 1
    } else {
      stats.booksKeptLocal += 1
    }
  }

  const progress = new Map<string, SyncProgressEntry>()
  for (const item of local.progress) progress.set(item.key, item)
  for (const item of remote.progress) {
    const existing = progress.get(item.key)
    if (existing === undefined) {
      progress.set(item.key, item)
      stats.progressFromRemote += 1
      continue
    }
    const winner = mergeProgress(existing, item)
    if (winner === item) {
      progress.set(item.key, item)
      stats.progressFromRemote += 1
      if (existing.updatedAt !== item.updatedAt) stats.conflicts += 1
    } else {
      stats.progressKeptLocal += 1
    }
  }

  const tombstones = new Map<string, SyncTombstone>()
  const tombstoneKey = (item: SyncTombstone): string => `${item.entity}\u0000${item.key}`
  for (const item of local.tombstones) tombstones.set(tombstoneKey(item), item)
  for (const item of remote.tombstones) {
    const existing = tombstones.get(tombstoneKey(item))
    if (existing === undefined) {
      tombstones.set(tombstoneKey(item), item)
      stats.tombstonesFromRemote += 1
      continue
    }
    const winner = mergeTombstone(existing, item)
    if (winner === item && winner.deletedAt !== existing.deletedAt) {
      tombstones.set(tombstoneKey(item), item)
      stats.tombstonesFromRemote += 1
    }
  }

  const bookmarks = new Map<string, SyncBookmark>()
  for (const item of local.bookmarks) bookmarks.set(bookmarkKeyOf(item), item)
  for (const item of remote.bookmarks) {
    const id = bookmarkKeyOf(item)
    const existing = bookmarks.get(id)
    if (existing === undefined) {
      bookmarks.set(id, item)
      stats.bookmarksFromRemote += 1
    } else if (
      item.createdAt > existing.createdAt ||
      // 同毫秒创建的两条书签必须选出同一个标题，否则 A⟷B 合并结果不收敛
      (item.createdAt === existing.createdAt && item.title > existing.title)
    ) {
      bookmarks.set(id, item)
      stats.bookmarksFromRemote += 1
    }
  }
  for (const [id, item] of [...bookmarks]) {
    const tomb = tombstones.get(`bookmark\u0000${id}`)
    if (tomb !== undefined && tomb.deletedAt >= item.createdAt) {
      bookmarks.delete(id)
      stats.bookmarksRemovedByTombstone += 1
    }
  }

  const annotations = new Map<string, SyncAnnotation>()
  for (const item of local.annotations) annotations.set(item.id, item)
  for (const item of remote.annotations) {
    const existing = annotations.get(item.id)
    if (existing === undefined) {
      annotations.set(item.id, item)
      stats.annotationsFromRemote += 1
      continue
    }
    if (isNewer(item.updatedAt, item.deviceId, existing.updatedAt, existing.deviceId)) {
      annotations.set(item.id, item)
      stats.annotationsFromRemote += 1
    }
  }
  for (const [id, item] of [...annotations]) {
    const tomb = tombstones.get(`annotation\u0000${id}`)
    if (tomb !== undefined && tomb.deletedAt >= item.updatedAt) {
      annotations.delete(id)
      stats.annotationsRemovedByTombstone += 1
    }
  }

  const sessions = new Map<string, SyncSession>()
  for (const item of local.sessions) sessions.set(item.id, item)
  for (const item of remote.sessions) {
    if (sessions.has(item.id)) continue
    sessions.set(item.id, item)
    stats.sessionsFromRemote += 1
  }

  const settings = new Map<string, SyncSetting>()
  for (const item of local.settings) settings.set(item.key, item)
  for (const item of remote.settings) {
    const existing = settings.get(item.key)
    if (existing === undefined) {
      settings.set(item.key, item)
      stats.settingsFromRemote += 1
      continue
    }
    const winner = mergeSetting(existing, item)
    if (winner === item && winner.updatedAt !== existing.updatedAt) {
      settings.set(item.key, item)
      stats.settingsFromRemote += 1
    }
  }

  const payload: SyncPayload = {
    ...local,
    books: [...books.values()].sort((a, b) => a.key.localeCompare(b.key)),
    progress: [...progress.values()].sort((a, b) => a.key.localeCompare(b.key)),
    bookmarks: [...bookmarks.values()].sort((a, b) => bookmarkKeyOf(a).localeCompare(bookmarkKeyOf(b))),
    annotations: [...annotations.values()].sort((a, b) => a.id.localeCompare(b.id)),
    tombstones: [...tombstones.values()].sort((a, b) => tombstoneKey(a).localeCompare(tombstoneKey(b))),
    sessions: [...sessions.values()].sort((a, b) => a.id.localeCompare(b.id)),
    settings: [...settings.values()].sort((a, b) => a.key.localeCompare(b.key))
  }

  const remoteChanged = fingerprint(payload) !== fingerprint(remote)
  return { payload, stats, remoteChanged }
}

/** 内容指纹：忽略 generatedAt / device / schema，只看同步内容。 */
export function fingerprint(payload: SyncPayload): string {
  return JSON.stringify({
    books: payload.books,
    progress: payload.progress,
    bookmarks: payload.bookmarks,
    annotations: payload.annotations,
    tombstones: payload.tombstones,
    sessions: payload.sessions,
    settings: payload.settings
  })
}

/**
 * 把远端载荷里的书键映射到本机书 id。
 * 用于 UI 展示「这次同步影响了几本书」；纯函数，方便测试。
 */
export function countKnownBooks(payload: SyncPayload, knownKeys: ReadonlySet<string>): number {
  let count = 0
  for (const item of payload.books) if (knownKeys.has(item.key)) count += 1
  return count
}
