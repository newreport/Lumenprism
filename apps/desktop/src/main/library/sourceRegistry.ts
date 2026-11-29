/**
 * 挂载源「落库 / 摘除」的唯一入口。
 *
 * ── 为什么单独抽一层 ──────────────────────────────────────────────────
 * 远程挂载曾经只在**渲染层**记住了 source：主进程 `mountRemote()` 探测成功、
 * 凭据也写进了 credentials.json，却**没有 `store.addSource()`**。
 * 于是点「确定」的那一刻，侧栏出现了这个源，主进程却查不到它：
 *   · 扫描 → 「找不到挂载源（…），请重新挂载」
 *   · 右上角「重新扫描」→ 只遍历 store 里的源，这个源根本不在列表里
 *   · 设置页「移除」→ 「这个挂载源已经不存在了」，永远删不掉
 *   · 重启后源消失，但凭据留在 credentials.json 里成了孤儿
 * 一句话：**挂载成功的判据不是「能 list 根目录」，而是「store 里有这条记录」**。
 * 所以落库动作收敛到这里，`tools/verify-mount.ts` 直接钉它。
 *
 * ── 摘除为什么也要走这里 ─────────────────────────────────────────────
 * 移除源要同时清三样东西，漏一样就会留下「看不见但还在」的残留：
 *   1. store 里的 source 与它名下的书（顺带清 overrides / meta / 合集引用）
 *   2. Provider 缓存（否则换凭据重挂时还在用旧连接）
 *   3. 落盘的凭据（否则 credentials.json 越积越多）
 * 移除必须是**幂等**的：源已经不在库里时也照样清 2 和 3，不抛错。
 */

import type { BookItem, SourceRecord } from '@reader/core'
import type { LibraryStore } from '../store/libraryStore'

export interface MountRegistryDeps {
  store: Pick<LibraryStore, 'addSource' | 'getSource' | 'removeSource'>
  /** 丢掉这个源的 Provider 长连接缓存 */
  forgetProvider(sourceId: string): void
  /** 清掉这个源落盘的凭据（本地源是空操作） */
  dropCredential(sourceId: string): void
}

export interface DetachResult {
  /** 这个源在 store 里是否真的存在（false = 幻影源，只清残留） */
  existed: boolean
  /** 被一并摘掉的书目（用于清封面缓存） */
  removed: BookItem[]
}

/**
 * 挂载成功后落库。
 *
 * 必须先 `addSource` 再丢 Provider：换地址/凭据重挂时，
 * 新 Provider 要在下一次 `getProvider()` 里按新配置重建。
 */
export function registerMount(deps: MountRegistryDeps, source: SourceRecord): SourceRecord {
  const record = deps.store.addSource(source)
  deps.forgetProvider(source.id)
  return record
}

/**
 * 摘除挂载源（幂等）。
 *
 * 顺序很关键：先摘 store（源与书一起消失），再清 Provider / 凭据。
 * 反过来的话，清完连接到真正摘库之间若有用例读源，会拿到一条「连不上」的源。
 */
export function detachMount(deps: MountRegistryDeps, sourceId: string): DetachResult {
  const existed = deps.store.getSource(sourceId) !== null
  const removed = existed ? deps.store.removeSource(sourceId) : []
  deps.forgetProvider(sourceId)
  deps.dropCredential(sourceId)
  return { existed, removed }
}
