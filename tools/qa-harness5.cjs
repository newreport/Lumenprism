/**
 * 运行时验收 · 第五组：视图模式 / 多级标签 / 合集 / 文件操作 / 排序方向 /
 * 侧栏折叠 / 缓存目录（非产品代码）。
 *
 * 跑的是真实产品主进程 + 真实渲染层，数据根指向 .tmp/qa5-data（沙箱副本），
 * 素材根指向 .tmp/qa5-src（fixtures 的复制品）。
 * 绝对不碰 H:\AICache\Lumenprism\data，也不碰 G:\sync 的真实书库。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// 必须在 require 产品代码之前设置
const QA_DATA = path.resolve(__dirname, '..', '.tmp', 'qa5-data')
process.env.LUMENPRISM_DATA_DIR = QA_DATA
const QA_USERDATA = path.resolve(__dirname, '..', '.tmp', 'qa5-userdata')
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)

const OUT = path.resolve(__dirname, '..', '.tmp')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log('[qa5]', ...a)

let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[qa5] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function shot(wc, name) {
  try {
    const img = await wc.capturePage()
    fs.writeFileSync(path.join(OUT, `${name}.png`), img.toPNG())
    log(`shot ${name}`)
  } catch (error) {
    log(`shot ${name} 失败`, String(error))
  }
}

/** 在渲染层里执行一段 JS，返回值 */
async function js(wc, code) {
  return wc.executeJavaScript(`(() => { ${code} })()`)
}

/** 按可见文字点一个按钮 */
async function clickText(wc, text, tag = 'button') {
  return js(
    wc,
    `
    const target = [...document.querySelectorAll(${JSON.stringify(tag)})].find((b) =>
      b.textContent.trim() === ${JSON.stringify(text)} || b.textContent.includes(${JSON.stringify(text)})
    )
    if (!target) return 'not-found'
    target.click()
    return 'clicked'
  `
  )
}

/** 点工具栏里的视图模式按钮（aria-label） */
async function clickViewMode(wc, label) {
  return js(
    wc,
    `
    const target = document.querySelector('button[aria-label=${JSON.stringify(label)}]')
    if (!target) return 'not-found'
    target.click()
    return 'clicked'
  `
  )
}

/** 读当前视图模式（哪个分段按钮是 aria-pressed=true） */
async function currentViewMode(wc) {
  return js(
    wc,
    `
    const group = document.querySelector('[role="group"][aria-label="视图模式"]')
    if (!group) return 'no-group'
    const active = [...group.querySelectorAll('button')].find((b) => b.getAttribute('aria-pressed') === 'true')
    return active ? active.getAttribute('aria-label') : 'none'
  `
  )
}

/** 读书架上的分组标题 */
async function groupHeaders(wc) {
  return js(
    wc,
    `
    return [...document.querySelectorAll('h2')].map((h) => h.textContent.trim()).filter((t) => t.length > 0)
  `
  )
}

async function cardCount(wc) {
  return js(wc, `return document.querySelectorAll('[data-book-card]').length`)
}

/** 数任意选择器命中的节点数（用 data-testid 定位，不猜结构） */
async function countOf(wc, selector) {
  return js(wc, `return document.querySelectorAll(${JSON.stringify(selector)}).length`)
}

/**
 * 读第一层的目录卡。
 *
 * 数字一律读 `data-count` / `data-bytes`（原始值），**不解析**卡片上的
 * `7.8 KB` 文案 —— 文案随 i18n 与格式化规则变（REQ-03.7 要走 Intl），
 * 解析它会让「统计算错了」和「单位换了」变成同一条红，白查半天。
 */
async function folderCards(wc) {
  return js(
    wc,
    `
    return [...document.querySelectorAll('[data-testid="folder-card"]')].map((el) => ({
      dir: el.getAttribute('data-dir') ?? '',
      count: Number(el.getAttribute('data-count')),
      bytes: Number(el.getAttribute('data-bytes')),
      text: el.textContent.trim()
    }))
  `
  )
}

/** 按 data-dir 精确点一张目录卡（不按文字模糊匹配） */
async function clickFolder(wc, dir) {
  return js(
    wc,
    `
    const el = [...document.querySelectorAll('[data-testid="folder-card"]')]
      .find((n) => (n.getAttribute('data-dir') ?? '') === ${JSON.stringify(dir)})
    if (!el) return 'not-found'
    el.click()
    return 'clicked'
  `
  )
}

/** 打开一本书的右键菜单 */
async function openMenu(wc, keyword) {
  return js(
    wc,
    `
    const cards = [...document.querySelectorAll('[data-book-card]')]
    const card = cards.find((c) => c.textContent.includes(${JSON.stringify(keyword)}))
    if (!card) return 'no-card'
    const rect = card.getBoundingClientRect()
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 30, clientY: rect.top + 30 }))
    return 'opened'
  `
  )
}

/** 侧栏按钮：优先按 aria-label / title 匹配，其次按文字 */
async function clickSidebar(wc, label) {
  return js(
    wc,
    `
    const buttons = [...document.querySelectorAll('aside button')]
    const target = buttons.find((b) => {
      const aria = b.getAttribute('aria-label')
      const title = b.getAttribute('title')
      const text = b.textContent.trim()
      if (aria === ${JSON.stringify(label)} || title === ${JSON.stringify(label)}) return true
      return text === ${JSON.stringify(label)} || text.includes(${JSON.stringify(label)})
    })
    if (!target) return 'not-found'
    target.click()
    return 'clicked'
  `
  )
}

/**
 * 面板按钮：标签/合集面板是 App 下的同级节点（不是 aside），
 * 用「包含指定 aria-label 的按钮」定位，比猜容器稳。
 */
async function clickPanelByLabel(wc, label) {
  return js(
    wc,
    `
    const target = [...document.querySelectorAll('button')].find((b) =>
      b.getAttribute('aria-label') === ${JSON.stringify(label)} || b.getAttribute('title') === ${JSON.stringify(label)}
    )
    if (!target) return 'not-found'
    target.click()
    return 'clicked'
  `
  )
}

/** 面板里的输入框：按 placeholder 精确定位（不限定在 aside 里） */
async function setPanelInput(wc, placeholder, value) {
  return js(
    wc,
    `
    const input = [...document.querySelectorAll('input')].find(
      (i) => i.getAttribute('placeholder') === ${JSON.stringify(placeholder)}
    )
    if (!input) return 'no-input'
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return 'typed'
  `
  )
}

/** 面板是否打开：面板根节点是 aside 的兄弟，靠「标题 h2」判断 */
async function panelHasHeading(wc, heading) {
  return js(
    wc,
    `
    const heads = [...document.querySelectorAll('h2')].map((h) => h.textContent.trim())
    return heads.includes(${JSON.stringify(heading)})
  `
  )
}

/** 用 native setter 写入受控 input 的值 */
async function setInput(wc, selector, value) {
  return js(
    wc,
    `
    const input = document.querySelector(${JSON.stringify(selector)})
    if (!input) return 'no-input'
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return 'typed'
  `
  )
}

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  try {
    await sleep(3200)
    const win = BrowserWindow.getAllWindows()[0]
    const wc = win.webContents
    // 窗口被遮挡时 Electron 节流 rAF，懒加载/滚动全靠它 —— 冒烟必须关掉
    wc.setBackgroundThrottling(false)
    win.setAlwaysOnTop(true, 'screen-saver')
    win.show()
    win.focus()
    await sleep(800)

    const rafOk = await wc.executeJavaScript(
      `new Promise((resolve) => { const t = setTimeout(() => resolve('raf-timeout'), 2000); requestAnimationFrame(() => { clearTimeout(t); resolve('raf-ok') }) })`
    )
    check('rAF 正常触发（窗口未被节流）', rafOk === 'raf-ok', String(rafOk))

    /* ── ① 四种视图模式 ─────────────────────────────────────────── */
    // 沙箱只有一个源，先选中它
    await clickSidebar(wc, '沙箱')
    await sleep(2200)
    // ⚠️ 「书架装载好了吗」必须是「书卡 + 目录卡」合计，只数 [data-book-card]
    // 会假红：视图模式持久化在 settings.json 里，上次若是停在目录视图，
    // 第一层**一张书卡都没有**（REQ-02.7 的正确行为）。实测踩过：0 张卡。
    const initialBooks = await cardCount(wc)
    const initialFolders = await countOf(wc, '[data-testid="folder-card"]')
    check(
      '沙箱源已加载书架',
      initialBooks + initialFolders > 0,
      `书卡 ${initialBooks} + 目录卡 ${initialFolders}`
    )

    /*
     * 目录视图**不参与**下面这个循环，单独在 ①b 里验。
     *
     * 原因：目录视图改成两层导航后，原来那条
     *   `headers.includes('漫画') && cards > 0`
     * 的**前提消失了** —— 第一层现在既不该有组标题，也不该有书卡。
     * 把期望改一改让它变绿，等于白白丢掉这段覆盖，所以拆成两条：
     *   · 第一层：有目录卡 + **没有**书卡（负向，REQ-02.7 的核心）
     *   · 第二层：确实有书卡 + 确实有组标题
     *
     * 平铺：整架书一段，不该有组标题（「全部」这种标题是噪音）
     * 其余两种：各自按结构分组
     */
    const viewResults = []
    for (const [label, expectGroup] of [
      ['平铺', null],
      ['标签', '未分类'],
      ['合集', '未归入合集']
    ]) {
      const clicked = await clickViewMode(wc, label)
      await sleep(1100)
      const active = await currentViewMode(wc)
      const headers = await groupHeaders(wc)
      const cards = await cardCount(wc)
      const groupOk =
        expectGroup === null ? headers.length === 0 : headers.includes(expectGroup)
      const ok = clicked === 'clicked' && active === label && groupOk
      viewResults.push(`${label}:${ok ? 'OK' : 'BAD'}(${active}/${headers.slice(0, 3).join(',')}/${cards})`)
      await shot(wc, `qa5-view-${label}`)
    }
    check(
      '三种分组视图模式都能切换且分组正确',
      viewResults.every((r) => r.includes(':OK')),
      viewResults.join(' | ')
    )

    /* ── ①b 目录视图：第一层只有目录卡，第二层才有书 ──────────────── */
    const dirViewClicked = await clickViewMode(wc, '目录')
    await sleep(1100)
    const dirActive = await currentViewMode(wc)
    const level1Folders = await folderCards(wc)
    const level1Books = await cardCount(wc)
    const level1Headers = await groupHeaders(wc)
    check(
      '目录视图可切换，第一层渲染出目录卡',
      dirViewClicked === 'clicked' && dirActive === '目录' && level1Folders.length > 0,
      `${dirActive} · ${level1Folders.length} 张目录卡 ` +
        JSON.stringify(level1Folders.map((f) => `${f.dir === '' ? '(根)' : f.dir}:${f.count}本`))
    )
    // REQ-02.7：目录层只放目录，绝不混书卡。
    // 这条是**负向断言**，比原来那条「headers 里得有漫画」更本质 ——
    // 目录层混进书卡时页面照样能用，只是书的归属感全乱了，肉眼很难发现。
    check(
      '目录视图第一层不混入书卡（REQ-02.7：目录层只放目录）',
      level1Books === 0,
      `${level1Books} 张书卡`
    )
    check(
      '目录视图第一层不出现分组标题（分组是第二层的事）',
      level1Headers.length === 0,
      level1Headers.join(' / ')
    )
    await shot(wc, 'qa5-view-目录')

    // 钻进第一个目录：这一层必须有书卡、有组标题
    const firstDir = level1Folders.find((folder) => folder.dir !== '') ?? level1Folders[0]
    const drillOpen = await clickFolder(wc, firstDir.dir)
    await sleep(1400)
    const level2Books = await cardCount(wc)
    const level2Headers = await countOf(wc, '[data-testid="group-header"]')
    const level2Crumbs = await countOf(wc, '[data-testid="breadcrumb-node"]')
    check(
      '钻进目录后第二层渲染书卡与分组标题（原来的覆盖不丢）',
      drillOpen === 'clicked' && level2Books > 0 && level2Headers > 0,
      `进「${firstDir.dir === '' ? '(根)' : firstDir.dir}」→ ${level2Books} 张书卡 / ` +
        `${level2Headers} 个组标题 / 面包屑 ${level2Crumbs} 节`
    )
    await shot(wc, 'qa5-view-目录-钻取')

    // 回第一层，后面的断言从干净状态出发（否则「平铺不该有组标题」会被污染）
    const backToRoot = await js(
      wc,
      `
      const node = [...document.querySelectorAll('[data-testid="breadcrumb-node"]')]
        .find((n) => n.getAttribute('data-dir') === '.')
      if (!node) return 'not-found'
      node.click()
      return 'clicked'
    `
    )
    await sleep(1000)
    const backFolders = await folderCards(wc)
    check(
      '面包屑可从第二层回到第一层',
      backToRoot === 'clicked' && backFolders.length === level1Folders.length,
      `${backToRoot} · ${backFolders.length} 张目录卡（第一层原有 ${level1Folders.length} 张）`
    )

    // 平铺态确实一个分组标题都没有
    await clickViewMode(wc, '平铺')
    await sleep(900)
    const flatHeaders = await groupHeaders(wc)
    check('平铺模式不产生分组标题', flatHeaders.length === 0, flatHeaders.join(' / '))

    /* ── ② 排序方向：升序 / 降序 ────────────────────────────────── */
    const dirBefore = await js(
      wc,
      `
      const btn = document.querySelector('button[aria-label="改为升序"], button[aria-label="改为降序"]')
      return btn ? btn.getAttribute('aria-label') : 'no-btn'
    `
    )
    const dirClicked = await js(
      wc,
      `
      const btn = document.querySelector('button[aria-label="改为升序"], button[aria-label="改为降序"]')
      if (!btn) return 'no-btn'
      btn.click()
      return 'clicked'
    `
    )
    await sleep(900)
    const dirAfter = await js(
      wc,
      `
      const btn = document.querySelector('button[aria-label="改为升序"], button[aria-label="改为降序"]')
      return btn ? btn.getAttribute('aria-label') : 'no-btn'
    `
    )
    check(
      '排序方向可上下切换',
      dirClicked === 'clicked' && dirBefore !== dirAfter,
      `${dirBefore} → ${dirAfter}`
    )

    // 切到「大小」排序，验证顺序真的反了
    await clickText(wc, '最近阅读')
    await sleep(400)
    await clickText(wc, '大小')
    await sleep(900)
    const sizesAsc = await js(
      wc,
      `
      const cards = [...document.querySelectorAll('[data-book-card]')]
      const parse = (t) => {
        const m = /([0-9.]+)\\s?(B|KB|MB|GB|TB)/.exec(t)
        if (!m) return -1
        const unit = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[m[2]]
        return Number(m[1]) * unit
      }
      return cards.map((c) => parse(c.textContent))
    `
    )
    const validAsc = sizesAsc.filter((v) => v >= 0)
    const ascOrdered = validAsc.every((v, i) => i === 0 || validAsc[i - 1] <= v)
    // 再点一次方向键
    await js(
      wc,
      `
      const btn = document.querySelector('button[aria-label="改为升序"], button[aria-label="改为降序"]')
      if (btn) btn.click()
      return 1
    `
    )
    await sleep(900)
    const sizesDesc = await js(
      wc,
      `
      const cards = [...document.querySelectorAll('[data-book-card]')]
      const parse = (t) => {
        const m = /([0-9.]+)\\s?(B|KB|MB|GB|TB)/.exec(t)
        if (!m) return -1
        const unit = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[m[2]]
        return Number(m[1]) * unit
      }
      return cards.map((c) => parse(c.textContent))
    `
    )
    const validDesc = sizesDesc.filter((v) => v >= 0)
    const descOrdered = validDesc.every((v, i) => i === 0 || validDesc[i - 1] >= v)
    check(
      '按大小排序：升序与降序方向相反',
      validAsc.length > 0 &&
        validDesc.length > 0 &&
        ascOrdered &&
        descOrdered &&
        (validAsc[0] !== validDesc[0] || validAsc.length < 2),
      `升序[${validAsc.slice(0, 3).join(',')}] 降序[${validDesc.slice(0, 3).join(',')}]`
    )
    await shot(wc, 'qa5-sort-desc')

    /* ── ③ 侧栏折叠 / 展开 ──────────────────────────────────────── */
    const sidebarBefore = await js(
      wc,
      `
      const aside = document.querySelector('aside')
      return aside ? Math.round(aside.getBoundingClientRect().width) : -1
    `
    )
    await clickSidebar(wc, '收起侧栏')
    await sleep(800)
    const sidebarCollapsed = await js(
      wc,
      `
      const aside = document.querySelector('aside')
      return aside ? Math.round(aside.getBoundingClientRect().width) : -1
    `
    )
    check(
      '侧栏可折叠',
      sidebarBefore > 200 && sidebarCollapsed > 0 && sidebarCollapsed < sidebarBefore,
      `${sidebarBefore}px → ${sidebarCollapsed}px`
    )
    await shot(wc, 'qa5-sidebar-collapsed')

    // 折叠态下应只留图标条：源列表不再显示文字
    const collapsedHasLabel = await js(
      wc,
      `
      const aside = document.querySelector('aside')
      return aside && aside.textContent.includes('沙箱') ? 'has-text' : 'icons-only'
    `
    )
    check('折叠态侧栏只留图标', collapsedHasLabel === 'icons-only', collapsedHasLabel)

    await clickSidebar(wc, '展开侧栏')
    await sleep(800)
    const sidebarRestored = await js(
      wc,
      `
      const aside = document.querySelector('aside')
      return aside ? Math.round(aside.getBoundingClientRect().width) : -1
    `
    )
    check('侧栏可展开回原宽度', sidebarRestored === sidebarBefore, `${sidebarRestored}px`)

    /* ── ④ 最小宽度：420px 下仍可用 ────────────────────────────── */
    // 窗口状态是持久化的（window-state.json），冒烟可能复用了上次「最大化」。
    // 最大化窗口上 setSize 是空操作 —— 必须先 unmaximize，否则这条断言等于没测。
    const wasMaximized = win.isMaximized()
    if (wasMaximized) win.unmaximize()
    await sleep(600)
    const originalSize = win.getSize()
    log('original size =', originalSize.join('x'), 'maximized =', wasMaximized)

    // setSize 在窗口尚未真正完成显示时会被 Windows 忽略（时序竞态，
    // 表现为「有时生效有时不生效」）。这里改成「设了就验证，没生效就重试」。
    let actualSize = win.getSize()
    for (let attempt = 0; attempt < 6 && actualSize[0] > 460; attempt += 1) {
      win.setBounds({ x: 60, y: 16, width: 420, height: 700 })
      await sleep(700)
      actualSize = win.getSize()
      log(`attempt ${attempt + 1}: size =`, actualSize.join('x'))
    }
    const narrowInfo = await js(
      wc,
      `
      const cards = [...document.querySelectorAll('[data-book-card]')]
      const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
      const toolbar = document.querySelector('[role="group"][aria-label="视图模式"]')
      return {
        cards: cards.length,
        overflow,
        toolbarVisible: toolbar ? toolbar.getBoundingClientRect().width > 0 : false,
        innerWidth: window.innerWidth,
        clientWidth: document.documentElement.clientWidth
      }
    `
    )
    check(
      '窗口真的缩到了 420px（否则后面的断言无效）',
      actualSize[0] <= 460 && narrowInfo.innerWidth <= 460,
      `窗口=${actualSize.join('x')} innerWidth=${narrowInfo.innerWidth}`
    )
    check(
      '420px 最窄宽度下书架仍可用且不横向溢出',
      narrowInfo.toolbarVisible && narrowInfo.overflow <= 2 && narrowInfo.cards > 0,
      `溢出 ${narrowInfo.overflow}px / 工具栏可见=${narrowInfo.toolbarVisible} / ${narrowInfo.cards} 张卡`
    )
    // 窄屏时侧栏必须自动收成图标条：展开态 232px 会把主区域压到不足 200px，
    // 工具栏挤成一列、搜索框文字被裁 —— 手机上这样没法用。
    const narrowSidebar = await js(
      wc,
      `
      const aside = document.querySelector('aside')
      if (!aside) return { width: -1, hasText: false }
      return {
        width: Math.round(aside.getBoundingClientRect().width),
        hasText: aside.textContent.includes('本地目录')
      }
    `
    )
    check(
      '窄屏时侧栏自动收成图标条',
      narrowSidebar.width > 0 && narrowSidebar.width <= 70 && narrowSidebar.hasText === false,
      `侧栏 ${narrowSidebar.width}px / 含展开态文字=${narrowSidebar.hasText}`
    )
    await shot(wc, 'qa5-narrow-420')
    win.setSize(originalSize[0], originalSize[1])
    await sleep(900)

    /* ── ⑤ 标签面板：新建多级标签 ──────────────────────────────── */
    const tagPanelOpen = await clickSidebar(wc, '标签')
    await sleep(1000)
    const tagPanelVisible = await panelHasHeading(wc, '标签')
    check('侧栏可打开标签面板', tagPanelVisible === true, String(tagPanelVisible))
    await shot(wc, 'qa5-tag-panel')

    // 建一个顶级标签
    const createdTop = await setPanelInput(wc, '新建标签', '冒烟新建顶级')
    await sleep(300)
    await clickPanelByLabel(wc, '创建标签')
    await sleep(1200)
    const topExists = await js(
      wc,
      `
      return document.body.textContent.includes('冒烟新建顶级') ? 'yes' : 'no'
    `
    )
    check('标签面板可新建顶级标签', createdTop === 'typed' && topExists === 'yes', topExists)

    // 给它加子标签：点「加子标签」按钮后输入
    const subMode = await clickPanelByLabel(wc, '给 冒烟新建顶级 加子标签')
    await sleep(700)
    const placeholderNow = await js(
      wc,
      `
      const input = [...document.querySelectorAll('input')].find(
        (i) => i.getAttribute('placeholder') === '新建子标签'
      )
      return input ? 'sub-mode' : 'still-top'
    `
    )
    await setPanelInput(wc, '新建子标签', '冒烟新建子级')
    await sleep(300)
    await clickPanelByLabel(wc, '创建标签')
    await sleep(1200)
    const subExists = await js(
      wc,
      `
      return document.body.textContent.includes('冒烟新建子级') ? 'yes' : 'no'
    `
    )
    check(
      '标签可嵌套（顶级下挂子级）',
      subMode === 'clicked' && placeholderNow === 'sub-mode' && subExists === 'yes',
      `${subMode}/${placeholderNow}/${subExists}`
    )
    await shot(wc, 'qa5-tag-nested')

    // 子级应比顶级缩进更深
    const indent = await js(
      wc,
      `
      const rows = [...document.querySelectorAll('div')].filter(
        (d) => d.style.paddingLeft && d.style.paddingLeft !== '0px'
      )
      const find = (name) => {
        for (const row of rows) {
          const span = [...row.querySelectorAll('span')].find((s) => s.textContent.trim() === name)
          if (span) return parseInt(row.style.paddingLeft || '0', 10)
        }
        return -1
      }
      return { top: find('冒烟新建顶级'), sub: find('冒烟新建子级') }
    `
    )
    check(
      '子标签在界面上缩进一级',
      indent.sub > indent.top && indent.top >= 0,
      `顶级 ${indent.top}px / 子级 ${indent.sub}px`
    )

    /* ── ⑥ 编辑信息：多级标签多选 ──────────────────────────────── */
    await clickPanelByLabel(wc, '关闭标签面板')
    await sleep(700)

    const menuOpened = await openMenu(wc, '长条漫画')
    await sleep(700)
    const editClicked = await clickText(wc, '编辑信息')
    await sleep(900)
    check('右键菜单可打开「编辑信息」', menuOpened === 'opened' && editClicked === 'clicked', `${menuOpened}/${editClicked}`)

    const treeHasCheckbox = await js(
      wc,
      `
      const boxes = [...document.querySelectorAll('input[type="checkbox"]')]
      return { count: boxes.length, labels: boxes.length }
    `
    )
    check('编辑信息里有标签树多选框', treeHasCheckbox.count >= 2, JSON.stringify(treeHasCheckbox))

    // 勾选两个标签：「冒烟新建顶级」与「冒烟新建子级」（都是刚建的，初始未选）
    const picked = await js(
      wc,
      `
      const labels = [...document.querySelectorAll('label')]
      const hit = []
      for (const label of labels) {
        const span = [...label.querySelectorAll('span')].find((s) => {
          const t = s.textContent.trim()
          return t === '冒烟新建顶级' || t === '冒烟新建子级'
        })
        if (!span) continue
        const box = label.querySelector('input[type="checkbox"]')
        if (!box) continue
        if (!box.checked) box.click()
        hit.push(span.textContent.trim() + (box.checked ? '+' : '!'))
      }
      return hit
    `
    )
    await sleep(700)
    const chipCount = await js(
      wc,
      `
      const chips = [...document.querySelectorAll('span')].filter((s) =>
        s.className.includes('rounded-full') && s.textContent.includes('冒烟新建')
      )
      return chips.length
    `
    )
    check(
      '可一次挂多个标签',
      Array.isArray(picked) && picked.length === 2 && chipCount >= 2,
      `选中 ${JSON.stringify(picked)} / 标签芯片 ${chipCount}`
    )
    await shot(wc, 'qa5-multi-tag')

    const saved = await clickText(wc, '保存')
    await sleep(1500)
    check('多标签保存成功', saved === 'clicked', saved)

    /* ── ⑦ 标签视图分组：子标签的书落在根分类组 ────────────────── */
    await clickViewMode(wc, '标签')
    await sleep(1300)
    const tagHeaders = await groupHeaders(wc)
    check(
      '按标签分组时按顶级祖先分组',
      tagHeaders.some((h) => h.includes('冒烟父级')),
      tagHeaders.join(' / ')
    )
    await shot(wc, 'qa5-view-tags')

    /* ── ⑧ 标签筛选：选父标签连带命中子标签 ───────────────────── */
    const chipInfo = await js(
      wc,
      `
      const group = document.querySelector('[role="group"][aria-label="按标签筛选"]')
      if (!group) return { found: false, buttons: [] }
      const buttons = [...group.querySelectorAll('button')].map((b) => b.textContent.trim())
      return { found: true, buttons }
    `
    )
    check(
      '工具栏出现标签筛选胶囊',
      chipInfo.found && chipInfo.buttons.length >= 2,
      JSON.stringify(chipInfo.buttons)
    )
    // 点「冒烟父级」这个胶囊（子标签的书也应命中）
    const chipClicked = await js(
      wc,
      `
      const group = document.querySelector('[role="group"][aria-label="按标签筛选"]')
      if (!group) return 'no-group'
      const target = [...group.querySelectorAll('button')].find((b) => b.textContent.includes('冒烟父级'))
      if (!target) return 'no-chip'
      target.click()
      return 'clicked'
    `
    )
    await sleep(1100)
    const filteredCards = await cardCount(wc)
    check(
      '父标签筛选连带命中后代标签的书',
      chipClicked === 'clicked' && filteredCards >= 1,
      `命中 ${filteredCards} 张`
    )
    await shot(wc, 'qa5-tag-filter')
    // 清除筛选
    await clickText(wc, '清除标签筛选')
    await sleep(700)

    /* ── ⑨ 合集面板：手动批量 + 自动规则 ─────────────────────── */
    const collPanelOpen = await clickSidebar(wc, '合集')
    await sleep(1000)
    const collPanelVisible = await panelHasHeading(wc, '合集')
    check('侧栏可打开合集面板', collPanelVisible === true, String(collPanelVisible))
    await shot(wc, 'qa5-collection-panel')

    const existingColl = await js(
      wc,
      `
      const body = [...document.querySelectorAll('div')].find((d) => d.textContent.includes('预置混合合集'))
      return body ? 'yes' : 'no'
    `
    )
    check('预置合集在面板里可见', existingColl === 'yes', existingColl)

    // 手动挑选：勾两本 → 填名 → 创建
    const pickedBooks = await js(
      wc,
      `
      const boxes = [...document.querySelectorAll('input[type="checkbox"]')]
      let n = 0
      for (const box of boxes.slice(0, 2)) {
        if (!box.checked) { box.click(); n += 1 }
      }
      return n
    `
    )
    await sleep(500)
    await setInput(wc, 'input[placeholder="合集名称"]', '冒烟手动合集')
    await sleep(400)
    const createdManual = await clickText(wc, '创建合集')
    await sleep(1400)
    const manualExists = await js(
      wc,
      `
      return document.body.textContent.includes('冒烟手动合集') ? 'yes' : 'no'
    `
    )
    check(
      '手动批量选书可创建合集',
      pickedBooks === 2 && createdManual === 'clicked' && manualExists === 'yes',
      `勾选 ${pickedBooks} / ${createdManual} / ${manualExists}`
    )
    await shot(wc, 'qa5-collection-manual')

    // 自动规则：切到「自动收集」，规则维度选「按类型」
    const autoMode = await clickText(wc, '自动收集')
    await sleep(700)
    const ruleSelects = await js(
      wc,
      `
      const selects = [...document.querySelectorAll('select')]
      return { count: selects.length, options: selects[0] ? [...selects[0].options].map((o) => o.textContent) : [] }
    `
    )
    check(
      '自动合集可选规则维度',
      autoMode === 'clicked' && ruleSelects.count >= 2 && ruleSelects.options.length >= 4,
      JSON.stringify(ruleSelects.options)
    )
    // 规则选「按来源」→ 选第一个来源
    await js(
      wc,
      `
      const selects = [...document.querySelectorAll('select')]
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
      setter.call(selects[0], 'source')
      selects[0].dispatchEvent(new Event('change', { bubbles: true }))
      return 1
    `
    )
    await sleep(800)
    await setInput(wc, 'input[placeholder="合集名称"]', '冒烟自动合集')
    await sleep(400)
    await clickText(wc, '创建合集')
    await sleep(1400)
    const autoExists = await js(
      wc,
      `
      return document.body.textContent.includes('冒烟自动合集') ? 'yes' : 'no'
    `
    )
    check('自动规则可创建合集', autoExists === 'yes', autoExists)
    await shot(wc, 'qa5-collection-auto')

    /* ── ⑩ 按合集浏览：合集视图分组 ───────────────────────────── */
    const browseByColl = await clickText(wc, '按合集浏览书架')
    await sleep(1400)
    const collView = await currentViewMode(wc)
    const collHeaders = await groupHeaders(wc)
    check(
      '可按合集浏览书架且合集成为分组',
      browseByColl === 'clicked' && collView === '合集' && collHeaders.length >= 2,
      `${collView} / ${collHeaders.join(' / ')}`
    )
    await shot(wc, 'qa5-view-collections')

    /* ── ⑪ 文件操作：重命名 / 移动 / 删除 ─────────────────────── */
    await clickViewMode(wc, '平铺')
    await sleep(1000)

    const renameMenu = await openMenu(wc, '测试漫画 第01话')
    await sleep(700)
    const renameEntry = await clickText(wc, '重命名')
    await sleep(900)
    check(
      '右键菜单有「重命名」入口',
      renameMenu === 'opened' && renameEntry === 'clicked',
      `${renameMenu}/${renameEntry}`
    )
    await shot(wc, 'qa5-rename-dialog')

    // 扩展名动态探测：写死会在换素材后静默失配
    const sourceFile = fs
      .readdirSync(path.join(__dirname, '..', '.tmp', 'qa5-src', '漫画'))
      .find((name) => name.startsWith('测试漫画 第01话'))
    const sourceExt = sourceFile === undefined ? '.zip' : path.extname(sourceFile)
    const renamedName = `冒烟改名漫画${sourceExt}`

    await setInput(wc, 'input[placeholder="只改这一层的文件名"]', '冒烟改名漫画')
    await sleep(400)
    await clickText(wc, '重命名')
    await sleep(2000)
    // 扩展名必须保留：改名后文件仍然是漫画，不能变成无扩展名的野文件
    const renamedOnDisk = fs.existsSync(
      path.join(__dirname, '..', '.tmp', 'qa5-src', '漫画', renamedName)
    )
    const renamedInShelf = await js(
      wc,
      `
      const cards = [...document.querySelectorAll('[data-book-card]')]
      return cards.some((c) => c.textContent.includes('冒烟改名漫画'))
    `
    )
    check(
      '重命名改了磁盘文件、保留扩展名、书架标题同步',
      renamedOnDisk && renamedInShelf === true,
      `磁盘=${renamedOnDisk}(${renamedName}) 书架=${renamedInShelf}`
    )
    await shot(wc, 'qa5-renamed')

    // 移动
    const moveMenu = await openMenu(wc, '冒烟改名漫画')
    await sleep(700)
    const moveEntry = await clickText(wc, '移动到')
    await sleep(900)
    const dirCount = await js(
      wc,
      `
      const panel = [...document.querySelectorAll('div')].find((d) => d.textContent.includes('目标目录（'))
      if (!panel) return -1
      const m = /目标目录（(\\d+) 个可选）/.exec(panel.textContent)
      return m ? Number(m[1]) : -2
    `
    )
    check(
      '右键菜单有「移动到…」入口且列出候选目录',
      moveEntry === 'clicked' && dirCount >= 1,
      `${moveEntry} / ${dirCount} 个候选`
    )
    await shot(wc, 'qa5-move-dialog')

    // 选「挂载根目录」再移动
    const moveTarget = await js(
      wc,
      `
      const panel = [...document.querySelectorAll('div')].find((d) => d.textContent.includes('目标目录（'))
      if (!panel) return 'no-panel'
      const btn = [...panel.querySelectorAll('button')].find((b) => b.textContent.includes('挂载根目录'))
      if (!btn) return 'no-root'
      btn.click()
      return 'picked'
    `
    )
    await sleep(400)
    await clickText(wc, '移动')
    await sleep(2200)
    const movedOnDisk = fs.existsSync(
      path.join(__dirname, '..', '.tmp', 'qa5-src', renamedName)
    )
    const movedOffOld = !fs.existsSync(
      path.join(__dirname, '..', '.tmp', 'qa5-src', '漫画', renamedName)
    )
    check(
      '可移动到挂载根目录（磁盘真的挪了）',
      moveTarget === 'picked' && movedOnDisk && movedOffOld,
      `目标=${moveTarget} 新位置=${movedOnDisk} 旧位置已空=${movedOffOld}`
    )
    await shot(wc, 'qa5-moved')

    // 删除：必须输入书名才能删
    const delMenu = await openMenu(wc, '冒烟改名漫画')
    await sleep(700)
    const delEntry = await clickText(wc, '删除文件')
    await sleep(900)
    const delDisabledBefore = await js(
      wc,
      `
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '删除')
      return btn ? btn.disabled : 'no-btn'
    `
    )
    await setInput(wc, 'input[placeholder="冒烟改名漫画"]', '冒烟改名漫画')
    await sleep(500)
    const delEnabledAfter = await js(
      wc,
      `
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '删除')
      return btn ? !btn.disabled : 'no-btn'
    `
    )
    check(
      '删除需输入书名确认',
      delEntry === 'clicked' && delDisabledBefore === true && delEnabledAfter === true,
      `未输入禁用=${delDisabledBefore} 输入后可删=${delEnabledAfter}`
    )
    await shot(wc, 'qa5-delete-dialog')

    await clickText(wc, '删除')
    await sleep(2400)
    const deletedOnDisk = !fs.existsSync(
      path.join(__dirname, '..', '.tmp', 'qa5-src', renamedName)
    )
    const goneFromShelf = await js(
      wc,
      `
      const cards = [...document.querySelectorAll('[data-book-card]')]
      return !cards.some((c) => c.textContent.includes('冒烟改名漫画'))
    `
    )
    check(
      '删除同时清了磁盘文件和书架条目',
      deletedOnDisk && goneFromShelf === true,
      `磁盘已删=${deletedOnDisk} 书架已移除=${goneFromShelf}`
    )
    await shot(wc, 'qa5-deleted')

    /* ── ⑫ 设置页：缓存目录区块 ───────────────────────────────── */
    await clickSidebar(wc, '设置')
    await sleep(1600)
    const cacheSection = await js(
      wc,
      `
      const heads = [...document.querySelectorAll('h2')].map((h) => h.textContent.trim())
      const text = document.body.textContent
      return {
        hasCacheHeading: heads.includes('缓存'),
        hasChoose: text.includes('更换位置'),
        hasClear: text.includes('清理缓存'),
        hasPath: /缓存目录/.test(text),
        snippet: text.includes('封面：') ? 'has-subdirs' : 'no-subdirs'
      }
    `
    )
    check(
      '设置页有缓存目录区块（路径/占用/更换位置/清理）',
      cacheSection.hasCacheHeading &&
        cacheSection.hasChoose &&
        cacheSection.hasClear &&
        cacheSection.hasPath &&
        cacheSection.snippet === 'has-subdirs',
      JSON.stringify(cacheSection)
    )
    await shot(wc, 'qa5-settings-cache')

    // 清理缓存要二次确认
    const clearClicked = await clickText(wc, '清理缓存')
    await sleep(800)
    const confirmVisible = await js(
      wc,
      `
      return document.body.textContent.includes('清空缓存？') ? 'yes' : 'no'
    `
    )
    check('清理缓存有二次确认', clearClicked === 'clicked' && confirmVisible === 'yes', confirmVisible)
    await shot(wc, 'qa5-cache-confirm')
    // 取消
    await clickText(wc, '取消')
    await sleep(500)

    console.log(failed === 0 ? '[qa5] RESULT 全部通过' : `[qa5] RESULT ${failed} 项失败`)
  } catch (error) {
    console.log('[qa5] ERROR', String(error && error.stack ? error.stack : error))
    failed += 1
  } finally {
    await sleep(500)
    app.exit(failed === 0 ? 0 : 1)
  }
})
