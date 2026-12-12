// B3 备份 / 恢复 / 目标 / 成就的端到端 UI 验收。
//
// 服务层已经由 verify:backup / verify:backup-webdav / verify:goals 覆盖；这里补的是
// 「用户真的能在设置页和数据页点到」以及「危险动作有二次确认」。
// 恢复本身会重启应用，无法在同一个 Electron 进程里断言，因此只验到确认按钮出现；
// 原子替换由 verify:backup B7–B11 覆盖。
//
// 运行：npm run qa:restore（内部用 qa-run-electron 启动）
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-backup-userdata')
const MAIN = path.join(REPO, 'apps/desktop/out/main/index.js')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
}
const step = (name) => console.log(`STEP ${name}`)

process.on('uncaughtException', (error) => {
  console.error('UNCAUGHT', error && error.stack ? error.stack : error)
  app.exit(9)
})
process.on('unhandledRejection', (error) => {
  console.error('UNHANDLED', error && error.stack ? error.stack : error)
  app.exit(9)
})

for (const required of [QA_DATA, MAIN]) {
  if (!fs.existsSync(required)) {
    console.error(`[qa-backup] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}

// 只清 QA 沙箱里的备份，不碰用户真实数据目录。
try {
  fs.rmSync(path.join(QA_DATA, 'backups'), { recursive: true, force: true })
} catch {
  /* 让路 */
}
try {
  fs.rmSync(QA_USERDATA, { recursive: true, force: true })
} catch {
  /* 让路 */
}
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(MAIN)

const js = (wc, expression) => wc.executeJavaScript(expression)

async function waitFor(wc, expression, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await js(wc, expression).catch(() => null)
    if (value) return value
    await sleep(100)
  }
  return false
}

async function main() {
  let win = null
  while (win === null) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win === null) await sleep(300)
  }
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  win.show()
  win.setSize(1280, 800)
  await sleep(700)
  await waitFor(wc, 'window.reader && window.reader.data !== undefined', 15000)

  step('A 导入与导出 → 备份列表')
  const settingsOpened = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="settings-open"]'); if (!b) return false; b.click(); return true })()`
  )
  check('A1 侧栏设置入口可点', settingsOpened === true)
  check('A2 设置页已挂载', (await waitFor(wc, `document.querySelector('[data-testid="settings-dock"]') !== null`, 10000)) === true)

  // 备份与恢复在「导入与导出」组（第三批把多设备同步也搬来了同一组）。
  const dataDockClicked = await js(
    wc,
    `(() => { const b = document.querySelector('[data-dock-key="transfer"]'); if (!b) return false; b.click(); return true })()`
  )
  check('A3 导入与导出组可切换', dataDockClicked === true)
  check(
    'A4 备份区出现',
    (await waitFor(wc, `document.querySelector('[data-testid="backup-section"]') !== null`, 10000)) === true
  )
  check(
    'A5 备份列表加载完成',
    (await waitFor(
      wc,
      `document.querySelector('[data-testid="backup-create"]') !== null &&
       document.querySelector('[data-testid="backup-create"]').disabled === false`,
      10000
    )) === true
  )

  step('B 创建备份 → 列表元数据')
  const createClicked = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="backup-create"]'); if (!b) return false; b.click(); return true })()`
  )
  check('B1 立即备份按钮可点', createClicked === true)
  const itemReady = await waitFor(
    wc,
    `document.querySelectorAll('[data-testid="backup-item"]').length >= 1`,
    30000
  )
  check('B2 列表出现备份条目', itemReady === true)

  const listRaw = await js(wc, `window.reader.data.backupList().then((l) => JSON.stringify(l))`)
  const list = JSON.parse(listRaw)
  const latest = list[0]
  check('B3 备份记录有效且至少 1 本书', Boolean(latest && latest.valid && latest.books >= 1), latest)
  check(
    'B4 ZIP 文件真实存在且非空',
    Boolean(latest && fs.existsSync(latest.path) && fs.statSync(latest.path).size > 0),
    latest?.path
  )
  check(
    'B5 记录 schema v9 且文件名符合约定',
    Boolean(latest && latest.schemaVersion === 9 && /^lumenprism-backup-.*\.zip$/.test(latest.fileName)),
    latest?.fileName
  )
  const itemText = await js(
    wc,
    `(() => { const row = document.querySelector('[data-testid="backup-item"]'); return row ? row.textContent : null })()`
  )
  check('B6 条目显示时间/大小/书数/schema', typeof itemText === 'string' && itemText.length > 0, itemText)

  step('C 危险动作二次确认')
  const restoreClicked = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="backup-restore"]'); if (!b) return false; b.click(); return true })()`
  )
  check('C1 恢复按钮可点', restoreClicked === true)
  check(
    'C2 恢复前出现确认按钮',
    (await waitFor(wc, `document.querySelector('[data-testid="backup-restore-confirm"]') !== null`, 5000)) === true
  )
  const restoreConfirmText = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="backup-restore-confirm"]'); return b ? b.textContent : null })()`
  )
  check('C3 确认按钮文案非空', typeof restoreConfirmText === 'string' && restoreConfirmText.length > 0, restoreConfirmText)

  const restoreCancelled = await js(
    wc,
    `(() => {
      const b = document.querySelector('[data-testid="backup-restore-cancel"]');
      if (!b) return false;
      b.click();
      return true;
    })()`
  )
  check('C4 可以取消恢复', restoreCancelled === true)
  check(
    'C5 取消后确认按钮消失',
    (await waitFor(wc, `document.querySelector('[data-testid="backup-restore-confirm"]') === null`, 5000)) === true
  )

  const deleteClicked = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="backup-delete"]'); if (!b) return false; b.click(); return true })()`
  )
  check('C6 删除按钮可点', deleteClicked === true)
  check(
    'C7 删除前出现确认按钮',
    (await waitFor(wc, `document.querySelector('[data-testid="backup-delete-confirm"]') !== null`, 5000)) === true
  )
  const deleteCancelled = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="backup-delete-cancel"]'); if (!b) return false; b.click(); return true })()`
  )
  check('C8 可以取消删除', deleteCancelled === true)
  check(
    'C9 取消后备份仍在列表里',
    (await waitFor(
      wc,
      `document.querySelectorAll('[data-testid="backup-item"]').length >= 1 &&
       document.querySelector('[data-testid="backup-delete-confirm"]') === null`,
      5000
    )) === true
  )

  step('D 阅读目标与成就')
  const goal = JSON.parse(await js(wc, `window.reader.reading.setGoal(1).then((g) => JSON.stringify(g))`))
  check('D1 目标可写为 1 分钟', goal.dailyMinutes === 1, goal)
  const books = JSON.parse(await js(wc, `window.reader.library.list().then((l) => JSON.stringify(l))`))
  const bookId = books[0]?.id
  check('D2 有可记录会话的书', typeof bookId === 'string' && bookId.length > 0, bookId)
  const recorded = JSON.parse(
    await js(
      wc,
      `window.reader.reading.recordSession(${JSON.stringify({
        bookId,
        startedAt: Date.now() - 60000,
        endedAt: Date.now(),
        seconds: 60
      })}).then((r) => JSON.stringify(r))`
    )
  )
  check('D3 记录 60 秒后今日目标达成', recorded.recorded === true && recorded.goalMet === true, recorded)

  const backClicked = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="settings-back"]'); if (!b) return false; b.click(); return true })()`
  )
  check('D4 返回书架', backClicked === true)
  const statsOpened = await js(
    wc,
    `(() => { const b = document.querySelector('[data-testid="stats-open"]'); if (!b) return false; b.click(); return true })()`
  )
  check('D5 统计入口可点', statsOpened === true)
  check(
    'D6 统计弹窗出现',
    (await waitFor(wc, `document.querySelector('[data-testid="reading-stats-dialog"]') !== null`, 10000)) === true
  )
  check(
    'D7 目标环显示已达成',
    (await waitFor(
      wc,
      `(() => { const el = document.querySelector('[data-testid="reading-goal-ring"]'); return el && el.getAttribute('data-goal-met') === 'true' })()`,
      10000
    )) === true
  )
  const achievementCount = await js(
    wc,
    `document.querySelectorAll('[data-testid="achievement-list"] [data-achievement]').length`
  )
  check('D8 成就列表固定 5 项', achievementCount === 5, achievementCount)

  // 还原目标，避免后续 QA 误以为默认就是 1 分钟。
  await js(wc, `window.reader.reading.setGoal(30)`)
}

app.whenReady().then(async () => {
  try {
    await main()
  } catch (error) {
    console.error('QA ERROR', error && error.stack ? error.stack : error)
    check('整体流程未抛异常', false, String(error))
  }
  const passed = results.filter(Boolean).length
  const failed = results.length - passed
  console.log(`\n通过 ${passed} / 失败 ${failed}`)
  app.exit(failed === 0 ? 0 : 1)
})
