/**
 * 主题卡片网格 QA（设置 → 外观 → 插件主题）。
 *
 * 钉这几件事：
 *  1. 卡片数量 = 1（内置）+ 主题数；第一张是内置（data-theme-value=""），
 *     每卡有名称 / 说明 / 七个造型标签 / CSS 迷你预览盒；
 *  2. 隐藏的原生 select[data-testid="theme-plugin-select"] 真实存在、非 display:none，
 *     option 数量与卡片一致，第一项 value="" 且文本含「内置」；
 *  3. 悬停只改预览舞台 / 预览盒：舞台背景变化、[data-preview-active="true"] 出现，
 *     但 <html> 的 data-theme / data-lp-icons / data-lp-radius 等根属性不变，
 *     设置也不写入（悬停不提交）；
 *  4. 点击卡片立即落盘（settings.get().themePlugin），select.value 同步；
 *  5. 键盘可达：Tab 进组后方向键在卡片间移动（roving tabindex），Enter 提交；
 *  6. Esc / 失焦只撤预览，不误提交；
 *  7. 外部脚本直接写 select.value + 派发 change（旧 QA 的用法）仍能落盘。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-theme-gallery.cjs
 * （本次交付不要求执行；仅 node --check 保证语法。）
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-gallery-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-gallery-userdata')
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
  console.log(`[theme-gallery] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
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
    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)

    await waitFor(() => run('return typeof window.reader === "object"').catch(() => false), 20000, 'preload')
    await waitFor(
      () => run(`return !!document.querySelector('[data-rail="settings"]')`).catch(() => false),
      20000,
      '一级栏'
    )
    await run(`document.querySelector('[data-rail="settings"]').click(); return true`)
    await waitFor(
      () => run(`return !!document.querySelector('[data-testid="settings-dock"]')`).catch(() => false),
      15000,
      '设置 dock'
    )
    await run(
      `const d = document.querySelector('[data-testid="settings-dock-item"][data-dock-key="appearance"]'); if (d) d.click(); return true`
    )
    await waitFor(
      () => run(`return !!document.querySelector('[data-testid="theme-gallery"]')`).catch(() => false),
      15000,
      '主题卡片网格'
    )
    await sleep(800)

    /* ── 1. 数量 / 顺序 / 卡片结构 ─────────────────────────────────────── */
    const snapshot = JSON.parse(
      await run(`
        const cards = [...document.querySelectorAll('[data-testid="theme-card"]')]
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        const themes = await window.reader.plugins.themes()
        return JSON.stringify({
          themeCount: themes.length,
          cardCount: cards.length,
          firstValue: cards[0]?.getAttribute('data-theme-value') ?? null,
          firstSelected: cards[0]?.getAttribute('data-selected') ?? null,
          cardValues: cards.map((c) => c.getAttribute('data-theme-value')),
          tagCounts: cards.map((c) => c.querySelectorAll('.lp-tg-tag').length),
          hasPreviewBox: cards.map((c) => !!c.querySelector('[data-preview-box]')),
          hasName: cards.map((c) => !!c.querySelector('.lp-tg-card-name')?.textContent.trim()),
          hasDesc: cards.map((c) => !!c.querySelector('.lp-tg-card-desc')?.textContent.trim()),
          selectExists: !!select,
          selectDisplay: select ? getComputedStyle(select).display : null,
          selectVisibility: select ? getComputedStyle(select).visibility : null,
          selectValue: select?.value ?? null,
          optionCount: select ? select.querySelectorAll('option').length : 0,
          firstOption: select?.querySelector('option')?.textContent.trim() ?? null,
          optionValues: select ? [...select.querySelectorAll('option')].map((o) => o.value) : [],
          optionTexts: select ? [...select.querySelectorAll('option')].map((o) => o.textContent.trim()) : []
        })
      `)
    )

    check(
      '卡片数量 = 1（内置）+ 主题数',
      snapshot.cardCount === snapshot.themeCount + 1,
      `cards=${snapshot.cardCount} themes=${snapshot.themeCount}`
    )
    check('第一张固定是内置（data-theme-value=""）', snapshot.firstValue === '', `first=${snapshot.firstValue}`)
    check(
      '每张卡都有名称 / 说明 / 7 个造型标签 / CSS 预览盒',
      snapshot.tagCounts.every((n) => n === 7) &&
        snapshot.hasPreviewBox.every(Boolean) &&
        snapshot.hasName.every(Boolean) &&
        snapshot.hasDesc.every(Boolean),
      `tags=${JSON.stringify(snapshot.tagCounts)} preview=${JSON.stringify(snapshot.hasPreviewBox)}`
    )
    check(
      '隐藏 select 真实存在且不是 display:none',
      snapshot.selectExists &&
        snapshot.selectDisplay !== 'none' &&
        snapshot.selectVisibility !== 'hidden',
      `display=${snapshot.selectDisplay} visibility=${snapshot.selectVisibility}`
    )
    check(
      'select option 数量 = 卡片数，第一项 value="" 且文本为内置主题（跟随明暗）',
      snapshot.optionCount === snapshot.cardCount &&
        snapshot.optionValues[0] === '' &&
        /内置[\s\S]*跟随[\s\S]*明暗/.test(snapshot.firstOption ?? ''),
      `firstOption=${snapshot.firstOption} options=${snapshot.optionCount}`
    )
    check(
      '卡片值与 select option 值一一对应',
      JSON.stringify(snapshot.cardValues) === JSON.stringify(snapshot.optionValues),
      `cards=${JSON.stringify(snapshot.cardValues)} options=${JSON.stringify(snapshot.optionValues)}`
    )

    const settingsNow = async () =>
      JSON.parse(await run(`return JSON.stringify(await window.reader.settings.get())`))

    /* ── 2. 悬停只改局部预览，不碰根属性 / 不写设置 ──────────────────────── */
    if (snapshot.themeCount > 0) {
      const hover = JSON.parse(
        await run(`
          const root = document.documentElement
          const stage = document.querySelector('[data-testid="theme-preview-stage"]')
          const cards = [...document.querySelectorAll('[data-testid="theme-card"]')]
          const target = cards[1]
          const before = {
            stageBg: getComputedStyle(stage).backgroundColor,
            theme: root.dataset.theme ?? '',
            icons: root.dataset.lpIcons ?? '',
            radius: root.dataset.lpRadius ?? '',
            border: root.dataset.lpBorder ?? '',
            shadow: root.dataset.lpShadow ?? '',
            active: stage.getAttribute('data-preview-active')
          }
          target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
          return JSON.stringify({ before, value: target.getAttribute('data-theme-value') })
        `)
      )
      await sleep(150)
      const afterHover = JSON.parse(
        await run(`
          const root = document.documentElement
          const stage = document.querySelector('[data-testid="theme-preview-stage"]')
          const activeCard = document.querySelector('[data-testid="theme-card"][data-preview="true"]')
          return JSON.stringify({
            stageBg: getComputedStyle(stage).backgroundColor,
            theme: root.dataset.theme ?? '',
            icons: root.dataset.lpIcons ?? '',
            radius: root.dataset.lpRadius ?? '',
            border: root.dataset.lpBorder ?? '',
            shadow: root.dataset.lpShadow ?? '',
            active: stage.getAttribute('data-preview-active'),
            cardPreview: activeCard ? activeCard.getAttribute('data-theme-value') : null
          })
        `)
      )
      check(
        '悬停后预览舞台背景发生变化（局部预览生效）',
        afterHover.stageBg !== hover.before.stageBg,
        `${hover.before.stageBg} -> ${afterHover.stageBg}`
      )
      check(
        '悬停后舞台标记 data-preview-active="true"，且对应卡片 data-preview="true"',
        afterHover.active === 'true' && afterHover.cardPreview === hover.value,
        JSON.stringify(afterHover)
      )
      check(
        '悬停不改变 <html> 的 data-theme / data-lp-icons / 造型根属性',
        afterHover.theme === hover.before.theme &&
          afterHover.icons === hover.before.icons &&
          afterHover.radius === hover.before.radius &&
          afterHover.border === hover.before.border &&
          afterHover.shadow === hover.before.shadow,
        `before=${JSON.stringify(hover.before)} after=${JSON.stringify(afterHover)}`
      )
      const settingsAfterHover = await settingsNow()
      check(
        '悬停不写设置（themePlugin 仍为空 / 未提交）',
        String(settingsAfterHover.themePlugin ?? '') === '',
        `themePlugin=${JSON.stringify(settingsAfterHover.themePlugin)}`
      )

      // 鼠标移出（relatedTarget 指向 body）后预览撤销。
      await run(`
        const card = document.querySelector('[data-testid="theme-card"][data-preview="true"]')
        if (card) card.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
        return true
      `)
      await sleep(150)
      const afterLeave = JSON.parse(
        await run(`
          const stage = document.querySelector('[data-testid="theme-preview-stage"]')
          return JSON.stringify({ active: stage.getAttribute('data-preview-active') })
        `)
      )
      check('鼠标移出后 data-preview-active 撤销', afterLeave.active === 'false', JSON.stringify(afterLeave))

      /* ── 3. 点击落盘 ─────────────────────────────────────────────────── */
      const clickValue = hover.value
      await run(`
        const card = [...document.querySelectorAll('[data-testid="theme-card"]')]
          .find((c) => c.getAttribute('data-theme-value') === ${JSON.stringify(clickValue)})
        card.click()
        return true
      `)
      await sleep(1200)
      const afterClick = await settingsNow()
      const selectAfterClick = await run(`
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        const selected = document.querySelector('[data-testid="theme-card"][data-selected="true"]')
        return JSON.stringify({ value: select.value, selectedValue: selected?.getAttribute('data-theme-value') ?? null })
      `)
      const clickState = JSON.parse(selectAfterClick)
      check(
        '点击卡片后设置落盘（settings.get().themePlugin）',
        String(afterClick.themePlugin ?? '') === clickValue,
        `want=${clickValue} got=${JSON.stringify(afterClick.themePlugin)}`
      )
      check(
        '点击后隐藏 select 与卡片选中态同步',
        clickState.value === clickValue && clickState.selectedValue === clickValue,
        JSON.stringify(clickState)
      )

      /* ── 4. 键盘：方向键移动 + Enter 提交 ─────────────────────────────── */
      const keyboard = JSON.parse(
        await run(`
          const cards = [...document.querySelectorAll('[data-testid="theme-card"]')]
          cards[0].focus()
          const before = document.activeElement?.getAttribute('data-theme-value') ?? null
          cards[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
          const afterArrow = document.activeElement?.getAttribute('data-theme-value') ?? null
          const tabIndex = document.activeElement?.getAttribute('tabindex') ?? null
          document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
          return JSON.stringify({ before, afterArrow, tabIndex })
        `)
      )
      await sleep(1200)
      const afterEnter = await settingsNow()
      check(
        '方向键在卡片间移动焦点（roving tabindex，目标卡 tabindex=0）',
        keyboard.before === '' &&
          keyboard.afterArrow !== '' &&
          keyboard.tabIndex === '0',
        JSON.stringify(keyboard)
      )
      check(
        'Enter 提交焦点所在卡片',
        String(afterEnter.themePlugin ?? '') === keyboard.afterArrow,
        `want=${keyboard.afterArrow} got=${JSON.stringify(afterEnter.themePlugin)}`
      )

      /* ── 5. Esc 不提交 ─────────────────────────────────────────────── */
      const beforeEsc = await settingsNow()
      await run(`
        const cards = [...document.querySelectorAll('[data-testid="theme-card"]')]
        cards[0].focus()
        cards[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
        const stage = document.querySelector('[data-testid="theme-preview-stage"]')
        const activeBefore = stage.getAttribute('data-preview-active')
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        const activeAfter = stage.getAttribute('data-preview-active')
        return JSON.stringify({ activeBefore, activeAfter })
      `)
      await sleep(300)
      const afterEsc = await settingsNow()
      check(
        'Esc 只撤预览、不改变已落盘设置',
        String(afterEsc.themePlugin ?? '') === String(beforeEsc.themePlugin ?? ''),
        `before=${JSON.stringify(beforeEsc.themePlugin)} after=${JSON.stringify(afterEsc.themePlugin)}`
      )

      /* ── 6. 失焦不提交 ─────────────────────────────────────────────────── */
      const beforeBlur = await settingsNow()
      await run(`
        const cards = [...document.querySelectorAll('[data-testid="theme-card"]')]
        cards[0].focus()
        cards[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
        document.activeElement?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
        return true
      `)
      await sleep(300)
      const afterBlur = await settingsNow()
      check(
        '失焦只撤预览、不改变已落盘设置',
        String(afterBlur.themePlugin ?? '') === String(beforeBlur.themePlugin ?? ''),
        `before=${JSON.stringify(beforeBlur.themePlugin)} after=${JSON.stringify(afterBlur.themePlugin)}`
      )

      /* ── 7. 旧 QA 用法：直接写 select.value + change ──────────────────── */
      const targetRef = snapshot.optionValues[1]
      await run(`
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        select.value = ${JSON.stringify(targetRef)}
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      `)
      await sleep(1200)
      const afterSelectChange = await settingsNow()
      check(
        '程序写 select.value + change 能落盘（兼容旧 qa-theme-plugin.cjs）',
        String(afterSelectChange.themePlugin ?? '') === targetRef,
        `want=${targetRef} got=${JSON.stringify(afterSelectChange.themePlugin)}`
      )

      // 回到内置，避免污染后续用例。
      await run(`
        const select = document.querySelector('[data-testid="theme-plugin-select"]')
        select.value = ''
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      `)
      await sleep(800)
    } else {
      console.log('[theme-gallery] SKIP 未检测到主题插件，悬停 / 点击 / 键盘 / select 切换用例跳过')
    }

    console.log(failed === 0 ? '[theme-gallery] RESULT 全部通过' : `[theme-gallery] RESULT ${failed} 项失败`)
  } catch (error) {
    failed += 1
    console.log(`[theme-gallery] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`)
  } finally {
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})
