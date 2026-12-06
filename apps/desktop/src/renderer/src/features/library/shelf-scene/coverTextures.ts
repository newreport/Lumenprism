import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { BookItem, ShelfSceneQuality } from '@reader/core'
import { recordShelfSceneTexture } from './shelfSceneTiming'

/**
 * 封面纹理缓存（规格 4.3.3 / 4.3.5）：
 * - 按书 id + 自定义封面版本 + 画质分档做 key；
 * - LRU 上限随画质变化：low 256 / medium 384 / high 512；
 * - 关闭 mipmap，只保留 LinearFilter，纹理内存 = 宽 × 高 × 4；
 * - 只淘汰当前没有平面引用的条目，避免把正在显示的封面释放成黑块。
 */
export interface CoverTextureTier {
  /** 解码目标宽度；高度按封面比例走。 */
  width: number
  maxEntries: number
}

export const COVER_TEXTURE_TIERS: Record<ShelfSceneQuality, CoverTextureTier> = {
  low: { width: 160, maxEntries: 256 },
  medium: { width: 256, maxEntries: 384 },
  high: { width: 320, maxEntries: 512 }
}

interface CacheEntry {
  key: string
  texture: THREE.Texture
  bytes: number
  lastUsed: number
  refs: number
}

const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<CacheEntry | null>>()
const failed = new Set<string>()
const loader = new THREE.TextureLoader()
let useTick = 0

function keyOf(book: BookItem, quality: ShelfSceneQuality): string {
  return `${quality}:${book.id}:${book.coverCustom ?? 0}`
}

function touch(entry: CacheEntry): void {
  entry.lastUsed = ++useTick
}

function evictIfNeeded(maxEntries: number): void {
  if (cache.size <= maxEntries) return
  const victims = [...cache.values()]
    .filter((entry) => entry.refs === 0)
    .sort((left, right) => left.lastUsed - right.lastUsed)
  for (const victim of victims) {
    if (cache.size <= maxEntries) break
    cache.delete(victim.key)
    victim.texture.dispose()
  }
}

function insert(entry: CacheEntry, quality: ShelfSceneQuality): void {
  cache.set(entry.key, entry)
  evictIfNeeded(COVER_TEXTURE_TIERS[quality].maxEntries)
}

function textureBytes(texture: THREE.Texture): number {
  const image = texture.image as { width?: number; height?: number } | undefined
  const width = image?.width ?? 0
  const height = image?.height ?? 0
  return Math.max(0, Math.round(width * height * 4))
}

async function loadEntry(book: BookItem, quality: ShelfSceneQuality): Promise<CacheEntry | null> {
  const key = keyOf(book, quality)
  if (book.coverPath === null) return null
  const startedAt = performance.now()
  try {
    const ready = await window.reader.covers.ensure(book.id)
    if (!ready) {
      recordShelfSceneTexture(performance.now() - startedAt)
      return null
    }
    const width = COVER_TEXTURE_TIERS[quality].width
    const revision = book.coverCustom ?? 0
    const url = `${window.reader.coverUrl(book.id)}?w=${width}&kb=80&v=${revision}`
    const texture = await loader.loadAsync(url)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.generateMipmaps = false
    texture.anisotropy = 4
    texture.needsUpdate = true
    const entry: CacheEntry = {
      key,
      texture,
      bytes: textureBytes(texture),
      lastUsed: ++useTick,
      refs: 0
    }
    insert(entry, quality)
    recordShelfSceneTexture(performance.now() - startedAt)
    return entry
  } catch {
    recordShelfSceneTexture(performance.now() - startedAt)
    return null
  }
}

function retain(key: string): CacheEntry | null {
  const entry = cache.get(key)
  if (entry === undefined) return null
  entry.refs += 1
  touch(entry)
  return entry
}

function release(key: string): void {
  const entry = cache.get(key)
  if (entry === undefined) return
  entry.refs = Math.max(0, entry.refs - 1)
  evictIfNeeded(COVER_TEXTURE_TIERS.high.maxEntries)
}

/** 端到端预算断言用；只统计 still-referenced + LRU 里的真实纹理。 */
export function coverTextureStats(): { entries: number; bytes: number } {
  let bytes = 0
  for (const entry of cache.values()) bytes += entry.bytes
  return { entries: cache.size, bytes }
}

export function clearCoverTextureCache(): void {
  for (const entry of cache.values()) entry.texture.dispose()
  cache.clear()
  inflight.clear()
  failed.clear()
}

/**
 * 在 R3F 组件里用：返回当前可用纹理；未到时返回 null，由调用方画纯色占位。
 * 纹理加载完成后主动 invalidate，保证 `frameloop="demand"` 下会重绘一帧。
 */
export function useBookCoverTexture(
  book: BookItem,
  quality: ShelfSceneQuality,
  invalidate: () => void
): THREE.Texture | null {
  const key = keyOf(book, quality)
  const [texture, setTexture] = useState<THREE.Texture | null>(null)
  const heldKey = useRef<string | null>(null)
  const invalidateRef = useRef(invalidate)
  invalidateRef.current = invalidate

  useEffect(() => {
    let alive = true
    heldKey.current = null
    const cached = retain(key)
    if (cached !== null) {
      heldKey.current = key
      setTexture(cached.texture)
      invalidateRef.current()
      return () => {
        alive = false
        if (heldKey.current !== null) release(heldKey.current)
        heldKey.current = null
      }
    }
    setTexture(null)
    if (failed.has(key)) return () => { alive = false }
    let pending = inflight.get(key)
    if (pending === undefined) {
      pending = loadEntry(book, quality).finally(() => {
        inflight.delete(key)
      })
      inflight.set(key, pending)
    }
    void pending.then((entry) => {
      if (!alive || entry === null) {
        if (!alive) return
        failed.add(key)
        return
      }
      entry.refs += 1
      touch(entry)
      heldKey.current = key
      setTexture(entry.texture)
      invalidateRef.current()
    })
    return () => {
      alive = false
      if (heldKey.current !== null) release(heldKey.current)
      heldKey.current = null
    }
    // book 与 quality 通过 key 表达；coverCustom 已在 key 里。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return texture
}

export const BOOK_COVER_PALETTE = [
  '#f7d774',
  '#f6a6c1',
  '#9dc4f5',
  '#9fe0c0',
  '#f8c58d',
  '#cbb8f2',
  '#f3e7cf',
  '#b9d8c9'
] as const

export function coverPlaceholderColor(id: string): string {
  let hash = 2166136261
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return BOOK_COVER_PALETTE[Math.abs(hash) % BOOK_COVER_PALETTE.length] ?? '#f3e7cf'
}
