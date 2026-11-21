/**
 * 运行时验收 · 第四组：分组书架 / 卡片 P数·大小 / 标签编辑 / 排序 / 标签筛选 /
 * 小说无极滚动 / EPUB 漫画（非产品代码）。
 *
 * 跑的是真实产品主进程 + 真实渲染层，数据根指向 .tmp/qa-data 副本，
 * 绝不写 H:\AICache\Lumenprism\data（用户实例可能正在运行）。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// 必须在 require 产品代码之前设置：
//  - env 最高优先级，冒烟走 .tmp 副本数据根；
//  - 独立 userData：requestSingleInstanceLock 按 userData 判锁，
//    用户正开着 Lumenprism.exe，共用默认 userData 会抢锁失败直接退出。
const QA_DATA = path.resolve(__dirname, '..', '.tmp', 'qa-data')
process.env.LUMENPRISM_DATA_DIR = QA_DATA
const QA_USERDATA = path.resolve(__dirname, '..', '.tmp', 'qa-userdata')
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)

const OUT = path.resolve(__dirname, '..', '.tmp')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log('[qa4]', ...a)

let failed = 0
function check(name, ok, detail = '') {
  const tag = ok ? 'PASS' : 'FAIL'
  if (!ok) failed += 1
  console.log(`[qa4] ${tag} ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function shot(wc, name) {
  const img = await wc.capturePage()
  fs.writeFileSync(path.join(OUT, `${name}.png`), img.toPNG())
  log(`shot ${name}`)
}

/** 点侧栏里的挂载源（按标签文字前缀匹配，避免误伤别的按钮） */
async function clickSource(wc, label) {
  return wc.executeJavaScript(`
    (() => {
      const buttons = [...document.querySelectorAll('aside button')]
      const target = buttons.find((b) => {
        const span = b.querySelector('span.block')
        return span !== null && span.textContent.trim() === ${JSON.stringify(label)}
      })
      if (!target) return 'no-source'
      target.click()
      return 'ok'
    })()
  `)
}

/** 按标题关键字打开一本书 */
async function openByTitle(wc, keyword) {
  return wc.executeJavaScript(`
    (() => {
      const cards = [...document.querySelectorAll('[data-book-card]')]
      const card = cards.find((c) => c.textContent.includes(${JSON.stringify(keyword)}))
      if (!card) return 'no-card'
      card.click()
      return 'opened'
    })()
  `)
}

async function back(wc) {
  await wc.executeJavaScript(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1 })()`)
  await sleep(1500)
}

/** 搜索框过滤：源里有几百本书，目标可能不在首屏 120 张卡里 */
async function searchBook(wc, keyword) {
  const result = await wc.executeJavaScript(`
    (() => {
      const input = document.querySelector('input[placeholder="搜索书名"]')
      if (!input) return 'no-input'
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, ${JSON.stringify(keyword)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return 'ok'
    })()
  `)
  await sleep(1200)
  return result
}

/** 滚动书架到底，触发「再渲染一批」 */async function scrollShelf(wc, times) {
  for (let i = 0; i < times; i += 1) {
    await wc.executeJavaScript(`
      (() => {
        const scroller = [...document.querySelectorAll('div')].find((d) => {
          if (!(typeof d.className === 'string' && d.className.includes('overflow-y-auto'))) return false
          return d.querySelector('[data-book-card]') !== null
        })
        if (!scroller) return 'no-scroller'
        scroller.scrollTop = scroller.scrollHeight
        scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
        return 'ok'
      })()
    `)
    await sleep(700)
  }
}


/** 读当前章号（阅读器头部「第 X / N 章」） */
async function chapterInfo(wc) {
  const info = await wc.executeJavaScript(`
    (() => {
      const texts = [...document.querySelectorAll('header p')].map((p) => p.textContent.trim())
      const text = texts.find((t) => /第\\s*\\d+\\s*\\//.test(t)) ?? ''
      const m = /第\\s*(\\d+)\\s*\\/\\s*(\\d+)\\s*章/.exec(text)
      return { text, chapter: m ? Number(m[1]) : -1, total: m ? Number(m[2]) : -1 }
    })()
  `)
  return info
}

/** 滚动阅读器内容：'bottom' 到底 / 'top' 到顶 */
async function scrollReader(wc, where) {
  await wc.executeJavaScript(`
    (() => {
      const scroller = [...document.querySelectorAll('div')].find((d) => {
        if (!(typeof d.className === 'string' && d.className.includes('overflow-y-auto'))) return false
        return d.querySelector('h1') !== null
      })
      if (!scroller) return 'no-scroller'
      scroller.scrollTop = ${where === 'top' ? '0' : 'scroller.scrollHeight'}
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
      return 'ok'
    })()
  `)
}

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  try {
    await sleep(3200)
    const win = BrowserWindow.getAllWindows()[0]
    const wc = win.webContents
    // 窗口被遮挡 / 失焦时 Electron 会节流 requestAnimationFrame，
    // 无极滚动、懒加载、进度回写全部依赖 rAF —— 冒烟必须关掉节流。
    wc.setBackgroundThrottling(false)
    win.setAlwaysOnTop(true, 'screen-saver')
    win.show()
    win.focus()
    await sleep(600)
    const rafOk = await wc.executeJavaScript(
      `new Promise((resolve) => { const t = setTimeout(() => resolve('raf-timeout'), 2000); requestAnimationFrame(() => { clearTimeout(t); resolve('raf-ok') }) })`
    )
    log('requestAnimationFrame =', rafOk)
    check('rAF 正常触发（窗口未被节流）', rafOk === 'raf-ok', String(rafOk))

    /* ── ① benzi 分组书架：分组标题 + 卡片 P 数 / 文件大小 ───────────── */
    log('select benzi =', await clickSource(wc, 'benzi'))
    await sleep(2600)
    await shot(wc, 'qa4-shelf-groups')

    const first = await wc.executeJavaScript(`
      (() => {
        const headers = [...document.querySelectorAll('h2')].map((h) => h.textContent.trim())
        const cards = [...document.querySelectorAll('[data-book-card]')].slice(0, 30)
        return {
          groups: headers,
          cards: cards.length,
          withPages: cards.filter((c) => /[0-9]+P/.test(c.textContent)).length,
          withSize: cards.filter((c) => /[0-9]+(\\.[0-9]+)?\\s?(B|KB|MB|GB|TB)/.test(c.textContent)).length
        }
      })()
    `)
    check('分组标题已渲染', first.groups.length >= 1, first.groups.slice(0, 6).join(' / '))
    check('卡片显示 XXP', first.withPages >= 25, `${first.withPages}/${first.cards} 张带页数`)
    check('卡片显示文件大小', first.withSize >= 25, `${first.withSize}/${first.cards} 张带大小`)

    // 继续往下滚，验证「第二、第三个分组」也成立（分组是按实际目录切出来的）
    await scrollShelf(wc, 8)
    const more = await wc.executeJavaScript(`
      (() => {
        const headers = [...document.querySelectorAll('h2')].map((h) => h.textContent.trim())
        return { groups: headers, cards: document.querySelectorAll('[data-book-card]').length }
      })()
    `)
    check('滚动后出现多个分组', more.groups.length >= 2, `${more.groups.length} 组 / ${more.cards} 张卡：${more.groups.slice(0, 8).join(' / ')}`)
    await shot(wc, 'qa4-shelf-groups-more')

    /* ── ② 右键卡片 → 编辑信息 → 打标签 ────────────────────────────── */
    const menuOk = await wc.executeJavaScript(`
      (() => {
        const card = document.querySelector('[data-book-card]')
        if (!card) return 'no-card'
        const rect = card.getBoundingClientRect()
        card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 40, clientY: rect.top + 40 }))
        return 'ok'
      })()
    `)
    await sleep(800)
    const editOk = await wc.executeJavaScript(`
      (() => {
        const target = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('编辑信息'))
        if (!target) return 'no-edit'
        target.click()
        return 'ok'
      })()
    `)
    check('右键菜单出现「编辑信息」', menuOk === 'ok' && editOk === 'ok', `${menuOk}/${editOk}`)
    await sleep(700)
    await shot(wc, 'qa4-info-dialog')

    const tagOk = await wc.executeJavaScript(`
      (() => {
        const input = document.querySelector('input[placeholder*="输入标签"]')
        if (!input) return 'no-input'
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '冒烟验收')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        return 'typed'
      })()
    `)
    await sleep(500)
    const saveOk = await wc.executeJavaScript(`
      (() => {
        const save = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '保存')
        if (!save) return 'no-save'
        save.click()
        return 'ok'
      })()
    `)
    check('打标签并保存', tagOk === 'typed' && saveOk === 'ok', `${tagOk}/${saveOk}`)
    await sleep(1600)

    const chipOk = await wc.executeJavaScript(`
      (() => {
        const chip = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('冒烟验收'))
        return chip ? 'count:' + chip.textContent.trim() : 'no-chip'
      })()
    `)
    check('工具栏出现标签筛选 chip', chipOk.startsWith('count:'), chipOk)
    await shot(wc, 'qa4-tag-chip')

    /* ── ③ 标签筛选：点 chip 只剩那一本 ────────────────────────────── */
    const filtered = await wc.executeJavaScript(`
      (() => {
        const chip = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('冒烟验收'))
        if (!chip) return { error: 'no-chip' }
        chip.click()
        return { clicked: true }
      })()
    `)
    await sleep(1200)
    const filteredInfo = await wc.executeJavaScript(`
      (() => {
        const cards = [...document.querySelectorAll('[data-book-card]')]
        return { count: cards.length, titles: cards.map((c) => c.textContent.slice(0, 30)) }
      })()
    `)
    check('标签筛选只剩标记过的那本', filtered.clicked === true && filteredInfo.count === 1, `${filteredInfo.count} 张：${filteredInfo.titles.join(' | ')}`)
    await shot(wc, 'qa4-tag-filtered')

    // 取消筛选
    await wc.executeJavaScript(`
      (() => {
        const chip = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('冒烟验收'))
        if (chip) chip.click()
        return 1
      })()
    `)
    await sleep(900)

    /* ── ④ 排序：切到「系列」 ───────────────────────────────────────── */
    const sortOpened = await wc.executeJavaScript(`
      (() => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('最近阅读'))
        if (!btn) return 'no-sort'
        btn.click()
        return 'ok'
      })()
    `)
    await sleep(500)
    const sortPicked = await wc.executeJavaScript(`
      (() => {
        const item = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '系列')
        if (!item) return 'no-series'
        item.click()
        return 'ok'
      })()
    `)
    await sleep(1400)
    const sortLabel = await wc.executeJavaScript(`
      (() => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '系列')
        return btn ? 'series-active' : 'not-active'
      })()
    `)
    check('排序可切换到「系列」', sortOpened === 'ok' && sortPicked === 'ok' && sortLabel === 'series-active', `${sortOpened}/${sortPicked}/${sortLabel}`)
    await shot(wc, 'qa4-sort-series')

    /* ── ⑤ 小说无极滚动（xs 源 · 虫之歌） ──────────────────────────── */
    log('select xs =', await clickSource(wc, 'xs'))
    await sleep(2400)
    log('search 虫之歌 =', await searchBook(wc, '虫之歌'))
    log('open novel =', await openByTitle(wc, '虫之歌'))
    await sleep(4000)
    const novelBefore = await wc.executeJavaScript(`
      (() => {
        const scroller = [...document.querySelectorAll('div')].find((d) => {
          if (!(typeof d.className === 'string' && d.className.includes('overflow-y-auto'))) return false
          return d.querySelector('h1') !== null
        })
        const inReader = scroller ? scroller.querySelectorAll('h1').length : 0
        return { chapters: inReader, hasScroller: scroller !== undefined, all: document.querySelectorAll('h1').length }
      })()
    `)
    check('小说打开并渲染出章节', novelBefore.hasScroller && novelBefore.chapters >= 1, JSON.stringify(novelBefore))

    /* 用目录跳到第 26 章：窗口首章变成 25，才有「向上回插」可言 */
    const tocOpened = await wc.executeJavaScript(`
      (() => {
        const btn = document.querySelector('button[aria-label="目录"]')
        if (!btn) return 'no-toc'
        btn.click()
        return 'ok'
      })()
    `)
    await sleep(900)
    const picked = await wc.executeJavaScript(`
      (() => {
        const btn = [...document.querySelectorAll('aside button')].find((b) => {
          const span = b.querySelector('span')
          return span !== null && span.textContent.trim() === '26'
        })
        if (!btn) return 'no-chapter'
        btn.click()
        return 'ok'
      })()
    `)
    check('目录可跳转到指定章节', tocOpened === 'ok' && picked === 'ok', `${tocOpened}/${picked}`)
    await sleep(2500)
    const atChapter = await chapterInfo(wc)
    check('跳章后停在第 26 章', atChapter.chapter === 26, atChapter.text)

    /* 向下滚：自动接下一章 */
    for (let i = 0; i < 5; i += 1) {
      await scrollReader(wc, 'bottom')
      await sleep(1500)
    }
    const novelAfter = await wc.executeJavaScript(`
      (() => {
        const scroller = [...document.querySelectorAll('div')].find((d) => {
          if (!(typeof d.className === 'string' && d.className.includes('overflow-y-auto'))) return false
          return d.querySelector('h1') !== null
        })
        return {
          chapters: scroller ? scroller.querySelectorAll('h1').length : 0,
          scrollTop: scroller ? Math.round(scroller.scrollTop) : -1,
          height: scroller ? scroller.scrollHeight : -1
        }
      })()
    `)
    check('小说滚动到底自动接章', novelAfter.chapters > 1, `${novelAfter.chapters} 章（scrollTop=${novelAfter.scrollTop}/${novelAfter.height}）`)
    await shot(wc, 'qa4-novel-scroll')

    /* 向上滚：回插上一章，且视口不能跳回顶部 */
    for (let i = 0; i < 5; i += 1) {
      await scrollReader(wc, 'top')
      await sleep(1500)
    }
    const prepended = await wc.executeJavaScript(`
      (() => {
        const scroller = [...document.querySelectorAll('div')].find((d) => {
          if (!(typeof d.className === 'string' && d.className.includes('overflow-y-auto'))) return false
          return d.querySelector('h1') !== null
        })
        const firstEl = scroller ? scroller.querySelector('h1') : null
        return {
          chapters: scroller ? scroller.querySelectorAll('h1').length : 0,
          scrollTop: scroller ? Math.round(scroller.scrollTop) : -1,
          firstTitle: firstEl ? firstEl.textContent.trim() : ''
        }
      })()
    `)
    check('向上滚回插上一章', prepended.chapters > novelAfter.chapters, `${novelAfter.chapters} 章 → ${prepended.chapters} 章，首章「${prepended.firstTitle}」`)
    check('前插后视口未跳回顶部', prepended.scrollTop > 0, `scrollTop=${prepended.scrollTop}`)
    await shot(wc, 'qa4-novel-prepend')

    /* ── ⑥ 上次阅读位置：重开应回到上次章节 + 进度落盘 ─────────────────── */
    const beforeExit = await chapterInfo(wc)
    await back(wc)
    await sleep(1400)
    log('reopen novel =', await openByTitle(wc, '虫之歌'))
    await sleep(4000)
    const restored = await chapterInfo(wc)
    check('重开小说回到上次阅读位置', restored.chapter === beforeExit.chapter, `退出前第 ${beforeExit.chapter} 章 → 重开第 ${restored.chapter} 章（${restored.text}）`)
    await shot(wc, 'qa4-novel-restore')
    await back(wc)
    await sleep(1600)

    const progressFile = path.join(QA_DATA, 'progress.json')
    let progressOk = false
    let progressDetail = progressFile
    if (fs.existsSync(progressFile)) {
      const raw = JSON.parse(fs.readFileSync(progressFile, 'utf8'))
      const entries = raw.entries ?? {}
      const values = Object.values(entries)
      const hit = values.find((p) => (p?.permille ?? 0) > 0)
      progressOk = values.length > 0 && hit !== undefined
      progressDetail = `${values.length} 条 / 命中 permille=${hit?.permille ?? 'n/a'}`
    }
    check('阅读进度已落盘 progress.json', progressOk, progressDetail)

/* ── ⑦ EPUB 漫画（mh 源 · Kmoe 图片书） ─────────────────────────── */
    log('select mh =', await clickSource(wc, 'mh'))
    await sleep(2400)
    // 必须点真正的 EPUB：mh 里同名的 .mobi 是 Kindle 私有格式，点开只会弹「无法识别」
    log('search 081-090 =', await searchBook(wc, '081-090'))
    const epubComicOk = await openByTitle(wc, '081-090')
    await sleep(6000)
    const imgInfo = await wc.executeJavaScript(`
      (() => {
        const header = document.querySelector('header')
        const imgs = [...document.querySelectorAll('img')].filter((i) => i.naturalWidth > 200)
        const texts = [...document.querySelectorAll('header p')].map((p) => p.textContent.trim())
        return {
          reader: header !== null,
          imgs: imgs.length,
          w: imgs.length > 0 ? imgs[0].naturalWidth : 0,
          texts
        }
      })()
    `)
    check(
      'EPUB 漫画可打开并出图',
      epubComicOk === 'opened' && imgInfo.reader === true && imgInfo.imgs > 0,
      `${epubComicOk} / 阅读器=${imgInfo.reader} / ${imgInfo.imgs} 张图(宽 ${imgInfo.w}) / ${imgInfo.texts.join(' | ')}`
    )
    await shot(wc, 'qa4-epub-comic')

    console.log(failed === 0 ? '[qa4] RESULT 全部通过' : `[qa4] RESULT ${failed} 项失败`)
  } catch (error) {
    console.log('[qa4] ERROR', String(error && error.stack ? error.stack : error))
    failed += 1
  } finally {
    await sleep(400)
    app.exit(failed === 0 ? 0 : 1)
  }
})
