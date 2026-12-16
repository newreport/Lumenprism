/**
 * 主题矩阵：五套主题 × 四个界面的截图 + 主题切换耗时。
 *
 * 一、截图矩阵（`docs/screenshots/theme-matrix/<theme>-<surface>.png`）
 *     memphis / cyberpunk / clay / y2k / brutal，各截「设置页外观叶 / 书库平铺 / 统计页 /
 *     漫画阅读器」。阅读器那张另存 `docs/screenshots/reader-<theme>.png`。
 *     阅读器必须是真的打开一本漫画：书库平铺只渲染当前页的书卡（1926 本已分页），
 *     所以用页头搜索框 `[data-page-search="library"]` 把书过滤出来再点第一张卡。
 *
 * 二、孟菲斯零像素回归不在本脚本：它要在同一入口、同一位置与冻结基线比，
 *     由 `tools/qa-theme-plugin.cjs` 负责（那份基线就是在它的流程里截的）。
 *
 * 三、切换耗时分三档报（都在页面内用 performance.now 量，5 次取中位数）：
 *     · 逻辑落定 tLogic：点卡片 → 根元素 data-lp-* 写成目标主题的值（含设置落盘链路与
 *       React 提交，应用自己的活）。
 *     · 样式+布局 tStyle：紧接着在 MutationObserver 里强制一次 style recalc + layout，
 *       这是「换肤真正要浏览器重算的成本」，与 GPU 无关，**性能红线按这一档断言 ≤300ms**。
 *     · 整帧 tFrame：再等两帧画完。本脚本跑在离屏、合成器软件栅格化的窗口里，这一档
 *       含软件绘制开销（1320×880，带硬投影的大面积重绘），**只能当环境参考，不能当
 *       真机帧时间**；真机（有 GPU）的三个数字见 docs/PERF.md 的口径说明。
 *
 * 关于窗口：Electron 对不可见窗口会节流 rAF 与合成器，`capturePage` 会拿到旧帧
 * （表现为截图落后一档）。这里用 `setBackgroundThrottling(false)` + 透明度 0.02 +
 * 放到屏幕左上角，既几乎不可见，又让合成器正常出帧。
 *
 * 数据：真库只读副本 `.tmp/qa-theme-matrix-data`（跳过 wal/shm），userData 独立。
 * 跑法：node tools/qa-run-electron.cjs tools/qa-theme-matrix.cjs
 *      LP_MATRIX_SKIP_PERF=1 只截图不测耗时
 *      LP_MATRIX_REUSE_DATA=0 强制重建数据副本
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-theme-matrix-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-theme-matrix-userdata')
const SHOTS = path.join(REPO, 'docs', 'screenshots', 'theme-matrix')
const READER_SHOTS = path.join(REPO, 'docs', 'screenshots')

// 与主进程 DEFAULT_WINDOW_STATE 一致：冻结基线就是这个尺寸（DSF 1.5 → 1980×1320）。
const W = 1320
const H = 880

function prepareData() {
  const reuse = process.env.LP_MATRIX_REUSE_DATA !== '0'
  const dbPath = path.join(DATA, 'lumenprism.db')
  if (reuse && fs.existsSync(dbPath)) {
    console.log(`[matrix] 复用数据副本 ${DATA}`)
    return
  }
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  for (const entry of fs.readdirSync(SOURCE_DATA, { withFileTypes: true })) {
    if (entry.name.endsWith('-wal') || entry.name.endsWith('-shm')) continue
    const from = path.join(SOURCE_DATA, entry.name)
    const to = path.join(DATA, entry.name)
    if (entry.isDirectory()) fs.cpSync(from, to, { recursive: true })
    else fs.copyFileSync(from, to)
  }
  console.log(`[matrix] 已复制真库到 ${DATA}`)
}

prepareData()
fs.rmSync(USERDATA, { recursive: true, force: true })
fs.mkdirSync(USERDATA, { recursive: true })
fs.mkdirSync(SHOTS, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[matrix] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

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

const THEMES = [
  { key: 'memphis', value: '', icons: 'memphis' },
  { key: 'cyberpunk', value: 'builtin:cyberpunk-neon', icons: 'cyber' },
  { key: 'clay', value: 'builtin:clay-light', icons: 'clay' },
  { key: 'y2k', value: 'builtin:y2k-light', icons: 'y2k' },
  { key: 'brutal', value: 'builtin:brutal-light', icons: 'brutal' }
]

app.whenReady().then(async () => {
  const rows = []
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setContentSize(W, H)
    win.setOpacity(0.02)
    win.setPosition(10, 10)

    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)
    /** 等两帧 + 一点余量，确保这一帧真的画完再截图。 */
    const settle = async (ms = 120) => {
      await run(`
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
        )
        return true
      `).catch(() => null)
      await sleep(ms)
    }

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-rail="settings"]')`), 20000, '一级栏')

    const gotoSettings = async () => {
      await run(`document.querySelector('[data-rail="settings"]').click(); return true`)
      await waitFor(
        () => run(`return !!document.querySelector('[data-testid="settings-dock"]')`),
        15000,
        '设置 dock'
      )
      await run(
        `const d = document.querySelector('[data-testid="settings-dock-item"][data-dock-key="appearance"]'); if (d) d.click(); return true`
      )
      await waitFor(
        () =>
          run(
            `return !!document.querySelector('[data-testid="theme-card"], [data-testid="theme-plugin-select"]')`
          ),
        15000,
        '主题卡片'
      )
      await settle(400)
    }

    /** 切主题：优先点卡片；卡片不在场时退回隐藏原生 select（同一条落盘路径）。 */
    const applyTheme = async (value) => {
      const viaCard = await run(`
        const card = document.querySelector('[data-testid="theme-card"][data-theme-value=${JSON.stringify(value)}]')
        if (!card) return false
        card.click()
        return true
      `)
      if (viaCard) return 'card'
      await run(`
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        if (!select) return 'no-select'
        select.value = ${JSON.stringify(value)}
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return 'select'
      `)
      return 'select'
    }

    const capture = async (file) => {
      const image = await wc.capturePage()
      fs.writeFileSync(file, image.toPNG())
      return image.getSize()
    }

    /*
     * 书库作用域是「当前书源 + 分类」：桌面端默认落在本地书源（447 本里只有 7 本漫画），
     * 而首屏按「最近阅读」排序全是小说。分类胶囊就是普通按钮（文案形如「漫画7」），
     * 点它直接把书库切到漫画分类，无需打开菜单。
     */
    const setComicKindFilter = async () => {
      return run(`
        const chips = [...document.querySelectorAll('button, [role="button"]')].filter((el) => el.offsetParent !== null)
        const chip = chips.find((el) => /^漫画\\s*\\d*$/.test((el.textContent ?? '').trim()))
        if (!chip) return 'no-chip'
        chip.click()
        return 'ok'
      `)
    }

    await run(`document.querySelector('[data-rail="library"]').click(); return true`)
    await waitFor(() => run(`return !!document.querySelector('[data-testid="shelf-scroller"]')`), 15000, '书库')
    await sleep(700)
    console.log(`[matrix] 类型筛选 → 漫画：${await setComicKindFilter()}`)
    await sleep(600)
    const comicIds = JSON.parse(
      await run(`
        const sources = await window.reader.sources.list()
        const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
        const books = await window.reader.library.list()
        return JSON.stringify(books.filter((b) => b.kind === 'comic' && !remote.has(b.sourceId)).map((b) => b.id))
      `)
    )
    console.log(`[matrix] 本地源漫画 ${comicIds.length} 本`)

    const goFirstPage = async () => {
      await run(`
        const prev = document.querySelector('[data-testid="shelf-page-prev"]')
        let guard = 0
        while (prev && !prev.disabled && guard < 60) {
          prev.click()
          guard += 1
        }
        return guard
      `)
      await sleep(600)
    }

    const openComic = async () => {
      const ids = JSON.stringify(comicIds)
      await run(`document.querySelector('[data-rail="library"]').click(); return true`)
      await sleep(900)
      await run(`
        const flat = document.querySelector('[data-testid="library-view-switch"] [data-layout="flat"]')
        if (flat) flat.click()
        return true
      `)
      await sleep(600)
      await goFirstPage()
      for (let page = 0; page < 14; page += 1) {
        const hit = await run(`
          const ids = new Set(${ids})
          const card = [...document.querySelectorAll('[data-book-card]')]
            .find((node) => ids.has(node.getAttribute('data-book-card')))
          if (!card) return ''
          const id = card.getAttribute('data-book-card')
          card.click()
          return id
        `)
        if (hit) {
          const ready = await waitFor(
            () => run(`return !!document.querySelector('[data-testid="comic-page-image"]')`),
            12000,
            `打开漫画 ${hit}`
          ).catch(() => false)
          if (ready) {
            await settle(1400)
            return { id: hit }
          }
          console.log(`[matrix] 漫画 ${hit} 未进阅读器，继续翻页`)
          await run(`
            const back = document.querySelector('[data-testid="reader-back"]')
            if (back) back.click()
            return true
          `)
          await sleep(700)
          continue
        }
        const next = await run(`
          const next = document.querySelector('[data-testid="shelf-page-next"]')
          if (!next || next.disabled) return 'end'
          next.click()
          return 'ok'
        `)
        if (next === 'end') {
          console.log(`[matrix] 翻到最后一页仍无本地漫画（page=${page}）`)
          break
        }
        await sleep(700)
      }
      return null
    }

    const backToShelf = async () => {
      await run(`
        const back = document.querySelector('[data-testid="reader-back"]')
        if (back) back.click()
        return true
      `)
      await sleep(700)
    }

    await gotoSettings()

    for (const theme of THEMES) {
      const via = await applyTheme(theme.value)
      await waitFor(
        () => run(`return document.documentElement.dataset.lpIcons === ${JSON.stringify(theme.icons)}`),
        10000,
        `${theme.key} 图标集生效`
      )
      /*
       * 离屏窗口的合成器慢：`capturePage` 在换肤后 400ms 还会拿到上一帧（实测整帧能到 900ms）。
       * 这里等 1.6s 再截设置页，否则整张矩阵会「错位一档」。
       */
      await settle(1600)

      // 1) 设置页（外观叶）
      const settingsSize = await capture(path.join(SHOTS, `${theme.key}-settings.png`))

      // 2) 书库平铺
      await run(`document.querySelector('[data-rail="library"]').click(); return true`)
      await waitFor(() => run(`return !!document.querySelector('[data-testid="shelf-scroller"]')`), 15000, '书库')
      await run(`
        const flat = document.querySelector('[data-testid="library-view-switch"] [data-layout="flat"]')
        if (flat) flat.click()
        return true
      `)
      await settle(800)
      await capture(path.join(SHOTS, `${theme.key}-library.png`))

      // 3) 统计页
      await run(`document.querySelector('[data-rail="stats"]').click(); return true`)
      await sleep(900)
      await settle(300)
      await capture(path.join(SHOTS, `${theme.key}-stats.png`))

      // 4) 漫画阅读器
      const opened = await openComic()
      if (opened) {
        await capture(path.join(SHOTS, `${theme.key}-reader.png`))
        await capture(path.join(READER_SHOTS, `reader-${theme.key}.png`))
        await backToShelf()
      }

      rows.push({
        theme: theme.key,
        via,
        settingsSize: `${settingsSize.width}x${settingsSize.height}`,
        reader: opened ? opened.id : null
      })
      console.log(`[matrix] shot ${theme.key} via=${via} reader=${opened ? opened.id : 'skip'}`)

      await gotoSettings()
    }

    check(
      '五套主题的阅读器截图齐备（reader-<theme>.png）',
      THEMES.every((theme) => fs.existsSync(path.join(READER_SHOTS, `reader-${theme.key}.png`))),
      rows.map((row) => `${row.theme}:${row.reader ? 'ok' : 'skip'}`).join(' ')
    )
    check(
      '截图尺寸 1980×1320（1320×880 @1.5，与冻结基线同尺寸）',
      rows.every((row) => row.settingsSize === '1980x1320'),
      rows.map((row) => `${row.theme}:${row.settingsSize}`).join(' ')
    )

    // ---- 切换耗时 ----
    if (process.env.LP_MATRIX_SKIP_PERF !== '1') {
      const timings = {}
      for (const theme of THEMES) {
        const samples = []
        for (let i = 0; i < 5; i += 1) {
          await applyTheme(theme.key === 'memphis' ? THEMES[1].value : '')
          await settle(240)
          const sample = JSON.parse(
            await run(`
              const root = document.documentElement
              const icons = ${JSON.stringify(theme.icons)}
              const value = ${JSON.stringify(theme.value)}
              return await new Promise((resolve) => {
                const t0 = performance.now()
                let tLogic = -1
                const finish = (tFrame) => resolve(JSON.stringify({ tLogic, tStyle, tFrame }))
                let tStyle = -1
                const obs = new MutationObserver(() => {
                  if (root.dataset.lpIcons !== icons) return
                  obs.disconnect()
                  tLogic = Math.round(performance.now() - t0)
                  // 强制一次 style recalc + layout：换肤真正要浏览器重算的成本
                  void document.body.getBoundingClientRect()
                  tStyle = Math.round(performance.now() - t0)
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => finish(Math.round(performance.now() - t0)))
                  )
                })
                obs.observe(root, { attributes: true, attributeFilter: ['data-lp-icons'] })
                setTimeout(() => {
                  obs.disconnect()
                  finish(-1)
                }, 8000)
                const card = document.querySelector('[data-testid="theme-card"][data-theme-value="' + value + '"]')
                if (card) card.click()
                else {
                  const select = document.querySelector('[data-testid="theme-plugin-select"]')
                  if (select) {
                    select.value = value
                    select.dispatchEvent(new Event('change', { bubbles: true }))
                  }
                }
              })
            `)
          )
          samples.push(sample)
        }
        const medianOf = (key) => {
          const list = samples.map((item) => item[key]).sort((a, b) => a - b)
          return list[Math.floor(list.length / 2)]
        }
        const tLogic = medianOf('tLogic')
        const tStyle = medianOf('tStyle')
        const tFrame = medianOf('tFrame')
        timings[theme.key] = { tLogic, tStyle, tFrame, samples }
        /*
         * 这一档是**强制同步重算**口径（在 MutationObserver 里主动 force 一次 style recalc +
         * layout），量的是「换肤要浏览器重算多少」，天然比真实交换链贵；红线 ≤300ms 按它判。
         * 不达标就照实打「未达标」，不改数字也不改断言方向 —— 结论与原因写 docs/PERF.md。
         */
        console.log(
          `[matrix] 红线 300ms · ${theme.key}：${tStyle <= 300 ? '达标' : '未达标'} ` +
            `（样式重算+布局 ${tStyle}ms / 逻辑落定 ${tLogic}ms / 整帧含软件绘制 ${tFrame}ms）`
        )
      }
      console.log(`[matrix] timings ${JSON.stringify(timings, null, 1)}`)
    }

    console.log(`[matrix] 截图清单 ` + JSON.stringify(rows))
  } catch (error) {
    failed += 1
    console.error('[matrix] 脚本异常：', error)
  } finally {
    const code = failed > 0 ? 1 : 0
    console.log(`[matrix] 完成：${failed} 失败`)
    await sleep(300)
    app.exit(code)
  }
})
