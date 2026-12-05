// 竖排（vrtl）端到端：真 Electron + 真构建产物，打开多章小说切到「竖排」，
// 逐页走一遍，验证每一段都完整落在某一页里（不劈段、不丢段）、页界贴着版心、
// 舞台只向右推进，再切回横排确认等距口径恢复。
//
// 前置：`npm run build` + `npm run qa6:prepare`（多章小说夹具在 .tmp/qa6-data）。
// 运行：`npm run qa:vertical`
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-vertical-userdata')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
}

for (const required of [QA_DATA, path.join(REPO, 'apps/desktop/out/main/index.js')]) {
  if (!fs.existsSync(required)) {
    console.error(`[qa-vertical] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}
try { fs.rmSync(QA_USERDATA, { recursive: true, force: true }) } catch { /* 让路 */ }
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

async function waitFor(wc, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await wc.executeJavaScript(expression).catch(() => null)
    if (v) return v
    await sleep(200)
  }
  return null
}

const openDirectionPanel = async (wc) => {
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-settings-toggle"]')?.click()`)
  const ready = await waitFor(wc, `document.querySelector('[data-testid="novel-direction-option"][data-direction="vrtl"]') !== null`)
  if (ready === null) throw new Error('阅读设置面板没有弹出方向选项')
}

app.whenReady().then(async () => {
  let win = null
  while (win === null) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win === null) await sleep(300)
  }
  const wc = win.webContents
  wc.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log('[renderer]', message.slice(0, 400))
  })
  wc.setBackgroundThrottling(false)
  win.show()
  win.setSize(1280, 800)
  await sleep(600)

  await waitFor(wc, `document.querySelectorAll('[data-book-card]').length >= 5`)
  const opened = await wc.executeJavaScript(`(() => {
    const card = [...document.querySelectorAll('[data-book-card]')].find((el) => (el.textContent || '').includes('测试小说 多章'))
    if (!card) return false
    card.click()
    return true
  })()`)
  check('打开多章小说', opened === true)
  await waitFor(wc, `document.querySelector('[data-testid="novel-scroller"]') !== null`)
  await sleep(500)
  // 切到翻页内核（记忆偏好可能是上下滚动）
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-flow-paged"]')?.click()`)
  await sleep(500)
  const ltrPages = await wc.executeJavaScript(
    `Number(document.querySelector('[data-lp-novel-flow]')?.getAttribute('data-lp-novel-pages') || 0)`
  )

  await openDirectionPanel(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-direction-option"][data-direction="vrtl"]').click()`)
  const vertical = await waitFor(wc, `document.querySelector('[data-lp-novel-writing="vertical"]') !== null ? true : null`)
  check('切到竖排后根节点标记为 vertical', vertical === true)
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-settings-toggle"]')?.click()`)
  await sleep(900)

  const info = await wc.executeJavaScript(`(() => {
    const root = document.querySelector('[data-lp-novel-writing]')
    const flow = document.querySelector('[data-testid="novel-vertical-flow"]')
    const content = flow && flow.firstElementChild
    const stage = document.querySelector('[data-lp-paged-stage]')
    const locked = document.querySelector('[data-testid="novel-flow-scroll"]')
    return {
      pages: Number(root.getAttribute('data-lp-novel-pages')),
      flowLocked: locked ? locked.disabled : null,
      flowMode: root.getAttribute('data-lp-novel-flow'),
      stageW: stage ? stage.getBoundingClientRect().width : -1,
      contentW: content ? content.getBoundingClientRect().width : -1,
      pad: flow ? parseFloat(getComputedStyle(flow).paddingLeft) : -1,
      columnProps: content ? content.style.columnWidth + content.style.columnGap : 'n/a',
      wm: content ? getComputedStyle(content).writingMode : null
    }
  })()`)
  console.log('INFO', JSON.stringify({ ...info, ltrPages }))
  check('竖排容器是 vertical-rl', info.wm === 'vertical-rl')
  check('竖排强制翻页内核', info.flowMode === 'paged')
  check('竖排下「上下滚动」按钮被禁用', info.flowLocked === true)
  check('行流不设 column-*（Chromium 的 vertical-rl 不横向分栏）', info.columnProps === '', info.columnProps)
  check(
    '行流容器 + 两侧页边 = 舞台宽（不被内容撑宽）',
    Math.abs(info.contentW + info.pad * 2 - info.stageW) < 1,
    [info.contentW, info.pad, info.stageW]
  )

  // 逐页走一遍：每页记录舞台 x 与「版心内最靠右的块右缘」；对每个块算出「完整可见」的页集合
  const audit = await wc
    .executeJavaScript(`(async () => { try {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const root = document.querySelector('[data-lp-novel-writing]')
    const scroller = document.querySelector('[data-testid="novel-scroller"]')
    const sr = scroller.getBoundingClientRect()
    const chapters = document.querySelector('[data-testid="novel-vertical-flow"]').firstElementChild.children
    // 标题 + 正文块：与 measureVerticalFlowItems 同一套遍历
    const flowItems = []
    for (const ch of chapters) {
      for (const child of ch.children) {
        if (child.getAttribute('data-novel-direction') !== null) for (const b of child.children) flowItems.push(b)
        else flowItems.push(child)
      }
    }
    const pages = Number(root.getAttribute('data-lp-novel-pages'))
    const seen = new Map(flowItems.map((el) => [el, []]))
    const xs = []
    const edges = []
    const goNext = () => document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="下一页"]')
    const pad = parseFloat(getComputedStyle(document.querySelector('[data-testid="novel-vertical-flow"]')).paddingLeft) || 24
    const innerLeft = sr.left + pad - 1
    const innerRight = sr.right - pad + 1
    const xOf = (text) => { const m = /translate3d.(-?[0-9.]+)px/.exec(text); return m === null ? null : Math.round(Number(m[1]) * 100) / 100 }
    for (let p = 0; p < pages; p += 1) {
      // 防死循环：翻页按钮若因布局/禁用不生效，原来会在这里无限等。
      let guard = 0
      while (Number(root.getAttribute('data-lp-novel-page')) < p && guard < pages + 3) {
        guard += 1
        goNext().click()
        await sleep(520)
      }
      if (Number(root.getAttribute('data-lp-novel-page')) < p) break
      // 等翻页补间真正落定（舞台的计算位移 == 目标位移）再量，避免量到半页
      for (let i = 0; i < 40; i += 1) {
        const st = document.querySelector('[data-lp-paged-stage]')
        const want = Number(xOf(st.style.transform))
        const have = new DOMMatrixReadOnly(getComputedStyle(st).transform).m41
        if (!(Math.abs(want - have) >= 0.01)) break
        await sleep(50)
      }
      await sleep(120)
      const stage = document.querySelector('[data-lp-paged-stage]')
      xs.push(xOf(stage.style.transform))
      let rightMost = -Infinity
      for (const el of flowItems) {
        const r = el.getBoundingClientRect()
        if (r.width <= 0.5) continue
        if (r.left >= innerLeft - 1 && r.right <= innerRight + 1) { seen.get(el).push(p); rightMost = Math.max(rightMost, r.right) }
      }
      edges.push(rightMost === -Infinity ? null : Math.round((rightMost - (sr.right - pad)) * 100) / 100)
    }
    const lost = []
    for (const el of flowItems) {
      const r = el.getBoundingClientRect()
      if (r.width <= 0.5 || seen.get(el).length > 0) continue
      if (r.width <= innerRight - innerLeft) lost.push((el.textContent || '').slice(0, 12))
    }
    return { pages, xs, edges, lost, items: flowItems.length, pageNow: Number(root.getAttribute('data-lp-novel-page')) }
  } catch (error) { return { thrown: String(error), stack: String(error && error.stack) } } })()`)
    .catch((error) => ({ error: String(error), stack: String(error && error.stack) }))
  console.log('AUDIT', JSON.stringify(audit))
  check('审计脚本自身无异常', audit.thrown === undefined && audit.error === undefined, audit.thrown ?? audit.error)
  check('页数 ≥ 2（多章小说一章排得下多页）', (audit.pages ?? 0) >= 2, audit.pages)
  check('舞台位移单调递增（向右翻页）', (audit.xs ?? []).every((x, i) => i === 0 || x > audit.xs[i - 1]), (audit.xs ?? []).slice(0, 8))
  check('第 0 页舞台原位', (audit.xs ?? [])[0] === 0, (audit.xs ?? [])[0])
  check('每一段都完整落在某一页里（不劈段、不丢段）', (audit.lost ?? []).length === 0, (audit.lost ?? []).slice(0, 5))
  check('每页最右一块的右缘都贴着版心右沿（整页不偏移）', (audit.edges ?? []).every((e) => e !== null && Math.abs(e) <= 1), audit.edges)
  check('逐页点到底后停在最后一页', audit.pageNow === audit.pages - 1, audit.pageNow)

  // 回到第 2 页截一张给肉眼复核（末页只剩一两段，看不出版式）
  await wc.executeJavaScript(`(() => { const b = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="上一页"]'); for (let i = 0; i < 99; i += 1) b.click() })()`)
  await sleep(500)
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="下一页"]').click()`)
  await sleep(900)
  const shot = await wc.capturePage()
  fs.writeFileSync(path.join(REPO, '.tmp', 'qa-vertical-page1.png'), shot.toPNG())

  // 切回横排：页数口径变化、恢复等距
  await openDirectionPanel(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-direction-option"][data-direction="ltr"]').click()`)
  await sleep(900)
  const back = await wc.executeJavaScript(`(() => {
    const root = document.querySelector('[data-lp-reader-kind="novel"]')
    return {
      writing: root.getAttribute('data-lp-novel-writing'),
      pages: Number(root.getAttribute('data-lp-novel-pages')),
      verticalFlow: document.querySelector('[data-testid="novel-vertical-flow"]') !== null
    }
  })()`)
  check('切回横排后竖排容器卸载', back.verticalFlow === false && back.writing === 'horizontal')
  check('横排页数回到等距口径', back.pages === ltrPages, [back.pages, ltrPages])

  const failed = results.filter((ok) => !ok).length
  console.log(`\n═══ qa:vertical：${results.length - failed} 通过 / ${failed} 失败 ═══`)
  app.exit(failed > 0 ? 1 : 0)
})
