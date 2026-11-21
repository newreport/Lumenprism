/**
 * 运行时验收程序（非产品代码）。
 * 直接 require 真实主进程产物，复用它的窗口与 IPC，再用 webContents 驱动交互 + 截图。
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS npx electron tools/qa-harness.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const OUT = path.resolve(__dirname, '..', '.tmp')
fs.mkdirSync(OUT, { recursive: true })

// 让验收程序复用真实应用的 userData（否则 electron <script> 会换一个应用名，读到空库）
app.setPath('userData', path.join(app.getPath('appData'), '@lumenprism', 'desktop'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...args) => console.log('[qa]', ...args)

let win = null

async function findWindow() {
  for (let i = 0; i < 40; i += 1) {
    const list = BrowserWindow.getAllWindows()
    if (list.length > 0) return list[0]
    await sleep(250)
  }
  throw new Error('窗口未创建')
}

async function shot(wc, name) {
  const image = await wc.capturePage()
  const png = image.toPNG()
  const file = path.join(OUT, `${name}.png`)
  fs.writeFileSync(file, png)
  const size = image.getSize()
  log(`shot ${name} ${size.width}x${size.height} ${(png.length / 1024).toFixed(0)}KB`)
  return png.length
}

async function run() {
  await app.whenReady()
  win = await findWindow()
  const wc = win.webContents
  if (wc.isLoading()) await new Promise((r) => wc.once('did-finish-load', r))
  await sleep(1200)

  log('url =', wc.getURL())
  log('api =', await wc.executeJavaScript('typeof window.reader'))
  log('sources =', await wc.executeJavaScript('window.reader.sources.list().then(s => s.length)'))
  await shot(wc, '01-start')

  // 通过界面按钮触发重新扫描（真实用户路径）
  const clicked = await wc.executeJavaScript(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('重新扫描'))
      if (!btn) return 'no-button'
      btn.click()
      return 'clicked'
    })()
  `)
  log('rescan =', clicked)
  await sleep(3500)
  log('shelf text =', (await wc.executeJavaScript('document.body.innerText')).slice(0, 120).replace(/\n/g, ' | '))
  await shot(wc, '02-shelf')

  log('covers =', await wc.executeJavaScript(`
    [...document.querySelectorAll('img')].map((i) => i.naturalWidth + 'x' + i.naturalHeight).join(',')
  `))

  // 打开第 01 话（zip 漫画）
  const opened = await wc.executeJavaScript(`
    (() => {
      const card = [...document.querySelectorAll('div')].find(
        (d) => typeof d.className === 'string' && d.className.includes('cursor-pointer') && d.textContent.includes('第01话')
      )
      if (!card) return 'no-card'
      card.click()
      return 'opened'
    })()
  `)
  log('open comic =', opened)
  await sleep(3000)
  await shot(wc, '03-reader')
  log('reader text =', (await wc.executeJavaScript('document.body.innerText')).slice(0, 160).replace(/\n/g, ' | '))
  log('reader imgs =', await wc.executeJavaScript(`
    [...document.querySelectorAll('img')].map((i) => i.naturalWidth + 'x' + i.naturalHeight).join(',')
  `))

  // 滚动两屏
  await wc.executeJavaScript(`
    (() => {
      const sc = [...document.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 200)
      if (!sc) return 'no-scroll'
      sc.scrollTop = Math.round(sc.clientHeight * 1.4)
      return sc.scrollTop
    })()
  `)
  await sleep(2000)
  await shot(wc, '04-reader-scrolled')
  log('scroll pos =', await wc.executeJavaScript(`
    (() => {
      const sc = [...document.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 200)
      return sc ? sc.scrollTop + '/' + sc.scrollHeight : 'none'
    })()
  `))

  // 返回书架
  await wc.executeJavaScript(`
    (() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1 })()
  `)
  await sleep(1500)
  await shot(wc, '05-back-to-shelf')

  log('done')
}

require('../apps/desktop/out/main/index.js')

app.whenReady().then(() =>
  run()
    .then(() => {
      setTimeout(() => app.exit(0), 500)
    })
    .catch((err) => {
      console.error('[qa] FAILED', err)
      setTimeout(() => app.exit(1), 500)
    })
)
