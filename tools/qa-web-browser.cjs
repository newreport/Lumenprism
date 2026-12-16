/**
 * Web 宿主验证 · 第二段：用**真浏览器**（Edge，headless=new）打开局域网 Web 版，
 * 量「顶部空行」并把 8 屏截下来。
 *
 * 为什么非得是真浏览器：Electron 窗口里跑的是同一份 Chromium，但 Web 宿主的差异
 * 恰恰在「窗口外壳」这一层 —— 没有 `BrowserWindow`、没有自绘标题栏、没有 `-webkit-app-region`、
 * 多一层 `env(safe-area-inset-*)`、浏览器自己还有地址栏留白。只在 Electron 里量，
 * 上一轮就是因此把「顶部一条空行」放过去了。
 *
 * 前置：先跑 `node tools/qa-run-electron.cjs tools/qa-web-host.cjs`（会写 `.tmp/web-host-url.json`）。
 * 跑法：node tools/qa-web-browser.cjs
 *      产物：`.tmp/web-host-report.json` + `docs/screenshots/mobile-v14/web-390x844-*.png`
 */

const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const WebSocket = require('ws')

const REPO = path.resolve(__dirname, '..')
const URL_FILE = path.join(REPO, '.tmp', 'web-host-url.json')
const REPORT = path.join(REPO, '.tmp', 'web-host-report.json')
const SHOTS = path.join(REPO, process.env.LP_WEB_SHOTS ?? path.join('docs', 'screenshots', 'mobile-v15'))
const EDGE = process.env.LP_EDGE_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = Number(process.env.LP_EDGE_DEBUG_PORT ?? '9333')
const PROFILE = path.join(REPO, '.tmp', 'edge-web-profile')
const WIDTH = Number(process.env.LP_WEB_WIDTH ?? '390')
const HEIGHT = Number(process.env.LP_WEB_HEIGHT ?? '844')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
const results = []
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  results.push({ name, ok, detail })
  console.log(`[web-browser] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

const getJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = ''
        res.on('data', (chunk) => {
          body += chunk
        })
        res.on('end', () => {
          try {
            resolve(JSON.parse(body))
          } catch (error) {
            reject(error)
          }
        })
      })
      .on('error', reject)
  })

/** 极简 CDP 客户端：一条 WS 连接 + sessionId 路由 + 自增 id。 */
class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    })
  }

  send(method, params = {}, sessionId, timeoutMs = 30000) {
    const id = this.nextId++
    const payload = { id, method, params }
    if (sessionId !== undefined) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify(payload))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP 超时：${method}`))
        }
      }, timeoutMs)
    })
  }
}

async function main() {
  if (!fs.existsSync(URL_FILE)) throw new Error(`缺 ${URL_FILE}：先跑 Web 宿主 harness`)
  const info = JSON.parse(fs.readFileSync(URL_FILE, 'utf8'))
  if (info.error) throw new Error(`Web 宿主未起来：${info.error}`)

  fs.rmSync(PROFILE, { recursive: true, force: true })
  fs.mkdirSync(PROFILE, { recursive: true })
  fs.mkdirSync(SHOTS, { recursive: true })

  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-software-rasterizer',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      `--window-size=${WIDTH},${HEIGHT}`,
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,MediaRouter',
      'about:blank'
    ],
    { stdio: 'ignore' }
  )

  let version = null
  for (let i = 0; i < 60; i += 1) {
    try {
      version = await getJson(`http://127.0.0.1:${PORT}/json/version`)
      if (version.webSocketDebuggerUrl) break
    } catch {
      /* 还没起来 */
    }
    await sleep(300)
  }
  if (!version?.webSocketDebuggerUrl) throw new Error('Edge 调试端口未就绪')
  console.log(`[web-browser] 浏览器：${version.Browser}`)

  const ws = new WebSocket(version.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  const cdp = new Cdp(ws)

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => cdp.send(method, params, sessionId)

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 2,
    mobile: true
  })
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })

  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true
    })
    if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails).slice(0, 300))
    return res.result?.value
  }

  await send('Page.navigate', { url: info.directUrl })
  // 登录页会用 token 换 Cookie 再跳应用；给足时间，然后等外壳
  let ready = false
  for (let i = 0; i < 90; i += 1) {
    await sleep(500)
    try {
      ready = await evaluate(
        `return !!(document.querySelector('[data-lp-dock], [data-lp-mobile-main], [data-rail="library"]'))`
      )
    } catch {
      ready = false
    }
    if (ready) break
  }
  check('真浏览器登录直达并进入应用外壳', ready === true, info.base)

  /* ── 顶部空行：一次量清所有可疑来源 ───────────────────────────────── */
  const metrics = JSON.parse(
    await evaluate(`
      const rect = (node) => {
        if (!node) return null
        const r = node.getBoundingClientRect()
        return { tag: node.tagName.toLowerCase(), cls: String(node.className ?? '').slice(0, 70), top: Math.round(r.top * 10) / 10, height: Math.round(r.height * 10) / 10 }
      }
      const bodyStyle = getComputedStyle(document.body)
      const rootStyle = getComputedStyle(document.documentElement)
      const root = document.getElementById('root')
      const shell = document.querySelector('.lp-m-shell, [data-lp-main], [data-lp-mobile-main]')
      const firstPainted = [...document.body.querySelectorAll('*')].find((n) => {
        const r = n.getBoundingClientRect()
        const st = getComputedStyle(n)
        return r.height > 0 && r.width > 0 && st.visibility !== 'hidden' && st.display !== 'none'
      })
      return JSON.stringify({
        viewport: { w: innerWidth, h: innerHeight },
        dpr: devicePixelRatio,
        bodyChildren: [...document.body.children].slice(0, 3).map(rect),
        body: {
          margin: bodyStyle.margin,
          padding: bodyStyle.padding,
          minHeight: bodyStyle.minHeight,
          height: Math.round(document.body.getBoundingClientRect().height)
        },
        html: { padding: rootStyle.padding, height: Math.round(document.documentElement.getBoundingClientRect().height) },
        safeTop: getComputedStyle(document.documentElement).getPropertyValue('--lp-safe-top').trim(),
        root: rect(root),
        shell: rect(shell),
        firstPainted: rect(firstPainted),
        header: rect(document.querySelector('[data-lp-m-header], .lp-m-header')),
        dragBar: rect(document.querySelector('.lp-m-dragbar')),
        hasDragRegion: document.querySelectorAll('[style*="app-region"], .lp-drag').length,
        headerActions: !!document.querySelector('[data-lp-header-actions]'),
        backToTop: (() => {
          const node = document.querySelector('[data-testid="mobile-back-to-top"]')
          if (!node) return null
          const r = node.getBoundingClientRect()
          return { w: Math.round(r.width), h: Math.round(r.height) }
        })(),
        moreNodes: document.querySelectorAll(
          '[data-testid="mobile-header-more"], [data-testid^="mobile-more-window"], [data-testid="reader-compact-more"]'
        ).length,
        tree: document.documentElement.dataset.lpTree ?? '',
        // 第十五批：视口链只看实测值 —— --lp-vh 必须存在且等于 visualViewport.height，
        // 浏览器标签页里 --lp-safe-top 必须是 0（不能凭空吃 env() 猜出来的安全区）。
        lpVh: getComputedStyle(document.documentElement).getPropertyValue('--lp-vh').trim(),
        visualViewport: window.visualViewport
          ? { h: Math.round(window.visualViewport.height * 10) / 10, offsetTop: Math.round(window.visualViewport.offsetTop) }
          : null,
        shellHeight: Math.round((document.querySelector('.lp-m-shell')?.getBoundingClientRect().height ?? 0) * 10) / 10,
        anyVhDecl: [...document.styleSheets].some((s) => {
          try {
            return [...s.cssRules].some((r) => /:\s*[^;{}]*\b\d+(?:\.\d+)?(?:v|d|s|l)vh\b/.test(r.cssText))
          } catch {
            return false
          }
        }),
        dockKeys: [...document.querySelectorAll('[data-lp-dock-item]')].map((n) => n.getAttribute('data-dock-key'))
      })
    `)
  )
  console.log(`[web-browser] 顶部量测：${JSON.stringify(metrics, null, 2)}`)

  const firstTop = metrics.firstPainted?.top ?? 999
  const bodyTop = metrics.bodyChildren[0]?.top ?? 999
  check(
    '顶部第一个真实绘制元素 top = 0（无多余空行）',
    Math.abs(firstTop) <= 1,
    `firstPainted.top=${firstTop}（${metrics.firstPainted?.tag ?? '?'}）· bodyChild0.top=${bodyTop}`
  )
  check(
    'body 没有 margin/padding 叠加',
    metrics.body.margin === '0px' && metrics.body.padding === '0px',
    `margin=${metrics.body.margin} padding=${metrics.body.padding}`
  )
  check("html 没有额外的 padding 空行", metrics.html.padding === '0px', `padding=${metrics.html.padding}`)
  check(
    '根元素没有 min-height:100vh 叠 padding-top 的写法',
    !/100vh/.test(metrics.body.minHeight) || metrics.body.padding === '0px',
    `min-height=${metrics.body.minHeight}`
  )
  check('Web 宿主不渲染 dragbar', metrics.dragBar === null, JSON.stringify(metrics.dragBar))
  check('Web 宿主不渲染 lp-drag / app-region 节点', metrics.hasDragRegion === 0, `count=${metrics.hasDragRegion}`)
  check('页头右槽存在且回到顶部 44×44', metrics.headerActions === true && metrics.backToTop?.w === 44 && metrics.backToTop?.h === 44, JSON.stringify(metrics.backToTop))
  check('没有「更多」体系节点', metrics.moreNodes === 0, `count=${metrics.moreNodes}`)
  check('Web 宿主是手机树（390×844）', metrics.tree === 'mobile', `tree=${metrics.tree}`)

  /* ── 第十五批：视口链在真浏览器里成立（不靠浏览器脾气）─────────────── */
  const vhPx = /^(-?[\d.]+)px$/.exec(metrics.lpVh)?.[1]
  const vvH = metrics.visualViewport?.h ?? null
  check(
    '--lp-vh 是实测像素且等于 visualViewport.height',
    vhPx !== undefined && vvH !== null && Math.abs(Number(vhPx) - vvH) <= 1,
    `--lp-vh=${metrics.lpVh || '(空)'} · visualViewport.height=${vvH}`
  )
  check(
    '浏览器标签页里 --lp-safe-top = 0（不凭空吃 env() 猜的安全区）',
    metrics.safeTop === '0px',
    `--lp-safe-top=${metrics.safeTop || '(空)'}`
  )
  check(
    '手机外壳高度 = 视口高度（没有 vh 空档）',
    Math.abs(metrics.shellHeight - (vvH ?? 0)) <= 1,
    `shell=${metrics.shellHeight} · vv=${vvH}`
  )
  check('样式表里没有残留的 vh/dvh 长度声明', metrics.anyVhDecl === false, `anyVhDecl=${metrics.anyVhDecl}`)

  /* `?diag=1` 浮层：这是给真机排查用的唯一可读来源，必须真在浏览器里挂得上 */
  const diagBase = info.directUrl.includes('#') ? info.directUrl.split('#')[0] : info.directUrl
  await send('Page.navigate', { url: `${diagBase}${diagBase.includes('?') ? '&' : '?'}diag=1` })
  let diagText = ''
  for (let i = 0; i < 60; i += 1) {
    await sleep(500)
    diagText = await evaluate(
      `const n = document.querySelector('[data-testid="viewport-diag"]'); return n ? n.innerText.replace(/\\s+/g, ' ').slice(0, 400) : ''`
    ).catch(() => '')
    if (diagText) break
  }
  check('?diag=1 能挂出视口诊断浮层', diagText.length > 0, diagText.slice(0, 160) || '(未出现)')
  check(
    '诊断浮层内容含实测视口与 --lp-vh',
    /--lp-vh/i.test(diagText) && /visual/i.test(diagText),
    diagText.slice(0, 160)
  )
  const diagShot = path.join(SHOTS, `web-${WIDTH}x${HEIGHT}-diag.png`)
  const diagPng = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }).catch(() => null)
  if (diagPng?.data) fs.writeFileSync(diagShot, Buffer.from(diagPng.data, 'base64'))
  check('诊断浮层截图落盘', fs.existsSync(diagShot), diagShot)

  /* 诊断浮层验证完必须回到干净 URL：浮层会压在画面上，不能带进 8 屏截图。 */
  await send('Page.navigate', { url: info.directUrl })
  let backReady = false
  for (let i = 0; i < 60; i += 1) {
    await sleep(500)
    backReady = await evaluate(
      `return !!(document.querySelector('[data-lp-mobile-main]')) && !document.querySelector('[data-testid="viewport-diag"]')`
    ).catch(() => false)
    if (backReady) break
  }
  check('回到干净 URL 后诊断浮层已卸载', backReady === true, `ready=${backReady}`)

  /* ── 8 屏截图 ─────────────────────────────────────────────────────── */
  /*
   * 本机 4GB 内存极度紧张，`Page.captureScreenshot` 会偶发超时（默认 30s 不够），
   * 也会出现「切屏后内容还没到就截」的空白图。所以每张图先等内容节点数上来，
   * 再截；截图本身给 90s 并重试一次。空白图不做静默放过 —— 打印节点数。
   */
  const contentNodes = async () =>
    Number(
      await evaluate(
        `const m = document.querySelector('[data-lp-mobile-main]'); return m ? m.querySelectorAll('*').length : 0`
      ).catch(() => 0)
    ) || 0
  const waitContent = async (label) => {
    for (let i = 0; i < 30; i += 1) {
      if ((await contentNodes()) >= 20) return true
      await sleep(400)
    }
    console.log(`[web-browser] 警告 ${label}：内容节点仍 <20`)
    return false
  }
  const shoot = async (name) => {
    const file = path.join(SHOTS, `web-${WIDTH}x${HEIGHT}-${name}.png`)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        /* 第十五批实测：`fromSurface: false` 在 Edge headless + 4GB 机器上会返回一张 2.8KB
           的白图（上一批 3 张空白图的同一症状），而默认 `fromSurface: true` 能出真图
           （diag 那张 34KB 就是证据）。所以这里回到默认值，并且**按文件大小判空白**：
           小于 10KB 一律当失败重试，不再「落盘了就算过」。 */
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, undefined, 90000)
        const buf = Buffer.from(shot.data, 'base64')
        fs.writeFileSync(file, buf)
        if (buf.length < 10000) {
          console.log(`[web-browser] 截图 ${name} 第 ${attempt + 1} 次疑似空白（${buf.length}B），重试`)
          await sleep(1500)
          continue
        }
        console.log(`[web-browser] 截图 ${name}（节点 ${await contentNodes()}，${buf.length}B）`)
        return file
      } catch (error) {
        console.log(`[web-browser] 截图 ${name} 第 ${attempt + 1} 次失败：${String(error)}`)
        await sleep(1200)
      }
    }
    return null
  }
  const dockTo = async (key) => {
    await evaluate(`document.querySelector('[data-lp-dock-item][data-dock-key="${key}"]')?.click(); return true`)
    await sleep(900)
    await waitContent(key)
  }
  const shots = []
  await sleep(800)
  shots.push(await shoot('library'))
  for (const [screen, key] of [
    ['continue', 'continue'],
    ['workbench', 'triple'],
    ['settings', 'settings']
  ]) {
    await dockTo(key)
    shots.push(await shoot(screen))
  }
  // 三合一另外两页
  for (const [screen, idx] of [
    ['notes', 0],
    ['organize', 1],
    ['stats', 2]
  ]) {
    await dockTo('triple')
    await evaluate(`
      const tabs = [...document.querySelectorAll('[data-testid="mobile-triple-tabs"] [role="tab"], [data-testid="mobile-workbench-tabs"] button')]
      tabs[${idx}]?.click()
      return true
    `)
    await sleep(1200)
    await waitContent(screen)
    shots.push(await shoot(screen))
  }
  await dockTo('settings')
  await evaluate(`
    document.querySelector('[data-settings-group="reading"], [data-settings-leaf="read.common"]')?.click()
    return true
  `)
  await sleep(1200)
  await waitContent('settings-reading')
  shots.push(await shoot('settings-reading'))
  check('Web 宿主 8 屏截图全部落盘', shots.filter(Boolean).length === 8, `${shots.filter(Boolean).length}/8`)
  console.log(`[web-browser] 截图 ${shots.filter(Boolean).length} 张 → ${SHOTS}`)

  const report = {
    at: new Date().toISOString(),
    browser: version.Browser,
    viewport: { width: WIDTH, height: HEIGHT },
    base: info.base,
    metrics,
    results,
    shots,
    failed
  }
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(`\n[web-browser] RESULT ${failed === 0 ? 'PASS' : 'FAIL'}（失败 ${failed}/${results.length}）`)
  try {
    ws.close()
  } catch {
    /* 忽略 */
  }
  edge.kill()
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(`[web-browser] 脚本异常：${String(error)}`)
  process.exit(1)
})