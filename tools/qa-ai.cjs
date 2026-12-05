/**
 * B6 验收（真实 Electron）：T48 配置 / T49 外发确认与取消 / T50 本地词典。
 *
 * 前置：
 *   npm run qa:ai:prepare
 *   npm run qa:ai
 *
 * AI 请求打到本进程内起的 mock OpenAI 兼容服务，不访问外网。
 * 重点不只在“能拿到回复”，而是：
 *  - 默认关闭时阅读器没有 AI 入口；
 *  - 点“发送”之前服务端收到 0 个请求；
 *  - key 不出现在 settings / ai.status / 日志可见字段；
 *  - 取消能命中正在进行的请求；
 *  - 全书问答的 context 真的包含后文章节；
 *  - 词典完全本地查词。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(REPO, '.tmp', 'qa-ai-manifest.json'), 'utf8'))
const DATA = MANIFEST.dataDir
const USERDATA = MANIFEST.userData
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

app.setPath('userData', USERDATA)
app.disableHardwareAcceleration()
process.env.LUMENPRISM_DATA_DIR = DATA

let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[b6] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
}

async function waitFor(wc, expression, predicate = (value) => value === true, timeout = 15000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    last = await wc.executeJavaScript(expression).catch(() => undefined)
    if (predicate(last)) return last
    await sleep(180)
  }
  return last
}

async function goShelf(wc) {
  await wc.executeJavaScript(`(() => {
    const button = ([...document.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === '书架')) ?? document.querySelector('[data-testid="reader-back"]')
    if (button) button.click()
    return true
  })()`)
  await waitFor(wc, `!!document.querySelector('input[placeholder*="搜索书名"]')`, (v) => v === true, 10000)
  await wc.executeJavaScript(`(() => {
    const flat = [...document.querySelectorAll('button')].find((n) => n.getAttribute('aria-label') === '平铺')
    if (flat) flat.click()
    return flat !== undefined
  })()`)
  await sleep(800)
}

async function openBook(wc, book) {
  await waitFor(wc, `!!document.querySelector('input[placeholder*="搜索书名"]')`, (v) => v === true, 10000)
  await wc.executeJavaScript(`(() => {
    const input = [...document.querySelectorAll('input')].find((el) => (el.placeholder || '').includes('搜索书名'))
    if (!input) return 'no-input'
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(book.title)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return 'ok'
  })()`)
  const card = await waitFor(wc, `!!document.querySelector('[data-book-card="${book.id}"]')`, (v) => v === true, 12000)
  if (card !== true) return false
  await wc.executeJavaScript(`document.querySelector('[data-book-card="${book.id}"]').click()`)
  return true
}

function setInputScript(selector, value) {
  return `(() => {
    const node = document.querySelector(${JSON.stringify(selector)})
    if (!node) return 'no-node'
    const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
    setter.call(node, ${JSON.stringify(value)})
    node.dispatchEvent(new Event('input', { bubbles: true }))
    return 'ok'
  })()`
}

async function openNovel(wc, novel) {
  await goShelf(wc)
  const opened = await openBook(wc, novel)
  check(`打开小说「${novel.title}」`, opened === true)
  const ready = await waitFor(wc, `!!document.querySelector('[data-testid="novel-scroller"]')`, (v) => v === true, 20000)
  check('小说阅读器渲染', ready === true)
  await waitFor(wc, `document.querySelectorAll('[data-novel-block]').length > 3`, (v) => v === true, 15000)
  await sleep(500)
}

async function selectNovelText(wc) {
  return wc.executeJavaScript(`(() => {
    const blocks = [...document.querySelectorAll('[data-novel-chapter] [data-novel-block]')]
    const block = blocks.find((node) => (node.textContent || '').includes('第一章的正文')) || blocks[1] || blocks[0]
    if (!block) return null
    block.scrollIntoView({ block: 'center' })
    const text = block.firstChild
    if (!text || text.nodeType !== Node.TEXT_NODE) return null
    const length = Math.min(12, text.textContent.length)
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, length)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    const box = block.getBoundingClientRect()
    const scroller = document.querySelector('[data-testid="novel-scroller"]')
    scroller.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: box.left + 8, clientY: box.top + 8 }))
    return { quote: selection.toString(), x: box.left, y: box.top }
  })()`)
}

function bookByRel(part) {
  const book = MANIFEST.books.find((item) => item.relPath.includes(part))
  if (!book) throw new Error(`manifest 里找不到 ${part}`)
  return book
}

async function waitAiReady(wc) {
  return waitFor(wc, `document.querySelector('[data-testid="ai-prepare"]')?.disabled === false`, (v) => v === true, 8000)
}

async function waitUntil(run, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (run()) return true
    await sleep(120)
  }
  return false
}

async function main() {
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      let parsed = null
      try {
        parsed = JSON.parse(body)
      } catch {
        parsed = null
      }
      requests.push({ auth: req.headers.authorization, body: parsed })
      const content = parsed?.messages?.at(-1)?.content ?? ''
      if (content.includes('SLOW')) {
        setTimeout(() => {
          if (res.writableEnded) return
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ choices: [{ message: { content: 'MOCK_SLOW' } }] }))
        }, 5000)
        return
      }
      if (content.includes('FAIL')) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'mock failure' } }))
        return
      }
      const marker = content.includes('请只依据【书籍内容】')
        ? 'MOCK_ANSWER'
        : content.includes('请用 3–5 句话概括')
          ? 'MOCK_SUMMARIZE'
          : 'MOCK_TRANSLATE'
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: marker } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}/v1`

  require('../apps/desktop/out/main/index.js')
  await app.whenReady()
  let win = null
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win !== null) break
    await sleep(300)
  }
  check('窗口已创建', win !== null)
  if (win === null) {
    app.exit(1)
    return
  }
  const wc = win.webContents
  wc.on('console-message', (event, ...rest) => {
    const text = rest.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(' ')
    if (/error|Error|Uncaught/.test(text)) console.log('[b6:renderer]', text.slice(0, 800))
  })
  wc.on('render-process-gone', (_event, details) => console.log('[b6:renderer-gone]', JSON.stringify(details)))
  wc.setBackgroundThrottling(false)
  win.show()
  await sleep(1600)

  const novel = bookByRel('novel/story.txt')
  const pdf = bookByRel('pdf/qa.pdf')

  console.log('\n── T48 默认关闭与设置 ──')
  await openNovel(wc, novel)
  check('默认关闭时小说顶栏没有 AI 入口', (await wc.executeJavaScript(`!document.querySelector('[data-testid="novel-ai-toggle"]')`)) === true)

  await goShelf(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="settings-open"]').click()`)
  check('设置页打开 AI 卡片', (await waitFor(wc, `!!document.querySelector('[data-testid="settings-ai-base-url"]')`, (v) => v === true)) === true)
  check(
    'AI 默认关闭',
    (await wc.executeJavaScript(`document.querySelector('[data-testid="settings-ai-enabled"]').getAttribute('aria-checked')`)) === 'false'
  )
  check(
    '词典目录已由沙箱配置加载',
    (await waitFor(wc, `document.querySelector('[data-testid="settings-dictionary-status"]')?.getAttribute('data-count')`, (v) => v === '1')) === '1'
  )
  await wc.executeJavaScript(setInputScript('[data-testid="settings-ai-base-url"]', baseUrl))
  await wc.executeJavaScript(setInputScript('[data-testid="settings-ai-model"]', 'qa-model'))
  await wc.executeJavaScript(setInputScript('[data-testid="settings-ai-key"]', 'sk-qa-secret'))
  await wc.executeJavaScript(`document.querySelector('[data-testid="settings-ai-enabled"]').click()`)
  await sleep(300)
  await wc.executeJavaScript(`document.querySelector('[data-testid="settings-ai-save"]').click()`)
  const savedMessage = await waitFor(wc, `document.querySelector('[data-testid="settings-ai-message"]')?.textContent || ''`, (v) => typeof v === 'string' && v.includes('已保存'), 10000)
  check('AI 设置保存成功', typeof savedMessage === 'string' && savedMessage.includes('已保存'), String(savedMessage))
  const keyState = await waitFor(wc, `document.querySelector('[data-testid="settings-ai-key-state"]')?.textContent || ''`, (v) => typeof v === 'string' && v.includes('已保存在系统安全存储'), 10000)
  check('保存后显示 key 在系统安全存储', typeof keyState === 'string' && keyState.includes('已保存在系统安全存储'), String(keyState))

  const status = await wc.executeJavaScript(`window.reader.ai.status()`)
  check('AI 状态为已配置', status?.configured === true && status?.hasKey === true, JSON.stringify(status))
  check('ai.status 不返回 key 明文', !Object.prototype.hasOwnProperty.call(status ?? {}, 'key') && !Object.prototype.hasOwnProperty.call(status ?? {}, 'apiKey'))
  const settingsJson = await wc.executeJavaScript(`window.reader.settings.get().then((value) => JSON.stringify(value))`)
  check('settings.json 不出现 key 明文', typeof settingsJson === 'string' && !settingsJson.includes('sk-qa-secret'))

  await wc.executeJavaScript(`document.querySelector('[data-testid="settings-back"]').click()`)
  await sleep(800)

  console.log('\n── T49 划词翻译：确认前零请求 ──')
  await openNovel(wc, novel)
  check('开启后小说顶栏出现 AI 入口', (await waitFor(wc, `!!document.querySelector('[data-testid="novel-ai-toggle"]')`, (v) => v === true)) === true)
  const selection = await selectNovelText(wc)
  check('小说正文可选中', selection !== null && selection.x > 0 && selection.y > 0, JSON.stringify(selection))
  check('选区工具条出现', (await waitFor(wc, `!!document.querySelector('[data-testid="novel-selection-toolbar"]')`, (v) => v === true)) === true)
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-selection-translate"]').click()`)
  check('AI 面板打开', (await waitFor(wc, `!!document.querySelector('[data-testid="ai-panel"]')`, (v) => v === true)) === true)
  const panelText = await wc.executeJavaScript(`document.querySelector('[data-testid="ai-panel"]')?.textContent || ''`)
  check('AI 面板展示选区原文', typeof panelText === 'string' && panelText.includes('这是第一章的正文'), String(panelText).slice(0, 200))
  check('已配置时没有设置提示', (await wc.executeJavaScript(`!document.querySelector('[data-testid="ai-setup-hint"]')`)) === true)
  await waitAiReady(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-prepare"]').click()`)
  check('确认卡出现', (await waitFor(wc, `!!document.querySelector('[data-testid="ai-confirm"]')`, (v) => v === true)) === true)
  check('确认前服务端收到 0 个请求', requests.length === 0, String(requests.length))
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-send"]').click()`)
  const translated = await waitFor(wc, `document.querySelector('[data-testid="ai-result"]')?.textContent || ''`, (v) => v === 'MOCK_TRANSLATE', 15000)
  check('翻译结果展示', translated === 'MOCK_TRANSLATE', String(translated))
  check('确认后只发一次请求', requests.length === 1, String(requests.length))
  check('请求携带 Bearer key', requests[0]?.auth === 'Bearer sk-qa-secret', String(requests[0]?.auth))
  const translateContent = requests[0]?.body?.messages?.at(-1)?.content ?? ''
  check('翻译只发送选区文字', translateContent.includes('这是第一章的正文') && translateContent.includes('范围：选区'), translateContent.slice(0, 200))
  check('翻译不夹带后文章节', !translateContent.includes('第二章标记词'))

  console.log('\n── T49 全书问答：上下文截断与后文章节 ──')
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-close"]').click()`)
  await waitFor(wc, `!document.querySelector('[data-testid="ai-panel"]')`, (v) => v === true, 5000)
  await wc.executeJavaScript(`document.querySelector('[data-testid="novel-ai-toggle"]').click()`)
  await waitFor(wc, `!!document.querySelector('[data-testid="ai-question"]')`, (v) => v === true, 5000)
  await wc.executeJavaScript(setInputScript('[data-testid="ai-question"]', '这本书讲了什么？'))
  await waitAiReady(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-prepare"]').click()`)
  const askConfirm = await waitFor(wc, `document.querySelector('[data-testid="ai-confirm"]')?.textContent || ''`, (v) => typeof v === 'string' && v.includes('全书'), 15000)
  check('全书问答确认卡标注全书范围', typeof askConfirm === 'string' && askConfirm.includes('全书'), String(askConfirm).slice(0, 200))
  check('准备全书上下文仍不发送', requests.length === 1, String(requests.length))
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-send"]').click()`)
  const answered = await waitFor(wc, `document.querySelector('[data-testid="ai-result"]')?.textContent || ''`, (v) => v === 'MOCK_ANSWER', 15000)
  check('全书问答结果展示', answered === 'MOCK_ANSWER', String(answered))
  const askContent = requests[1]?.body?.messages?.at(-1)?.content ?? ''
  check('全书问答包含后文章节', askContent.includes('第二章标记词') && askContent.includes('月光落在旧城墙上'), askContent.slice(0, 300))
  check('全书问答包含用户问题', askContent.includes('这本书讲了什么？'))

  console.log('\n── T49 失败与取消 ──')
  await wc.executeJavaScript(setInputScript('[data-testid="ai-question"]', 'FAIL'))
  await waitAiReady(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-prepare"]').click()`)
  await waitFor(wc, `!!document.querySelector('[data-testid="ai-confirm"]')`, (v) => v === true, 5000)
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-send"]').click()`)
  const errorText = await waitFor(wc, `document.querySelector('[data-testid="ai-error"]')?.textContent || ''`, (v) => typeof v === 'string' && v.includes('HTTP 500'), 15000)
  check('服务端错误显示为可读提示', typeof errorText === 'string' && errorText.includes('HTTP 500'), String(errorText))

  await wc.executeJavaScript(setInputScript('[data-testid="ai-question"]', 'SLOW'))
  await waitAiReady(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-prepare"]').click()`)
  await waitFor(wc, `!!document.querySelector('[data-testid="ai-confirm"]')`, (v) => v === true, 5000)
  const beforeSlow = requests.length
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-send"]').click()`)
  check('慢请求进入 loading', (await waitFor(wc, `!!document.querySelector('[data-testid="ai-loading"]')`, (v) => v === true, 5000)) === true)
  await waitUntil(() => requests.length > beforeSlow, 4000)
  const beforeCancel = requests.length
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-stop"]').click()`)
  await waitFor(wc, `!document.querySelector('[data-testid="ai-loading"]')`, (v) => v === true, 5000)
  check('取消后 loading 消失', (await wc.executeJavaScript(`!document.querySelector('[data-testid="ai-loading"]')`)) === true)
  check('取消请求已到达服务端', beforeCancel >= 4, String(beforeCancel))
  check('取消后没有结果覆盖', (await wc.executeJavaScript(`!document.querySelector('[data-testid="ai-result"]')`)) === true)
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-close"]').click()`)

  console.log('\n── PDF 接入与本地词典 ──')
  await goShelf(wc)
  const openedPdf = await openBook(wc, pdf)
  check(`打开 PDF「${pdf.title}」`, openedPdf === true)
  check('PDF 第一页渲染', (await waitFor(wc, `!!document.querySelector('[data-testid="pdf-page"][data-page-index="0"]')`, (v) => v === true, 20000)) === true)
  check('PDF 出现 AI 入口', (await waitFor(wc, `!!document.querySelector('[data-testid="pdf-ai-toggle"]')`, (v) => v === true)) === true)
  await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-ai-toggle"]').click()`)
  await waitFor(wc, `!!document.querySelector('[data-testid="ai-question"]')`, (v) => v === true, 5000)
  await wc.executeJavaScript(setInputScript('[data-testid="ai-question"]', 'PDF 讲了什么？'))
  await waitAiReady(wc)
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-prepare"]').click()`)
  const pdfConfirm = await waitFor(
    wc,
    `document.querySelector('[data-testid="ai-confirm"]')?.textContent || ''`,
    (v) => typeof v === 'string' && v.includes('PDF 全文'),
    15000
  )
  check('PDF 问答确认卡标注 PDF 全文', typeof pdfConfirm === 'string' && pdfConfirm.includes('PDF 全文'), String(pdfConfirm).slice(0, 200))
  const beforePdfSend = requests.length
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-send"]').click()`)
  await waitFor(wc, `document.querySelector('[data-testid="ai-result"]')?.textContent || ''`, (v) => v === 'MOCK_ANSWER', 15000)
  check('PDF 问答发一次请求', requests.length === beforePdfSend + 1, String(requests.length))
  const pdfContent = requests.at(-1)?.body?.messages?.at(-1)?.content ?? ''
  check('PDF 全文抽取包含页文字', pdfContent.includes('B6 PDF page 1 marker'), pdfContent.slice(0, 300))
  await wc.executeJavaScript(`document.querySelector('[data-testid="ai-close"]').click()`)

  check('PDF 出现词典入口', (await wc.executeJavaScript(`!!document.querySelector('[data-testid="pdf-dictionary-toggle"]')`)) === true)
  await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-dictionary-toggle"]').click()`)
  check('词典面板打开', (await waitFor(wc, `!!document.querySelector('[data-testid="dictionary-panel"]')`, (v) => v === true)) === true)
  await waitFor(wc, `document.querySelector('[data-testid="dictionary-search"]')?.disabled === false`, (v) => v === true, 10000)
  await wc.executeJavaScript(setInputScript('[data-testid="dictionary-query"]', 'alpha'))
  await wc.executeJavaScript(`document.querySelector('[data-testid="dictionary-search"]').click()`)
  const definition = await waitFor(wc, `document.querySelector('[data-testid="dictionary-entry"]')?.textContent || ''`, (v) => typeof v === 'string' && v.includes('Alpha'), 10000)
  check('本地词典命中 alpha', typeof definition === 'string' && definition.includes('Alpha') && definition.includes('first entry'), String(definition).slice(0, 200))
  check('查词不需要网络（服务端请求数不变）', requests.length === beforePdfSend + 1, String(requests.length))
  await wc.executeJavaScript(`document.querySelector('[data-testid="dictionary-close"]').click()`)

  server.close()
  console.log(`\n[b6] RESULT ${failed === 0 ? '全部通过' : failed + ' 项失败'}`)
  app.exit(failed === 0 ? 0 : 1)
}

void main().catch((error) => {
  console.error(error)
  app.exit(1)
})
