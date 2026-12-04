/*
 * qa:book-library — B9 运行时验收（真实 Electron + qa6 沙箱）。
 *
 * 覆盖：
 *   1. 书评弹窗写入评分 / 阅读状态 / 书评，IPC 读回一致；
 *   2. 右键归档后书架隐藏，归档筛选能找回并取消归档；
 *   3. 全库检索 UI 能出结果并高亮命中词；
 *   4. Cover Flow / 书脊两种视图真的渲染；
 *   5. 手动排序与标签合并走 IPC 后落库。
 *
 * 只用 .tmp/qa6-* 沙箱，不碰正式 data/。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-book-library-userdata')
const QA_SRC = path.join(REPO, '.tmp', 'qa6-src')
const FIXTURE_A = path.join(QA_SRC, 'qa-b9-search-alpha.txt')
const FIXTURE_B = path.join(QA_SRC, 'qa-b9-search-beta.txt')
const NEEDLE = 'lumenprismneedle'

fs.writeFileSync(
  FIXTURE_A,
  ['第一章 起点', '', `这一段包含 ${NEEDLE} 作为检索目标。`, '', '后面还有普通内容。'].join('\n'),
  'utf8'
)
fs.writeFileSync(
  FIXTURE_B,
  ['第一章 另一本', '', '这本书没有那个词，只用来验证排序与归档。'].join('\n'),
  'utf8'
)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
  if (!ok) failures += 1
}

fs.rmSync(QA_USERDATA, { recursive: true, force: true })
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

async function waitFor(wc, expression, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await wc.executeJavaScript(expression).catch(() => null)
    if (value) return value
    await sleep(100)
  }
  return null
}

const clickTest = (wc, testId) =>
  wc.executeJavaScript(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]')
    if (!el) return false
    el.click()
    return true
  })()`)

async function reload(wc) {
  await wc.executeJavaScript(`window.location.reload(); true`)
  await sleep(900)
}

async function contextMenu(wc, bookId) {
  return wc.executeJavaScript(`(() => {
    const card = document.querySelector('[data-book-card="${bookId}"]')
    if (!card) return false
    const rect = card.getBoundingClientRect()
    card.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: Math.round(rect.left + 20),
      clientY: Math.round(rect.top + 20)
    }))
    return true
  })()`)
}

async function menuAction(wc, action) {
  const clicked = await wc.executeJavaScript(`(() => {
    const el = document.querySelector('[data-menu-action="${action}"]')
    if (!el) return false
    el.click()
    return true
  })()`)
  return clicked === true
}

async function setInput(wc, selector, value) {
  return wc.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return false
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
    setter.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
}

const setSelect = (wc, selector, value) =>
  wc.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)

app.whenReady().then(async () => {
  try {
    const win = await (async () => {
      const deadline = Date.now() + 30_000
      while (Date.now() < deadline) {
        const found = BrowserWindow.getAllWindows()[0] ?? null
        if (found !== null) return found
        await sleep(200)
      }
      throw new Error('窗口未创建')
    })()
    const wc = win.webContents
    wc.setBackgroundThrottling(false)
    win.show()
    win.setSize(1360, 860)
    await sleep(700)

    const sources = await wc.executeJavaScript(`window.reader.sources.list()`)
    const source = sources.find((item) => item.kind === 'local') ?? sources[0]
    if (!source) throw new Error('没有本地挂载源')
    await wc.executeJavaScript(`window.reader.library.scan(${JSON.stringify(source.id)})`)
    const books = await waitFor(
      wc,
      `window.reader.library.list().then((rows) => {
        const a = rows.find((row) => row.relPath === 'qa-b9-search-alpha.txt')
        const b = rows.find((row) => row.relPath === 'qa-b9-search-beta.txt')
        return a && b ? [a, b] : null
      })`,
      30_000
    )
    if (!books) throw new Error('B9 夹具未落库')
    const [alpha, beta] = books
    await reload(wc)
    // 目录视图默认可能停在根桶：先进入根目录，保证两张卡都在 DOM 里
    await wc.executeJavaScript(`(() => {
      const root = [...document.querySelectorAll('[data-testid="folder-card"]')]
        .find((el) => (el.getAttribute('data-dir') || '') === '')
      if (root) root.click()
      return true
    })()`)
    await sleep(500)

    // ── 1. 编辑信息：评分 / 阅读状态 / 书评 ──────────────────────────
    const menuOpened = await contextMenu(wc, alpha.id)
    const editClicked = menuOpened && (await menuAction(wc, 'edit-info'))
    const dialogReady = await waitFor(wc, `document.querySelector('[data-testid="book-info-save"]') !== null`)
    check('B9-1 打开书评弹窗', editClicked && dialogReady === true)
    await clickTest(wc, 'book-rating-4')
    const statusSet = await wc.executeJavaScript(`(() => {
      const el = document.querySelector('[data-testid="book-reading-status"]')
      if (!el) return false
      el.value = 'finished'
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()`)
    const reviewSet = await setInput(wc, '[data-testid="book-review"]', 'B9 QA 书评：节奏不错。')
    const saved = await clickTest(wc, 'book-info-save')
    const dialogClosed = await waitFor(wc, `document.querySelector('[data-testid="book-info-save"]') === null`)
    const edited = await waitFor(
      wc,
      `window.reader.library.get(${JSON.stringify(alpha.id)}).then((row) => row && row.rating === 4 && row.readingStatus === 'finished' && row.review === 'B9 QA 书评：节奏不错。')`,
      6000
    )
    check('B9-2 评分 / 阅读状态 / 书评落库', statusSet && reviewSet && saved && dialogClosed && edited === true)

    // ── 2. 归档 / 归档筛选 / 取消归档 ────────────────────────────────
    await contextMenu(wc, beta.id)
    const archived = await menuAction(wc, 'archive')
    const hidden = await waitFor(wc, `document.querySelector('[data-book-card="${beta.id}"]') === null`, 6000)
    const archivedRow = await waitFor(
      wc,
      `window.reader.library.get(${JSON.stringify(beta.id)}).then((row) => row && row.archived === true)`,
      6000
    )
    check('B9-3 右键归档后书架隐藏', archived && hidden && archivedRow === true)
    const filterOn = await clickTest(wc, 'filter-archived')
    const shown = await waitFor(wc, `document.querySelector('[data-book-card="${beta.id}"]') !== null`, 6000)
    check('B9-4 归档筛选找回被归档的书', filterOn && shown !== null)
    await contextMenu(wc, beta.id)
    const unarchived = await menuAction(wc, 'unarchive')
    const restoredRow = await waitFor(
      wc,
      `window.reader.library.get(${JSON.stringify(beta.id)}).then((row) => row && row.archived !== true)`,
      6000
    )
    check('B9-5 取消归档恢复', unarchived && restoredRow === true)
    await clickTest(wc, 'filter-archived')
    await sleep(500)

    // ── 3. 全库检索 UI ──────────────────────────────────────────────
    const searchOpened = await clickTest(wc, 'open-global-search')
    const inputReady = await waitFor(wc, `document.querySelector('[data-testid="global-search-input"]') !== null`)
    check('B9-6 打开全库搜索', searchOpened && inputReady !== null)
    if (inputReady) {
      await setInput(wc, '[data-testid="global-search-input"]', NEEDLE)
      await clickTest(wc, 'global-search-submit')
      const results = await waitFor(wc, `document.querySelector('[data-testid="global-search-results"]') !== null`, 30_000)
      const marks = await wc.executeJavaScript(`(() => {
        const root = document.querySelector('[data-testid="global-search-results"]')
        if (!root) return 0
        return [...root.querySelectorAll('mark')].filter((el) => el.textContent.toLowerCase().includes('lumenprismneedle')).length
      })()`)
      check('B9-7 全库检索出结果并高亮', results !== null && marks > 0, { marks })
    }

    // 关掉搜索弹窗：Escape
    await wc.executeJavaScript(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`)
    await sleep(400)

    // 归档筛选会退回第一层目录；再进根目录，才有书卡可切视图
    await wc.executeJavaScript(`(() => {
      const root = [...document.querySelectorAll('[data-testid="folder-card"]')]
        .find((el) => (el.getAttribute('data-dir') || '') === '')
      if (root) root.click()
      return true
    })()`)
    await sleep(600)

    // ── 4. 视图：Cover Flow / 书脊 ──────────────────────────────────
    const coverflowClicked = await wc.executeJavaScript(`(() => {
      const el = document.querySelector('[data-layout="coverflow"]')
      if (!el) return false
      el.click()
      return true
    })()`)
    const layoutDebug = await wc.executeJavaScript(`(() => ({
      layouts: [...document.querySelectorAll('[data-layout]')].map((el) => el.getAttribute('data-layout')),
      pressed: [...document.querySelectorAll('[data-layout]')].filter((el) => el.getAttribute('aria-pressed') === 'true').map((el) => el.getAttribute('data-layout')),
      coverflow: document.querySelector('[data-testid="coverflow-shelf"]') !== null,
      spine: document.querySelector('[data-testid="spine-shelf"]') !== null,
      cards: document.querySelectorAll('[data-book-card]').length,
      dialog: document.querySelector('[data-testid="global-search-dialog"]') !== null
    }))()`)
    console.log('INFO layout', JSON.stringify(layoutDebug))
    const coverflow = await waitFor(wc, `document.querySelector('[data-testid="coverflow-shelf"]') !== null`, 6000)
    const spineClicked = await wc.executeJavaScript(`(() => {
      const el = document.querySelector('[data-layout="spine"]')
      if (!el) return false
      el.click()
      return true
    })()`)
    const spine = await waitFor(wc, `document.querySelector('[data-testid="spine-shelf"]') !== null`, 6000)
    check('B9-8 Cover Flow 渲染', coverflowClicked && coverflow !== null)
    check('B9-9 书脊视图渲染', spineClicked && spine !== null)
    // 回到网格，别把用户设置留在书脊
    await wc.executeJavaScript(`(() => {
      const el = document.querySelector('[data-layout="grid"]')
      if (el) el.click()
      return true
    })()`)

    // ── 5. 批量打标签 + 撤销 ────────────────────────────────────────
    const bulkOpened = await clickTest(wc, 'bulk-toggle')
    const selectAll = await clickTest(wc, 'bulk-select-all')
    const tagOpened = await clickTest(wc, 'bulk-tag')
    const tagDialog = await waitFor(wc, `document.querySelector('[data-testid="bulk-tag-dialog"]') !== null`, 6000)
    // 用界面里已经存在的标签：直接走 IPC 新建不会刷新渲染层 tags，选项里根本没有它。
    const uiTagId = await wc.executeJavaScript(`(() => {
      const select = document.querySelector('[data-testid="bulk-tag-select"]')
      if (!select) return null
      const option = [...select.options].find((item) => item.value !== '')
      return option ? option.value : null
    })()`)
    const picked = await setSelect(wc, '[data-testid="bulk-tag-select"]', uiTagId ?? '')
    await waitFor(wc, `document.querySelector('[data-testid="bulk-tag-apply"]')?.disabled === false`, 4000)
    const applied = await clickTest(wc, 'bulk-tag-apply')
    const bulkDialogClosed = await waitFor(wc, `document.querySelector('[data-testid="bulk-tag-dialog"]') === null`, 6000)
    const undoButton = await waitFor(
      wc,
      `[...document.querySelectorAll('button')].find((el) => el.textContent.trim() === '撤销') ?? null`,
      6000
    )
    const afterAdd = await wc.executeJavaScript(`window.reader.library.get(${JSON.stringify(alpha.id)})`)
    const undoClicked = await wc.executeJavaScript(`(() => {
      const el = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === '撤销')
      if (!el) return false
      el.click()
      return true
    })()`)
    await sleep(500)
    const afterUndo = await wc.executeJavaScript(`window.reader.library.get(${JSON.stringify(alpha.id)})`)
    check(
      'B9-10 批量打标签可撤销',
      bulkOpened && selectAll && tagOpened && tagDialog !== null && picked && applied && bulkDialogClosed !== null &&
        undoButton !== null && uiTagId !== null && afterAdd.tagIds.includes(uiTagId) && undoClicked &&
        !afterUndo.tagIds.includes(uiTagId),
      {
        bulkOpened,
        selectAll,
        tagOpened,
        tagDialog: tagDialog !== null,
        picked,
        applied,
        dialogClosed: bulkDialogClosed !== null,
        uiTagId,
        undoButton: undoButton !== null,
        afterAdd: afterAdd.tagIds,
        undoClicked,
        afterUndo: afterUndo.tagIds
      }
    )

    // ── 6. 标签合并 / 手动排序 IPC ──────────────────────────────────
    const tagResult = await wc.executeJavaScript(`(async () => {
      const a = await window.reader.tags.create('B9 源', null)
      const b = await window.reader.tags.create('B9 目标', null)
      if (!a || !b) return null
      await window.reader.library.setTagOnBooks([${JSON.stringify(alpha.id)}], a.id, true)
      const merged = await window.reader.tags.merge(a.id, b.id)
      const row = await window.reader.library.get(${JSON.stringify(alpha.id)})
      return { merged, targetId: b.id, tagIds: row ? row.tagIds : [], tags: await window.reader.tags.list() }
    })()`)
    check(
      'B9-11 标签合并把书改挂目标',
      tagResult !== null &&
        tagResult.merged !== null &&
        tagResult.tagIds.includes(tagResult.targetId) &&
        tagResult.tags.every((tag) => tag.name !== 'B9 源'),
      tagResult && { tagIds: tagResult.tagIds, tags: tagResult.tags.map((tag) => tag.name) }
    )

    const reordered = await wc.executeJavaScript(`(async () => {
      const rows = await window.reader.library.list()
      const ids = rows.map((row) => row.id).reverse()
      await window.reader.library.reorder(ids)
      const after = await window.reader.library.list()
      return { ids, order: [...after].sort((a, b) => a.manualOrder - b.manualOrder).map((row) => row.manualOrder) }
    })()`)
    check(
      'B9-12 手动排序写序号',
      reordered.order.every((value, index) => value === index),
      reordered
    )

    // 清理夹具：先删库记录再删文件（B8 的 ENOENT 教训）
    if (alpha && beta) {
      await wc.executeJavaScript(
        `Promise.all([window.reader.library.deleteBook(${JSON.stringify(alpha.id)}), window.reader.library.deleteBook(${JSON.stringify(beta.id)})])`
      )
      await sleep(300)
    }
    fs.rmSync(FIXTURE_A, { force: true })
    fs.rmSync(FIXTURE_B, { force: true })
    await sleep(200)
    console.log(`RESULT ${failures === 0 ? 'PASS' : 'FAIL'} failures=${failures}`)
    app.exit(failures === 0 ? 0 : 1)
  } catch (error) {
    console.error('QA 异常：', error)
    try {
      fs.rmSync(FIXTURE_A, { force: true })
      fs.rmSync(FIXTURE_B, { force: true })
    } catch {
      /* ignore */
    }
    app.exit(1)
  }
})
