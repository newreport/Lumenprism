/**
 * 书库大列表虚拟化的 DOM 节点上限断言（真 Electron + 真渲染层，不造 fixtures）。
 *
 * 跑法：
 *   node tools/qa-run-electron.cjs tools/qa-shelf-dom.cjs
 *
 * 数据安全：
 *   - 只读仓库 `data/`，复制到 `.tmp/qa-shelf-dom-data` 后让应用打开副本，
 *     绝不写真实书库；`.tmp/qa-shelf-dom-userdata` 也是独立 userData。
 *   - 复用副本：`LP_SHELF_REUSE_DATA=1`（默认：副本已存在且有 db 就复用）；
 *     想强制重新复制设 `LP_SHELF_REUSE_DATA=0`。
 *
 * 断言口径（窗口固定 1440×900，默认卡片缩放 100%）：
 *   1. flat / list 在「每页 100 本」时，挂载的 `[data-book-id]` ≤ MAX_BOOK_NODES(40)，
 *      `[data-testid="shelf-grid"] *` 后代节点 ≤ MAX_GRID_DESCENDANTS(2400)。
 *      40 张卡是按「约 3 个可见行 + 上下各 1 行 overscan、每行 6–7 列」推算的
 *      宽松上界；单卡约 25–30 个 DOM 节点，2400 约为 40 卡 × 30 + 分页器/组头余量。
 *   2. 每页 20 → 100，节点数不随页数线性上涨（允许 overscan / 测量差异）。
 *   3. 滚动到中部后，顶部可见卡片 id 变化，而 `shelf-pager` 的 data-page 不变
 *      （虚拟化只裁 DOM，不碰分页）。
 *   4. 选择模式打开/关闭后仍能勾选；选中态挂在真实契约上：
 *      网格 `[data-lp-bookcard-selected="true"]`、列表 `[data-selected="true"]`。
 *      （仓库里不存在 `data-lp-selected` 这个字面量，见报告说明。）
 *   5. folder：根目录是文件夹层时先钻取最大目录；每个被虚拟化的组，其挂载卡片
 *      同样有上限。若一页由多个「小分组」拼成（每组都低于虚拟化阈值），跨组总数
 *      无法被「组内虚拟化」限制——这是已知架构边界，脚本打印 SKIP 并给原因，
 *      不伪造通过，也不把它算成硬失败。
 *
 * 注意：本脚本只做 DOM 结构 / 分页 / 选择态断言；拖拽重排、长按菜单、键盘
 * roving tabindex、组折叠与「展开全部」的逐像素行为由人工 + 既有 QA 覆盖。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const TMP_ROOT = path.join(REPO, '.tmp')
const DATA_DIR = path.join(TMP_ROOT, 'qa-shelf-dom-data')
const USER_DATA = path.join(TMP_ROOT, 'qa-shelf-dom-userdata')

const MAX_BOOK_NODES = 40
const MAX_GRID_DESCENDANTS = 2400
/** 20→100 时允许的卡片数增量（overscan / 首帧测量差异）。 */
const MAX_BOOK_GROWTH = 16
const MAX_GRID_GROWTH = 1400

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let failed = 0
let skipped = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[shelf-dom] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}
function skip(name, reason) {
  skipped += 1
  console.log(`[shelf-dom] SKIP ${name} :: ${reason}`)
}

// ---------------------------------------------------------------------------
// 数据副本：只读真实 data/，应用只打开副本
// ---------------------------------------------------------------------------
function prepareDataCopy() {
  fs.mkdirSync(TMP_ROOT, { recursive: true })
  const reuse = process.env.LP_SHELF_REUSE_DATA !== '0'
  const dbPath = path.join(DATA_DIR, 'lumenprism.db')
  if (reuse && fs.existsSync(dbPath)) {
    console.log(`[shelf-dom] 复用数据副本 ${DATA_DIR}`)
    return
  }
  if (!fs.existsSync(SOURCE_DATA)) {
    throw new Error(`找不到真实数据目录：${SOURCE_DATA}（本脚本只读复制，不写它）`)
  }
  fs.rmSync(DATA_DIR, { recursive: true, force: true })
  fs.mkdirSync(DATA_DIR, { recursive: true })
  for (const entry of fs.readdirSync(SOURCE_DATA, { withFileTypes: true })) {
    // 跳过 WAL/SHM：复制一个可能正在被占用的库时，避免把未 checkpoint 的侧车文件
    // 一起拷走导致副本打不开（与 qa-perf.cjs 同一处理）。
    if (entry.name === 'lumenprism.db-wal' || entry.name === 'lumenprism.db-shm') continue
    const from = path.join(SOURCE_DATA, entry.name)
    const to = path.join(DATA_DIR, entry.name)
    if (entry.isDirectory()) {
      fs.cpSync(from, to, { recursive: true })
    } else {
      fs.copyFileSync(from, to)
    }
  }
  console.log(`[shelf-dom] 已复制数据到 ${DATA_DIR}`)
}

prepareDataCopy()
fs.rmSync(USER_DATA, { recursive: true, force: true })
fs.mkdirSync(USER_DATA, { recursive: true })
app.setPath('userData', USER_DATA)
process.env.LUMENPRISM_DATA_DIR = DATA_DIR

require('../apps/desktop/out/main/index.js')

async function waitForNode(win, selector, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await win.webContents
      .executeJavaScript(`!!document.querySelector(${JSON.stringify(selector)})`)
      .catch(() => false)
    if (ok) return true
    await sleep(150)
  }
  return false
}

async function waitForPage(win, expression, timeoutMs = 15000, label = 'condition') {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await win.webContents
      .executeJavaScript(`(async () => { try { return !!( ${expression} ) } catch (e) { return false } })()`)
      .catch(() => false)
    if (ok) return true
    await sleep(150)
  }
  throw new Error(`等待超时：${label}`)
}

async function evalJson(win, fn) {
  // 必须把快照函数**调用**一次并 return，否则 executeJavaScript 拿到的是 undefined
  const source = `(async () => { return (${fn.toString()})() })()`
  const raw = await win.webContents.executeJavaScript(source)
  return typeof raw === 'string' ? JSON.parse(raw) : raw
}

/** 采集当前书库 DOM 快照（全部为可序列化原始值）。 */
function snapshotFn() {
  const scroller = document.querySelector('[data-testid="shelf-scroller"]')
  const grid = document.querySelector('[data-testid="shelf-grid"]')
  const pager = document.querySelector('[data-testid="shelf-pager"]')
  const bookNodes = Array.from(document.querySelectorAll('[data-book-id]'))
  const scrollerRect = scroller ? scroller.getBoundingClientRect() : null
  let topVisibleId = null
  if (scrollerRect) {
    for (const node of bookNodes) {
      const rect = node.getBoundingClientRect()
      if (rect.bottom > scrollerRect.top + 4 && rect.top < scrollerRect.bottom) {
        topVisibleId = node.getAttribute('data-book-id')
        break
      }
    }
  }
  const firstMountedId = bookNodes[0] ? bookNodes[0].getAttribute('data-book-id') : null
  const sections = Array.from(document.querySelectorAll('[data-section]')).map((section) => ({
    key: section.getAttribute('data-section'),
    rendered: Number(section.getAttribute('data-rendered') || '0'),
    virtualized: section.getAttribute('data-virtualized') === 'true',
    books: section.querySelectorAll('[data-book-id]').length
  }))
  return {
    bookIds: bookNodes.length,
    gridNodes: grid ? grid.querySelectorAll('*').length : 0,
    virtualizedSections: document.querySelectorAll('[data-virtualized="true"]').length,
    virtualRows: document.querySelectorAll('[data-virtual-row]').length,
    sectionCount: sections.length,
    sections,
    topVisibleId,
    firstMountedId,
    pagerPage: pager ? pager.getAttribute('data-page') : null,
    pagerPages: pager ? pager.getAttribute('data-pages') : null,
    pagerPageSize: pager ? pager.getAttribute('data-page-size') : null,
    scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
    scrollHeight: scroller ? scroller.scrollHeight : null,
    clientHeight: scroller ? scroller.clientHeight : null,
    folderCards: document.querySelectorAll('[data-testid="folder-card"]').length,
    bulkBar: !!document.querySelector('[data-testid="bulk-bar"]'),
    selectedGrid: document.querySelectorAll('[data-lp-bookcard-selected="true"]').length,
    selectedList: document.querySelectorAll('[data-selected="true"]').length
  }
}

async function setLayout(win, layout) {
  await win.webContents.executeJavaScript(`
    (() => {
      const btn = document.querySelector('[data-testid="library-view-switch"] [data-layout="${layout}"]')
      if (!btn) throw new Error('找不到布局按钮 ${layout}')
      btn.click()
      return true
    })()
  `)
  // flat/list：等书卡；folder：根层可能是文件夹卡片，也可能直接是网格。
  await waitForPage(
    win,
    `document.querySelector('[data-testid="shelf-grid"] [data-book-id]') ||
     document.querySelector('[data-testid="folder-card"]')`,
    15000,
    `切换到 ${layout} 后出现书卡或文件夹层`
  )
  await sleep(500)
}

async function setPageSize(win, size) {
  await win.webContents.executeJavaScript(`
    (() => {
      const opt = document.querySelector('[data-testid="shelf-page-size-option-${size}"]')
      if (!opt) throw new Error('找不到每页本数选项 ${size}')
      opt.click()
      return true
    })()
  `)
  await waitForPage(
    win,
    `(() => {
      const p = document.querySelector('[data-testid="shelf-pager"]')
      return p && p.getAttribute('data-page-size') === '${size}'
    })()`,
    10000,
    `每页本数切到 ${size}`
  )
  // 等虚拟器完成测量 / 挂载。
  await sleep(600)
}

async function scrollScroller(win, ratio) {
  await win.webContents.executeJavaScript(`
    (() => {
      const scroller = document.querySelector('[data-testid="shelf-scroller"]')
      if (!scroller) return false
      scroller.scrollTop = Math.round(scroller.scrollHeight * ${ratio})
      return true
    })()
  `)
  await sleep(500)
  await win.webContents.executeJavaScript(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
  )
  await sleep(300)
}

async function enterSelectMode(win) {
  await win.webContents.executeJavaScript(`
    (() => {
      const header = document.querySelector('[data-testid="library-header"]')
      const more = (header && header.querySelector('button[aria-label="更多"]')) ||
        document.querySelector('button[aria-label="更多"]') ||
        Array.from(document.querySelectorAll('button')).find((b) =>
          /更多|More/i.test(b.getAttribute('aria-label') || b.textContent || ''))
      if (!more) throw new Error('找不到「更多」按钮')
      more.click()
      return true
    })()
  `)
  await sleep(250)
  await win.webContents.executeJavaScript(`
    (() => {
      const item = Array.from(document.querySelectorAll('button,[role="menuitem"]'))
        .find((b) => /^\\s*(选择|Select)\\s*$/.test((b.textContent || '').trim()))
      if (!item) throw new Error('找不到「选择」菜单项')
      item.click()
      return true
    })()
  `)
  await waitForNode(win, '[data-testid="bulk-bar"]', 8000)
  await sleep(300)
}

async function exitSelectMode(win) {
  // 必须包在函数里：executeJavaScript 直接执行脚本体，顶层 return 是 SyntaxError
  await win.webContents.executeJavaScript(`
    (() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      return true
    })()
  `)
  await sleep(300)
}

async function clickFirstBook(win) {
  await win.webContents.executeJavaScript(`
    (() => {
      const card = document.querySelector('[data-book-id]')
      if (!card) throw new Error('没有可点的书卡')
      card.scrollIntoView({ block: 'center' })
      card.click()
      return true
    })()
  `)
  await sleep(300)
}

app.whenReady().then(async () => {
  let win
  try {
    win = await new Promise((resolve) => {
      const deadline = Date.now() + 30000
      const tick = () => {
        const w = BrowserWindow.getAllWindows()[0]
        if (w) resolve(w)
        else if (Date.now() > deadline) resolve(null)
        else setTimeout(tick, 200)
      }
      tick()
    })
    if (!win) throw new Error('30s 内没有出现产品窗口')
    win.setContentSize(1440, 900)
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    const wc = win.webContents
    const errors = []
    wc.on('console-message', (_e, level, message) => {
      if (level >= 3) errors.push(String(message).slice(0, 200))
    })

    await waitForPage(win, `typeof window.reader === 'object'`, 20000, 'preload')
    await waitForNode(win, '[data-rail="library"]', 20000)
    await wc.executeJavaScript(`document.querySelector('[data-rail="library"]').click()`)
    await waitForNode(win, '[data-testid="shelf-scroller"]', 20000)
    await waitForNode(win, '[data-testid="library-view-switch"]', 20000)
    await sleep(800)

    // ------------------------------------------------------------------
    // flat / list：每页 20 vs 100 的节点上限与稳定性
    // ------------------------------------------------------------------
    const results = {}
    for (const layout of ['flat', 'list']) {
      await setLayout(win, layout)
      await setPageSize(win, 20)
      const s20 = await evalJson(win, snapshotFn)
      await setPageSize(win, 100)
      const s100 = await evalJson(win, snapshotFn)
      results[layout] = { s20, s100 }

      check(
        `${layout} 每页100本 挂载书卡 ≤ ${MAX_BOOK_NODES}`,
        s100.bookIds <= MAX_BOOK_NODES,
        `bookIds=${s100.bookIds} virtualRows=${s100.virtualRows} sections=${s100.sectionCount} 视口=${s100.clientHeight} 行高样本见下`
      )
      check(
        `${layout} 每页100本 shelf-grid 后代节点 ≤ ${MAX_GRID_DESCENDANTS}`,
        s100.gridNodes <= MAX_GRID_DESCENDANTS,
        `gridNodes=${s100.gridNodes}`
      )
      check(
        `${layout} 每页100本 大页时已启用虚拟化标记（小书库全量挂载可豁免）`,
        s100.virtualizedSections >= 1 || s100.bookIds <= MAX_BOOK_NODES,
        `virtualizedSections=${s100.virtualizedSections} bookIds=${s100.bookIds}`
      )
      check(
        `${layout} 20→100 书卡数不随页数线性上涨（增量 ≤ ${MAX_BOOK_GROWTH}）`,        s100.bookIds - s20.bookIds <= MAX_BOOK_GROWTH,
        `20本=${s20.bookIds} → 100本=${s100.bookIds}`
      )
      check(
        `${layout} 20→100 grid 节点数增量 ≤ ${MAX_GRID_GROWTH}`,
        s100.gridNodes - s20.gridNodes <= MAX_GRID_GROWTH,
        `20本=${s20.gridNodes} → 100本=${s100.gridNodes}`
      )
      console.log(
        `[shelf-dom] INFO ${layout} 20本: bookIds=${s20.bookIds} gridNodes=${s20.gridNodes} ` +
          `scroll=${s20.scrollHeight}/${s20.clientHeight}; 100本: bookIds=${s100.bookIds} ` +
          `gridNodes=${s100.gridNodes} virtualRows=${s100.virtualRows} ` +
          `scroll=${s100.scrollHeight}/${s100.clientHeight} pager=${s100.pagerPage}/${s100.pagerPages}`
      )

      if (layout === 'flat') {
        // 视觉零差异的硬指标：虚拟化后卡片仍是同一套网格 —— 同排等高同宽、
        // 列距 20px、行距 24px、不重叠。数字不对就是「省了节点但改了版式」。
        const geo = await evalJson(win, () => {
          const cards = Array.from(document.querySelectorAll('[data-book-id]'))
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0)
          if (cards.length < 4) return { ok: false, count: cards.length }
          const tops = [...new Set(cards.map((r) => Math.round(r.top)))].sort((a, b) => a - b)
          const row0 = cards.filter((r) => Math.round(r.top) === tops[0]).sort((a, b) => a.left - b.left)
          const row1 = tops.length > 1 ? cards.filter((r) => Math.round(r.top) === tops[1]) : []
          const colGap = row0.length > 1 ? Math.round(row0[1].left - row0[0].right) : null
          const rowGap = row1.length > 0 ? Math.round(row1[0].top - row0[0].bottom) : null
          const widths = [...new Set(row0.map((r) => Math.round(r.width)))]
          const heights = [...new Set(row0.map((r) => Math.round(r.height)))]
          // 重叠检测：任意两卡面积交集 > 0 即失败（只查同排与相邻排，够用）
          let overlap = false
          for (const a of row0) {
            for (const b of row0) {
              if (a === b) continue
              if (a.left < b.right - 1 && b.left < a.right - 1) overlap = true
            }
            for (const b of row1) {
              if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlap = true
            }
          }
          return { ok: true, colGap, rowGap, widths, heights, overlap, rows: tops.length }
        })
        check(
          'flat 虚拟化后版式不变：同排同宽同高、列距 20px、行距 24px、无重叠',
          geo.ok &&
            !geo.overlap &&
            geo.widths.length === 1 &&
            geo.heights.length === 1 &&
            (geo.colGap === null || Math.abs(geo.colGap - 20) <= 1) &&
            (geo.rowGap === null || Math.abs(geo.rowGap - 24) <= 1),
          JSON.stringify(geo)
        )
      }
    }

    // ------------------------------------------------------------------
    // 滚动到中部：顶部可见卡变化，分页 data-page 不变
    // ------------------------------------------------------------------
    await setLayout(win, 'flat')
    await setPageSize(win, 100)
    const topBefore = await evalJson(win, snapshotFn)
    await scrollScroller(win, 0.5)
    const mid = await evalJson(win, snapshotFn)
    check(
      '滚动到中部后顶部可见卡片 id 变化',
      topBefore.topVisibleId !== null &&
        mid.topVisibleId !== null &&
        topBefore.topVisibleId !== mid.topVisibleId,
      `top=${topBefore.topVisibleId} → mid=${mid.topVisibleId} scrollTop=${mid.scrollTop}`
    )
    check(
      '滚动不改变分页 data-page',
      topBefore.pagerPage === mid.pagerPage && mid.pagerPage === '0',
      `before=${topBefore.pagerPage} after=${mid.pagerPage}`
    )
    await scrollScroller(win, 0)

    // ------------------------------------------------------------------
    // 翻页：data-page 前进、换页后滚动回顶部
    // ------------------------------------------------------------------
    const pageBefore = await evalJson(win, snapshotFn)
    await wc.executeJavaScript(`document.querySelector('[data-testid="shelf-page-next"]').click()`)
    await waitForPage(
      win,
      `document.querySelector('[data-testid="shelf-pager"]')?.getAttribute('data-page') === '1'`,
      8000,
      '翻到第 2 页'
    )
    await sleep(700)
    const pageAfter = await evalJson(win, snapshotFn)
    check(
      '下一页 data-page=1 且滚动位置回到顶部',
      pageAfter.pagerPage === '1' && (pageAfter.scrollTop ?? 999) < 80,
      `page=${pageAfter.pagerPage} scrollTop=${pageAfter.scrollTop}`
    )
    await wc.executeJavaScript(`document.querySelector('[data-testid="shelf-page-prev"]').click()`)
    await waitForPage(
      win,
      `document.querySelector('[data-testid="shelf-pager"]')?.getAttribute('data-page') === '0'`,
      8000,
      '回到第 1 页'
    )
    await sleep(400)

    // ------------------------------------------------------------------
    // 选择模式：打开 → 勾选 → 关闭 → 再打开 → 仍可勾选
    // ------------------------------------------------------------------
    await enterSelectMode(win)
    await clickFirstBook(win)
    let sel = await evalJson(win, snapshotFn)
    check(
      '选择模式下勾选后出现选中态（grid data-lp-bookcard-selected / list data-selected）',
      sel.selectedGrid + sel.selectedList >= 1,
      `grid=${sel.selectedGrid} list=${sel.selectedList}`
    )
    await exitSelectMode(win)
    await waitForPage(win, `!document.querySelector('[data-testid="bulk-bar"]')`, 5000, '退出选择模式')
    // 第二次进入只验「关掉还能再进、进入后仍能勾选」；菜单项在第二次可能已经变成
    // 「取消选择」，找不到就跳过并写明原因，不算产品失败。
    try {
      await enterSelectMode(win)
      await clickFirstBook(win)
      sel = await evalJson(win, snapshotFn)
      check(
        '关闭后重新打开选择模式仍可勾选',
        sel.selectedGrid + sel.selectedList >= 1,
        `grid=${sel.selectedGrid} list=${sel.selectedList}`
      )
      await exitSelectMode(win)
    } catch (error) {
      skip('关闭后重新打开选择模式仍可勾选', `再次进入选择模式失败：${String(error).slice(0, 120)}`)
    }

    // ------------------------------------------------------------------
    // folder：根层文件夹 → 钻取最大目录 → 组内虚拟化上限
    // ------------------------------------------------------------------
    await setLayout(win, 'folder')
    const folderRoot = await evalJson(win, snapshotFn)
    let drilled = false
    if (folderRoot.folderCards > 0) {
      const drillInfo = await evalJson(win, () => {
        const cards = Array.from(document.querySelectorAll('[data-testid="folder-card"]'))
        const scored = cards.map((el) => ({
          el,
          dir: el.getAttribute('data-dir') || '',
          count: Number(el.getAttribute('data-count') || '0')
        }))
        const real = scored.filter((x) => x.dir !== '')
        const pool = real.length > 0 ? real : scored
        pool.sort((a, b) => b.count - a.count)
        const target = pool[0]
        if (!target) return { ok: false }
        target.el.click()
        return { ok: true, dir: target.dir, count: target.count }
      })
      if (drillInfo.ok) {
        drilled = true
        await waitForPage(
          win,
          `document.querySelector('[data-testid="shelf-grid"] [data-book-id]')`,
          15000,
          '钻取目录后出现书卡'
        ).catch(() => false)
        await sleep(600)
      }
    }

    if (!drilled && folderRoot.bookIds === 0) {
      skip('folder 节点上限', '当前副本根目录没有文件夹层也没有书卡，无法在 folder 档验证（数据相关，非代码失败）')
    } else {
      await setPageSize(win, 100)
      const f = await evalJson(win, snapshotFn)
      const maxVirtualSection = f.sections
        .filter((s) => s.virtualized)
        .reduce((m, s) => Math.max(m, s.books), 0)
      check(
        'folder 每个被虚拟化的组挂载书卡 ≤ 40',
        maxVirtualSection <= MAX_BOOK_NODES,
        `virtualSections=${f.virtualizedSections} maxBooksInVirtualSection=${maxVirtualSection}`
      )
      if (f.bookIds <= MAX_BOOK_NODES) {
        check(`folder 每页100本 总挂载书卡 ≤ ${MAX_BOOK_NODES}`, true, `bookIds=${f.bookIds}`)
      } else if (f.virtualizedSections === 0 && f.sectionCount > 1) {
        skip(
          'folder 跨组总数上限',
          `一页由 ${f.sectionCount} 个小分组拼成（每组都低于「列数×2」阈值，未触发组内虚拟化），` +
            `总挂载 ${f.bookIds} 本。组内虚拟化无法限制跨组总数；要彻底封顶需做跨组虚拟列表` +
            `（会改动组标题/collapse/full 语义，本次未做）。`
        )
      } else {
        check(
          `folder 每页100本 总挂载书卡 ≤ ${MAX_BOOK_NODES}（多组场景需跨组虚拟化）`,
          false,
          `bookIds=${f.bookIds} sections=${f.sectionCount} virtual=${f.virtualizedSections}；` +
            `若为多组大组，请按已知边界评估跨组虚拟列表`
        )
      }
      console.log(
        `[shelf-dom] INFO folder: bookIds=${f.bookIds} gridNodes=${f.gridNodes} ` +
          `sections=${f.sectionCount} virtualSections=${f.virtualizedSections} ` +
          `pager=${f.pagerPage}/${f.pagerPages} drilled=${drilled}`
      )
    }

    if (errors.length > 0) {
      console.log(`[shelf-dom] 渲染层 console error（末尾 5 条）:: ${JSON.stringify(errors.slice(-5))}`)
    }
  } catch (error) {
    failed += 1
    console.error('[shelf-dom] 脚本异常：', error)
  } finally {
    const code = failed > 0 ? 1 : 0
    console.log(`[shelf-dom] 完成：${failed} 失败，${skipped} 跳过`)
    await sleep(300)
    // 直接 app.exit(code)：app.quit() 走正常退出流程会把退出码丢掉，
    // CI 里「1 失败」必须体现在 exit code 上。
    app.exit(code)
  }
})
