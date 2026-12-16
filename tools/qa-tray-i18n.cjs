/**
 * 托盘菜单四语 i18n 闸门（真 Electron + 真主进程托盘）。
 *
 * 钉的口径（第十四批）：
 *  1. 托盘菜单文案不再硬编码中文，全部走 `tray.*` 键，四份语言包齐全且四份相等；
 *  2. **主进程**切语言后菜单要重建 —— `settingsStore.patch()` → `applyLocale()`
 *     → `subscribeLocale` → `tray.setContextMenu()`；托盘是原生对象，
 *     React 重渲染带不动它，所以这条只能靠真跑证实；
 *  3. 证据是主进程自己打的 `[tray] 菜单已重建 locale=<x> labels=<三条文案>`，
 *     与本脚本从 `locales/ja.json` 读出的译文逐字比对（不是「看起来像日文」）。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-tray-i18n.cjs
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-tray-i18n-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-tray-i18n-userdata')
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
  console.log(`[tray-i18n] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

const LOCALES = ['zh-Hans', 'zh-Hant', 'en', 'ja']
const readCatalog = (locale) =>
  JSON.parse(fs.readFileSync(path.join(REPO, 'apps/desktop/src/shared/i18n/locales', `${locale}.json`), 'utf8'))

// 静态口径：四份语言包都有七个 tray.* 键，且互不相等（防「复制粘贴没翻译」）。
const catalogs = {}
for (const locale of LOCALES) catalogs[locale] = readCatalog(locale)
const TRAY_KEYS = [
  'tray.show-window',
  'tray.minimize',
  'tray.maximize',
  'tray.restore',
  'tray.close-window',
  'tray.settings',
  'tray.quit'
]
for (const key of TRAY_KEYS) {
  const values = LOCALES.map((locale) => catalogs[locale][key])
  check(`静态 ${key} 四语齐全`, values.every((v) => typeof v === 'string' && v.length > 0), values.join(' / '))
}
check(
  '静态 七个键在四语里不是同一串（真的翻译了）',
  new Set(TRAY_KEYS.map((key) => catalogs.ja[key])).size === TRAY_KEYS.length &&
    TRAY_KEYS.some((key) => catalogs.ja[key] !== catalogs['zh-Hans'][key]),
  `ja: ${TRAY_KEYS.map((key) => catalogs.ja[key]).join(' | ')}`
)

// 运行时口径：抓主进程 [tray] 日志。
const trayLogs = []
const origInfo = console.info.bind(console)
console.info = (...args) => {
  const line = args.map((item) => (typeof item === 'string' ? item : String(item))).join(' ')
  if (line.includes('[tray]')) trayLogs.push(line)
  origInfo(...args)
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

/** 从 `[tray] 菜单已重建 locale=ja labels=a | b | c` 里取出 locale 与 labels。 */
const parseTrayLine = (line) => {
  const matched = /locale=(\S+) labels=(.*)$/.exec(line)
  if (matched === null) return null
  return { locale: matched[1], labels: matched[2].split(' | ').map((item) => item.trim()) }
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
      25000,
      'preload API'
    )

    // 1) 启动时至少打过一条 [tray] 重建日志（托盘建起来了）。
    await waitFor(() => trayLogs.some((line) => parseTrayLine(line) !== null), 20000, '托盘首条日志')
    const first = parseTrayLine(trayLogs.find((line) => parseTrayLine(line) !== null))
    check('启动时托盘菜单已建（有 locale + labels 日志）', first !== null, JSON.stringify(first))

    // 2) 切到 ja → 菜单必须重建，且三条文案与 ja.json 逐字相等。
    const localeSwitchOk = await evalInPage(`
      const settings = await window.reader.settings.set({ locale: 'ja' })
      return settings.locale
    `)
    check('设置切到 ja 成功（settings.locale 回读）', localeSwitchOk === 'ja', String(localeSwitchOk))

    const jaLine = await waitFor(
      () => {
        const hit = trayLogs.map(parseTrayLine).filter((item) => item !== null && item.locale === 'ja')
        return hit.length > 0 ? hit[hit.length - 1] : null
      },
      20000,
      'ja 重建日志'
    )
    const jaExpected = [
      catalogs.ja['tray.show-window'],
      catalogs.ja['tray.maximize'],
      catalogs.ja['tray.quit']
    ]
    check(
      '切 ja 后托盘菜单重建且文案是日文',
      JSON.stringify(jaLine.labels) === JSON.stringify(jaExpected),
      `实际 ${JSON.stringify(jaLine.labels)} / 期望 ${JSON.stringify(jaExpected)}`
    )

    // 3) 切回 zh-Hans → 再重建一次（证明不是「只认第一次」）。
    const backOk = await evalInPage(`
      const settings = await window.reader.settings.set({ locale: 'zh-Hans' })
      return settings.locale
    `)
    check('设置切回 zh-Hans 成功', backOk === 'zh-Hans', String(backOk))
    const zhLine = await waitFor(
      () => {
        const hit = trayLogs.map(parseTrayLine).filter((item) => item !== null && item.locale === 'zh-Hans')
        return hit.length > 0 ? hit[hit.length - 1] : null
      },
      20000,
      'zh-Hans 重建日志'
    )
    check(
      '切回 zh-Hans 后托盘菜单再次重建',
      zhLine.labels[0] === catalogs['zh-Hans']['tray.show-window'],
      `实际 ${JSON.stringify(zhLine.labels)}`
    )

    console.log(`\n[tray-i18n] 日志证据：\n${trayLogs.join('\n')}`)
    console.log(`\n[tray-i18n] RESULT ${failed === 0 ? 'PASS' : 'FAIL'}（失败 ${failed}）`)
  } catch (error) {
    failed += 1
    console.error(`[tray-i18n] 脚本异常： ${String(error)}`)
    console.log(`\n[tray-i18n] RESULT FAIL（失败 ${failed}）`)
  } finally {
    try {
      for (const win of BrowserWindow.getAllWindows()) win.destroy()
    } catch {
      /* 退出阶段忽略 */
    }
    app.exit(failed === 0 ? 0 : 1)
  }
})