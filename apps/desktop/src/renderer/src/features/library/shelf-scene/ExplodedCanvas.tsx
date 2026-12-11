import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MutableRefObject,
  PointerEvent as ReactPointerEvent
} from 'react'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { BookItem, ShelfSceneQuality } from '@reader/core'
import {
  explodeOffset,
  layoutClusters,
  type ShelfSceneCluster
} from '@reader/core'
import { SegmentedControl } from '@/ui'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import {
  EXPLODED_DIMENSIONS,
  bookMatchesKeyword,
  buildExplodedGroups,
  resolveExplodedDimension,
  type SceneGroup
} from './explodedGroups'
import {
  coverPlaceholderColor,
  coverTextureStats,
  useBookCoverTexture
} from './coverTextures'
import {
  beginShelfSceneTiming,
  recordShelfSceneGroup,
  recordShelfSceneLayout,
  recordShelfSceneReady
} from './shelfSceneTiming'

export interface ExplodedCanvasProps {
  books: BookItem[]
  query: string
  activeTag: string | null
  activeCollection: string | null
  collections: Array<{ id: string; name: string; bookIds: string[] }>
  tagNamesOf: (book: BookItem) => string[]
  onOpen: (book: BookItem) => void
  onMenu: (book: BookItem, clientX: number, clientY: number) => void
  onFocusChange?: (id: string | null) => void
  quality: ShelfSceneQuality
  onReady: () => void
  onContextLost: () => void
  onFrame: (frameMs: number) => void
}

interface SceneStats {
  drawCalls: number
  textures: number
  bytes: number
  renderer: string
}

const MAX_EXPLODED_BOOKS = 80
const LABEL_LIMIT = 72
const HEAP_COLORS = ['#f7d774', '#f6a6c1', '#9dc4f5', '#9fe0c0', '#f8c58d', '#cbb8f2']
const INK = '#111111'
const PAPER = '#fbf7ee'

function hashString(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash)
}

function makeBlobGeometry(template: number): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  const points = 18
  const seed = template * 1.7 + 0.4
  for (let index = 0; index < points; index += 1) {
    const angle = (index / points) * Math.PI * 2
    const wobble =
      1 +
      Math.sin(angle * 3 + seed) * 0.07 +
      Math.cos(angle * 5 - seed * 0.8) * 0.045
    const radius = 50 * wobble
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius
    if (index === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 14,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1
  })
  geometry.translate(0, 0, -7)
  geometry.computeVertexNormals()
  return geometry
}

const BLOB_GEOMETRIES = [0, 1, 2, 3].map(makeBlobGeometry)
const HEAP_MATERIAL = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  roughness: 0.86,
  metalness: 0,
  flatShading: false
})

function labelTexture(text: string, size: number, weight = 700): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  const dpr = 2
  canvas.width = 512 * dpr
  canvas.height = 160 * dpr
  const context = canvas.getContext('2d')
  if (context !== null) {
    context.scale(dpr, dpr)
    context.clearRect(0, 0, 512, 160)
    context.fillStyle = INK
    context.font = `${weight} ${size}px "Noto Sans SC", "Microsoft YaHei", sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(text, 256, 80, 484)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return texture
}

function SpriteLabel({
  text,
  width,
  height,
  position,
  opacity = 1,
  textSize = 74
}: {
  text: string
  width: number
  height: number
  position: [number, number, number]
  opacity?: number
  textSize?: number
}): JSX.Element {
  const texture = useMemo(() => labelTexture(text, textSize), [text, textSize])
  useEffect(() => () => texture.dispose(), [texture])
  return (
    <sprite position={position} scale={[width, height, 1]} renderOrder={20}>
      <spriteMaterial
        map={texture}
        transparent
        opacity={opacity}
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </sprite>
  )
}

function InvalidateOn({ token }: { token: string }): null {
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    invalidate()
  }, [invalidate, token])
  return null
}

function SceneProbe({
  onFrame,
  onReady,
  onStats
}: {
  onFrame: (frameMs: number) => void
  onReady: () => void
  onStats: (stats: SceneStats) => void
}): null {
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  const started = useRef(false)
  const scheduled = useRef(false)
  const frameCount = useRef(0)

  // demand 模式下 useFrame 的间隔是「距上次输入」的闲置时间，不是帧耗时。
  // 直接量 gl.render 的同步耗时，才是能对 16ms 预算负责的数字。
  useEffect(() => {
    const original = gl.render
    gl.render = function patchedRender(scene, camera) {
      const start = performance.now()
      original.call(gl, scene, camera)
      const cost = performance.now() - start
      frameCount.current += 1
      if (frameCount.current > 12) onFrame(cost)
    } as typeof gl.render
    return () => {
      gl.render = original
    }
  }, [gl, onFrame])

  // demand 模式下 ensure 首帧：useFrame 在 layout effect 里订阅，
  // useEffect 这里再 invalidate 一次，避免「订阅之前的那次 invalidate 丢了」。
  useEffect(() => {
    invalidate()
    const frame = requestAnimationFrame(() => invalidate())
    // 容器尺寸在首帧前后可能还在变（观测器回调晚于 Canvas 挂载），
    // 再补两次延迟 invalidate，保证 demand 模式一定跑到首帧。
    const timers = [80, 320].map((delay) => window.setTimeout(() => invalidate(), delay))
    return () => {
      cancelAnimationFrame(frame)
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [invalidate])

  useFrame(() => {
    if (!started.current) {
      started.current = true
      recordShelfSceneReady()
      onReady()
    }
    if (!scheduled.current) {
      scheduled.current = true
      requestAnimationFrame(() => {
        scheduled.current = false
        const context = gl.getContext()
        let renderer = 'unknown'
        try {
          const info = context.getExtension('WEBGL_debug_renderer_info') as {
            UNMASKED_RENDERER_WEBGL: number
          } | null
          if (info !== null) renderer = String(context.getParameter(info.UNMASKED_RENDERER_WEBGL))
        } catch {
          renderer = 'unavailable'
        }
        onStats({
          drawCalls: gl.info.render.calls,
          textures: gl.info.memory.textures,
          bytes: coverTextureStats().bytes,
          renderer
        })      })
    }
  })

  return null
}

function ContextBridge({ onContextLost }: { onContextLost: () => void }): null {  const gl = useThree((state) => state.gl)

  useEffect(() => {
    const canvas = gl.domElement as HTMLCanvasElement & {
      __lpLoseContext?: () => boolean
      __lpRestoreContext?: () => boolean
    }
    const onLost = (event: Event): void => {
      event.preventDefault()
      onContextLost()
    }
    canvas.dataset.lpSceneCanvas = 'exploded'
    canvas.addEventListener('webglcontextlost', onLost, false)
    // 上下文丢失后 getExtension 会返回 null，扩展必须缓存住才能 restore / 再丢一次。
    let extension: WEBGL_lose_context | null = null
    const extensionOf = (): WEBGL_lose_context | null => {
      if (extension === null) {
        extension = gl.getContext().getExtension('WEBGL_lose_context') as WEBGL_lose_context | null
      }
      return extension
    }
    canvas.__lpLoseContext = (): boolean => {
      const found = extensionOf()
      if (found === null) return false
      found.loseContext()
      return true
    }
    canvas.__lpRestoreContext = (): boolean => {
      const found = extensionOf()
      if (found === null) return false
      found.restoreContext()
      return true
    }
    return () => {
      canvas.removeEventListener('webglcontextlost', onLost, false)
      delete canvas.__lpLoseContext
      delete canvas.__lpRestoreContext
    }
  }, [gl, onContextLost])

  return null
}

function HeapLabels({
  clusters,
  groupsById,
  dimmedIds,
  labelsVisible
}: {
  clusters: ShelfSceneCluster[]
  groupsById: Map<string, SceneGroup>
  dimmedIds: Set<string>
  labelsVisible: boolean
}): JSX.Element {
  const labelled = [...clusters]
    .sort(
      (left, right) =>
        right.count - left.count || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    )
    .slice(0, LABEL_LIMIT)

  return (
    <>
      {labelled.map((cluster) => {
        const opacity = dimmedIds.has(cluster.id) ? 0.15 : 1
        const countWidth = Math.max(36, Math.min(96, cluster.radius * 0.9))
        if (!labelsVisible) return null
        const label = groupsById.get(cluster.id)?.label ?? cluster.id
        return (
          <group key={cluster.id}>
            <SpriteLabel
              text={String(cluster.count)}
              width={countWidth}
              height={countWidth / 3}
              position={[cluster.x, -cluster.y, 18]}
              opacity={opacity}
              textSize={82}
            />
            <SpriteLabel
              text={label}
              width={Math.max(84, Math.min(240, cluster.radius * 1.7))}
              height={Math.max(22, cluster.radius * 0.38)}
              position={[cluster.x, -cluster.y - cluster.radius - 16, 18]}
              opacity={opacity}
              textSize={46}
            />
          </group>
        )
      })}
    </>
  )
}

function ClusterHeaps({
  clusters,
  groupsById,
  dimmedIds,
  onHover,
  onActivate,
  onEnter
}: {
  clusters: ShelfSceneCluster[]
  groupsById: Map<string, SceneGroup>
  dimmedIds: Set<string>
  onHover: (cluster: ShelfSceneCluster | null) => void
  onActivate: (group: SceneGroup) => void
  onEnter: (group: SceneGroup) => void
}): JSX.Element {
  const refs = useRef<Array<THREE.InstancedMesh | null>>([null, null, null, null])
  const buckets = useMemo(() => {
    const next: ShelfSceneCluster[][] = [[], [], [], []]
    for (const cluster of clusters) {
      const bucket = next[hashString(cluster.id) % 4]
      if (bucket !== undefined) bucket.push(cluster)
    }
    return next
  }, [clusters])

  useEffect(() => {
    const matrix = new THREE.Matrix4()
    const color = new THREE.Color()
    buckets.forEach((bucket, template) => {
      const mesh = refs.current[template] ?? null
      if (mesh === null) return
      bucket.forEach((cluster, index) => {
        const rotation = ((hashString(cluster.id) % 13) - 6) * 0.012
        matrix.compose(
          new THREE.Vector3(cluster.x, -cluster.y, 0),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotation),
          new THREE.Vector3(cluster.radius / 50, cluster.radius / 50, 1)
        )
        mesh.setMatrixAt(index, matrix)
        const dimmed = dimmedIds.has(cluster.id)
        const palette =
          HEAP_COLORS[(cluster.id.length + template) % HEAP_COLORS.length] ?? '#f7d774'
        color.set(dimmed ? PAPER : palette)
        mesh.setColorAt(index, color)
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true
    })
  }, [buckets, dimmedIds])

  return (
    <>
      {buckets.map((bucket, template) =>
        bucket.length === 0 ? null : (
          <instancedMesh
            key={`${template}:${bucket.length}`}
            ref={(node) => {
              refs.current[template] = node
            }}
            args={[BLOB_GEOMETRIES[template], HEAP_MATERIAL, bucket.length]}
            onPointerMove={(event) => {
              event.stopPropagation()
              const index = event.instanceId ?? 0
              const cluster = bucket[index]
              if (cluster !== undefined) onHover(cluster)
            }}
            onPointerOut={() => onHover(null)}
            onClick={(event: ThreeEvent<MouseEvent>) => {
              event.stopPropagation()
              if (event.delta > 4) return
              const group = groupsById.get(bucket[event.instanceId ?? 0]?.id ?? '')
              if (group !== undefined) onActivate(group)
            }}
            onDoubleClick={(event: ThreeEvent<MouseEvent>) => {
              event.stopPropagation()
              const group = groupsById.get(bucket[event.instanceId ?? 0]?.id ?? '')
              if (group !== undefined) onEnter(group)
            }}
          />
        )
      )}
    </>
  )
}

function ExplodedBookPlane({
  book,
  cluster,
  index,
  quality,
  onOpen,
  onHover,
  onMenu
}: {
  book: BookItem
  cluster: ShelfSceneCluster
  index: number
  quality: ShelfSceneQuality
  onOpen: (book: BookItem) => void
  onHover: (book: BookItem | null) => void
  onMenu: (book: BookItem, clientX: number, clientY: number) => void
}): JSX.Element {
  const group = useRef<THREE.Group | null>(null)
  const start = useRef(performance.now())
  const invalidate = useThree((state) => state.invalidate)
  const texture = useBookCoverTexture(book, quality, invalidate)
  const offset = useMemo(() => explodeOffset(cluster, index), [cluster, index])
  const placeholder = coverPlaceholderColor(book.id)

  useFrame(() => {
    if (group.current === null) return
    const progress = Math.min(1, (performance.now() - start.current) / 350)
    const eased = 1 - Math.pow(1 - progress, 3)
    group.current.position.set(offset.x * eased, -offset.y * eased, offset.z * eased)
    group.current.rotation.y = THREE.MathUtils.degToRad(offset.rotateY * eased)
    if (progress < 1) invalidate()
  })

  return (
    <group ref={group}>
      <mesh
        onClick={(event) => {
          event.stopPropagation()
          if (event.delta > 4) return
          onOpen(book)
        }}
        onPointerOver={(event) => {
          event.stopPropagation()
          onHover(book)
        }}
        onPointerOut={() => onHover(null)}
        onContextMenu={(event) => {
          event.stopPropagation()
          event.nativeEvent.preventDefault()
          onMenu(book, event.nativeEvent.clientX, event.nativeEvent.clientY)
        }}
      >
        <planeGeometry args={[56, 84]} />
        {texture === null ? (
          <meshBasicMaterial color={placeholder} toneMapped={false} />
        ) : (
          <meshBasicMaterial map={texture} toneMapped={false} />
        )}
      </mesh>
    </group>
  )
}

function ExplodedBooks({
  group,
  cluster,
  quality,
  onOpen,
  onHover,
  onMenu
}: {
  group: SceneGroup
  cluster: ShelfSceneCluster
  quality: ShelfSceneQuality
  onOpen: (book: BookItem) => void
  onHover: (book: BookItem | null) => void
  onMenu: (book: BookItem, clientX: number, clientY: number) => void
}): JSX.Element {
  const visible = group.books.slice(0, MAX_EXPLODED_BOOKS)
  return (
    <>
      {visible.map((book, index) => (
        <ExplodedBookPlane
          key={book.id}
          book={book}
          cluster={cluster}
          index={index}
          quality={quality}
          onOpen={onOpen}
          onHover={onHover}
          onMenu={onMenu}
        />
      ))}
    </>
  )
}

function SceneStage({
  groups,
  focusId,
  selectedId,
  quality,
  query,
  zoom,
  panRef,
  panApplyRef,
  viewport,
  onHoverCluster,
  onHoverBook,
  onActivateCluster,
  onEnterCluster,
  onOpenBook,
  onMenuBook,
  onFrame,
  onReady,
  onStats,
  onContextLost
}: {
  groups: SceneGroup[]
  focusId: string | null
  selectedId: string | null
  quality: ShelfSceneQuality
  query: string
  zoom: number
  /**
   * 平移量走 ref + 命令式订阅，不走 props：
   * 拖拽时每个 pointermove 都要改它，放进 state 会让 985 行的本组件
   * 连同整棵 three.js 场景树每帧重渲染，与 frameloop="demand" 的初衷相反。
   */
  panRef: MutableRefObject<{ x: number; y: number }>
  /** 拖拽侧在 rAF 里调用：把最新平移量落到 group 上并触发一次按需渲染。 */
  panApplyRef: MutableRefObject<(() => void) | null>
  viewport: { width: number; height: number }
  onHoverCluster: (cluster: ShelfSceneCluster | null) => void
  onHoverBook: (book: BookItem | null) => void
  onActivateCluster: (group: SceneGroup) => void
  onEnterCluster: (group: SceneGroup) => void
  onOpenBook: (book: BookItem) => void
  onMenuBook: (book: BookItem, clientX: number, clientY: number) => void
  onFrame: (frameMs: number) => void
  onReady: () => void
  onStats: (stats: SceneStats) => void
  onContextLost: () => void
}): JSX.Element {
  const clusters = useMemo(() => {
    const startedAt = performance.now()
    const result = layoutClusters(groups.map((group) => ({ id: group.id, count: group.books.length })))
    recordShelfSceneLayout(performance.now() - startedAt, result.length)
    return result
  }, [groups])
  const clusterById = useMemo(() => new Map(clusters.map((cluster) => [cluster.id, cluster])), [clusters])
  const groupsById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups])
  const focusedCluster = focusId === null ? null : clusterById.get(focusId) ?? null
  const focusedGroup = focusId === null ? null : groups.find((group) => group.id === focusId) ?? null
  const keyword = query.trim().toLowerCase()
  const dimmedIds = useMemo(() => {
    const dimmed = new Set<string>()
    if (keyword !== '') {
      for (const group of groups) {
        if (!group.books.some((book) => bookMatchesKeyword(book, keyword))) dimmed.add(group.id)
      }
    }
    if (selectedId !== null) {
      for (const group of groups) {
        if (group.id !== selectedId) dimmed.add(group.id)
      }
    }
    return dimmed
  }, [groups, keyword, selectedId])

  const bounds = useMemo(() => {
    if (focusedCluster !== null) {
      const radius = focusedCluster.radius + 110
      return { left: -radius, right: radius, top: -radius, bottom: radius }
    }
    if (clusters.length === 0) return { left: -100, right: 100, top: -100, bottom: 100 }
    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    for (const cluster of clusters) {
      left = Math.min(left, cluster.x - cluster.radius)
      right = Math.max(right, cluster.x + cluster.radius)
      top = Math.min(top, -cluster.y - cluster.radius)
      bottom = Math.max(bottom, -cluster.y + cluster.radius)
    }
    return { left, right, top, bottom }
  }, [clusters, focusedCluster])

  const fit =
    Math.min(
      (viewport.width - 56) / Math.max(1, bounds.right - bounds.left),
      (viewport.height - 56) / Math.max(1, bounds.bottom - bounds.top)
    ) * zoom
  const centerX = focusedCluster === null ? (bounds.left + bounds.right) / 2 : 0
  const centerY = focusedCluster === null ? (bounds.top + bounds.bottom) / 2 : 0
  const activeCluster = focusedCluster

  /**
   * 平移只落在这一个 group 的 position 上，命令式写。
   * `position` 不再作为 prop 交给 R3F —— 否则 React 每次重渲染都可能把
   * 拖拽期间直写的值覆盖回上一次 render 的旧值。
   */
  const groupRef = useRef<THREE.Group | null>(null)
  const invalidate = useThree((state) => state.invalidate)
  const applyPan = useCallback((): void => {
    const node = groupRef.current
    if (node === null) return
    const current = panRef.current
    node.position.set(-centerX * fit + current.x, -centerY * fit + current.y, 0)
  }, [centerX, centerY, fit, panRef])
  // zoom / focus / 视口变化会改 fit 与 center：重渲染后立刻按当前平移量重落位
  useLayoutEffect(() => {
    applyPan()
    invalidate()
  }, [applyPan, invalidate])
  useEffect(() => {
    panApplyRef.current = () => {
      applyPan()
      invalidate()
    }
    return () => {
      panApplyRef.current = null
    }
  }, [applyPan, invalidate, panApplyRef])

  return (
    <>
      <ambientLight intensity={1.35} />
      <directionalLight position={[-2.5, 4, 8]} intensity={0.9} />
      <InvalidateOn token={`${zoom}:${focusId ?? ''}:${groups.length}:${quality}`} />
      <SceneProbe onFrame={onFrame} onReady={onReady} onStats={onStats} />
      <ContextBridge onContextLost={onContextLost} />
      <group ref={groupRef} scale={fit}>
        {focusedGroup !== null && activeCluster !== null ? (
          <ExplodedBooks
            group={focusedGroup}
            cluster={activeCluster}
            quality={quality}
            onOpen={onOpenBook}
            onHover={onHoverBook}
            onMenu={onMenuBook}
          />
        ) : (
          <>
            <ClusterHeaps
              clusters={clusters}
              groupsById={groupsById}
              dimmedIds={dimmedIds}
              onHover={onHoverCluster}
              onActivate={onActivateCluster}
              onEnter={onEnterCluster}
            />
            <HeapLabels
              clusters={clusters}
              groupsById={groupsById}
              dimmedIds={dimmedIds}
              labelsVisible={viewport.width > 320}
            />
          </>
        )}
      </group>
    </>
  )
}

/** 爆炸书库 3D 画布（规格 4.3.4）。分组与 DOM 树图共用 explodedGroups。 */
export function ExplodedCanvas({
  books,
  query,
  activeTag,
  activeCollection,
  collections,
  tagNamesOf,
  onOpen,
  onMenu,
  onFocusChange,
  quality,
  onReady,
  onContextLost,
  onFrame
}: ExplodedCanvasProps): JSX.Element {
  const timingStarted = useRef(false)
  if (!timingStarted.current) {
    timingStarted.current = true
    beginShelfSceneTiming('exploded', books.length)
  }
  const explodedGroupBy = useAppStore((state) => state.explodedGroupBy)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [focusId, setFocusId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoveredCluster, setHoveredCluster] = useState<SceneGroup | null>(null)
  const [hoveredBook, setHoveredBook] = useState<BookItem | null>(null)
  const [zoom, setZoom] = useState(1)
  /**
   * 平移量不进 state：拖拽时每个 pointermove 都产生新 `{x, y}` 引用，
   * React 的 Object.is bailout 永远不生效，本组件与整棵场景树每帧重渲染。
   * 这里累积到 ref，在 rAF 里命令式落到 group 的 position 上。
   */
  const panRef = useRef({ x: 0, y: 0 })
  const panApplyRef = useRef<(() => void) | null>(null)
  const panRafRef = useRef<number | null>(null)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  /** 归零平移（换维度 / 退出聚焦 / Esc / 「全部」按钮），并立刻落位一次。 */
  const resetPan = useCallback((): void => {
    panRef.current = { x: 0, y: 0 }
    if (panRafRef.current !== null) {
      window.cancelAnimationFrame(panRafRef.current)
      panRafRef.current = null
    }
    panApplyRef.current?.()
  }, [])
  const maxFrame = useRef(0)
  const [stats, setStats] = useState<SceneStats>({
    drawCalls: 0,
    textures: 0,
    bytes: 0,
    renderer: 'unknown'
  })

  const dimension = resolveExplodedDimension(explodedGroupBy, activeTag, activeCollection)
  const groups = useMemo(() => {
    const startedAt = performance.now()
    const result = buildExplodedGroups(books, dimension, collections, tagNamesOf)
    recordShelfSceneGroup(performance.now() - startedAt, result.length)
    return result
  }, [books, dimension, collections, tagNamesOf])
  const focused = focusId === null ? null : groups.find((group) => group.id === focusId) ?? null

  useEffect(() => {
    setFocusId(null)
    setSelectedId(null)
    setZoom(1)
    resetPan()
  }, [dimension, resetPan])

  useEffect(() => {
    onFocusChange?.(focusId)
  }, [focusId, onFocusChange])

  useEffect(() => {
    if (focusId !== null && !groups.some((group) => group.id === focusId)) {
      setFocusId(null)
      setZoom(1)
      resetPan()
    }
  }, [focusId, groups, resetPan])

  useEffect(() => {
    if (groups.length === 0) onReady()
  }, [groups.length, onReady])

  useEffect(() => {
    const node = containerRef.current
    if (node === null) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect === undefined) return
      setViewport({ width: Math.round(rect.width), height: Math.round(rect.height) })
    })
    observer.observe(node)
    setViewport({ width: node.clientWidth, height: node.clientHeight })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const node = containerRef.current
    if (node === null) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      setZoom((current) => Math.min(3, Math.max(0.55, current * (event.deltaY > 0 ? 0.92 : 1.08))))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    if (focusId === null && selectedId === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setFocusId(null)
        setSelectedId(null)
        setZoom(1)
        resetPan()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focusId, selectedId, resetPan])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const node = containerRef.current
      if (node === null) return
      node.dataset.lpFrameMax = maxFrame.current.toFixed(2)
      maxFrame.current = 0
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const handleFrame = (frameMs: number): void => {
    maxFrame.current = Math.max(maxFrame.current, frameMs)
    // 属性就挂在容器自身：querySelector 只查后代，永远拿不到，这里直写 dataset。
    const node = containerRef.current
    if (node !== null) {
      node.dataset.lpFrameMax = maxFrame.current.toFixed(2)
    }
    onFrame(frameMs)
  }

  const applyStats = (next: SceneStats): void => {
    setStats((previous) =>
      previous.drawCalls === next.drawCalls &&
      previous.textures === next.textures &&
      previous.bytes === next.bytes &&
      previous.renderer === next.renderer
        ? previous
        : next
    )
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    drag.current = { x: event.clientX, y: event.clientY, moved: false }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (current === null) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (!current.moved && Math.hypot(dx, dy) <= 4) return
    current.moved = true
    current.x = event.clientX
    current.y = event.clientY
    panRef.current.x += dx
    panRef.current.y += dy
    // 同一帧内的多次 pointermove 只落一次 group.position + 一次 invalidate
    if (panRafRef.current !== null) return
    panRafRef.current = window.requestAnimationFrame(() => {
      panRafRef.current = null
      panApplyRef.current?.()
    })
  }

  const onPointerUp = (): void => {
    drag.current = null
  }

  useEffect(
    () => () => {
      if (panRafRef.current !== null) {
        window.cancelAnimationFrame(panRafRef.current)
        panRafRef.current = null
      }
    },
    []
  )

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (focusId !== null) {
        setFocusId(null)
        setZoom(1)
        resetPan()
      }
    }
  }

  const enterGroup = (group: SceneGroup): void => {
    setSelectedId(null)
    setFocusId(group.id)
    setZoom(1)
    resetPan()
  }

  const hoverTitle = hoveredBook?.title ?? hoveredCluster?.label ?? ''
  const hoverMeta =
    hoveredBook !== null
      ? [hoveredBook.author, hoveredBook.series].filter(Boolean).join(' · ')
      : hoveredCluster !== null
        ? t('shelf.exploded.heap-count', { count: hoveredCluster.books.length })
        : ''

  return (
    <section
      aria-label={t('shelf.exploded.aria')}
      className="flex w-full flex-col gap-3"
      data-testid="exploded-shelf"
      data-lp-exploded="canvas"
      data-lp-exploded-groups={groups.length}
      data-lp-exploded-group-ids={groups.map((group) => group.id).join('|')}
      data-lp-exploded-selected={selectedId ?? undefined}
      data-lp-exploded-dimmed={groups.filter((group) =>
        query.trim() === ''
          ? false
          : !group.books.some((book) => bookMatchesKeyword(book, query.trim().toLowerCase()))
      ).length}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          size="sm"
          value={dimension}
          options={EXPLODED_DIMENSIONS.map((item) => ({ value: item.value, label: t(item.labelKey) }))}
          onChange={(value) => {
            setFocusId(null)
            void updateSettings({ explodedGroupBy: value })
          }}
          label={t('shelf.exploded.dimension')}
          testId="exploded-dimension"
          itemData={(value) => ({ 'data-dimension': value })}
        />
        <span className="text-footnote font-semibold text-ink-500">
          {t('shelf.exploded.total', { count: books.length })}
        </span>
      </div>

      <div
        ref={containerRef}
        role="group"
        tabIndex={0}
        aria-label={t('shelf.exploded.aria')}
        aria-describedby="exploded-hint"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        data-lp-frame-max="0"
        data-lp-draw-calls={stats.drawCalls}
        data-lp-textures={stats.textures}
        data-lp-texture-bytes={stats.bytes}
        data-lp-gl-renderer={stats.renderer}
        className="relative h-[min(62vh,560px)] min-h-[380px] w-full touch-none overflow-hidden rounded-card border-2 border-ink-900 bg-cream shadow-hard focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
      >
        {groups.length === 0 || viewport.width === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-body font-semibold text-ink-500">
            {groups.length === 0 ? t('shelf.exploded.empty') : t('shelf.exploded.loading')}
          </div>
        ) : (
          <Canvas
            orthographic
            frameloop="demand"
            dpr={[1, Math.min(2, Math.max(1, window.devicePixelRatio || 1))]}
            gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
            camera={{ position: [0, 0, 1200], near: 0.1, far: 4000, zoom: 1 }}
            onCreated={({ gl }) => {
              gl.setClearColor(0x000000, 0)
            }}
          >
            <SceneStage
              groups={groups}
              focusId={focusId}
              selectedId={selectedId}
              quality={quality}
              query={query}
              zoom={zoom}
              panRef={panRef}
              panApplyRef={panApplyRef}
              viewport={viewport}
              onHoverCluster={(cluster) => {
                setHoveredCluster(
                  cluster === null ? null : groups.find((group) => group.id === cluster.id) ?? null
                )
              }}
              onHoverBook={setHoveredBook}
              onActivateCluster={(group) =>
                setSelectedId((current) => (current === group.id ? null : group.id))
              }
              onEnterCluster={enterGroup}
              onOpenBook={onOpen}
              onMenuBook={onMenu}
              onFrame={handleFrame}
              onReady={onReady}
              onStats={applyStats}
              onContextLost={onContextLost}
            />
          </Canvas>
        )}

        {hoverTitle !== '' ? (
          <div className="pointer-events-none absolute left-3 top-3 max-w-[min(420px,calc(100%-24px))] rounded-card border-2 border-ink-900 bg-surface px-3 py-2 shadow-hard-sm">
            <p className="line-clamp-2 text-body font-semibold text-ink-900">{hoverTitle}</p>
            {hoverMeta !== '' ? (
              <p className="mt-0.5 line-clamp-1 text-caption text-ink-500">{hoverMeta}</p>
            ) : null}
          </div>
        ) : null}

        <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 rounded-pill border-2 border-ink-900 bg-surface px-2 py-0.5 text-caption font-semibold text-ink-700 shadow-hard-sm">
            <button
              type="button"
              onClick={() => {
                setFocusId(null)
                setZoom(1)
                resetPan()
              }}
              className="rounded-pill px-1 hover:bg-cream"
            >
              {t('shelf.exploded.all')}
            </button>
            {focused !== null ? (
              <>
                <span aria-hidden>›</span>
                <span className="max-w-[220px] truncate">{focused.label}</span>
              </>
            ) : null}
          </div>
          {focused !== null && focused.books.length > MAX_EXPLODED_BOOKS ? (
            <span className="rounded-pill border-2 border-ink-900 bg-surface px-2 py-0.5 text-caption font-semibold text-ink-700 shadow-hard-sm">
              {t('shelf.exploded.cap', { count: MAX_EXPLODED_BOOKS })}
            </span>
          ) : null}
        </div>
      </div>

      <p id="exploded-hint" className="px-1 text-caption font-semibold text-ink-500">
        {t('shelf.exploded.hint')}
      </p>
    </section>
  )
}
