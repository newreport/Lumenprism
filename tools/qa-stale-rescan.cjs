/**
 * 验收：启动时自动补扫「分类器版本落后」的挂载源。
 *
 * 做法：把副本库的 sources[].classifierVersion 清成 0，
 * 启动真实主进程，等它自己把版本刷回 4。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SRC = path.join(REPO, '.tmp', 'qa-data')
const DATA = path.join(REPO, '.tmp', 'qa-stale')
const USERDATA = path.join(REPO, '.tmp', 'qa-stale-userdata')

fs.rmSync(DATA, { recursive: true, force: true })
fs.mkdirSync(DATA, { recursive: true })
fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })
fs.mkdirSync(USERDATA, { recursive: true })
fs.copyFileSync(path.join(SRC, 'library.json'), path.join(DATA, 'library.json'))

const library = JSON.parse(fs.readFileSync(path.join(DATA, 'library.json'), 'utf8'))
for (const source of library.sources ?? []) source.classifierVersion = 0
fs.writeFileSync(path.join(DATA, 'library.json'), JSON.stringify(library), 'utf8')
console.log('[stale] 副本库已重置：sources =', (library.sources ?? []).length, '个，classifierVersion 全置 0')

process.env.LUMENPRISM_DATA_DIR = DATA
app.setPath('userData', USERDATA)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  let failed = 0
  const check = (name, ok, detail = '') => {
    console.log(`[stale] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
    if (!ok) failed += 1
  }
  try {
    // 主窗口是异步装配的：等它出现
    let win = null
    for (let i = 0; i < 40 && win === null; i += 1) {
      await sleep(250)
      win = BrowserWindow.getAllWindows()[0] ?? null
    }
    if (win === null) throw new Error('主窗口没有出现')
    win.webContents.setBackgroundThrottling(false)
    win.setAlwaysOnTop(true, 'screen-saver')
    win.show()

    // 等后台补扫跑完：xs 的 449 本要真抽封面，比冒烟里的 stub 慢得多，轮询等
    let versions = []
    for (let i = 0; i < 60; i += 1) {
      await sleep(2000)
      const now = JSON.parse(fs.readFileSync(path.join(DATA, 'library.json'), 'utf8'))
      versions = (now.sources ?? []).map((s) => `${s.label}=${s.classifierVersion}`)
      if ((now.sources ?? []).every((s) => s.classifierVersion === 4)) break
    }

    const after = JSON.parse(fs.readFileSync(path.join(DATA, 'library.json'), 'utf8'))
    check('所有源都被补扫到当前分类器版本', (after.sources ?? []).every((s) => s.classifierVersion === 4), versions.join(' '))

    const books = after.books ?? []
    const withGroup = books.filter((b) => b.groupPath !== '').length
    const withPages = books.filter((b) => b.pageCount !== null && b.pageCount > 0).length
    const withSize = books.filter((b) => b.sizeBytes > 0).length
    check('补扫后写回 groupPath', withGroup > 3000, `${withGroup}/${books.length} 本有分组`)
    check('补扫后写回页数', withPages > 3000, `${withPages}/${books.length} 本有页数`)
    check('补扫后写回文件大小', withSize > 3000, `${withSize}/${books.length} 本有大小`)
  } catch (error) {
    console.log('[stale] ERROR', String(error && error.stack ? error.stack : error))
    failed += 1
  } finally {
    await sleep(300)
    app.exit(failed === 0 ? 0 : 1)
  }
})
