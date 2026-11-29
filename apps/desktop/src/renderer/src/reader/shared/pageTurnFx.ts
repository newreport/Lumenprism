/**
 * 「仿真」翻页：把当前可见页克隆成一张纸，先瞬切到目标页，
 * 再让旧页从翻开侧卷走，露出下面的新页。
 *
 * 为什么不用给容器加 rotateY：那只让整块内容倾斜，根本不像纸。
 * 这里做的是「旧页快照层 + 弯曲裁切 + 卷边阴影」：
 *  - 克隆层保证旧页在新页已经就位后仍然完整存在；
 *  - clip-path 每帧按正弦曲线收边，边缘是弯的，不是直直地擦除；
 *  - 卷边阴影跟着边缘走，页脚/页头略暗，形成纸张卷起的立体感。
 * 不开 WebGL、不截图，也不改 scrollLeft 的坐标系。
 */

/** 同时只允许一张仿真纸页存在 */
const OVERLAY_ATTR = 'data-lp-page-curl'

function resolvedBackground(host: HTMLElement): string {
  let node: HTMLElement | null = host
  while (node !== null) {
    const color = getComputedStyle(node).backgroundColor
    if (color !== '' && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') {
      return color
    }
    node = node.parentElement
  }
  return '#ffffff'
}

/**
 * 弯曲收边：返回包围「仍可见区域」的多边形点串。
 * `edge` 是卷边所在的 x 坐标，`bulge` 是弯曲幅度。
 */
function curledPolygon(width: number, height: number, edge: number, bulge: number, dir: 1 | -1): string {
  const points: string[] = []
  const samples = 16
  // 以页边为基准，上下两端贴住边界、中部向外鼓，形成纸页卷曲的弧
  for (let i = 0; i <= samples; i += 1) {
    const y = (height * i) / samples
    const x = edge + dir * bulge * Math.sin((Math.PI * i) / samples)
    points.push(`${Math.max(-width, Math.min(width * 2, x))}px ${y}px`)
  }
  if (dir === 1) {
    // 下一页：保留卷边左侧的旧页
    return `polygon(0px 0px, ${points.join(', ')}, 0px ${height}px)`
  }
  // 上一页：保留卷边右侧的旧页
  return `polygon(${width}px 0px, ${points.join(', ')}, ${width}px ${height}px)`
}

/**
 * @param host     滚动容器（横向翻页器 / 小说分页滚动器）
 * @param deltaPx  物理位移方向：>0 表示内容往左走（下一页）
 * @param duration 动画时长
 * @param commit   旧页克隆完成后的瞬时落位；必须在这里把 scrollLeft 写到目标
 * @param offsets  克隆层的当前偏移。小说左右翻页改用 transform 定位后
 *                 `scrollLeft` 恒为 0，必须由调用方把「当前第几列」传进来，
 *                 否则快照会克隆到第一页。
 */
export function playSimulatedTurn(
  host: HTMLElement,
  deltaPx: number,
  duration: number,
  commit: () => void,
  offsets?: { x?: number; y?: number }
): void {
  if (Math.abs(deltaPx) < 1 || typeof document === 'undefined') {
    commit()
    return
  }

  const source = host.firstElementChild as HTMLElement | null
  if (source === null) {
    commit()
    return
  }

  const rect = host.getBoundingClientRect()
  const width = Math.max(1, host.clientWidth)
  const height = Math.max(1, host.clientHeight)
  const scrollLeft = offsets?.x ?? host.scrollLeft
  const scrollTop = offsets?.y ?? host.scrollTop
  const dir: 1 | -1 = deltaPx > 0 ? 1 : -1

  // 上一次翻页还没收尾：先撤掉，避免两层纸叠在一起
  document.querySelectorAll(`[${OVERLAY_ATTR}]`).forEach((node) => node.remove())

  const overlay = document.createElement('div')
  overlay.setAttribute(OVERLAY_ATTR, 'true')
  overlay.style.cssText = [
    'position:fixed',
    `left:${rect.left}px`,
    `top:${rect.top}px`,
    `width:${width}px`,
    `height:${height}px`,
    'overflow:hidden',
    'pointer-events:none',
    // 低于阅读菜单（z-50），高于正文与顶栏；翻页时菜单不会被旧页盖住
    'z-index:40',
    'contain:strict'
  ].join(';')

  const sheet = document.createElement('div')
  sheet.style.cssText = [
    'position:absolute',
    'inset:0',
    'overflow:hidden',
    'will-change:clip-path,filter,transform',
    'transform-origin:50% 50%',
    `background:${resolvedBackground(host)}`
  ].join(';')

  const clone = source.cloneNode(true) as HTMLElement
  clone.removeAttribute('data-testid')
  clone.style.pointerEvents = 'none'
  clone.style.transform = `translate(${-scrollLeft}px, ${-scrollTop}px)`
  clone.style.transformOrigin = '0 0'
  sheet.appendChild(clone)

  const shade = document.createElement('div')
  shade.style.cssText = [
    'position:absolute',
    'top:0',
    'bottom:0',
    'width:150px',
    'pointer-events:none',
    'opacity:0',
    'mix-blend-mode:multiply',
    'background:linear-gradient(90deg, rgba(0,0,0,0.42), rgba(0,0,0,0.16) 35%, rgba(0,0,0,0))'
  ].join(';')

  overlay.appendChild(sheet)
  overlay.appendChild(shade)
  document.body.appendChild(overlay)
  // 确保旧页层先进入合成树，再瞬切新页，否则第一帧会闪一下新页
  overlay.getBoundingClientRect()
  commit()

  const startedAt = performance.now()
  const startEdge = dir === 1 ? width : 0
  const endEdge = dir === 1 ? -width * 0.18 : width * 1.18

  function frame(now: number): void {
    const progress = Math.min(1, (now - startedAt) / duration)
    // 起手慢、中段快、收尾再慢：纸张翻起不是匀速直线
    const eased = progress < 0.5
      ? 2 * progress * progress
      : 1 - Math.pow(-2 * progress + 2, 2) / 2
    const edge = startEdge + (endEdge - startEdge) * eased
    const bulge = width * 0.065 * Math.sin(Math.PI * Math.min(1, progress * 1.15))
    sheet.style.clipPath = curledPolygon(width, height, edge, bulge, dir)
    sheet.style.filter = `brightness(${1 - 0.035 * Math.sin(Math.PI * progress)}) drop-shadow(${
      dir === 1 ? '-8px' : '8px'
    } 0 10px rgba(0,0,0,${0.18 * Math.sin(Math.PI * progress)}))`
    sheet.style.transform = `perspective(1600px) rotateY(${
      dir === 1 ? -1 : 1
    }${Math.sin(Math.PI * progress) * 7}deg) scale(${1 - 0.008 * Math.sin(Math.PI * progress)})`

    const shadeWidth = Math.max(0, bulge * 2.4 + 22)
    shade.style.width = `${shadeWidth}px`
    shade.style.opacity = `${Math.sin(Math.PI * progress) * 0.95}`
    shade.style.transform = `translateX(${edge - (dir === 1 ? shadeWidth : 0)}px) skewY(${
      dir === 1 ? -4 : 4
    }deg)`

    if (progress < 1) {
      window.requestAnimationFrame(frame)
      return
    }
    overlay.remove()
  }

  overlay.style.opacity = '1'
  window.requestAnimationFrame(frame)
}
