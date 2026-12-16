/**
 * Select 自绘下拉的键盘 / ARIA / 兼容契约（真 Electron + 真 React 组件）。
 *
 * 跑法（同其它 qa 脚本，由 qa-run-electron 清掉 ELECTRON_RUN_AS_NODE）：
 *
 *   node tools/qa-run-electron.cjs tools/qa-select-keyboard.cjs
 *
 * 本脚本不依赖产品主进程 / 数据库：运行时用 esbuild 把内联 harness
 * （React + 仓库里真实的 apps/desktop/src/renderer/src/ui/Select.tsx）
 * 打包到 .tmp/qa-select-keyboard，再开一个离屏窗口挂载。
 *
 * 断言覆盖：
 *   1. 打开 / 关闭、role=combobox/listbox/option、aria-expanded /
 *      aria-controls / aria-activedescendant / aria-selected / data-selected /
 *      data-active 钩子；
 *   2. ↑↓ / Home / End / Enter / Esc / Tab / 首字母跳转；
 *   3. Esc 与鼠标点选后焦点归还触发器；Tab 不拦截默认焦点移动；
 *   4. 点外部关闭；禁用项跳过、禁用项点击无效；
 *   5. 长列表（20 项）面板内滚动、活动项滚入可视区、底部空间不足向上翻；
 *   6. 兼容垫片：隐藏原生 select 与触发器共用 data-testid（querySelector
 *      命中隐藏 select）、value/options 文本、外部赋值 + change 派发转发。
 *
 * 注意：长列表滚动依赖 Tailwind 产物里的 max-height/overflow。正常 QA 流程
 * 先 `npm run build`；若 out/renderer 不存在，脚本会注入最小布局兜底样式，
 * 并在报告里标注「未加载构建 CSS」。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const TMP = path.join(REPO, '.tmp', 'qa-select-keyboard')
const USERDATA = path.join(TMP, 'userdata')

fs.rmSync(TMP, { recursive: true, force: true })
fs.mkdirSync(TMP, { recursive: true })
app.setPath('userData', USERDATA)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0

function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[qa-select] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await fn()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await sleep(200)
  }
  throw new Error(`等待超时：${label}${lastError ? `（${String(lastError && lastError.message)}）` : ''}`)
}

// ---------------------------------------------------------------------------
// 1) 内联 harness：挂载三个受控 Select（普通 / 含禁用项 / 长列表）+ 一个外部输入。
//    刻意不用模板字符串，避免与外层 cjs 模板字面量冲突。
// ---------------------------------------------------------------------------
const HARNESS_TSX = [
  "import { useState } from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { Select } from '../../apps/desktop/src/renderer/src/ui/Select'",
  '',
  'const changes = {}',
  'window.__lpSelectChanges = changes',
  '',
  'function Harness() {',
  "  const [basic, setBasic] = useState('beta')",
  "  const [disabled, setDisabled] = useState('one')",
  "  const [long, setLong] = useState('opt-0')",
  "  const [off, setOff] = useState('x')",
  '  const record = (id, value) => {',
  '    changes[id] = (changes[id] || []).concat(value)',
  '  }',
  '  return (',
  '    <div style={{ padding: 24, width: 420 }}>',
  '      <div id="sel-basic" style={{ marginBottom: 24 }}>',
  "        <Select label=\"基础\" value={basic} data-testid=\"qa-select-basic\"",
  '          options={[',
  "            { value: 'alpha', label: 'Alpha' },",
  "            { value: 'beta', label: 'Beta' },",
  "            { value: 'gamma', label: 'Gamma' },",
  "            { value: 'delta', label: 'Delta' }",
  '          ]}',
  '          onChange={(v) => { record("basic", v); setBasic(v) }} />',
  '      </div>',
  '      <div id="sel-disabled" style={{ marginBottom: 24 }}>',
  "        <Select label=\"禁用项\" value={disabled} data-testid=\"qa-select-disabled\"",
  '          options={[',
  "            { value: 'one', label: '第一项' },",
  "            { value: 'two', label: '第二项（禁用）', disabled: true },",
  "            { value: 'three', label: '第三项' },",
  "            { value: 'four', label: '第四项' }",
  '          ]}',
  '          onChange={(v) => { record("disabled", v); setDisabled(v) }} />',
  '      </div>',
  '      <div id="sel-long" style={{ marginTop: 480 }}>',
  "        <Select label=\"长列表\" value={long} data-testid=\"qa-select-long\"",
  '          options={Array.from({ length: 20 }, (_, i) => ({',
  "            value: 'opt-' + i,",
  "            label: '选项 ' + (i + 1)",
  '          }))}',
  '          onChange={(v) => { record("long", v); setLong(v) }} />',
  '      </div>',
  '      <div style={{ marginTop: 24 }}>',
  "        <Select label=\"禁用触发器\" value={off} data-testid=\"qa-select-trigger-disabled\" disabled",
  '          options={[{ value: "x", label: "不可选" }]}',
  '          onChange={(v) => { record("off", v); setOff(v) }} />',
  '      </div>',
  '      <input id="outside-input" style={{ marginTop: 24 }} />',
  '    </div>',
  '  )',
  '}',
  '',
  "createRoot(document.getElementById('root')).render(<Harness />)",
  'window.__LP_SELECT_HARNESS_READY = true',
  ''
].join('\n')

// ---------------------------------------------------------------------------
// 2) 页面内驱动：真实 DOM 事件 + 真实 React 状态，返回结构化结果。
//    用函数序列化注入，避免多层字符串转义。
// ---------------------------------------------------------------------------
async function pageScenario() {
  const results = []
  const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) })
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const hidden = (id) => document.querySelector('select[data-testid="' + id + '"]')
  const trigger = (id) =>
    document.querySelector('button[data-testid="' + id + '"][role="combobox"]')
  const panel = () => document.querySelector('[data-lp-popover="select"]')
  const optionNodes = () =>
    Array.from(document.querySelectorAll('[data-lp-popover="select"] [role="option"]'))
  const activeNode = () =>
    document.querySelector('[data-lp-popover="select"] [data-active="true"]')

  const press = async (el, key, init) => {
    el.focus()
    const event = new KeyboardEvent(
      'keydown',
      Object.assign({ key, bubbles: true, cancelable: true }, init || {})
    )
    el.dispatchEvent(event)
    await sleep(50)
    return event.defaultPrevented
  }
  const openByClick = async (id) => {
    trigger(id).click()
    await sleep(70)
  }
  const section = async (name, fn) => {
    try {
      await fn()
    } catch (error) {
      check(name + '（异常）', false, error && error.stack ? error.stack.split('\n')[0] : String(error))
    }
  }

  // ---- 初始 DOM 契约 -------------------------------------------------------
  await section('初始：隐藏 select 兼容垫片', async () => {
    const h = hidden('qa-select-basic')
    const t = trigger('qa-select-basic')
    check('隐藏 select 存在且 value 同步', !!h && h.value === 'beta', h && h.value)
    check(
      '隐藏 select aria-hidden + tabIndex=-1 + 非 display:none',
      h.getAttribute('aria-hidden') === 'true' &&
        h.tabIndex === -1 &&
        getComputedStyle(h).display !== 'none',
      'aria-hidden=' + h.getAttribute('aria-hidden') + ' tabIndex=' + h.tabIndex +
        ' display=' + getComputedStyle(h).display
    )
    check(
      'querySelector(testid) 命中隐藏 select（旧脚本 .value 断言成立）',
      document.querySelector('[data-testid="qa-select-basic"]') === h
    )
    check(
      '隐藏 select 选项文本与 label 完全一致',
      JSON.stringify(Array.from(h.options).map((o) => o.textContent)) ===
        JSON.stringify(['Alpha', 'Beta', 'Gamma', 'Delta']),
      JSON.stringify(Array.from(h.options).map((o) => o.textContent))
    )
    check(
      '触发器 combobox 语义与初始 aria-expanded=false',
      t.getAttribute('role') === 'combobox' &&
        t.getAttribute('aria-haspopup') === 'listbox' &&
        t.getAttribute('aria-expanded') === 'false'
    )
    check('触发器可见文本等于选中 label（无装饰字符）', t.textContent.trim() === 'Beta', t.textContent)
    check('初始不渲染面板', !panel())
  })

  // ---- 打开 + ARIA ---------------------------------------------------------
  await section('打开：listbox/option/aria 钩子', async () => {
    const t = trigger('qa-select-basic')
    await openByClick('qa-select-basic')
    const p = panel()
    check('点击触发器打开面板（role=listbox + data-lp-popover）',
      !!p && p.getAttribute('role') === 'listbox' && p.hasAttribute('data-lp-popover'),
      p && p.getAttribute('data-lp-popover'))
    check('aria-expanded=true 且 aria-controls 指向面板',
      t.getAttribute('aria-expanded') === 'true' && t.getAttribute('aria-controls') === p.id)
    const opts = optionNodes()
    check('4 个 role=option', opts.length === 4, String(opts.length))
    check('选中项 aria-selected=true 且带 data-selected',
      opts[1].getAttribute('aria-selected') === 'true' &&
        opts[1].getAttribute('data-selected') === 'true')
    check('未选项 aria-selected=false', opts[0].getAttribute('aria-selected') === 'false')
    check('aria-activedescendant 指向当前活动项',
      t.getAttribute('aria-activedescendant') === opts[1].id,
      t.getAttribute('aria-activedescendant'))
    check('选项文本逐字等于 label（无序号/装饰）',
      JSON.stringify(opts.map((o) => o.textContent.trim())) ===
        JSON.stringify(['Alpha', 'Beta', 'Gamma', 'Delta']),
      JSON.stringify(opts.map((o) => o.textContent.trim())))
    check('面板/选项固定类名钩子',
      p.classList.contains('lp-select-panel') &&
        opts.every((o) => o.classList.contains('lp-select-option')))
  })

  // ---- ↑↓ Home End ---------------------------------------------------------
  await section('键盘：↑↓ / Home / End', async () => {
    const t = trigger('qa-select-basic')
    await press(t, 'ArrowDown')
    check('↓ 从 Beta 移到 Gamma（data-active + activedescendant）',
      activeNode() && activeNode().getAttribute('data-option-index') === '2' &&
        t.getAttribute('aria-activedescendant') === activeNode().id)
    await press(t, 'ArrowUp')
    check('↑ 回到 Beta', activeNode() && activeNode().getAttribute('data-option-index') === '1')
    await press(t, 'Home')
    check('Home 跳到首项 Alpha', activeNode() && activeNode().getAttribute('data-option-index') === '0')
    await press(t, 'End')
    check('End 跳到末项 Delta', activeNode() && activeNode().getAttribute('data-option-index') === '3')
  })

  // ---- Enter 确认 ----------------------------------------------------------
  await section('Enter：确认选择并关闭、焦点归还', async () => {
    const h = hidden('qa-select-basic')
    const t = trigger('qa-select-basic')
    await press(t, 'Enter')
    await sleep(60)
    check('Enter 后面板关闭、aria-expanded=false',
      !panel() && t.getAttribute('aria-expanded') === 'false')
    check('onChange 生效：隐藏 select.value 与触发器文本同步为 Delta',
      h.value === 'delta' && t.textContent.trim() === 'Delta',
      h.value + ' / ' + t.textContent.trim())
    check('关闭后焦点回到触发器', document.activeElement === t)
  })

  // ---- Esc -----------------------------------------------------------------
  await section('Esc：关闭并归还焦点（触发器聚焦时）', async () => {
    const t = trigger('qa-select-basic')
    await openByClick('qa-select-basic')
    await press(t, 'Escape')
    check('Esc 关闭面板', !panel() && t.getAttribute('aria-expanded') === 'false')
    check('Esc 后焦点在触发器', document.activeElement === t)
  })

  await section('Esc：焦点在选项上时也关闭并归还触发器', async () => {
    const t = trigger('qa-select-basic')
    await openByClick('qa-select-basic')
    const first = optionNodes()[0]
    first.focus()
    check('选项可程序化聚焦（tabindex=-1）', document.activeElement === first)
    await press(first, 'Escape')
    check('选项聚焦时 Esc 关闭且焦点归还触发器',
      !panel() && document.activeElement === t)
  })

  // ---- Tab -----------------------------------------------------------------
  await section('Tab：关闭但不拦截默认焦点移动', async () => {
    const t = trigger('qa-select-basic')
    await openByClick('qa-select-basic')
    const defaultPrevented = await press(t, 'Tab')
    check('Tab 未被 preventDefault', defaultPrevented === false)
    check('Tab 后面板关闭', !panel())
  })

  // ---- 首字母跳转 ----------------------------------------------------------
  await section('首字母跳转', async () => {
    const t = trigger('qa-select-basic')
    await openByClick('qa-select-basic')
    await press(t, 'g')
    check('按 g 高亮 Gamma',
      activeNode() && activeNode().getAttribute('data-option-index') === '2')
    await press(t, 'Escape')
  })

  // ---- 禁用项跳过 ----------------------------------------------------------
  await section('禁用项：键盘跳过、鼠标点击无效', async () => {
    const h = hidden('qa-select-disabled')
    const t = trigger('qa-select-disabled')
    await openByClick('qa-select-disabled')
    const opts = optionNodes()
    check('禁用项带 aria-disabled 与 data-disabled',
      opts[1].getAttribute('aria-disabled') === 'true' &&
        opts[1].hasAttribute('data-disabled'))
    check('打开时高亮第一项',
      activeNode() && activeNode().getAttribute('data-option-index') === '0')
    await press(t, 'ArrowDown')
    check('↓ 跳过禁用的第二项，落到第三项',
      activeNode() && activeNode().getAttribute('data-option-index') === '2')
    const before = h.value
    opts[1].click()
    await sleep(50)
    check('鼠标点击禁用项不改值、不关闭',
      h.value === before && !!panel(), h.value)
    await press(t, 'Enter')
    await sleep(60)
    check('Enter 确认第三项', h.value === 'three' && !panel(), h.value)
  })

  // ---- 长列表滚动 + 向上翻转 ----------------------------------------------
  await section('长列表：面板内滚动、活动项可见、底部空间不足向上翻', async () => {
    const t = trigger('qa-select-long')
    await openByClick('qa-select-long')
    const p = panel()
    check('20 项时面板内部可滚动（scrollHeight > clientHeight）',
      p.scrollHeight > p.clientHeight + 4,
      p.scrollHeight + '/' + p.clientHeight)
    check('底部空间不足时面板向上展开（bottom-full）',
      p.classList.contains('bottom-full'), p.className)
    await press(t, 'End')
    await sleep(90)
    const last = p.querySelector('[data-option-index="19"]')
    const lastRect = last.getBoundingClientRect()
    const panelRect = p.getBoundingClientRect()
    check('End 后最后一项滚入面板可视区',
      lastRect.top >= panelRect.top - 1 && lastRect.bottom <= panelRect.bottom + 1,
      JSON.stringify({ top: Math.round(lastRect.top), bottom: Math.round(lastRect.bottom),
        pt: Math.round(panelRect.top), pb: Math.round(panelRect.bottom) }))
    check('面板 scrollTop 已增大', p.scrollTop > 0, String(p.scrollTop))
    await press(t, 'Escape')
  })

  // ---- 点外部关闭 ----------------------------------------------------------
  await section('点击外部关闭', async () => {
    const t = trigger('qa-select-basic')
    await openByClick('qa-select-basic')
    const outside = document.getElementById('outside-input')
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await sleep(50)
    check('点外部后面板关闭', !panel())
  })

  // ---- 鼠标点选焦点归还 -----------------------------------------------------
  await section('鼠标点选：确认并归还焦点', async () => {
    const t = trigger('qa-select-basic')
    await openByClick('qa-select-basic')
    optionNodes()[0].click()
    await sleep(60)
    check('鼠标点选后关闭且焦点回到触发器',
      !panel() && document.activeElement === t)
  })

  // ---- 外部脚本改值 + change（qa-theme-plugin 模式） -----------------------
  await section('兼容：外部 select.value 赋值 + change 派发', async () => {
    const h = hidden('qa-select-basic')
    const t = trigger('qa-select-basic')
    // 必须与当前值不同，React 的 value 追踪器才会放行 change。
    h.value = 'gamma'
    h.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(70)
    check('change 经真实 onChange 转发，触发器文本同步 Gamma',
      h.value === 'gamma' && t.textContent.trim() === 'Gamma',
      h.value + ' / ' + t.textContent.trim())
    check('onChange 回调记录到事件流',
      (window.__lpSelectChanges.basic || []).includes('gamma'),
      JSON.stringify(window.__lpSelectChanges.basic))
  })

  // ---- 禁用触发器 ----------------------------------------------------------
  await section('禁用触发器不可展开', async () => {
    const t = trigger('qa-select-trigger-disabled')
    check('触发器 disabled', t.disabled === true)
    t.click()
    await sleep(50)
    check('禁用时点击不打开面板', !panel())
  })

  return results
}

// ---------------------------------------------------------------------------
// 3) 打包 harness + 启动窗口
// ---------------------------------------------------------------------------
async function bundleHarness() {
  const esbuild = require('esbuild')
  const harnessPath = path.join(TMP, 'harness.tsx')
  const bundlePath = path.join(TMP, 'harness.js')
  fs.writeFileSync(harnessPath, HARNESS_TSX, 'utf8')
  await esbuild.build({
    entryPoints: [harnessPath],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome120',
    outfile: bundlePath,
    jsx: 'automatic',
    logLevel: 'warning',
    alias: {
      '@': path.join(REPO, 'apps', 'desktop', 'src', 'renderer', 'src')
    },
    nodePaths: [
      path.join(REPO, 'node_modules'),
      path.join(REPO, 'apps', 'desktop', 'node_modules')
    ]
  })
  return bundlePath
}

function buildHtml() {
  const assetsDir = path.join(REPO, 'apps', 'desktop', 'out', 'renderer', 'assets')
  let css = ''
  let cssLoaded = false
  try {
    const cssFile = fs
      .readdirSync(assetsDir)
      .find((name) => name.endsWith('.css'))
    if (cssFile) {
      css = fs.readFileSync(path.join(assetsDir, cssFile), 'utf8')
      cssLoaded = true
    }
  } catch {
    /* 未 build：走兜底样式 */
  }
  const fallback = cssLoaded
    ? ''
    : '<style>.lp-select-panel{position:absolute;z-index:50;max-height:264px;overflow-y:auto}</style>'
  const html =
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<style>' + css + '</style>' + fallback +
    '</head><body style="margin:0"><div id="root"></div>' +
    '<script type="module" src="./harness.js"><\/script></body></html>'
  const htmlPath = path.join(TMP, 'harness.html')
  fs.writeFileSync(htmlPath, html, 'utf8')
  return { htmlPath, cssLoaded }
}

app.whenReady().then(async () => {
  let win = null
  try {
    const bundlePath = await bundleHarness()
    const { htmlPath, cssLoaded } = buildHtml()
    console.log(
      `[qa-select] harness 已打包：${path.relative(REPO, bundlePath)}；` +
        (cssLoaded ? '已加载构建 CSS' : '未找到 out/renderer CSS，使用布局兜底样式')
    )

    // 窗口必须落在桌面树（≥1024）。第十二批起 <1024 走手机树，Select 在触控档
    // 会改走底部 sheet（面板从此不出现 bottom-full），本脚本全部断言描述的都是
    // 桌面浮动面板语义，所以这里给 1100 宽，别退回 900。
    win = new BrowserWindow({
      width: 1100,
      height: 800,
      webPreferences: { contextIsolation: true, nodeIntegration: false }
    })
    // 与 qa-settings-smoke 一致：离屏 + 全透明，保证布局 / 滚动测量真实。
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    await win.loadFile(htmlPath)

    const wc = win.webContents
    wc.on('console-message', (_event, level, message) => {
      if (level >= 2) console.log(`[qa-select] renderer console: ${String(message).slice(0, 300)}`)
    })

    await waitFor(
      () =>
        wc
          // 注意：Electron 的 executeJavaScript 不包函数体，顶层 `return` 会抛
          // Illegal return statement。统一用 IIFE，和本仓其它 qa 脚本一致。
          .executeJavaScript('(async () => !!window.__LP_SELECT_HARNESS_READY)()')
          .catch(() => false),
      30000,
      'harness 挂载'
    )
    /*
     * React 18 的 createRoot().render() 是异步提交：harness 里的 ready 标记
     * 在 render() 调用之后立刻写入，此时 DOM 可能还没提交。等真实节点出现
     * 再开跑，否则后续断言全在 null 上取属性。
     */
    await waitFor(
      () =>
        wc
          .executeJavaScript(
            `(async () => !!document.querySelector('button[data-testid="qa-select-basic"][role="combobox"]'))()`
          )
          .catch(() => false),
      30000,
      '下拉触发器渲染'
    )
    await sleep(200)

    const results = await wc.executeJavaScript(
      '(' + pageScenario.toString() + ')()',
      true
    )
    for (const item of results) {
      check(item.name, item.ok, item.detail)
    }

    console.log(
      failed === 0
        ? '[qa-select] RESULT 全部通过'
        : `[qa-select] RESULT ${failed} 项失败`
    )
  } catch (error) {
    failed += 1
    console.log(
      `[qa-select] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`
    )
  } finally {
    try {
      if (win) win.destroy()
    } catch {
      /* 已关闭 */
    }
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})
