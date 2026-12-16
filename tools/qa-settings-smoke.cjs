/**
 * 设置页 / 整理页结构冒烟（真 Electron + 真渲染层，不要 fixtures）。
 *
 * 钉的是 2026-12-12 第三轮的口径：
 *  1. 设置一级栏只做导航：点哪一栏，右侧就把该组**全部**叶子连续铺成一条列
 *     （外观：主题 → 字体 → 书架 → 动效；阅读：通用 → … → 文本规则），
 *     不再有二级项列表，也不再只挂单片叶子；
 *  2. 一级栏 7 项：外观 / 阅读 / 插件 / 数据 / 导入与导出 / 局域网 / 关于与更新；
 *     原「挂资源」栏与「网络书库」叶子已删，OPDS 归档到局域网；
 *  3. 设置里不再有 `read.pdf` 叶子；
 *  4. 书库体检在「整理」里，且每本书给「所在目录」按钮（不再有「打开书库目录」）。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-settings-smoke.cjs
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-settings-smoke-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-settings-smoke-userdata')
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
  console.log(`[settings-smoke] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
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

const DOCK_KEYS = [
  'appearance',
  'reading',
  'plugins',
  'data',
  'lan',
  'transfer',
  'about'
]

const LEAVES_OF = {
  appearance: ['look.theme', 'look.font', 'look.shelf', 'look.motion'],
  reading: ['read.common', 'read.comic', 'read.novel', 'read.audio', 'read.auto', 'read.aids', 'read.rules'],
  plugins: ['smart.ai', 'smart.img', 'smart.ocr', 'smart.plugins'],
  data: ['data.loc', 'data.cache'],
  transfer: ['transfer.io', 'transfer.backup', 'transfer.sync'],
  lan: ['lan.access', 'lan.opds'],
  about: ['about.lock', 'about.logs', 'about.update', 'about.info']
}

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    /*
     * executeJavaScript 只接受**表达式**，直接写 `return ...` 会抛
     * Illegal return statement（这台机器上踩过一次，报错看起来像渲染层崩了）。
     * 统一在这里包一层 IIFE，脚本里就能随手写 return；包成 async 是为了个别
     * 断言能直接 await `window.reader.*`（executeJavaScript 会等 Promise 落地）。
     */
    const evalInPage = (expression) =>
      wc.executeJavaScript(`(async () => { ${expression} })()`, true)
    const errors = []
    wc.on('console-message', (_event, level, message) => {
      if (level >= 2) errors.push(String(message).slice(0, 200))
    })
    await waitFor(
      () => evalInPage('return typeof window.reader === "object"').catch(() => false),
      20000,
      'preload API'
    )
    const railReady = await waitFor(
      () => evalInPage(`return !!document.querySelector('[data-rail="settings"]')`).catch(() => false),
      20000,
      '一级栏'
    ).catch(async () => {
      const dump = await evalInPage(
        `return JSON.stringify({ body: document.body.innerHTML.length, text: document.body.innerText.slice(0, 300), rails: [...document.querySelectorAll('[data-rail]')].map((n) => n.getAttribute('data-rail')) })`
      ).catch((error) => String(error))
      console.log(`[settings-smoke] 诊断 :: ${String(dump)}`)
      console.log(`[settings-smoke] 控制台错误 :: ${JSON.stringify(errors.slice(0, 6))}`)
      return false
    })
    if (railReady !== true) throw new Error('一级栏未就绪')

    // 进设置
    await evalInPage(`document.querySelector('[data-rail="settings"]').click(); return true`)
    await waitFor(
      () => evalInPage(`return !!document.querySelector('[data-testid="settings-dock"]')`).catch(() => false),
      15000,
      '设置 dock'
    )
    await sleep(600)

    const readDom = async () =>
      JSON.parse(
        await evalInPage(`
          const dock = document.querySelector('[data-testid="settings-dock"]')
          const pane = document.querySelector('[data-testid="settings-pane"]')
          return JSON.stringify({
            keys: dock ? [...dock.querySelectorAll('[data-testid="settings-dock-item"]')].map((node) => node.getAttribute('data-dock-key')) : [],
            pane: pane ? pane.getAttribute('data-pane-key') : null,
            leaves: [...document.querySelectorAll('[data-settings-leaf]')].map((node) => node.getAttribute('data-settings-leaf')),
            leafNav: !!document.querySelector('[data-testid="settings-leaf-item"]'),
            hasTheme: !!document.querySelector('[data-testid="app-theme"]'),
            hasComicDirection: !!document.querySelector('[data-testid="comic-direction"]'),
            hasPdfLeaf: !!document.querySelector('[data-settings-leaf="read.pdf"]')
          })
        `)
      )

    const initial = await readDom()
    check(
      '默认落在「阅读」，右侧把阅读组 7 片叶子连续铺开',
      initial.pane === 'reading' && JSON.stringify(initial.leaves) === JSON.stringify(LEAVES_OF.reading),
      JSON.stringify(initial.leaves)
    )
    check('设置里已经没有二级项列表', initial.leafNav === false, `leafNav=${String(initial.leafNav)}`)
    check(
      '一级栏 7 项：外观 / 阅读 / 插件 / 存储 / 局域网 / 导入与导出 / 关于与更新',
      JSON.stringify(initial.keys) === JSON.stringify(DOCK_KEYS),
      JSON.stringify(initial.keys)
    )
    check(
      '阅读组里没有 PDF 叶子',
      initial.hasPdfLeaf === false,
      `hasPdfLeaf=${String(initial.hasPdfLeaf)}`
    )

    // 切到「外观」：右侧只该有外观的 4 片叶子
    await evalInPage(
      `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="appearance"]').click(); return true`
    )
    await sleep(600)
    const look = await readDom()
    check(
      '外观栏把外观组 4 片叶子连续铺开（主题 → 字体 → 书架 → 动效）',
      look.pane === 'appearance' && JSON.stringify(look.leaves) === JSON.stringify(LEAVES_OF.appearance),
      JSON.stringify(look.leaves)
    )
    check(
      '外观栏只有外观内容（有明暗控件，没有漫画方向，没有 PDF 叶子）',
      look.hasTheme === true && look.hasComicDirection === false && look.hasPdfLeaf === false,
      JSON.stringify({ theme: look.hasTheme, comic: look.hasComicDirection })
    )
    check(
      '外观组内叶子都能滚到（4 片全部挂载，不是按需单叶）',
      look.leaves.length === 4,
      `count=${look.leaves.length}`
    )

    // 外观 → 主题 → 插件主题选择器存在（内置主题选项 + 空态二者之一）
    const themePicker = JSON.parse(
      await evalInPage(`
        return JSON.stringify({
          select: !!document.querySelector('[data-testid="theme-plugin-select"]'),
          empty: !!document.querySelector('[data-testid="theme-plugin-empty"]')
        })
      `)
    )
    check(
      '「插件主题」入口在场（有主题插件就给下拉，没有就一行说明）',
      themePicker.select === true || themePicker.empty === true,
      JSON.stringify(themePicker)
    )

    // 内置主题：第九批起「赛博 / 黏土 / Y2K / 粗野」搬到 `src/shared/themePacks`（`builtin:<id>`），
    // 主题墙（`theme-card`）才是真值来源；`plugins.themes()` 只返回插件目录里注册的主题。
    // 这里按 DOM 断言：卡在、样式落到了预览上、两档明暗确实不同。
    const themeList = JSON.parse(
      await evalInPage(`
        const themes = await window.reader.plugins.themes()
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        const options = select ? [...select.querySelectorAll('option')].map((node) => node.textContent || '') : []
        const cards = [...document.querySelectorAll('[data-testid="theme-card"]')].map((node) => {
          const box = node.querySelector('[data-preview-box="true"]')
          return {
            value: node.getAttribute('data-theme-value') || '',
            icons: box ? box.getAttribute('data-tg-icons') || '' : '',
            shadow: box ? box.getAttribute('data-tg-shadow') || '' : '',
            bg: box ? getComputedStyle(box).backgroundColor : ''
          }
        })
        return JSON.stringify({
          refs: themes.map((item) => item.pluginId + '::' + item.id),
          cards,
          options
        })
      `)
    )
    const cardRefs = themeList.cards.map((card) => card.value)
    const cyberNeon = themeList.cards.find((card) => card.value === 'builtin:cyberpunk-neon') ?? null
    const cyberDay = themeList.cards.find((card) => card.value === 'builtin:cyberpunk-day') ?? null
    check(
      '内置主题墙：赛博朋克（霓虹夜 / 霓虹昼）在册，樱色已不在列表里',
      cardRefs.includes('builtin:cyberpunk-neon') &&
        cardRefs.includes('builtin:cyberpunk-day') &&
        !cardRefs.some((ref) => ref.includes('sakura')),
      JSON.stringify(cardRefs)
    )
    check(
      '赛博朋克两套各自一档明暗（两张卡的预览底色不同）',
      Boolean(cyberNeon && cyberDay) && cyberNeon.bg !== '' && cyberNeon.bg !== cyberDay.bg,
      JSON.stringify({ neon: cyberNeon?.bg ?? null, day: cyberDay?.bg ?? null })
    )
    check(
      '赛博朋克声明的是整套风格：cyber 图标集 + 非默认阴影档都落到了预览上',
      Boolean(cyberNeon && cyberDay) &&
        cyberNeon.icons === 'cyber' &&
        cyberDay.icons === 'cyber' &&
        cyberNeon.shadow !== '' &&
        cyberNeon.shadow === cyberDay.shadow,
      JSON.stringify({ neon: cyberNeon, day: cyberDay })
    )
    check(
      '下拉里能选到赛博朋克（文案带「赛博」），默认仍是内置主题',
      themeList.options.some((text) => text.includes('赛博')) &&
        themeList.options.some((text) => text.includes('内置')),
      JSON.stringify(themeList.options)
    )

    // 阅读栏：漫画控件在同一列里，外观控件已经不在
    await evalInPage(
      `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="reading"]').click(); return true`
    )
    await sleep(600)
    const comicLeaf = await readDom()
    check(
      '阅读栏同列出现漫画方向，且不再混入外观控件',
      comicLeaf.pane === 'reading' &&
        JSON.stringify(comicLeaf.leaves) === JSON.stringify(LEAVES_OF.reading) &&
        comicLeaf.hasComicDirection === true &&
        comicLeaf.hasTheme === false,
      JSON.stringify({ direction: comicLeaf.hasComicDirection, theme: comicLeaf.hasTheme })
    )

    // 导入与导出：笔记导出 + 备份恢复两片叶子
    await evalInPage(
      `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="transfer"]').click(); return true`
    )
    await sleep(600)
    const transfer = JSON.parse(
      await evalInPage(`
        return JSON.stringify({
          pane: (document.querySelector('[data-testid="settings-pane"]') || {}).getAttribute
            ? document.querySelector('[data-testid="settings-pane"]').getAttribute('data-pane-key') : null,
          leaves: [...document.querySelectorAll('[data-settings-leaf]')].map((node) => node.getAttribute('data-settings-leaf')),
          notes: !!document.querySelector('[data-testid="notes-export-section"]'),
          backup: !!document.querySelector('[data-testid^="backup-"]')
        })
      `)
    )
    check(
      '「导入与导出」栏 = 笔记导出 + 备份与恢复',
      transfer.pane === 'transfer' &&
        JSON.stringify(transfer.leaves) === JSON.stringify(LEAVES_OF.transfer) &&
        transfer.notes === true &&
        transfer.backup === true,
      JSON.stringify(transfer)
    )

    // 局域网：接入 + OPDS
    await evalInPage(
      `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="lan"]').click(); return true`
    )
    await sleep(600)
    const lan = JSON.parse(
      await evalInPage(`
        return JSON.stringify({
          leaves: [...document.querySelectorAll('[data-settings-leaf]')].map((node) => node.getAttribute('data-settings-leaf')),
          access: !!document.querySelector('[data-testid="lan-access-section"]'),
          opds: !!document.querySelector('[data-testid="opds-settings-section"]')
        })
      `)
    )
    check(
      '「局域网」栏 = 接入 + OPDS（OPDS 已从插件栏移入）',
      JSON.stringify(lan.leaves) === JSON.stringify(LEAVES_OF.lan) && lan.access === true && lan.opds === true,
      JSON.stringify(lan)
    )

    // 关于与更新：关于 / 检查更新 / 运行日志 / 应用锁
    await evalInPage(
      `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="about"]').click(); return true`
    )
    await sleep(800)
    const about = JSON.parse(
      await evalInPage(`
        return JSON.stringify({
          leaves: [...document.querySelectorAll('[data-settings-leaf]')].map((node) => node.getAttribute('data-settings-leaf')),
          version: (document.body.innerText || '').includes('0.1.0'),
          checkBtn: !!document.querySelector('[data-testid="update-check"]'),
          releasesBtn: !!document.querySelector('[data-testid="update-open-releases"]'),
          logs: !!document.querySelector('[data-testid="log-section"]'),
          lock: !!document.querySelector('[data-testid="app-lock-card"]')
        })
      `)
    )
    check(
      '「关于与更新」栏 = 应用锁 / 运行日志 / 检查更新 / 关于',
      JSON.stringify(about.leaves) === JSON.stringify(LEAVES_OF.about),
      JSON.stringify(about.leaves)
    )
    check(
      '关于与更新里有版本号、检查更新与发布页按钮、运行日志、应用锁',
      about.version === true &&
        about.checkBtn === true &&
        about.releasesBtn === true &&
        about.logs === true &&
        about.lock === true,
      JSON.stringify(about)
    )

    // 整理栏：体检入口在整理里，书库里没有
    await evalInPage(`document.querySelector('[data-rail="organize"]').click(); return true`)
    await sleep(800)
    const organize = JSON.parse(
      await evalInPage(`
        const rows = [...document.querySelectorAll('[data-sub-item]')].map((node) => node.getAttribute('data-sub-item'))
        return JSON.stringify({ rows })
      `)
    )
    check(
      '整理二级栏出现「书库体检」',
      Array.isArray(organize.rows) && organize.rows.includes('书库体检'),
      JSON.stringify(organize.rows)
    )
    await evalInPage(
      `const row = [...document.querySelectorAll('[data-sub-item]')].find((node) => node.getAttribute('data-sub-item') === '书库体检'); if (row) row.click(); return true`
    )
    await sleep(1200)
    const health = JSON.parse(
      await evalInPage(
        `return JSON.stringify({
          page: !!document.querySelector('[data-testid="organize-health-page"]'),
          openLibrary: !!document.querySelector('[data-testid="health-open-library"]'),
          revealRows: document.querySelectorAll('[data-testid^="health-reveal-"]').length
        })`
      )
    )
    check('点「书库体检」打开体检页', health.page === true, JSON.stringify(health))
    check(
      '体检页不再有「打开书库目录」，改为每本书给「所在目录」（空库时 0 个）',
      health.openLibrary === false && health.revealRows === 0,
      JSON.stringify({ openLibrary: health.openLibrary, revealRows: health.revealRows })
    )

    await evalInPage(`document.querySelector('[data-rail="library"]').click(); return true`)
    await sleep(800)
    const library = JSON.parse(
      await evalInPage(
        `return JSON.stringify({ rows: [...document.querySelectorAll('[data-sub-item]')].map((node) => node.getAttribute('data-sub-item')) })`
      )
    )
    check(
      '书库二级栏里不再有体检入口',
      !library.rows.includes('书库体检') && !library.rows.includes('体检'),
      JSON.stringify(library.rows)
    )

    console.log(failed === 0 ? '[settings-smoke] RESULT 全部通过' : `[settings-smoke] RESULT ${failed} 项失败`)
  } catch (error) {
    failed += 1
    console.log(`[settings-smoke] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`)
  } finally {
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})
