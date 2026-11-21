/**
 * CDP 驱动的运行时验收脚本（非产品代码）。
 * 用法：先以 --remote-debugging-port=9222 启动应用，再 node tools/cdp-qa.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const OUT = path.resolve('.tmp')
const PORT = 9222

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function targets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json`)
  return res.json()
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.id = 0
    this.pending = new Map()
    this.logs = []
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve())
      this.ws.addEventListener('error', (e) => reject(e))
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
        return
      }
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')
        this.logs.push(`[${msg.params.type}] ${text}`)
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        this.logs.push(`[exception] ${msg.params.exceptionDetails?.exception?.description ?? ''}`)
      }
    })
  }

  send(method, params = {}) {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`timeout: ${method}`))
        }
      }, 30000)
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed')
    }
    return result.result?.value
  }

  async shot(name) {
    const frames = []
    const onMsg = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.method === 'Page.screencastFrame') {
        frames.push(m.params.data)
        this.ws.send(
          JSON.stringify({
            id: ++this.id,
            method: 'Page.screencastFrameAck',
            params: { sessionId: m.params.sessionId }
          })
        )
      }
    }
    this.ws.addEventListener('message', onMsg)
    try {
      await this.send('Page.startScreencast', {
        format: 'png',
        everyNthFrame: 1,
        maxWidth: 1320,
        maxHeight: 880
      })
      const started = Date.now()
      while (frames.length === 0 && Date.now() - started < 8000) await sleep(120)
      await sleep(250)
    } finally {
      await this.send('Page.stopScreencast').catch(() => {})
      this.ws.removeEventListener('message', onMsg)
    }
    if (!frames.length) throw new Error('screencast 未取到帧')
    const file = path.join(OUT, `${name}.png`)
    fs.writeFileSync(file, Buffer.from(frames[frames.length - 1], 'base64'))
    console.log(`shot -> ${file} (${frames.length} frames)`)
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const list = await targets()
  const page = list.find((t) => t.type === 'page')
  if (!page) throw new Error('找不到页面目标，应用是否以 --remote-debugging-port 启动？')
  const cdp = new Cdp(page.webSocketDebuggerUrl)
  await cdp.ready
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await sleep(1500)

  console.log('renderer url:', page.url)
  console.log('api 存在:', await cdp.evaluate('typeof window.reader'))
  console.log('源数量:', await cdp.evaluate('window.reader.sources.list().then(s => s.length)'))

  await cdp.shot('01-before-scan')

  const scan = await cdp.evaluate(`
    window.reader.library.scan('src_fixtures').then(r => JSON.stringify(r))
  `)
  console.log('扫描结果:', scan)
  await sleep(1500)
  await cdp.shot('02-shelf')

  console.log('书架条目:', await cdp.evaluate(`
    (async () => {
      const books = await window.reader.library.list()
      return JSON.stringify(books.map(b => [b.title, b.kind, b.format, b.confidence.toFixed(2), b.pageCount]))
    })()
  `))

  // 点击第一本漫画卡片，进入阅读器
  const clicked = await cdp.evaluate(`
    (() => {
      const cards = [...document.querySelectorAll('[data-book-card]')]
      if (!cards.length) return 'no-card'
      cards[0].click()
      return cards.length + ' cards, clicked ' + cards[0].getAttribute('data-book-card')
    })()
  `)
  console.log('点击卡片:', clicked)
  await sleep(2500)
  await cdp.shot('03-reader')

  console.log('阅读器页数文本:', await cdp.evaluate(`
    (() => {
      const el = document.querySelector('[data-reader-pageinfo]')
      return el ? el.textContent : 'not-found'
    })()
  `))

  // 滚动到第二页位置
  await cdp.evaluate(`
    (() => {
      const sc = document.querySelector('[data-reader-scroll]')
      if (sc) sc.scrollBy({ top: Math.round(window.innerHeight * 0.9), behavior: 'instant' })
      return true
    })()
  `)
  await sleep(1800)
  await cdp.shot('04-reader-scrolled')

  console.log('图片节点数:', await cdp.evaluate(`document.querySelectorAll('[data-reader-scroll] img').length`))
  console.log('--- console logs ---')
  console.log(cdp.logs.slice(-25).join('\n') || '(无)')
  cdp.ws.close()
}

main().catch((err) => {
  console.error('QA FAILED:', err.message)
  process.exit(1)
})
