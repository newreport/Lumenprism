import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { BookItem, ShelfSceneQuality } from '@reader/core'
import {
  COVER_FLOW_COVER_HEIGHT,
  COVER_FLOW_COVER_WIDTH,
  layoutCoverFlow,
  type CoverFlowPlane
} from '@reader/core'
import { t } from '@/lib/i18n'
import {
  coverPlaceholderColor,
  coverTextureStats,
  useBookCoverTexture
} from './coverTextures'
import {
  beginShelfSceneTiming,
  recordShelfSceneLayout,
  recordShelfSceneReady
} from './shelfSceneTiming'

export interface CoverFlowCanvasProps {
  books: BookItem[]
  focusIndex: number
  quality: ShelfSceneQuality
  onFocusChange: (index: number) => void
  onOpen: (book: BookItem) => void
  onMenu: (book: BookItem, clientX: number, clientY: number) => void
  onExit: () => void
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

const BORDER_GEOMETRY = new THREE.EdgesGeometry(
  new THREE.PlaneGeometry(COVER_FLOW_COVER_WIDTH, COVER_FLOW_COVER_HEIGHT)
)
const BORDER_MATERIAL = new THREE.LineBasicMaterial({ color: '#111111' })

function FitCamera({ maxX, maxY }: { maxX: number; maxY: number }): null {
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const invalidate = useThree((state) => state.invalidate)

  useEffect(() => {
    const perspective = camera as THREE.PerspectiveCamera
    if (size.width <= 0 || size.height <= 0) return
    const halfFov = THREE.MathUtils.degToRad(perspective.fov) / 2
    const tan = Math.tan(halfFov)
    const aspect = size.width / size.height
    const zForHeight = (maxY + 48) / tan
    const zForWidth = (maxX + 24) / (tan * Math.max(0.35, aspect))
    perspective.position.set(0, 0, Math.max(zForHeight, zForWidth))
    perspective.lookAt(0, 0, 0)
    perspective.updateProjectionMatrix()
    invalidate()
  }, [camera, invalidate, maxX, maxY, size.height, size.width])

  return null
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
  const started = useRef(false)
  const scheduled = useRef(false)
  const frameCount = useRef(0)

  // demand 模式下 useFrame 的间隔是闲置时间，不是帧耗时；量 gl.render 本身。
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
        })
      })
    }
  })

  return null
}

function ContextBridge({ onContextLost }: { onContextLost: () => void }): null {
  const gl = useThree((state) => state.gl)

  useEffect(() => {
    const canvas = gl.domElement as HTMLCanvasElement & {
      __lpLoseContext?: () => boolean
      __lpRestoreContext?: () => boolean
    }
    const onLost = (event: Event): void => {
      event.preventDefault()
      onContextLost()
    }
    canvas.dataset.lpSceneCanvas = 'coverflow'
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

interface PlaneProps {
  book: BookItem
  plane: CoverFlowPlane
  quality: ShelfSceneQuality
  onHover: (book: BookItem | null) => void
  onActivate: (book: BookItem, focused: boolean) => void
  onMenu: (book: BookItem, clientX: number, clientY: number) => void
}

function CoverPlane({
  book,
  plane,
  quality,
  onHover,
  onActivate,
  onMenu
}: PlaneProps): JSX.Element {
  const invalidate = useThree((state) => state.invalidate)
  const texture = useBookCoverTexture(book, quality, invalidate)
  const [hovered, setHovered] = useState(false)
  const placeholder = coverPlaceholderColor(book.id)

  useEffect(() => {
    if (!hovered) return
    const previous = document.body.style.cursor
    document.body.style.cursor = 'pointer'
    return () => {
      document.body.style.cursor = previous
    }
  }, [hovered])

  const handleClick = (event: ThreeEvent<MouseEvent>): void => {
    event.stopPropagation()
    if (event.delta > 4) return
    onActivate(book, plane.focused)
  }

  return (
    <group
      position={[plane.x, 0, plane.z]}
      rotation={[0, THREE.MathUtils.degToRad(plane.rotateY), 0]}
    >
      <mesh
        onClick={handleClick}
        onContextMenu={(event) => {
          event.stopPropagation()
          event.nativeEvent.preventDefault()
          onMenu(book, event.nativeEvent.clientX, event.nativeEvent.clientY)
        }}
        onPointerOver={(event) => {
          event.stopPropagation()
          setHovered(true)
          onHover(book)
        }}
        onPointerOut={() => {
          setHovered(false)
          onHover(null)
        }}
      >
        <planeGeometry args={[COVER_FLOW_COVER_WIDTH, COVER_FLOW_COVER_HEIGHT]} />
        {texture === null ? (
          <meshBasicMaterial color={placeholder} toneMapped={false} />
        ) : (
          <meshBasicMaterial map={texture} toneMapped={false} />
        )}
      </mesh>
      <lineSegments geometry={BORDER_GEOMETRY} material={BORDER_MATERIAL} />
    </group>
  )
}

function SceneStage({
  books,
  focusIndex,
  quality,
  viewport,
  onHover,
  onActivate,
  onMenu,
  onFrame,
  onReady,
  onStats,
  onContextLost
}: {
  books: BookItem[]
  focusIndex: number
  quality: ShelfSceneQuality
  viewport: { width: number; height: number }
  onHover: (book: BookItem | null) => void
  onActivate: (book: BookItem, focused: boolean) => void
  onMenu: (book: BookItem, clientX: number, clientY: number) => void
  onFrame: (frameMs: number) => void
  onReady: () => void
  onStats: (stats: SceneStats) => void
  onContextLost: () => void
}): JSX.Element {
  const layout = useMemo(() => {
    const startedAt = performance.now()
    const result = layoutCoverFlow(books.length, focusIndex, viewport)
    recordShelfSceneLayout(performance.now() - startedAt, result.planes.length)
    return result
  }, [books.length, focusIndex, viewport])
  const maxX = useMemo(
    () =>
      layout.planes.reduce(
        (max, plane) => Math.max(max, Math.abs(plane.x) + Math.abs(plane.width / 2)),
        COVER_FLOW_COVER_WIDTH / 2
      ),
    [layout.planes]
  )
  const token = `${layout.start}:${layout.end}:${quality}`

  return (
    <>
      <ambientLight intensity={1.2} />
      <directionalLight position={[2.5, 4, 6]} intensity={1.15} />
      <FitCamera maxX={maxX} maxY={COVER_FLOW_COVER_HEIGHT / 2} />
      <InvalidateOn token={token} />
      <SceneProbe onFrame={onFrame} onReady={onReady} onStats={onStats} />
      <ContextBridge onContextLost={onContextLost} />
      {layout.planes.map((plane) => {
        const book = books[plane.index]
        if (book === undefined) return null
        return (
          <CoverPlane
            key={`${book.id}:${plane.index}`}
            book={book}
            plane={plane}
            quality={quality}
            onHover={onHover}
            onActivate={onActivate}
            onMenu={onMenu}
          />
        )
      })}
    </>
  )
}

/**
 * 封面流 3D 画布（规格 4.3.3）。
 * 几何只读 `layoutCoverFlow`，这里不重复算位置；最多 9 个平面，无泛光 / 粒子 / 阴影。
 */
export function CoverFlowCanvas({
  books,
  focusIndex,
  quality,
  onFocusChange,
  onOpen,
  onMenu,
  onExit,
  onReady,
  onContextLost,
  onFrame
}: CoverFlowCanvasProps): JSX.Element {
  const timingStarted = useRef(false)
  if (!timingStarted.current) {
    timingStarted.current = true
    beginShelfSceneTiming('coverflow', books.length)
  }
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [hovered, setHovered] = useState<BookItem | null>(null)
  const wheelAcc = useRef(0)
  const maxFrame = useRef(0)
  const [stats, setStats] = useState<SceneStats>({
    drawCalls: 0,
    textures: 0,
    bytes: 0,
    renderer: 'unknown'
  })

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
    if (books.length === 0) onReady()
  }, [books.length, onReady])

  useEffect(() => {
    const node = containerRef.current
    if (node === null) return
    const onWheel = (event: WheelEvent): void => {
      if (books.length === 0) return
      event.preventDefault()
      wheelAcc.current += event.deltaY
      if (Math.abs(wheelAcc.current) < 32) return
      const direction = wheelAcc.current > 0 ? 1 : -1
      wheelAcc.current = 0
      const next = Math.min(books.length - 1, Math.max(0, focusIndex + direction))
      if (next !== focusIndex) onFocusChange(next)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [books.length, focusIndex, onFocusChange])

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
    const metrics = containerRef.current?.querySelector('[data-lp-frame-max]')
    if (metrics !== null && metrics !== undefined) {
      metrics.setAttribute('data-lp-frame-max', maxFrame.current.toFixed(2))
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

  const handleActivate = (book: BookItem, focused: boolean): void => {
    if (focused) onOpen(book)
    else {
      const index = books.findIndex((item) => item.id === book.id)
      if (index >= 0) onFocusChange(index)
    }
  }

  const move = (delta: number): void => {
    if (books.length === 0) return
    const next = Math.min(books.length - 1, Math.max(0, focusIndex + delta))
    if (next !== focusIndex) onFocusChange(next)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      move(-1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      move(1)
    } else if (event.key === 'Enter') {
      const book = books[focusIndex]
      if (book !== undefined) {
        event.preventDefault()
        onOpen(book)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onExit()
    }
  }

  const focusedBook = books[focusIndex]
  const hoverMeta =
    hovered === null ? '' : [hovered.author, hovered.series].filter(Boolean).join(' · ')

  return (
    <section
      aria-label={t('coverflow.aria')}
      className="flex w-full flex-col gap-2"
      data-testid="coverflow-shelf"
      data-lp-coverflow="canvas"
    >
      <div
        ref={containerRef}
        tabIndex={0}
        role="group"
        aria-label={t('coverflow.aria')}
        aria-describedby="coverflow-hint"
        onKeyDown={onKeyDown}
        data-lp-frame-max="0"
        data-lp-draw-calls={stats.drawCalls}
        data-lp-textures={stats.textures}
        data-lp-texture-bytes={stats.bytes}
        data-lp-gl-renderer={stats.renderer}
        className="relative h-[min(62vh,560px)] min-h-[380px] w-full touch-none overflow-hidden rounded-card border-2 border-ink-900 bg-cream shadow-hard focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
      >
        {books.length === 0 || viewport.width === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-body font-semibold text-ink-500">
            {books.length === 0 ? t('coverflow.empty') : t('shelf.scene.loading')}
          </div>
        ) : (
          <Canvas
            frameloop="demand"
            dpr={[1, Math.min(2, Math.max(1, window.devicePixelRatio || 1))]}
            gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
            camera={{ position: [0, 0, 900], fov: 38, near: 1, far: 4000 }}
            onCreated={({ gl }) => {
              gl.setClearColor(0x000000, 0)
            }}
          >
            <SceneStage
              books={books}
              focusIndex={focusIndex}
              quality={quality}
              viewport={viewport}
              onHover={setHovered}
              onActivate={handleActivate}
              onMenu={onMenu}
              onFrame={handleFrame}
              onReady={onReady}
              onStats={applyStats}
              onContextLost={onContextLost}
            />
          </Canvas>
        )}

        {hovered !== null ? (
          <div className="pointer-events-none absolute left-3 top-3 max-w-[min(420px,calc(100%-24px))] rounded-card border-2 border-ink-900 bg-surface px-3 py-2 shadow-hard-sm">
            <p className="line-clamp-2 text-body font-semibold text-ink-900">{hovered.title}</p>
            {hoverMeta !== '' ? (
              <p className="mt-0.5 line-clamp-1 text-caption text-ink-500">{hoverMeta}</p>
            ) : null}
          </div>
        ) : null}

        <div className="pointer-events-none absolute bottom-2 right-3 rounded-pill border-2 border-ink-900 bg-surface px-2 py-0.5 text-caption font-semibold text-ink-700 shadow-hard-sm">
          {t('coverflow.focus', {
            index: books.length === 0 ? 0 : Math.min(books.length, focusIndex + 1),
            count: books.length
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p id="coverflow-hint" className="text-caption font-semibold text-ink-500">
          {t('coverflow.hint')}
        </p>
        {focusedBook !== undefined ? (
          <p className="line-clamp-1 max-w-[46%] text-caption font-semibold text-ink-700">
            {focusedBook.title}
          </p>
        ) : null}
      </div>
      <p className="sr-only" aria-live="polite">
        {t('coverflow.focus', {
          index: books.length === 0 ? 0 : Math.min(books.length, focusIndex + 1),
          count: books.length
        })}
      </p>
    </section>
  )
}
