// P1.5 书源树截图：展开一个书源 / 两个书源 / 折叠当前书源 / 1000px 窗口。
// 只用 `.tmp/qa-shot-*` 沙箱；为「两个书源」在数据副本里插入一个空书源，不影响 qa6。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const REPO = path.resolve(__dirname, '..')
const SRC_DATA = path.join(REPO, '.tmp', 'qa6-data')
const DATA = path.join(REPO, '.tmp', 'qa-shot-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-shot-userdata')
const OUT = path.join(REPO, 'docs', 'prototype', 'shots', 'p1.5')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

fs.rmSync(DATA, { recursive: true, force: true })
fs.cpSync(SRC_DATA, DATA, { recursive: true })
fs.rmSync(USERDATA, { recursive: true, force: true })
fs.mkdirSync(USERDATA, { recursive: true })
fs.mkdirSync(OUT, { recursive: true })

// 第二个书源：只用于看清「多书源同时展开」的层级，不塞书，避免改 qa6 的断言基数。
{
  const Database = require('better-sqlite3')
  const db = new Database(path.join(DATA, 'lumenprism.db'))
  db.prepare(
    `INSERT OR REPLACE INTO sources (id, kind, label, uri, created_at, last_scan_at, classifier_version)
     VALUES (?, 'local', ?, ?, ?, ?, 11)`
  ).run('qa6second0001', '资料库', path.join(REPO, '.tmp', 'qa6-shot-empty'), Date.now(), Date.now())
  db.close()
  fs.mkdirSync(path.join(REPO, '.tmp', 'qa6-shot-empty'), { recursive: true })
  const libraryPath = path.join(DATA, 'library.json')
  if (fs.existsSync(libraryPath)) {
    const library = JSON.parse(fs.readFileSync(libraryPath, 'utf8'))
    library.sources = [
      ...(library.sources ?? []),
      {
        id: 'qa6second0001',
        kind: 'local',
        label: '资料库',
        uri: path.join(REPO, '.tmp', 'qa6-shot-empty'),
        createdAt: Date.now(),
        lastScanAt: Date.now(),
        classifierVersion: 11,
        syncKey: 'local:资料库',
      },
    ]
    fs.writeFileSync(libraryPath, JSON.stringify(library), 'utf8')
  }
}

app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

async function waitFor(wc, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await wc.executeJavaScript(expression).catch(() => null)
    if (value) return value
    await sleep(200)
  }
  return null
}

const treeState = `(() => ({
  rows: [...document.querySelectorAll('[data-testid="source-tree-row"]')].map((row) => ({
    id: row.getAttribute('data-sub-source'),
    label: (row.querySelector('[data-testid="source-tree-label"]')?.textContent || row.textContent || '').trim(),
    expanded: row.getAttribute('aria-expanded'),
    active: row.getAttribute('data-active')
  })),
  groups: document.querySelectorAll('[data-testid="source-tree-group"]').length,
  activeItems: [...document.querySelectorAll('[data-testid="library-source-tree"] [data-active="true"]')]
    .map((node) => node.getAttribute('data-sub-item') || node.getAttribute('data-sub-source'))
}))()`

async function shot(wc, name) {
  const image = await wc.capturePage()
  const file = path.join(OUT, name)
  fs.writeFileSync(file, image.toPNG())
  console.log(`[shot] ${file} ${image.getSize().width}x${image.getSize().height}`)
}

app.whenReady().then(async () => {
  let win = null
  while (win === null) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win === null) await sleep(300)
  }
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  win.show()
  win.setSize(1280, 820)
  await waitFor(wc, `document.querySelectorAll('[data-testid="source-tree-row"]').length >= 2`, 20000)
  await sleep(700)

  console.log('[tree] initial', JSON.stringify(await wc.executeJavaScript(treeState)))

  // 1) 只展开当前一个书源
  const currentId = await wc.executeJavaScript(
    `document.querySelector('[data-testid="source-tree-row"][data-active="true"]')?.getAttribute('data-sub-source')
     || document.querySelector('[data-testid="source-tree-row"][aria-expanded="true"]')?.getAttribute('data-sub-source')`
  )
  const secondId = await wc.executeJavaScript(
    `[...document.querySelectorAll('[data-testid="source-tree-row"]')]
      .map((row) => row.getAttribute('data-sub-source'))
      .find((id) => id !== ${JSON.stringify(currentId)})`
  )
  await wc.executeJavaScript(`(() => {
    const row = document.querySelector('[data-testid="source-tree-row"][data-sub-source=${JSON.stringify(currentId)}]')
    if (row?.getAttribute('aria-expanded') !== 'true') row?.querySelector('[data-testid="source-tree-toggle"]')?.click()
  })()`)
  await sleep(400)
  await shot(wc, '1-展开一个书源.png')

  // 2) 两个书源同时展开
  await wc.executeJavaScript(
    `document.querySelector('[data-testid="source-tree-row"][data-sub-source=${JSON.stringify(secondId)}] [data-testid="source-tree-toggle"]')?.click()`
  )
  await sleep(400)
  const both = await wc.executeJavaScript(treeState)
  if (both.groups !== 2) throw new Error(`两个书源没有同时展开：${JSON.stringify(both)}`)
  await shot(wc, '2-两个书源同时展开.png')

  // 3) 折叠当前书源（书源行自己高亮）
  await wc.executeJavaScript(
    `document.querySelector('[data-testid="source-tree-row"][data-sub-source=${JSON.stringify(currentId)}] [data-testid="source-tree-toggle"]')?.click()`
  )
  await sleep(400)
  const collapsed = await wc.executeJavaScript(treeState)
  if (collapsed.rows.find((row) => row.id === currentId)?.active !== 'true' || collapsed.activeItems.length !== 1) {
    throw new Error(`折叠当前书源后高亮不唯一：${JSON.stringify(collapsed)}`)
  }
  await shot(wc, '3-折叠当前书源.png')

  // 4) 1000px 窗口下的树（把当前书源再展开）
  await wc.executeJavaScript(
    `document.querySelector('[data-testid="source-tree-row"][data-sub-source=${JSON.stringify(currentId)}] [data-testid="source-tree-toggle"]')?.click()`
  )
  win.setSize(1000, 820)
  await sleep(500)
  const at1000 = await wc.executeJavaScript(treeState)
  if (at1000.groups !== 2) throw new Error(`1000px 下两个书源没有同时展开：${JSON.stringify(at1000)}`)
  await shot(wc, '4-1000px窗口下的树.png')

  console.log('[tree] final', JSON.stringify(at1000))
  app.quit()
}).catch((error) => {
  console.error('[shot] FAIL', error)
  app.exit(1)
})
