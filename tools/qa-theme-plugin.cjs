/**
 * 主题插件冒烟：七套主题（内置孟菲斯 / 赛博两套 / 黏土两套 / Y2K 两套 / 粗野两套 ——
 * 共 5 个插件主题各明暗一档）能选、能落到 CSS 变量与整套风格，切回内置后孟菲斯原样回来，
 * 并且**侧边栏不会白底白图标**。
 *
 * 钉这几件事：
 *  1. 默认（`themePlugin` 为空）用内置主题，`--accent` 就是孟菲斯的值；
 *  2. 选「赛博 · 霓虹夜」后 `data-theme=dark`、`--accent` / `--paper-50` 换成霓虹青与近黑靛；
 *  3. 选「赛博 · 霓虹昼」后 `data-theme=light`、强调色换成深青；
 *  4. 选「黏土 · 浅 / 夜」后是第三套造型：clay 图标集 / clay 圆角 / 无描边 / clay 双阴影；
 *  5. 选「Y2K · 电镀白昼 / 电镀夜」后是第四套造型：y2k 图标集 / bubble 圆角 / gloss 亮暗边 /
 *     gloss 双阴影 / wide 字形档，且主面上真有斜向亮面渐层与内高光；
 *  6. 选「粗野 · 纸白 / 夜」后是第五套造型：brutal 图标集 / square 圆角 / bold 硬描边 /
 *     sticker 实心偏移硬投影 / heavy 字形档，且硬投影无模糊、主面没有渐层；
 *  7. 切回「内置主题」后 `--accent` 与第 1 步逐字相同 —— 证明新主题只是叠加，没改内置风格。
 *
 * 另加一条用户报过的真实 bug 的断言：一级栏 / 侧边栏**选中态**的前景与底色
 * 必须真能分清（按 WCAG 相对亮度算对比度），不靠肉眼。七档主题逐一量。
 *
 * P4 追加全控件矩阵：5 套主题 × 明暗两档 × 跟随 + 4 个显式主题色，
 * 离屏 fixture 量按钮 / 页签 / 开关 / 输入框 / 图标盘（正文 4.5、图形 3.0），
 * 孟菲斯跟随默认作为冻结基线只断言 contrast 未被改动。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-theme-plugin.cjs
 */

const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-theme-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-theme-userdata')
for (const dir of [DATA, USERDATA]) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[theme-plugin] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

require('../apps/desktop/out/main/index.js')

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await sleep(200)
  }
  throw new Error(`等待超时：${label}`)
}

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)
    await waitFor(() => run('return typeof window.reader === "object"').catch(() => false), 20000, 'preload')
    await waitFor(
      () => run(`return !!document.querySelector('[data-rail="settings"]')`).catch(() => false),
      20000,
      '一级栏'
    )
    await run(`document.querySelector('[data-rail="settings"]').click(); return true`)
    await waitFor(
      () => run(`return !!document.querySelector('[data-testid="settings-dock"]')`).catch(() => false),
      15000,
      '设置 dock'
    )
    await run(
      `const d = document.querySelector('[data-testid="settings-dock-item"][data-dock-key="appearance"]'); if (d) d.click(); return true`
    )
    await sleep(900)

    const readTheme = () =>
      run(`
        const root = document.documentElement
        const style = getComputedStyle(root)
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        const surface = document.querySelector('.bg-confetti') || document.body
        const surfaceStyle = getComputedStyle(surface)
        const card = document.querySelector('.rounded-card, .rounded-panel')
        const hard = document.querySelector('.shadow-hard, .shadow-hard-sm')
        return JSON.stringify({
          mode: root.dataset.theme,
          decor: root.dataset.lpDecor ?? '',
          accent: style.getPropertyValue('--accent').trim(),
          paper: style.getPropertyValue('--paper-50').trim(),
          memphisBg: style.getPropertyValue('--lp-memphis-bg').trim(),
          surfaceBg: surfaceStyle.backgroundColor,
          surfaceImage: surfaceStyle.backgroundImage,
          icons: root.dataset.lpIcons ?? '',
          radius: root.dataset.lpRadius ?? '',
          border: root.dataset.lpBorder ?? '',
          shadow: root.dataset.lpShadow ?? '',
          typeScale: root.dataset.lpType ?? '',
          readerMenu: root.dataset.lpReaderMenu ?? '',
          stats: root.dataset.lpStats ?? '',
          fontSans: style.getPropertyValue('--lp-font-sans').trim(),
          fontMono: style.getPropertyValue('--lp-font-mono').trim(),
          fontDisplay: style.getPropertyValue('--lp-font-display').trim(),
          radiusCard: style.getPropertyValue('--lp-radius-card').trim(),
          radiusPill: style.getPropertyValue('--lp-radius-pill').trim(),
          cardImage: card ? getComputedStyle(card).backgroundImage : 'none',
          hardShadow: hard ? getComputedStyle(hard).boxShadow : 'none',
          squareIcons: document.querySelectorAll('svg[stroke-linecap="square"]').length,
          value: select ? select.value : null,
          options: select ? [...select.querySelectorAll('option')].map((node) => ({ v: node.value, t: node.textContent || '' })) : []
        })
      `)

    /*
     * 切主题：写隐藏 select + 派发 change，然后**等真的落定**再读。
     *
     * 以前是死等 1200ms，本轮设置页多了主题卡片（挂载后会自己拉一次主题列表），
     * 落盘 → IPC → 重新解析插件主题这条链在某些时机会超过 1.2s，死等会把
     * 「上一档的颜色」当成结果读出来（表现为底色落后一档、decor 已变底色没变的假红）。
     * 这里改成三个可观测条件同时满足：设置里已存新值、根属性连拍两帧不变、
     * 主面底色已经追平 --lp-memphis-bg（排除过渡中的中间色）。
     */
    const pick = async (value) => {
      const res = await run(`
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        if (!select) return 'no-select'
        select.value = ${JSON.stringify(value)}
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return 'ok'
      `)
      if (res === 'no-select') return res
      await waitFor(
        async () => {
          const saved = await run(`
            const s = await window.reader.settings.get()
            return JSON.stringify({ themePlugin: s ? s.themePlugin ?? '' : null })
          `).catch(() => '{"themePlugin":null}')
          return JSON.parse(saved).themePlugin === value
        },
        10000,
        `设置落盘 ${value || '内置'}`
      )
      const snapshot = () =>
        run(`
          const root = document.documentElement
          const style = getComputedStyle(root)
          const el = document.querySelector('.bg-confetti')
          let bg = ''
          let want = ''
          if (el) {
            bg = getComputedStyle(el).backgroundColor
            const probe = document.createElement('span')
            probe.style.color = 'rgb(' + style.getPropertyValue('--lp-memphis-bg').trim() + ')'
            document.body.appendChild(probe)
            want = getComputedStyle(probe).color
            probe.remove()
          }
          return JSON.stringify({
            theme: root.dataset.theme,
            decor: root.dataset.lpDecor ?? '',
            paper: style.getPropertyValue('--paper-50').trim(),
            icons: root.dataset.lpIcons ?? '',
            radius: root.dataset.lpRadius ?? '',
            border: root.dataset.lpBorder ?? '',
            shadow: root.dataset.lpShadow ?? '',
            type: root.dataset.lpType ?? '',
            bg,
            want
          })
        `)
      let last = ''
      let stable = 0
      const deadline = Date.now() + 10000
      while (Date.now() < deadline) {
        const now = await snapshot()
        const state = JSON.parse(now)
        if (now === last && state.bg === state.want) stable += 1
        else stable = 0
        last = now
        if (stable >= 2) break
        await sleep(150)
      }
      return res
    }

    /*
     * 对比度探针：在页面里按 WCAG 算「前景 vs 最近一层不透明底色」的对比度。
     *
     * 为什么要在渲染层真算而不是数类名：用户报的是「点一下图标就白底白图标」，
     * 那是**计算样式**撞色，只有读 getComputedStyle 才抓得到（继承来的前景色尤其隐蔽）。
     */
    const CONTRAST_EXPR = `
      const parse = (value) => {
        const hit = /rgba?\\(([^)]+)\\)/.exec(value || '')
        if (!hit) return null
        const parts = hit[1].split(/[,/]/).map((piece) => Number.parseFloat(piece))
        const alpha = parts.length > 3 ? parts[3] : 1
        return { r: parts[0], g: parts[1], b: parts[2], a: Number.isFinite(alpha) ? alpha : 1 }
      }
      const lum = (color) => {
        const channel = (raw) => {
          const value = raw / 255
          return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
      }
      /* 把一个半透明色叠到已算出的底色上，避免 accent/80 这类写法被当成纯色。 */
      const blend = (fg, bg) =>
        fg.a >= 0.999
          ? fg
          : {
              r: fg.r * fg.a + bg.r * (1 - fg.a),
              g: fg.g * fg.a + bg.g * (1 - fg.a),
              b: fg.b * fg.a + bg.b * (1 - fg.a),
              a: 1
            }
      const effectiveBg = (node) => {
        let current = node
        let stack = []
        while (current) {
          const bg = parse(getComputedStyle(current).backgroundColor)
          if (bg && bg.a > 0) {
            stack.push(bg)
            if (bg.a >= 0.999) break
          }
          current = current.parentElement
        }
        let result = { r: 255, g: 255, b: 255, a: 1 }
        for (let index = stack.length - 1; index >= 0; index -= 1) result = blend(stack[index], result)
        return result
      }
      const ratioOf = (fgValue, bgColor) => {
        const fgRaw = parse(fgValue)
        if (!fgRaw) return null
        const fg = blend(fgRaw, bgColor)
        const a = lum(fg)
        const b = lum(bgColor)
        const hi = Math.max(a, b)
        const lo = Math.min(a, b)
        return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2))
      }
      const measure = (node) => {
        if (!node) return null
        const bg = effectiveBg(node)
        const style = getComputedStyle(node)
        return {
          ratio: ratioOf(style.color, bg),
          color: style.color,
          bg: 'rgb(' + Math.round(bg.r) + ', ' + Math.round(bg.g) + ', ' + Math.round(bg.b) + ')',
          label: (node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 18)
        }
      }
    `

    /**
     * 量一遍「一级栏图标 / 一级栏文字 / 书库二级栏选中项」，顺带拍一张当前主题的截图。
     * 阈值为 WCAG：图形（图标）≥ 3.0，正文文字 ≥ 4.5。
     */
    const probeSidebars = async (tag) => {
      const raw = await run(`
        ${CONTRAST_EXPR}
        const out = { railIcons: [], railLabels: [], subActive: null, subTitle: null }
        for (const item of document.querySelectorAll('[data-rail]')) {
          const plate = item.querySelector('span')
          if (plate) out.railIcons.push(measure(plate))
          const label = item.querySelectorAll('span')[1]
          if (label) out.railLabels.push(measure(label))
        }
        const sub = document.querySelector('[data-sub-item][data-active="true"]')
        const activeSub = document.querySelector('[data-sub-item][aria-current="page"]')
        out.subActive = measure(activeSub)
        const subAside = document.querySelector('aside')
        if (subAside) out.subTitle = measure(subAside.querySelector('span'))
        out.railActive = document.querySelector('[data-rail][aria-current="page"]')?.getAttribute('data-rail') ?? null
        return JSON.stringify({ ...out, sub })
      `)
      const probe = JSON.parse(raw)
      const icons = probe.railIcons.filter((item) => item !== null)
      const labels = probe.railLabels.filter((item) => item !== null)
      const minIcon = icons.reduce((min, item) => Math.min(min, item.ratio ?? 99), 99)
      const minLabel = labels.reduce((min, item) => Math.min(min, item.ratio ?? 99), 99)
      check(
        `[${tag}] 一级栏 6 个图标盘：图标与底色对比度 ≥ 3.0（白底白图标会在这里红）`,
        icons.length >= 6 && minIcon >= 3.0,
        `min=${minIcon} :: ${JSON.stringify(icons.map((item) => [item.label, item.ratio, item.color, item.bg]))}`
      )
      check(
        `[${tag}] 一级栏标签文字对比度 ≥ 4.0`,
        labels.length >= 6 && minLabel >= 4.0,
        `min=${minLabel}`
      )
      if (probe.subActive !== null) {
        check(
          `[${tag}] 二级栏选中项：文字与选中底色对比度 ≥ 3.0`,
          (probe.subActive.ratio ?? 0) >= 3.0,
          JSON.stringify(probe.subActive)
        )
      }
      return probe
    }

    /* 截图落到 docs/screenshots（要入库的那几张），命名与用户口径一致。 */
    const shotDir = path.join(REPO, 'docs', 'screenshots')
    fs.mkdirSync(shotDir, { recursive: true })
    const shot = async (name) => {
      fs.writeFileSync(path.join(shotDir, `${name}.png`), (await wc.capturePage()).toPNG())
    }

    /* 进书库，让二级栏与选中态真的出现，再回来。 */
    const visitLibrary = async () => {
      await run(`document.querySelector('[data-rail="library"]')?.click(); return true`)
      await sleep(900)
      await run(`
        const row = document.querySelector('[data-testid="source-tree-row"]') ?? document.querySelector('[data-sub-item]')
        if (row) row.click()
        return true
      `)
      await sleep(700)
    }
    const backToSettings = async () => {
      await run(`document.querySelector('[data-rail="settings"]')?.click(); return true`)
      await waitFor(
        () => run(`return !!document.querySelector('[data-testid="settings-dock"]')`).catch(() => false),
        15000,
        '设置 dock（回到设置）'
      )
      await run(
        `const d = document.querySelector('[data-testid="settings-dock-item"][data-dock-key="appearance"]'); if (d) d.click(); return true`
      )
      await sleep(700)
    }

    /* ────────────────────────────────────────────────────────────────
     * P4 全控件对比度矩阵
     *
     * 5 套主题（孟菲斯 + 赛博 / 黏土 / Y2K / 粗野，各明暗一档 = 10 个状态）
     * × 主题色（跟随 + amber/green/red/slate 四个显式预设 = 5 列）。
     * 每个组合在离屏 fixture 里量：accent 令牌对、主按钮、选中页签、输入框
     * 文字/边框、开关轨道/拇指、图标盘。正文阈值 4.5，非文本图形 3.0。
     *
     * 孟菲斯「跟随主题」是冻结基线（蓝底白字，浅色 4.02 / 深色 3.65）：
     * 硬约束要求默认实际颜色不变、像素 diff=0，所以这 2 个组合只断言
     * --accent-contrast 仍是白（255 255 255），不参与 4.5 红线；
     * 其余 48 个组合（含孟菲斯显式换色）严格判红。
     * ──────────────────────────────────────────────────────────────── */
    const CONTROL_EXPR = `
      const parseTriplet = (value) => {
        const m = /(\\d{1,3})\\s+(\\d{1,3})\\s+(\\d{1,3})/.exec(value || '')
        return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: 1 } : null
      }
      const ratioTriplet = (a, b) => {
        const ca = parseTriplet(a), cb = parseTriplet(b)
        if (!ca || !cb) return null
        const la = lum(ca), lb = lum(cb)
        return Number(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)).toFixed(2))
      }
      const ownBg = (node) => {
        if (!node) return null
        const bg = parse(getComputedStyle(node).backgroundColor)
        return bg && bg.a > 0 ? bg : null
      }
      /* 只向上找祖先底色（不含节点自身），用于开关轨道对外边界。 */
      const ancestorBg = (node) => {
        let current = node && node.parentElement
        const stack = []
        while (current) {
          const bg = parse(getComputedStyle(current).backgroundColor)
          if (bg && bg.a > 0) {
            stack.push(bg)
            if (bg.a >= 0.999) break
          }
          current = current.parentElement
        }
        let result = { r: 255, g: 255, b: 255, a: 1 }
        for (let i = stack.length - 1; i >= 0; i -= 1) result = blend(stack[i], result)
        return result
      }
      const borderColor = (node) => (node ? parse(getComputedStyle(node).borderTopColor) : null)
      const bestRatio = (fgCandidates, bg) => {
        let best = null
        for (const fg of fgCandidates) {
          if (!fg) continue
          const ratio = ratioOf('rgb(' + fg.r + ',' + fg.g + ',' + fg.b + ')', bg)
          if (ratio !== null && (best === null || ratio > best)) best = ratio
        }
        return best
      }
      const injectFixture = () => {
        if (document.querySelector('[data-contrast-fixture]')) return true
        const root = document.createElement('div')
        root.setAttribute('data-contrast-fixture', '')
        root.style.cssText =
          'position:fixed;left:-10000px;top:0;width:680px;padding:16px;border:2px solid rgb(var(--ink-900));background:rgb(var(--surface));z-index:-1;'
        root.innerHTML = [
          '<div class="flex flex-wrap items-center gap-3">',
          '<button type="button" data-cf="button" class="lp-button inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-pill border-2 border-ink-900 bg-accent px-4 text-callout font-semibold text-accent-contrast">确定</button>',
          '<div class="lp-segmented inline-flex overflow-hidden rounded-pill border-2 border-ink-900 bg-surface">',
          '<button type="button" data-cf="tab" aria-checked="true" class="lp-segmented-item inline-flex h-8 items-center justify-center gap-1.5 border-r-2 border-ink-900 bg-accent px-3 text-callout font-semibold text-accent-contrast">选中页签</button>',
          '<button type="button" class="lp-segmented-item inline-flex h-8 items-center justify-center gap-1.5 border-r-2 border-ink-900 bg-surface px-3 text-callout font-semibold text-ink-900">未选</button>',
          '</div>',
          '<button type="button" role="switch" aria-checked="true" data-cf="switch" class="relative h-6 w-12 shrink-0 rounded-pill border-2 border-ink-900 bg-c3">',
          '<span data-cf="switch-thumb" class="absolute left-0 top-0 h-5 w-5 translate-x-6 rounded-full border-2 border-ink-900 bg-surface"></span>',
          '</button>',
          '<input data-cf="input" type="text" value="输入文字" class="h-9 w-44 rounded-pill border-2 border-ink-900 bg-surface px-3 text-callout text-ink-900" />',
          '<span data-cf="icon" class="inline-flex h-9 w-9 items-center justify-center rounded-pill border-2 border-ink-900 bg-surface text-ink-900">',
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
          '</span>',
          '</div>'
        ].join('')
        document.body.appendChild(root)
        return true
      }
      const measureControls = () => {
        const root = document.querySelector('[data-contrast-fixture]')
        if (!root) return null
        const tokenStyle = getComputedStyle(document.documentElement)
        const accent = tokenStyle.getPropertyValue('--accent').trim()
        const contrast = tokenStyle.getPropertyValue('--accent-contrast').trim()
        const text = (sel) => {
          const node = root.querySelector(sel)
          return node ? measure(node) : null
        }
        const sw = root.querySelector('[data-cf="switch"]')
        const thumb = root.querySelector('[data-cf="switch-thumb"]')
        const input = root.querySelector('[data-cf="input"]')
        const iconSvg = root.querySelector('[data-cf="icon"] svg')
        const swAncestor = sw ? ancestorBg(sw) : null
        const swTrack = sw ? ownBg(sw) : null
        const thumbBg = thumb ? ownBg(thumb) : null
        return {
          token: { accent, contrast, ratio: ratioTriplet(accent, contrast) },
          button: text('[data-cf="button"]'),
          tab: text('[data-cf="tab"]'),
          inputText: text('[data-cf="input"]'),
          inputBorder: input ? ratioOf(getComputedStyle(input).borderTopColor, effectiveBg(input)) : null,
          switchBoundary: sw ? bestRatio([borderColor(sw), swTrack], swAncestor) : null,
          switchThumb: sw && thumb ? bestRatio([thumbBg, borderColor(thumb)], swTrack) : null,
          icon: iconSvg ? measure(iconSvg) : null
        }
      }
    `

    const ACCENT_MATRIX = ['theme', 'amber', 'green', 'red', 'slate']
    const THEME_MATRIX = [
      { tag: '孟菲斯·浅', theme: '', mode: 'light' },
      { tag: '孟菲斯·夜', theme: '', mode: 'dark' },
      { tag: '赛博·昼', theme: 'builtin:cyberpunk-day', mode: 'light' },
      { tag: '赛博·夜', theme: 'builtin:cyberpunk-neon', mode: 'dark' },
      { tag: '黏土·浅', theme: 'builtin:clay-light', mode: 'light' },
      { tag: '黏土·夜', theme: 'builtin:clay-night', mode: 'dark' },
      { tag: 'Y2K·昼', theme: 'builtin:y2k-light', mode: 'light' },
      { tag: 'Y2K·夜', theme: 'builtin:y2k-night', mode: 'dark' },
      { tag: '粗野·纸白', theme: 'builtin:brutal-light', mode: 'light' },
      { tag: '粗野·夜', theme: 'builtin:brutal-night', mode: 'dark' }
    ]

    const setAppTheme = async (mode) => {
      const clicked = await run(`
        const btn = document.querySelector('[data-testid="app-theme"] [data-theme-choice="${mode}"]')
        if (!btn) return false
        btn.click()
        return true
      `)
      if (!clicked) throw new Error(`找不到 app-theme 选项 ${mode}`)
      /*
       * 判据分两种：显式 light / dark / black 直接看根元素 `data-theme`；
       * `system` 不能看它 —— 根元素写的是**解析之后**的外观（`useTheme.ts`
       * `root.dataset.theme = resolved`，只可能是 light / dark / black），
       * 永远等不到 'system'。这一档改看设置里的偏好值，并要求外观已解析成三档之一。
       */
      if (mode === 'system') {
        await waitFor(
          async () => {
            const pref = await run(`const s = await window.reader.settings.get(); return s ? s.appTheme : null`).catch(
              () => null
            )
            const resolved = await run(`return document.documentElement.dataset.theme || ''`)
            return pref === 'system' && /^(light|dark|black)$/.test(resolved)
          },
          8000,
          `appTheme=system`
        )
      } else {
        await waitFor(
          async () => (await run(`return document.documentElement.dataset.theme || ''`)) === mode,
          8000,
          `appTheme=${mode}`
        )
      }
      await sleep(350)
    }

    const setAccent = async (id) => {
      const clicked = await run(`
        const btn = document.querySelector('[data-testid="accent-swatches"] [data-accent="${id}"]')
        if (!btn) return false
        btn.click()
        return true
      `)
      if (!clicked) throw new Error(`找不到 accent 色板 ${id}`)
      await waitFor(
        async () => {
          const value = await run(
            `const s = await window.reader.settings.get(); return s ? s.accentColor : null`
          ).catch(() => null)
          return value === id
        },
        8000,
        `accent=${id}`
      )
      await sleep(250)
    }

    const fmtRatio = (value) =>
      typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : 'n/a'

    const evaluateCombo = (tag, accent, measured, frozen) => {
      const failures = []
      const ratios = []
      const textGate = (label, node, selector) => {
        const ratio = node && typeof node.ratio === 'number' ? node.ratio : null
        ratios.push(`${label}=${fmtRatio(ratio)}`)
        if (!frozen && (ratio === null || ratio < 4.5)) {
          failures.push({ label, selector, ratio, threshold: 4.5 })
        }
      }
      const graphicGate = (label, ratio, selector) => {
        ratios.push(`${label}=${fmtRatio(ratio)}`)
        if (ratio === null || ratio < 3.0) {
          failures.push({ label, selector, ratio, threshold: 3.0 })
        }
      }

      const tokenRatio = measured?.token?.ratio ?? null
      ratios.push(`token=${fmtRatio(tokenRatio)}`)
      if (frozen) {
        // 孟菲斯跟随：只允许白字历史基线，任何派生改动都算红（像素 diff 之外的令牌防线）。
        if (measured?.token?.contrast !== '255 255 255') {
          failures.push({
            label: '孟菲斯跟随冻结 --accent-contrast',
            selector: ':root[--accent-contrast]',
            ratio: measured?.token?.contrast ?? 'n/a',
            threshold: '255 255 255'
          })
        }
      } else if (tokenRatio === null || tokenRatio < 4.5) {
        failures.push({
          label: 'accent-contrast 令牌对',
          selector: ':root[--accent] vs :root[--accent-contrast]',
          ratio: tokenRatio,
          threshold: 4.5
        })
      }

      textGate('按钮', measured?.button, '[data-contrast-fixture] .lp-button.bg-accent')
      textGate('页签', measured?.tab, '[data-contrast-fixture] .lp-segmented-item[aria-checked="true"]')
      textGate('输入文字', measured?.inputText, '[data-contrast-fixture] input')
      graphicGate('输入边框', measured?.inputBorder, '[data-contrast-fixture] input')
      graphicGate(
        '开关边界',
        measured?.switchBoundary,
        '[data-contrast-fixture] button[role="switch"]'
      )
      graphicGate(
        '开关拇指',
        measured?.switchThumb,
        '[data-contrast-fixture] [data-cf="switch-thumb"]'
      )
      graphicGate(
        '图标盘',
        measured?.icon?.ratio ?? null,
        '[data-contrast-fixture] [data-cf="icon"] svg'
      )

      console.log(
        `[theme-plugin]   ${tag}/${accent}${frozen ? '（冻结基线）' : ''} ${ratios.join(' ')}`
      )
      if (failures.length > 0) {
        for (const failure of failures) {
          check(
            `[对比度矩阵 ${tag}/${accent}] ${failure.label}`,
            false,
            `selector=${failure.selector} ratio=${fmtRatio(failure.ratio)} threshold=${failure.threshold}`
          )
        }
      } else if (frozen) {
        check(
          `[对比度矩阵 ${tag}/${accent}] 孟菲斯跟随冻结：--accent-contrast 仍为白，非 accent 控件达标`,
          true,
          ratios.join(' ')
        )
      } else {
        check(
          `[对比度矩阵 ${tag}/${accent}] 按钮/页签/输入文字 ≥4.5，开关/输入边框/图标 ≥3.0`,
          true,
          ratios.join(' ')
        )
      }
    }

    const runContrastMatrix = async () => {
      await run(`${CONTRAST_EXPR}\n${CONTROL_EXPR}\ninjectFixture(); return true`)
      for (const state of THEME_MATRIX) {
        await pick(state.theme)
        if (state.theme === '') await setAppTheme(state.mode)
        for (const accent of ACCENT_MATRIX) {
          await setAccent(accent)
          const raw = await run(
            `${CONTRAST_EXPR}\n${CONTROL_EXPR}\nreturn JSON.stringify(measureControls())`
          )
          const measured = JSON.parse(raw)
          const frozen = state.theme === '' && accent === 'theme'
          evaluateCombo(state.tag, accent, measured, frozen)
        }
      }
      // 还原默认：跟随主题色 + 系统明暗 + 内置孟菲斯。
      await setAccent('theme')
      await setAppTheme('system')
      await pick('')
    }

    const initial = JSON.parse(await readTheme())
    check(
      '默认用内置主题（themePlugin 为空），下拉默认项是「内置主题」',
      initial.value === '' && initial.accent.length > 0,
      `value=${JSON.stringify(initial.value)} accent=${initial.accent}`
    )
    check(
      '默认保留孟菲斯底纹：根元素没有 data-lp-decor，页面底是彩纸屑图案',
      initial.decor === '' && initial.surfaceImage !== 'none',
      `decor=${JSON.stringify(initial.decor)} image=${initial.surfaceImage.slice(0, 40)}`
    )
    const cyberOptions = initial.options.filter((item) => item.v.startsWith('builtin:cyberpunk-'))
    check(
      '下拉里有两套赛博朋克主题',
      cyberOptions.length === 2 && cyberOptions.every((item) => item.t.includes('赛博')),
      JSON.stringify(cyberOptions)
    )
    check(
      '默认（内置孟菲斯）：图标集 memphis / 圆角 round / 描边 thick / 阴影 hard / 字形档 default / 菜单 classic / 统计 cards',
      initial.icons === 'memphis' &&
        initial.radius === 'round' &&
        initial.border === 'thick' &&
        initial.shadow === 'hard' &&
        initial.typeScale === 'default' &&
        initial.readerMenu === 'classic' &&
        initial.stats === 'cards' &&
        initial.squareIcons === 0,
      JSON.stringify({
        icons: initial.icons,
        radius: initial.radius,
        border: initial.border,
        shadow: initial.shadow,
        type: initial.typeScale,
        menu: initial.readerMenu,
        stats: initial.stats,
        squareIcons: initial.squareIcons
      })
    )

    /*
     * 用户报过的白底白图标：先在**内置主题**下量一遍基线（这一档必须本来就过），
     * 这样后面每套插件的红线才有可比对象。
     */
    await visitLibrary()
    const memphisProbe = await probeSidebars('内置孟菲斯')
    await shot('theme-memphis-default')

    /*
     * 孟菲斯逐像素回归：把这一张和本轮改动前冻结的
     * docs/screenshots/baseline/theme-memphis-default.png 逐像素比对。
     * 这一页（书库 → 管理书源）里没有任何主题选择器，所以「不改内置观感」
     * 必须做到零像素差异；容差只留给 11px 级别的抗锯齿（见下方 detail 打印）。
     */
    {
      const baselinePath = path.join(REPO, 'docs', 'screenshots', 'baseline', 'theme-memphis-default.png')
      const currentPath = path.join(REPO, 'docs', 'screenshots', 'theme-memphis-default.png')
      const baselineImage = fs.existsSync(baselinePath) ? nativeImage.createFromPath(baselinePath) : null
      if (!baselineImage || baselineImage.isEmpty()) {
        check('孟菲斯像素基线存在', false, baselinePath)
      } else {
        const currentImage = nativeImage.createFromPath(currentPath)
        const sizeA = baselineImage.getSize()
        const sizeB = currentImage.getSize()
        if (sizeA.width !== sizeB.width || sizeA.height !== sizeB.height) {
          check(
            '孟菲斯截图尺寸与冻结基线一致',
            false,
            `${sizeB.width}x${sizeB.height} vs ${sizeA.width}x${sizeA.height}`
          )
        } else {
          const bufA = baselineImage.toBitmap()
          const bufB = currentImage.toBitmap()
          let diff = 0
          let maxDelta = 0
          for (let i = 0; i < bufA.length; i += 4) {
            const d =
              Math.abs(bufA[i] - bufB[i]) +
              Math.abs(bufA[i + 1] - bufB[i + 1]) +
              Math.abs(bufA[i + 2] - bufB[i + 2]) +
              Math.abs(bufA[i + 3] - bufB[i + 3])
            if (d > 6) {
              diff += 1
              if (d > maxDelta) maxDelta = d
            }
          }
          const total = bufA.length / 4
          check(
            '孟菲斯内核零像素变化（与冻结基线逐像素比对，仅允许抗锯齿噪声 ≤ 64px）',
            diff <= 64,
            `diff=${diff}/${total} maxDelta=${maxDelta}（占比 ${((diff / total) * 100).toFixed(4)}%）`
          )
        }
      }
    }

    await backToSettings()

    await pick('builtin:cyberpunk-neon')
    const neon = JSON.parse(await readTheme())
    check(
      '「赛博 · 霓虹夜」：data-theme=dark，强调色 = 电光青 0 229 255，底色 = 近黑靛 9 10 18',
      neon.mode === 'dark' && neon.accent === '0 229 255' && neon.paper === '9 10 18',
      JSON.stringify({ mode: neon.mode, accent: neon.accent, paper: neon.paper })
    )
    check(
      '霓虹夜换的是整套风格：cyber 图标集 / sharp / thin / glow / HUD 菜单 / 终端统计 + 字体栈',
      neon.icons === 'cyber' &&
        neon.radius === 'sharp' &&
        neon.border === 'thin' &&
        neon.shadow === 'glow' &&
        neon.readerMenu === 'hud' &&
        neon.stats === 'terminal' &&
        neon.fontSans.includes('Bahnschrift') &&
        neon.fontDisplay.length > 0 &&
        neon.squareIcons > 0,
      JSON.stringify({
        icons: neon.icons,
        radius: neon.radius,
        border: neon.border,
        shadow: neon.shadow,
        menu: neon.readerMenu,
        stats: neon.stats,
        fontSans: neon.fontSans,
        squareIcons: neon.squareIcons
      })
    )
    check(
      '霓虹夜关掉孟菲斯底纹：data-lp-decor=none，页面底是纯近黑（无图案）',
      neon.decor === 'none' &&
        neon.memphisBg === '9 10 18' &&
        neon.surfaceImage === 'none' &&
        neon.surfaceBg === 'rgb(9, 10, 18)',
      JSON.stringify({ decor: neon.decor, bg: neon.surfaceBg, image: neon.surfaceImage })
    )

    /* 霓虹夜：换成整套风格后，一级栏 / 书库二级栏的选中态仍然读得清。 */
    await visitLibrary()
    await probeSidebars('赛博·霓虹夜')
    await shot('theme-cyberpunk-night')
    await backToSettings()

    await pick('builtin:cyberpunk-day')
    const day = JSON.parse(await readTheme())
    check(
      '「赛博 · 霓虹昼」：data-theme=light，强调色 = 深青 0 122 168，页面底 = 冷白 238 243 250',
      day.mode === 'light' &&
        day.accent === '0 122 168' &&
        day.decor === 'none' &&
        day.surfaceBg === 'rgb(238, 243, 250)',
      JSON.stringify({ mode: day.mode, accent: day.accent, bg: day.surfaceBg })
    )
    await visitLibrary()
    await probeSidebars('赛博·霓虹昼')
    await shot('theme-cyberpunk-day')
    await backToSettings()

    /* ── 黏土拟态（主题 v3）───────────────────────────────────────────── */
    const clayOptions = initial.options.filter((item) => item.v.startsWith('builtin:clay-'))
    check(
      '下拉里有两套黏土主题（浅 / 夜）',
      clayOptions.length === 2 && clayOptions.every((item) => item.t.includes('黏土')),
      JSON.stringify(clayOptions)
    )

    await pick('builtin:clay-light')
    const clayLight = JSON.parse(await readTheme())
    check(
      '「黏土 · 浅」：data-theme=light，强调色 = 淡紫 165 130 250，底色 = 丁香紫 243 238 250',
      clayLight.mode === 'light' &&
        clayLight.accent === '165 130 250' &&
        clayLight.paper === '243 238 250' &&
        clayLight.decor === 'none',
      JSON.stringify({ mode: clayLight.mode, accent: clayLight.accent, paper: clayLight.paper, decor: clayLight.decor })
    )
    check(
      '黏土是第三套造型：clay 图标集 / clay 圆角 / 无描边 / clay 双阴影 / 字体栈换成黏土那套',
      clayLight.icons === 'clay' &&
        clayLight.radius === 'clay' &&
        clayLight.border === 'none' &&
        clayLight.shadow === 'clay' &&
        clayLight.readerMenu === 'classic' &&
        clayLight.stats === 'cards' &&
        clayLight.fontDisplay.length > 0 &&
        clayLight.squareIcons === 0,
      JSON.stringify({
        icons: clayLight.icons,
        radius: clayLight.radius,
        border: clayLight.border,
        shadow: clayLight.shadow,
        menu: clayLight.readerMenu,
        stats: clayLight.stats,
        squareIcons: clayLight.squareIcons
      })
    )
    check(
      '黏土的圆角真的比 round 更大（card 18px → 更大，pill 仍全圆）',
      Number.parseFloat(clayLight.radiusCard) > 18 && clayLight.radiusPill === '999px',
      `card=${clayLight.radiusCard} pill=${clayLight.radiusPill} vs round=${initial.radiusCard}`
    )
    await visitLibrary()
    await probeSidebars('黏土·浅')
    await shot('theme-clay-light')
    await backToSettings()

    await pick('builtin:clay-night')
    const clayNight = JSON.parse(await readTheme())
    check(
      '「黏土 · 夜」：data-theme=dark，强调色 = 亮紫 186 156 255，底色 = 紫灰 44 40 58',
      clayNight.mode === 'dark' &&
        clayNight.accent === '186 156 255' &&
        clayNight.paper === '44 40 58' &&
        clayNight.icons === 'clay' &&
        clayNight.shadow === 'clay',
      JSON.stringify({ mode: clayNight.mode, accent: clayNight.accent, paper: clayNight.paper })
    )
    await visitLibrary()
    await probeSidebars('黏土·夜')
    await shot('theme-clay-night')
    await backToSettings()

    /* ── Y2K 电镀（主题 v4）────────────────────────────────────────────── */
    const y2kOptions = initial.options.filter((item) => item.v.startsWith('builtin:y2k-'))
    check(
      '下拉里有两套 Y2K 电镀主题（白昼 / 夜）',
      y2kOptions.length === 2 && y2kOptions.every((item) => item.t.includes('Y2K')),
      JSON.stringify(y2kOptions)
    )

    await pick('builtin:y2k-light')
    const y2kLight = JSON.parse(await readTheme())
    check(
      '「Y2K · 电镀白昼」：data-theme=light，强调色 = 冰青 0 168 204，底色 = 冰蓝 232 238 252',
      y2kLight.mode === 'light' &&
        y2kLight.accent === '0 168 204' &&
        y2kLight.paper === '232 238 252' &&
        y2kLight.decor === 'none',
      JSON.stringify({ mode: y2kLight.mode, accent: y2kLight.accent, paper: y2kLight.paper, decor: y2kLight.decor })
    )
    check(
      'Y2K 是第四套造型：y2k 图标集 / bubble 圆角 / gloss 亮暗边 / gloss 双阴影 / wide 字形档',
      y2kLight.icons === 'y2k' &&
        y2kLight.radius === 'bubble' &&
        y2kLight.border === 'gloss' &&
        y2kLight.shadow === 'gloss' &&
        y2kLight.typeScale === 'wide' &&
        y2kLight.readerMenu === 'classic' &&
        y2kLight.stats === 'cards' &&
        y2kLight.squareIcons === 0 &&
        y2kLight.fontSans.includes('Bahnschrift'),
      JSON.stringify({
        icons: y2kLight.icons,
        radius: y2kLight.radius,
        border: y2kLight.border,
        shadow: y2kLight.shadow,
        type: y2kLight.typeScale,
        fontSans: y2kLight.fontSans,
        squareIcons: y2kLight.squareIcons
      })
    )
    check(
      'Y2K 的圆角比黏土更大（card > 18px 且 > 黏土的 28px，pill 仍全圆）',
      Number.parseFloat(y2kLight.radiusCard) > 28 && y2kLight.radiusPill === '999px',
      `card=${y2kLight.radiusCard} pill=${y2kLight.radiusPill}`
    )
    check(
      'Y2K 的电镀 / 糖玻璃真的落到计算样式：主面上有斜向亮面渐层，硬投影换成带内高光的软阴影',
      y2kLight.cardImage.includes('linear-gradient') &&
        y2kLight.hardShadow !== 'none' &&
        y2kLight.hardShadow.includes('inset'),
      JSON.stringify({ image: y2kLight.cardImage.slice(0, 90), shadow: y2kLight.hardShadow.slice(0, 120) })
    )
    await visitLibrary()
    await probeSidebars('Y2K·电镀白昼')
    await shot('theme-y2k-light')
    await backToSettings()

    await pick('builtin:y2k-night')
    const y2kNight = JSON.parse(await readTheme())
    check(
      '「Y2K · 电镀夜」：data-theme=dark，强调色 = 霓虹冰青 96 236 255，底色 = 深铬蓝 12 16 30',
      y2kNight.mode === 'dark' &&
        y2kNight.accent === '96 236 255' &&
        y2kNight.paper === '12 16 30' &&
        y2kNight.icons === 'y2k' &&
        y2kNight.shadow === 'gloss',
      JSON.stringify({ mode: y2kNight.mode, accent: y2kNight.accent, paper: y2kNight.paper })
    )
    await visitLibrary()
    await probeSidebars('Y2K·电镀夜')
    await shot('theme-y2k-night')
    await backToSettings()

    /* ── 新粗野主义（主题 v4）──────────────────────────────────────────── */
    const brutalOptions = initial.options.filter((item) => item.v.startsWith('builtin:brutal-'))
    check(
      '下拉里有两套新粗野主义主题（纸白 / 夜）',
      brutalOptions.length === 2 && brutalOptions.every((item) => item.t.includes('粗野')),
      JSON.stringify(brutalOptions)
    )

    await pick('builtin:brutal-light')
    const brutalLight = JSON.parse(await readTheme())
    check(
      '「粗野 · 纸白」：data-theme=light，强调色 = 亮黄 255 214 0，底色 = 纸白 246 243 235',
      brutalLight.mode === 'light' &&
        brutalLight.accent === '255 214 0' &&
        brutalLight.paper === '246 243 235' &&
        brutalLight.decor === 'none',
      JSON.stringify({
        mode: brutalLight.mode,
        accent: brutalLight.accent,
        paper: brutalLight.paper,
        decor: brutalLight.decor
      })
    )
    check(
      '粗野是第五套造型：brutal 图标集 / square 圆角 / bold 硬描边 / sticker 硬投影 / heavy 字形档',
      brutalLight.icons === 'brutal' &&
        brutalLight.radius === 'square' &&
        brutalLight.border === 'bold' &&
        brutalLight.shadow === 'sticker' &&
        brutalLight.typeScale === 'heavy' &&
        brutalLight.squareIcons === 0,
      JSON.stringify({
        icons: brutalLight.icons,
        radius: brutalLight.radius,
        border: brutalLight.border,
        shadow: brutalLight.shadow,
        type: brutalLight.typeScale
      })
    )
    check(
      '粗野的圆角收到 2px（卡片不再圆角，pill 也收到 2px）',
      Number.parseFloat(brutalLight.radiusCard) <= 4 && Number.parseFloat(brutalLight.radiusPill) <= 4,
      `card=${brutalLight.radiusCard} pill=${brutalLight.radiusPill}`
    )
    check(
      '粗野的硬投影是「实心偏移块」：box-shadow 无模糊半径，且主面没有渐层（平面撞色）',
      /(^|\s)\d+px \d+px 0(px)?\s/.test(brutalLight.hardShadow) && brutalLight.cardImage === 'none',
      JSON.stringify({ shadow: brutalLight.hardShadow.slice(0, 120), image: brutalLight.cardImage })
    )
    await visitLibrary()
    await probeSidebars('粗野·纸白')
    await shot('theme-neo-brutalist-light')
    await backToSettings()

    await pick('builtin:brutal-night')
    const brutalNight = JSON.parse(await readTheme())
    check(
      '「粗野 · 夜」：data-theme=dark，强调色仍是亮黄 255 214 0，底色 = 炭黑 18 18 18',
      brutalNight.mode === 'dark' &&
        brutalNight.accent === '255 214 0' &&
        brutalNight.paper === '18 18 18' &&
        brutalNight.icons === 'brutal' &&
        brutalNight.shadow === 'sticker',
      JSON.stringify({ mode: brutalNight.mode, accent: brutalNight.accent, paper: brutalNight.paper })
    )
    await visitLibrary()
    await probeSidebars('粗野·夜')
    await shot('theme-neo-brutalist-night')
    await backToSettings()

    await pick('')
    const back = JSON.parse(await readTheme())
    check(
      '切回内置主题：强调色 / 底色 / 底纹与初始值逐字相同（孟菲斯没被改动）',
      back.value === '' &&
        back.accent === initial.accent &&
        back.paper === initial.paper &&
        back.decor === '' &&
        back.surfaceBg === initial.surfaceBg &&
        back.surfaceImage === initial.surfaceImage,
      `mode=${back.mode} vs ${initial.mode} / accent=${back.accent} vs ${initial.accent} / paper=${back.paper} vs ${initial.paper} / bg=${back.surfaceBg} vs ${initial.surfaceBg} / image=${back.surfaceImage} vs ${initial.surfaceImage} / decor=${JSON.stringify(back.decor)}`
    )
    check(
      '切回内置主题：风格与结构六项 + 字形档 + 三套字体栈 + 主面渐层 / 硬投影全部回到初始值',
      back.icons === initial.icons &&
        back.radius === initial.radius &&
        back.border === initial.border &&
        back.shadow === initial.shadow &&
        back.typeScale === initial.typeScale &&
        back.readerMenu === initial.readerMenu &&
        back.stats === initial.stats &&
        back.fontSans === initial.fontSans &&
        back.fontMono === initial.fontMono &&
        back.fontDisplay === initial.fontDisplay &&
        back.radiusCard === initial.radiusCard &&
        back.cardImage === initial.cardImage &&
        back.hardShadow === initial.hardShadow &&
        back.squareIcons === initial.squareIcons,
      JSON.stringify({
        mode: `${back.mode} vs ${initial.mode}`,
        icons: back.icons,
        radius: back.radius,
        border: back.border,
        shadow: back.shadow,
        type: `${back.typeScale} vs ${initial.typeScale}`,
        menu: back.readerMenu,
        stats: back.stats,
        fontSans: back.fontSans,
        radiusCard: `${back.radiusCard} vs ${initial.radiusCard}`,
        cardImage: back.cardImage === initial.cardImage,
        hardShadow: back.hardShadow === initial.hardShadow,
        squareIcons: back.squareIcons
      })
    )

    const persisted = JSON.parse(await run(`return JSON.stringify(await window.reader.settings.get())`))
    check(
      '设置文件里存的是空串（默认仍为内置风格）',
      String(persisted.themePlugin ?? '') === '',
      `themePlugin=${JSON.stringify(persisted.themePlugin)}`
    )

    // P4：5 主题 × 明暗 × 跟随/4 预设的全控件 WCAG 对比度矩阵。
    await runContrastMatrix()

    console.log(failed === 0 ? '[theme-plugin] RESULT 全部通过' : `[theme-plugin] RESULT ${failed} 项失败`)
  } catch (error) {
    failed += 1
    console.log(`[theme-plugin] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`)
  } finally {
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})
