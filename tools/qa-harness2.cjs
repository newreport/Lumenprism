/** 运行时验收 · 第二组：PDF 渲染 / EPUB 提示 / 人工改判 / 进度回写（非产品代码）。 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const OUT = path.resolve(__dirname, '..', '.tmp')
app.setPath('userData', path.join(app.getPath('appData'), '@lumenprism', 'desktop'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log('[qa2]', ...a)

async function shot(wc, name) {
  const img = await wc.capturePage()
  fs.writeFileSync(path.join(OUT, `${name}.png`), img.toPNG())
  const s = img.getSize()
  log(`shot ${name} ${s.width}x${s.height}`)
}

async function openByTitle(wc, keyword) {
  const r = await wc.executeJavaScript(`
    (() => {
      const card = [...document.querySelectorAll('div')].find(
        (d) => typeof d.className === 'string' && d.className.includes('cursor-pointer') && d.textContent.includes(${JSON.stringify(keyword)})
      )
      if (!card) return 'no-card'
      card.click()
      return 'opened'
    })()
  `)
  return r
}

async function back(wc) {
  await wc.executeJavaScript(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1 })()`)
  await sleep(900)
}

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  try {
    await sleep(2500)
    const wc = BrowserWindow.getAllWindows()[0].webContents

    // ① PDF
    log('open pdf =', await openByTitle(wc, '测试文档'))
    await sleep(4000)
    const pdfInfo = await wc.executeJavaScript(`
      (() => {
        const canvases = [...document.querySelectorAll('canvas')].map((c) => c.width + 'x' + c.height)
        const text = document.body.innerText.slice(0, 120).replace(/\\n/g, ' | ')
        return JSON.stringify({ canvases: canvases.slice(0, 4), canvasCount: canvases.length, text })
      })()
    `)
    log('pdf =', pdfInfo)
    await shot(wc, '06-pdf')
    await back(wc)

    // ② EPUB 小说 → 应有明确提示而非崩溃
    log('open epub =', await openByTitle(wc, '测试小说'))
    await sleep(2000)
    log('epub text =', (await wc.executeJavaScript('document.body.innerText')).slice(0, 150).replace(/\n/g, ' | '))
    await shot(wc, '07-novel')
    await back(wc)

    // ③ 人工改判：把 TXT 小说改成漫画，验证覆盖表生效
    const setKind = await wc.executeJavaScript(`
      (async () => {
        const books = await window.reader.library.list()
        const target = books.find((b) => b.format === 'txt')
        if (!target) return 'no-txt'
        const updated = await window.reader.library.setKind(target.id, 'comic')
        return JSON.stringify({ id: target.id, before: target.kind, after: updated.kind, overridden: updated.overridden })
      })()
    `)
    log('setKind =', setKind)

    // ④ 阅读进度回写：打开 zip 漫画 → 跳到第 3 页 → 退出 → 读库确认
    log('open zip =', await openByTitle(wc, '第01话'))
    await sleep(2500)
    await wc.executeJavaScript(`
      (() => {
        const content = document.querySelector('[data-lp-reader-content]')
        const scroller = [...content.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 200) || content.parentElement
        if (scroller) scroller.scrollTop = scroller.clientHeight * 2
        return scroller ? scroller.scrollTop : 'none'
      })()
    `)
    await sleep(2500)
    await shot(wc, '08-reader-page3')
    await back(wc)
    await sleep(1200)
    const progress = await wc.executeJavaScript(`
      (async () => {
        const books = await window.reader.library.list()
        const zip = books.find((b) => b.format === 'zip')
        return JSON.stringify({ title: zip.title, progress: zip.progress })
      })()
    `)
    log('progress =', progress)
    await shot(wc, '09-shelf-after-read')

    log('done')
    app.exit(0)
  } catch (err) {
    console.error('[qa2] FAILED', err)
    app.exit(1)
  }
})
