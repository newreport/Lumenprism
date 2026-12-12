/**
 * 「关于与更新」+「每本书所在目录」的真库冒烟（真 Electron + 真数据目录）。
 *
 * 钉三件事：
 *  1. `library:reveal-book` 对本地书真的调到了 `shell.showItemInFolder`，且路径是
 *     **这本书自己的父目录**里的文件（不是书库根、不是数据根）；
 *  2. 远程书不 pretend：返回 `ok:false` 并给一句「远程书没有本地目录」；
 *  3. `update:check` 打 GitHub Releases API，返回 `{ ok, status, current, latest }`，
 *     私有仓库 404 时降级成 `reason:'private'`，不能抛到渲染层。
 *
 * 为了不真的往用户桌面上弹资源管理器，这里在 require 主进程之前把
 * `shell.showItemInFolder` 换成记录器。窗口同样移出屏幕并全透明。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-about-reveal.cjs
 */

const electron = require('electron')
const { app, BrowserWindow, shell } = electron
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA_DIR = process.env.LP_DATA_DIR || path.join(REPO, 'data')

const revealed = []
const realShowItem = shell.showItemInFolder
shell.showItemInFolder = (target) => {
  revealed.push(String(target))
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[about-reveal] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

process.env.LUMENPRISM_DATA_DIR = DATA_DIR
app.setPath('userData', path.join(REPO, '.tmp', 'qa-about-reveal-userdata'))
fs.mkdirSync(path.join(REPO, '.tmp', 'qa-about-reveal-userdata'), { recursive: true })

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
    const evalInPage = (expression) => wc.executeJavaScript(`(async () => { ${expression} })()`, true)
    await waitFor(
      () => evalInPage('return typeof window.reader === "object"').catch(() => false),
      20000,
      'preload API'
    )

    const hasApi = await evalInPage(
      `return JSON.stringify({
        reveal: typeof window.reader.library.revealBook === 'function',
        check: typeof window.reader.update.check === 'function',
        releases: typeof window.reader.update.openReleases === 'function',
        version: typeof window.reader.update.version === 'function'
      })`
    )
    const apiState = JSON.parse(hasApi)
    check(
      'preload 暴露 revealBook / update.check / update.openReleases / update.version',
      apiState.reveal === true &&
        apiState.check === true &&
        apiState.releases === true &&
        apiState.version === true,
      hasApi
    )
    const versionValue = await evalInPage(`return await window.reader.update.version()`)
    check('update.version() 返回产品版本号', /^\d+\.\d+\.\d+/.test(String(versionValue)), String(versionValue))

    // 取一本本地书与一本远程书：sourceId 不带 'local:' 前缀，只能问源表要 kind
    const picked = JSON.parse(
      await evalInPage(`
        const sources = await window.reader.sources.list()
        const kindOf = new Map(sources.map((source) => [source.id, source.kind]))
        const rows = await window.reader.library.list()
        const local = rows.find((row) => kindOf.get(row.sourceId) === 'local') || null
        const remote = rows.find((row) => kindOf.get(row.sourceId) && kindOf.get(row.sourceId) !== 'local') || null
        return JSON.stringify({
          total: rows.length,
          local: local ? { id: local.id, sourceId: local.sourceId, relPath: local.relPath } : null,
          remote: remote ? { id: remote.id, sourceId: remote.sourceId, relPath: remote.relPath } : null
        })
      `)
    )
    console.log(`[about-reveal] 样本 :: ${JSON.stringify(picked).slice(0, 500)}`)

    if (picked.local) {
      const before = revealed.length
      const res = JSON.parse(
        await evalInPage(`
          try {
            const target = await window.reader.library.revealBook(${JSON.stringify(picked.local.id)})
            return JSON.stringify({ ok: true, target })
          } catch (error) {
            return JSON.stringify({ ok: false, error: String(error && error.message ? error.message : error) })
          }
        `)
      )
      const target = revealed[revealed.length - 1] || res.target || ''
      const targetDir = path.dirname(target)
      check(
        '本地书「所在目录」打开的是这本书自己的文件（文件真实存在）',
        res.ok === true && revealed.length === before + 1 && fs.existsSync(target),
        `target=${target} / res=${JSON.stringify(res)}`
      )
      check(
        '打开的路径落在书库根下的具体子目录，不是数据根也不是书库根',
        target !== '' &&
          path.resolve(targetDir) !== path.resolve(DATA_DIR) &&
          path.resolve(targetDir) !== path.resolve(DATA_DIR, 'library'),
        `dir=${targetDir}`
      )
    } else {
      check('真库里有本地书可测', false, '没有本地书')
    }

    if (picked.remote) {
      const before = revealed.length
      const res = JSON.parse(
        await evalInPage(`
          try {
            const target = await window.reader.library.revealBook(${JSON.stringify(picked.remote.id)})
            return JSON.stringify({ ok: true, target })
          } catch (error) {
            return JSON.stringify({ ok: false, error: String(error && error.message ? error.message : error) })
          }
        `)
      )
      check(
        '远程书「所在目录」明确拒绝（不弹资源管理器）',
        res.ok === false && typeof res.error === 'string' && res.error.length > 0 && revealed.length === before,
        JSON.stringify(res)
      )
    } else {
      console.log('[about-reveal] INFO 库里没有远程书，跳过远程拒绝断言')
    }

    const updateRaw = await evalInPage(`return JSON.stringify(await window.reader.update.check())`)
    const update = JSON.parse(updateRaw)
    check(
      'update.check 返回结构化结果（status / currentVersion，失败降级 reason）',
      typeof update === 'object' &&
        update !== null &&
        ['up-to-date', 'outdated', 'unavailable'].includes(update.status) &&
        typeof update.currentVersion === 'string' &&
        /^\d+\.\d+\.\d+/.test(update.currentVersion) &&
        (update.status === 'unavailable' ? typeof update.reason === 'string' : typeof update.latestVersion === 'string'),
      updateRaw.slice(0, 300)
    )
    check(
      '当前版本号取自产品 package.json，不是 Electron 版本',
      Number(update.currentVersion.split('.')[0]) < 10,
      `currentVersion=${String(update.currentVersion)}`
    )
    console.log(`[about-reveal] INFO GitHub Releases :: ${updateRaw.slice(0, 300)}`)

    console.log(failed === 0 ? '[about-reveal] RESULT 全部通过' : `[about-reveal] RESULT ${failed} 项失败`)
  } catch (error) {
    failed += 1
    console.log(`[about-reveal] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`)
  } finally {
    shell.showItemInFolder = realShowItem
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})
