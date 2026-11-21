/** DOM 探针（非产品代码）：打开一本漫画后，检查标题是否被重复渲染。 */
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

app.setPath('userData', path.join(app.getPath('appData'), '@lumenprism', 'desktop'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  await sleep(2500)
  const win = BrowserWindow.getAllWindows()[0]
  const wc = win.webContents
  await wc.executeJavaScript(`
    (() => {
      const card = [...document.querySelectorAll('div')].find(
        (d) => typeof d.className === 'string' && d.className.includes('cursor-pointer') && d.textContent.includes('第01话')
      )
      if (card) card.click()
      return !!card
    })()
  `)
  await sleep(2500)
  const report = await wc.executeJavaScript(`
    (() => {
      const title = '测试漫画 第01话'
      const hits = [...document.querySelectorAll('*')].filter(
        (el) => el.children.length === 0 && el.textContent.trim() === title
      )
      return JSON.stringify(
        hits.map((el) => {
          const r = el.getBoundingClientRect()
          return {
            tag: el.tagName,
            cls: String(el.className).slice(0, 60),
            rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
            parent: String(el.parentElement?.className).slice(0, 50)
          }
        }),
        null,
        2
      )
    })()
  `)
  console.log('[probe] title nodes:\n' + report)
  const headerCount = await wc.executeJavaScript(`document.querySelectorAll('header').length`)
  console.log('[probe] header count =', headerCount)
  app.exit(0)
})
