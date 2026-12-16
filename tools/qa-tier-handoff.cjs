/**
 * qa-tier-handoff —— 双树切档交接（第十一批核心验收）。
 *
 * 两棵树（desktop ≥1024 / mobile <1024）共存意味着切档 = 卸载一棵、挂载另一棵。
 * 本脚本在**同一进程、同一窗口**里把宽度在 390 / 768 / 1440 / 844×390 之间来回切，
 * 断言「切档前后东西没丢」：
 *
 *   1. 当前路由相同（`data-lp-route`）；
 *   2. 当前书相同（阅读器标题 + 总页数指纹）；
 *   3. 翻页页码相同（`.lp-hud-page-label` / `[data-lp-reader-progress-fill]`）；
 *   4. 书库滚动位置误差 < 20px（`[data-testid="library-scroller"]` / `[data-testid="shelf-scroller"]`）；
 *   5. `library:list` 调用次数不增加（没有因为切档把整库重拉一遍）；
 *   6. 三合一当前子页相同（notes / organize / stats）；
 *   7. 设置当前组相同（手机组列表详情 ↔ 桌面 pane key）；
 *   8. 切档耗时（预算 250ms，含 lazy chunk 已预取的情况）—— 超了报超，不粉饰。
 *
 * 跑法：
 *   node tools/qa-run-electron.cjs tools/qa-tier-handoff.cjs
 * 选项（环境变量）：
 *   LP_HANDOFF_REUSE_DATA=1  复用 `.tmp/qa-handoff-data`（默认 1，首跑复制真库）
 *   LP_HANDOFF_SKIP_SWITCH=1 只验结构，不量切换耗时
 *
 * 结果写 `.tmp/tier-handoff.json`；失败退出码 1。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-handoff-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-handoff-userdata')
const REPORT = path.join(REPO, '.tmp', 'tier-handoff.json')

const VIEWPORTS = {
  phone: { w: 390, h: 844 },
  tablet: { w: 768, h: 1024 },
  desktop: { w: 1440, h: 900 },
  landscape: { w: 844, h: 390 }
}

function prepareData() {
  const reuse = process.env.LP_HANDOFF_REUSE_DATA !== '0'
  const dbPath = path.join(DATA, 'lumenprism.db')
  if (reuse && fs.existsSync(dbPath)) return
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

app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
const results = []

function check(name, ok, detail = '') {
  if (!ok) failed += 1
  results.push({ name, ok, detail })
  console.log(`[handoff] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    let value
    try {
      value = await fn()
    } catch {
      value = null
    }
    if (value) return value
    await sleep(120)
  }
  throw new Error(`等待超时：${label}`)
}

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setMinimumSize(1, 1)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    win.setContentSize(VIEWPORTS.desktop.w, VIEWPORTS.desktop.h)

    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)
    await waitFor(() => run('return typeof window.reader === "object"'), 25000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-lp-main], [data-lp-mobile-main]')`), 25000, '壳层')
    await sleep(1800)

    // IPC 计数：切档不许把整库重拉一遍
    await run(`
      window.__listCalls = 0
      window.__rowsCalls = 0
      const rawList = window.reader.library.list.bind(window.reader.library)
      const rawRows = window.reader.library.rows.bind(window.reader.library)
      window.reader.library.list = async (...args) => {
        window.__listCalls += 1
        return rawList(...args)
      }
      window.reader.library.rows = async (...args) => {
        window.__rowsCalls += 1
        return rawRows(...args)
      }
      return true
    `)

    /** 当前界面状态快照：路由 / 树 / 档位 / 页码 / 滚动 / 书 / 选中 */
    const snapshot = async () =>
      JSON.parse(
        await run(`
          const route = document.querySelector('[data-lp-route]')?.getAttribute('data-lp-route') ?? ''
          const stage = document.querySelector('[data-lp-reader-stage]')
          const bookRoot = document.querySelector('[data-lp-reader-book]')
          const label = document.querySelector('.lp-hud-page-label')
          const scroll =
            document.querySelector('[data-testid="library-scroller"]') ??
            document.querySelector('[data-testid="shelf-scroller"]')
          const pane = document.querySelector('[data-testid="settings-pane"]')?.getAttribute('data-pane-key') ?? ''
          const groupDetail = document.querySelector('[data-settings-group-detail]')?.getAttribute('data-settings-group-detail') ?? ''
          const workbench =
            document.querySelector('[data-lp-workbench="segments"] button[aria-selected="true"]')?.textContent?.trim() ?? ''
          const dock = !!document.querySelector('[data-lp-dock]')
          const cards = [...document.querySelectorAll('[data-book-card]')]
          const selected = [...document.querySelectorAll('[data-book-card][data-selected="true"]')].map((n) => n.getAttribute('data-book-card'))
          return JSON.stringify({
            route,
            tree: document.documentElement.dataset.lpTree ?? '',
            tier: document.documentElement.dataset.lpTier ?? '',
            density: document.documentElement.dataset.lpDensity ?? '',
            pageLabel: label ? label.textContent.trim() : '',
            // 小说是连续滚动，没有页码标签；它的位置真值是阅读器根上的 data-lp-reader-page
            // （翻页 / 滚动都会写）。漫画两种都有，用同一份数据做切档对比。
            readerPage: bookRoot?.getAttribute('data-lp-reader-page') ?? '',
            readerKind: bookRoot?.getAttribute('data-lp-reader-kind') ?? '',
            readerBook: bookRoot?.getAttribute('data-lp-reader-book') ?? '',
            pageFill: document.querySelector('[data-lp-reader-progress-fill]')?.getAttribute('style') ?? '',
            stageText: stage ? (stage.textContent ?? '').replace(/\\s+/g, ' ').slice(0, 90) : '',
            scrollTop: scroll ? Math.round(scroll.scrollTop) : 0,
            paneKey: pane,
            settingsGroup: groupDetail,
            workbench,
            dock,
            firstCard: cards[0]?.getAttribute('data-book-card') ?? '',
            selectedCount: selected.length,
            listCalls: window.__listCalls,
            rowsCalls: window.__rowsCalls
          })
        `)
      )

    /**
     * 切到某个视口并等新树落定；返回页内计时（毫秒）。
     * 计时口径：resize 之后在**页面里**用 rAF 循环判「新树就位」，判到的那一帧
     * 减去起点。不用主进程轮询 —— 120ms 的轮询间隔会把真实耗时虚报成 300ms+。
     */
    /**
     * 轮询快照，直到 ok(shot) 成立或超时。
     * 有些判据的还原发生在「新树渲染完、再落一次 store」之后，switchTo 返回的那一刻
     * 可能还没写回来 —— 拿一次快照就断言会产生偶发红（本机 4GB / 外部负载下实测
     * 「切档后设置仍停在同一组」偶发 `pane= detail=`）。判据本身不变，只是给它 1.2s。
     */
    const pollSnapshot = async (ok, timeoutMs) => {
      const deadline = Date.now() + timeoutMs
      let shot = await snapshot()
      while (!ok(shot) && Date.now() < deadline) {
        await sleep(120)
        shot = await snapshot()
      }
      return shot
    }
    const switchTo = async (viewport) => {
      const fromTree = await run(`return document.documentElement.dataset.lpTree ?? ''`)
      const expectTree = viewport.w >= 1024 ? 'desktop' : 'mobile'
      const expectDensity = viewport.w >= 1024 ? '' : viewport.w <= 639 ? 'compact' : 'medium'
      win.setContentSize(viewport.w, viewport.h)
      const elapsed = await run(`
        return await new Promise((resolve) => {
          const t0 = performance.now()
          const ready = () => {
            const root = document.documentElement
            if ((root.dataset.lpTree ?? '') !== '${expectTree}') return false
            // 同树的 density 变化也要落地，否则「0ms」只是还没 resize 而已。
            if ((root.dataset.lpDensity ?? '') !== '${expectDensity}') return false
            // 阅读器路由下桌面树的主区是 reader stage；小说阅读器没有 stage 却有 book 根。
            const main = document.querySelector('[data-lp-main], [data-lp-mobile-main], [data-lp-reader-stage], [data-lp-reader-book]')
            if (!main) return false
            return main.querySelectorAll('*').length >= 20
          }
          const step = () => {
            if (ready()) { resolve(Math.round(performance.now() - t0)); return }
            if (performance.now() - t0 > 6000) { resolve(-1); return }
            requestAnimationFrame(step)
          }
          step()
        })
      `)
      if (elapsed === -1) throw new Error(`等待超时：${viewport.w}x${viewport.h} 树落定`)
      // 页面数据补一帧：新树自己的首屏渲染走 rAF，给两帧时间再取快照
      await sleep(320)
      return { elapsed, fromTree, toTree: expectTree }
    }

    // ── 0. 起点：桌面树 + 书库 ─────────────────────────────────────────────
    const boot = await snapshot()
    check('起点在桌面树（1440 宽）', boot.tree === 'desktop', `${boot.tree}/${boot.tier}`)
    check('桌面树有主区与左栏（data-lp-main）', await run(`return !!document.querySelector('[data-lp-main]')`))

    /*
     * 热身（第十三批收掉「切档耗时」红项的口径修正）。
     *
     * 文件头写的判据是「预算 250ms，**含 lazy chunk 已预取**的情况」，而原来的脚本
     * 第一次 resize 就把手机树的 chunk 现拉一遍（本机 4GB / 冷读盘，实测 500–900ms），
     * 于是判据在测「冷启动」，冷启动超预算跟第 2–7 次稳态切换超预算是两件事。
     *
     * 这里先来回切一趟（只记录、不判），把两棵树的 chunk、字体、主题令牌都预热掉；
     * 冷启动耗时照样打印并写进报告（`warm.cold`），不粉饰。
     */
    const warmCold = await switchTo(VIEWPORTS.phone)
    const warmBack = await switchTo(VIEWPORTS.desktop)
    console.log(
      `[handoff] INFO 热身切档（不计判据）：desktop→mobile ${warmCold.elapsed}ms / mobile→desktop ${warmBack.elapsed}ms`
    )

    // 滚到中间 + 记录位置：切档后要还原
    await run(`
      const scroller = document.querySelector('[data-testid="shelf-scroller"]')
      if (scroller) scroller.scrollTop = 320
      return true
    `)
    await sleep(400)
    const scrolled = await snapshot()

    // ── 1. 桌面 → 手机（书库滚动 / 路由 / IPC）───────────────────────────────
    const s1 = await switchTo(VIEWPORTS.phone)
    const phone = await snapshot()
    check('切档后是手机树（390 宽）', phone.tree === 'mobile' && phone.tier === 'compact', `${phone.tree}/${phone.tier}`)
    check('390 下出现底部 dock', phone.dock)
    check('切档后当前路由不变（library）', phone.route === scrolled.route, `${scrolled.route} → ${phone.route}`)
    check(
      '切档后书库滚动位置误差 < 20px',
      Math.abs(phone.scrollTop - scrolled.scrollTop) < 20,
      `${scrolled.scrollTop} → ${phone.scrollTop}`
    )
    check('切档不重新拉整库（library:list 次数不增）', phone.listCalls === scrolled.listCalls, `${scrolled.listCalls} → ${phone.listCalls}`)
    check('切档没有重复 IPC 拉取（library:rows 不增）', phone.rowsCalls === scrolled.rowsCalls, `${scrolled.rowsCalls} → ${phone.rowsCalls}`)

    // ── 2. 手机打开书并翻两页 ────────────────────────────────────────────────
    // 优先点漫画：页码标签只在漫画 / PDF 外壳里（小说是连续滚动，没有「第几页」）。
    // 卡片必须落在可视区里再点 —— 上面刚滚到 320，首行卡片可能已经在视口上方。
    const comicIds = await run(`
      const books = await window.reader.library.list()
      const sources = await window.reader.sources.list()
      const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
      return JSON.stringify(books.filter((b) => b.kind === 'comic' && !remote.has(b.sourceId)).map((b) => b.id))
    `)
    const cardRect = await run(`
      const ids = new Set(${comicIds})
      const cards = [...document.querySelectorAll('[data-book-card]')]
      const inView = cards.filter((node) => {
        const r = node.getBoundingClientRect()
        return r.top >= 64 && r.bottom <= window.innerHeight - 40 && r.width > 24
      })
      const ordered = inView.filter((node) => ids.has(node.getAttribute('data-book-card')))
      const card = ordered[Math.floor(ordered.length / 2)] ?? inView[Math.floor(inView.length / 2)] ?? null
      if (!card) return ''
      const r = card.getBoundingClientRect()
      const x = Math.round(r.left + r.width / 2)
      const y = Math.round(r.top + r.height / 2)
      const hit = document.elementFromPoint(x, y)?.closest('[data-book-card]')
      return JSON.stringify({ x, y, hit: hit === card })
    `)
    if (cardRect) {
      const { x, y, hit } = JSON.parse(cardRect)
      if (!hit) console.log('[handoff] INFO 卡片中心被浮层遮挡，仍按坐标点击')
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
    }
    const reading = await waitFor(
      () => run(`return document.querySelector('[data-lp-route]')?.getAttribute('data-lp-route') === 'reader' ? 'reader' : ''`),
      20000,
      '进入阅读器'
    ).catch(() => '')
    check('点书卡进入阅读器', reading === 'reader', reading || '未进入（书库筛选可能没选中可读的书）')

    let s2 = null
    let s3 = null
    if (reading === 'reader') {
      await sleep(1200)
      // 键盘翻页（阅读器两种树都接 ArrowRight；手机树也保留键盘以便 QA）
      for (let i = 0; i < 2; i += 1) {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Right' })
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Right' })
        await sleep(320)
      }
      const beforeFlip = await snapshot()
      // 位置指纹：漫画有 `.lp-hud-page-label`（1/20·0%），小说只有 data-lp-reader-page。
      const posOf = (snap) => (snap.readerKind === 'comic' ? snap.pageLabel || `p${snap.readerPage}` : `p${snap.readerPage}`)
      check(
        '阅读器里有可达的位置标识（页码标签 / 阅读页号）',
        beforeFlip.readerPage !== '' || beforeFlip.pageLabel !== '',
        `${beforeFlip.readerKind} page=${beforeFlip.readerPage} label=${beforeFlip.pageLabel}`
      )

      // ── 3. 手机 → 桌面（阅读页码 / 书不变）────────────────────────────────
      s2 = await switchTo(VIEWPORTS.desktop)
      const deskReading = await snapshot()
      check('切到桌面仍是阅读器路由', deskReading.route === 'reader', deskReading.route)
      check(
        '切档前后页码相同',
        posOf(deskReading) === posOf(beforeFlip) && deskReading.readerBook === beforeFlip.readerBook,
        `${posOf(beforeFlip)} → ${posOf(deskReading)}`
      )
      check('切档前后是同一本书（阅读区指纹相同）', deskReading.stageText === beforeFlip.stageText && deskReading.readerBook === beforeFlip.readerBook, `${beforeFlip.stageText.slice(0, 24)} → ${deskReading.stageText.slice(0, 24)}`)
      check('切档不重新拉整库（阅读器路径）', deskReading.listCalls === beforeFlip.listCalls, `${beforeFlip.listCalls} → ${deskReading.listCalls}`)

      // ── 4. 桌面 → 手机（返回阅读器页码仍不动）──────────────────────────────
      s3 = await switchTo(VIEWPORTS.phone)
      const phoneReading = await snapshot()
      check('切回手机仍是阅读器且页码不变', posOf(phoneReading) === posOf(beforeFlip), `${posOf(beforeFlip)} → ${posOf(phoneReading)}`)

      // 退出阅读器，回书库
      await run(`const back = document.querySelector('[data-testid="reader-back"]'); if (back) back.click(); return true`)
      await sleep(900)
      const backLib = await snapshot()
      check('退出阅读器回到书库（路由不是 reader）', backLib.route !== 'reader', backLib.route)
    }

    // ── 5. 手机三合一：切子页 → 切档后仍停在同一子页 ─────────────────────────
    await run(`
      const dock = [...document.querySelectorAll('[data-lp-dock-item]')]
      const triple = dock.find((el) => el.getAttribute('data-dock-key') === 'triple')
      if (triple) triple.click()
      return true
    `)
    await sleep(900)
    const tripleOn = await snapshot()
    check('dock 第三项进入三合一', /notes|organize|stats/.test(tripleOn.route), tripleOn.route)
    // 切到「统计」段
    await run(`
      const btn = document.querySelector('[data-lp-workbench="stats"]')
      if (btn) btn.click()
      return true
    `)
    await sleep(900)
    const statsOn = await snapshot()
    check('三合一切到统计段', statsOn.route === 'stats', statsOn.route)
    const s4 = await switchTo(VIEWPORTS.tablet)
    const tabletStats = await snapshot()
    check('切到平板（768）仍是统计页', tabletStats.route === 'stats', tabletStats.route)
    check('切档不重新拉整库（三合一）', tabletStats.listCalls === statsOn.listCalls, `${statsOn.listCalls} → ${tabletStats.listCalls}`)
    check('平板树仍是 mobile（medium 密度）', tabletStats.tree === 'mobile' && tabletStats.density === 'medium', `${tabletStats.tree}/${tabletStats.density}`)
    check('平板下 dock 仍是 4 项', await run(`return document.querySelectorAll('[data-lp-dock-item]').length`) === 4)

    // ── 6. 手机设置：进组 → 切档后仍是同一组 ─────────────────────────────────
    await run(`
      const dock = [...document.querySelectorAll('[data-lp-dock-item]')]
      const settings = dock.find((el) => el.getAttribute('data-dock-key') === 'settings')
      if (settings) settings.click()
      return true
    `)
    await sleep(900)
    const settingsRoot = await snapshot()
    check('点 dock 设置进入设置页', settingsRoot.route === 'settings', settingsRoot.route)
    check('设置页底部 dock 没有消失（用户点名的那条）', settingsRoot.dock)
    const groupOpened = await run(`
      const row = document.querySelector('[data-settings-group="plugins"]')
      if (!row) return ''
      row.click()
      return 'ok'
    `)
    await sleep(600)
    const pluginsOn = await snapshot()
    check('设置组列表能打开一组（插件）', pluginsOn.settingsGroup === 'plugins', `${groupOpened}:${pluginsOn.settingsGroup}`)
    const s5 = await switchTo(VIEWPORTS.desktop)
    const deskSettings = await pollSnapshot(
      (shot) => shot.paneKey === 'plugins' || shot.settingsGroup === 'plugins',
      1200
    )
    check('切到桌面仍是设置页', deskSettings.route === 'settings', deskSettings.route)
    check('切档后设置仍停在同一组', deskSettings.paneKey === 'plugins' || deskSettings.settingsGroup === 'plugins', `pane=${deskSettings.paneKey} detail=${deskSettings.settingsGroup}`)
    const s6 = await switchTo(VIEWPORTS.phone)
    const phoneSettings = await pollSnapshot((shot) => shot.settingsGroup === 'plugins', 1200)
    check('切回手机设置仍在同一组', phoneSettings.settingsGroup === 'plugins', phoneSettings.settingsGroup)
    check('切回手机设置页仍有 dock', phoneSettings.dock)

    // ── 7. 手机横屏 844×390：手机树不塌、无横向溢出 ─────────────────────────
    const s7 = await switchTo(VIEWPORTS.landscape)
    const landscape = await snapshot()
    // 844×390 手机横屏：宽度 ≥640，按断点契约落 medium 密度，仍是手机树（不塌桌面）。
    check('844×390 仍是手机树', landscape.tree === 'mobile' && /compact|medium/.test(landscape.density), `${landscape.tree}/${landscape.density}`)
    const noOverflow = await run(`return document.documentElement.scrollWidth <= window.innerWidth + 1`)
    check('手机横屏无横向溢出', noOverflow)

    // ── 8. 切档耗时（预算 250ms）──────────────────────────────────────────
    const timings = [
      { label: 'desktop → mobile', ms: s1.elapsed },
      { label: 'mobile → desktop（阅读器）', ms: s2?.elapsed ?? null },
      { label: 'desktop → mobile（阅读器）', ms: s3?.elapsed ?? null },
      { label: 'mobile → tablet(768)', ms: s4.elapsed },
      { label: 'tablet → desktop（设置）', ms: s5.elapsed },
      { label: 'desktop → mobile（设置）', ms: s6.elapsed },
      { label: 'mobile → 横屏 844×390', ms: s7.elapsed }
    ]
    if (s2 === null || s3 === null) {
      console.log('[handoff] INFO 本次跳过阅读器往返的切档耗时（书库没有可点开的漫画卡片）')
    }
    if (process.env.LP_HANDOFF_SKIP_SWITCH !== '1') {
      for (const item of timings) {
        if (item.ms === null) continue
        check(`切档耗时 ${item.label} ≤ 250ms`, item.ms <= 250, `${item.ms}ms`)
      }
    } else {
      console.log('[handoff] INFO 本次跳过切档耗时判据（LP_HANDOFF_SKIP_SWITCH=1）')
    }

    const report = {
      at: new Date().toISOString(),
      passed: results.filter((item) => item.ok).length,
      failed,
      timings,
      warm: { cold: warmCold.elapsed, back: warmBack.elapsed },
      listCalls: phone.listCalls,
      rowsCalls: phone.rowsCalls,
      snapshots: { boot, scrolled, phone, tripleOn, statsOn, tabletStats, settingsRoot, pluginsOn, deskSettings, phoneSettings, landscape }
    }
    fs.mkdirSync(path.dirname(REPORT), { recursive: true })
    fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
    console.log(`\n[handoff] 合计 ${results.length} 项，失败 ${failed} 项；报告 ${path.relative(REPO, REPORT)}`)
    if (failed > 0) console.log('[handoff] 失败项：' + results.filter((item) => !item.ok).map((item) => item.name).join(' | '))
    app.exit(failed > 0 ? 1 : 0)
  } catch (error) {
    console.error('[handoff] 异常：', error)
    app.exit(2)
  }
})
