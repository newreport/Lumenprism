/**
 * 路线 B 原型的可运行证据：compact 档下把书库 / 阅读器换成页面级独立组件树，截两张图。
 *
 * 开关：localStorage['lp-proto'] = 'b'（`protoGate.ts`），且视口 < 640。
 * 落 `docs/screenshots/responsive2/proto/library-390.png`、`proto/reader-390.png`、`proto/library-375.png`。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-proto-shots.cjs
 *      跑完会自动清掉 localStorage 开关，避免污染后续脚本。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-proto-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-proto-userdata')
const OUT = path.join(REPO, 'docs', 'screenshots', 'responsive2', 'proto')

const VIEWPORTS = [
  { width: 390, height: 844, label: '390' },
  { width: 375, height: 667, label: '375' }
]

function prepareData() {
  const dbPath = path.join(DATA, 'lumenprism.db')
  if (fs.existsSync(dbPath)) return
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  for (const entry of fs.readdirSync(SOURCE_DATA, { withFileTypes: true })) {
    if (entry.name.endsWith('-wal') || entry.name.endsWith('-shm')) continue
    const from = path.join(SOURCE_DATA, entry.name)
    const to = path.join(DATA, entry.name)
    if (entry.isDirectory()) fs.cpSync(from, to, { recursive: true })
    else fs.copyFileSync(from, to)
  }
}

prepareData()
fs.rmSync(USERDATA, { recursive: true, force: true })
fs.mkdirSync(USERDATA, { recursive: true })
fs.mkdirSync(OUT, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let shots = 0
let failed = 0

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    let value = null
    try {
      value = await fn()
    } catch {
      value = null
    }
    if (value) return value
    await sleep(150)
  }
  throw new Error(`等待超时：${label}`)
}

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    win.setMinimumSize(1, 1)

    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)
    const capture = async (name) => {
      const image = await wc.capturePage()
      fs.writeFileSync(path.join(OUT, `${name}.png`), image.toPNG())
      shots += 1
      const size = image.getSize()
      console.log(`[proto] ${name} :: ${size.width}×${size.height}`)
    }
    const settle = async (ms = 500) => {
      await run(`
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
        return true
      `).catch(() => null)
      await sleep(ms)
    }

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    // 首帧窗口是默认尺寸（expanded 只有左侧 rail），两种外壳都要认。
    await waitFor(
      () => run(`return !!document.querySelector('[data-rail="library"], [data-lp-tab="library"]')`),
      20000,
      '外壳'
    )
    await sleep(1000)

    // 打开原型开关并重载，让 protoGate 在首次挂载时就命中。
    await run(`
      window.localStorage.setItem('lp-proto', 'b')
      return window.localStorage.getItem('lp-proto')
    `)
    await wc.reload()
    await waitFor(() => run('return typeof window.reader === "object"'), 20000, '重载后 preload')
    await sleep(1500)

    for (const viewport of VIEWPORTS) {
      win.setContentSize(viewport.width, viewport.height)
      await sleep(1100)
      // 回到书库（原型页没有标签栏，先经 reader.close / 路由回 library）。
      await run(`
        if (window.reader && window.reader.readerClose) { await window.reader.readerClose().catch(() => null) }
        const tab = document.querySelector('[data-lp-tab="library"]')
        if (tab) tab.click()
        return true
      `).catch(() => null)
      await sleep(900)
      const state = JSON.parse(
        await run(`return JSON.stringify({
          w: innerWidth,
          tier: document.documentElement.dataset.lpTier,
          proto: !!document.querySelector('[data-testid="proto-compact-library"]')
        })`)
      )
      console.log(`[proto] ${viewport.label} 实际 ${state.w}px tier=${state.tier} 原型书库=${state.proto}`)
      if (!state.proto) {
        failed += 1
        console.log(`[proto] FAIL ${viewport.label} 原型书库没挂上`)
        continue
      }
      await settle(600)
      await capture(`library-${viewport.label}`)

      if (viewport.label !== '390') continue

      // 点第一本书进原型阅读器（BookCard onOpen → store.openBook → proto 阅读器）。
      const opened = await run(`
        const card = document.querySelector('[data-testid="proto-compact-library"] [data-book-card]')
        if (!card) return ''
        card.click()
        return card.getAttribute('data-book-card') ?? ''
      `)
      if (opened === '') {
        failed += 1
        console.log('[proto] FAIL 没有可点的书卡')
        continue
      }
      const ready = await waitFor(
        () => run(`return !!document.querySelector('[data-testid="proto-compact-reader"]')`),
        30000,
        '原型阅读器'
      ).catch(() => false)
      if (!ready) {
        failed += 1
        console.log('[proto] FAIL 原型阅读器没打开')
        continue
      }
      await settle(1600)
      await capture('reader-390')
      await run(`
        const back = document.querySelector('[data-testid="proto-compact-reader"] button')
        if (back) back.click()
        return true
      `).catch(() => null)
      await sleep(800)
    }

    // 清掉开关，别把后续脚本带到原型分支里。
    await run(`window.localStorage.removeItem('lp-proto'); return true`).catch(() => null)
    console.log(`[proto] 完成：${shots} 张，失败 ${failed}`)
  } catch (error) {
    failed += 1
    console.error('[proto] 脚本异常：', error)
  } finally {
    await sleep(300)
    app.exit(failed > 0 ? 1 : 0)
  }
})
