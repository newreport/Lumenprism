/**
 * 远程漫画「能不能读」的现场诊断（真 Electron + 真 IPC + 真远程源）。
 *
 * 只读：只 open 一本书 + 取第 0 页，不写进度、不改任何设置。
 * 用真实数据根（默认读 LUMENPRISM_DATA_DIR），便于对着已经挂上的源复现。
 *
 * 跑法：
 *   LP_REMOTE_DATA_DIR=C:\...\data node tools/qa-run-electron.cjs tools/qa-remote-read.cjs
 * 可选：LP_REMOTE_SOURCE_KIND=webdav|ftp|smb|local 只测某类源
 */

const { app, BrowserWindow } = require('electron')
const path = require('node:path')

if (process.env.LP_REMOTE_DATA_DIR) {
  process.env.LUMENPRISM_DATA_DIR = process.env.LP_REMOTE_DATA_DIR
}
const KIND = process.env.LP_REMOTE_SOURCE_KIND ?? ''

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[remote-read] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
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
    const evalInPage = (expression) => wc.executeJavaScript(`(() => { ${expression} })()`, true)
    await waitFor(
      () => evalInPage('return typeof window.reader === "object"').catch(() => false),
      20000,
      'preload API'
    )

    const sources = await evalInPage('return window.reader.sources.list()')
    console.log(`[remote-read] 源：${JSON.stringify(sources.map((s) => `${s.kind}:${s.id}:${s.label ?? ''}`))}`)
    const targets = sources.filter((s) => (KIND.length > 0 ? s.kind === KIND : s.kind !== 'local'))
    check('找到待测远程源', targets.length > 0, JSON.stringify(targets.map((s) => s.kind)))

    const books = await evalInPage('return window.reader.library.list()')
    for (const source of targets) {
      const comics = books.filter((b) => b.sourceId === source.id && b.kind === 'comic')
      check(`${source.kind} 有漫画书`, comics.length > 0, `共 ${comics.length} 本`)
      const sample = comics[0]
      if (sample === undefined) continue
      console.log(`[remote-read] 试读 ${source.kind} / ${sample.title} / ${sample.uri} / ${String(sample.sizeBytes)}B`)

      const openResult = await evalInPage(
        `return window.reader.pages.open(${JSON.stringify(sample.id)}).catch((error) => ({ error: String(error && error.message ? error.message : error) }))`
      )
      check(`${source.kind} 打开漫画页源`, openResult !== null && openResult.error === undefined, JSON.stringify(openResult).slice(0, 400))
      if (openResult === null || openResult.error !== undefined) continue

      const pageIndexes = [0, Math.floor(openResult.pageCount / 2), openResult.pageCount - 1]
      for (const pageIndex of pageIndexes) {
        const page = await evalInPage(
          `return window.reader.pages.getPage(${JSON.stringify(sample.id)}, ${pageIndex}).catch((error) => ({ error: String(error && error.message ? error.message : error) }))`
        )
        const ok = page !== null && page.error === undefined && (page.data !== undefined || page.bytes !== undefined)
        check(
          `${source.kind} 取第 ${pageIndex} 页`,
          ok && Number(page.data ? page.data.length : page.bytes ? page.bytes.length : 0) > 0,
          page && page.error !== undefined
            ? String(page.error)
            : `mediaType=${String(page && page.mediaType)} / bytes=${
                page && page.data ? page.data.length : page && page.bytes ? page.bytes.length : 0
              }`
        )
      }
    }

    /*
     * 顺带钉「书库体检只体检本地书」：报告的 total 应等于本地书的数量，
     * 远程书只出现在 remoteSkipped 里，不进任何体检统计。
     */
    const health = await evalInPage('return window.reader.library.health()')
    const localIds = new Set(sources.filter((s) => s.kind === 'local').map((s) => s.id))
    const localCount = books.filter((b) => localIds.has(b.sourceId)).length
    const remoteCount = books.length - localCount
    check(
      '体检只统计本地书（远程计入 remoteSkipped）',
      health.summary.total === localCount && health.summary.remoteSkipped === remoteCount,
      `total=${String(health.summary.total)} / local=${localCount} / remoteSkipped=${String(
        health.summary.remoteSkipped
      )} / remote=${remoteCount}`
    )

    console.log(failed === 0 ? '[remote-read] RESULT 全部通过' : `[remote-read] RESULT ${failed} 项失败`)
  } catch (error) {
    failed += 1
    console.log(`[remote-read] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`)
  } finally {
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})
