/**
 * B7-T53 运行时验收：应用锁。
 *
 * 覆盖真实 Electron 下的完整链路：
 *   IPC 首次设置 → safeStorage 落盘 → 立即锁定 → 刷新页面出现锁屏
 *   → 错误 PIN 被拒 → 正确 PIN 解锁 → 关闭应用锁。
 *
 * 沙箱：.tmp/qa-app-lock-data / .tmp/qa-app-lock-userdata；不碰正式 data/。
 * 跑法：npm run build && node tools/qa-run-electron.cjs tools/qa-app-lock.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa-app-lock-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-app-lock-userdata')
const PIN = '2468'

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) failures += 1
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(fn, timeoutMs = 10_000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      last = await fn()
      if (last) return last
    } catch (error) {
      last = error
    }
    await sleep(intervalMs)
  }
  throw new Error(`等待超时：${String(last)}`)
}

fs.rmSync(QA_DATA, { recursive: true, force: true })
fs.rmSync(QA_USERDATA, { recursive: true, force: true })
fs.mkdirSync(QA_DATA, { recursive: true })
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA

require('../apps/desktop/out/main/index.js')

async function evaluate(wc, source) {
  return await wc.executeJavaScript(source, true)
}

async function setPinAndSubmit(wc, pin) {
  await evaluate(
    wc,
    `(() => {
      const input = document.querySelector('[data-testid="app-lock-pin"]');
      if (input === null) throw new Error('找不到 PIN 输入框');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(pin)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const button = document.querySelector('[data-testid="app-lock-submit"]');
      if (button === null) throw new Error('找不到解锁按钮');
      button.click();
      return true;
    })()`
  )
}

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => Promise.resolve(BrowserWindow.getAllWindows()[0] ?? null), 30_000)
    const wc = win.webContents
    wc.setBackgroundThrottling(false)
    await waitFor(() =>
      evaluate(wc, `typeof window.reader?.appLock?.status === 'function'`)
    )

    const initial = await evaluate(wc, `window.reader.appLock.status()`)
    check('首次启动未启用应用锁', initial.enabled === false && initial.locked === false, JSON.stringify(initial))

    const afterSetup = await evaluate(wc, `window.reader.appLock.setup(${JSON.stringify(PIN)})`)
    check(
      '设置 PIN 后启用但未锁定',
      afterSetup.enabled === true && afterSetup.configured === true && afterSetup.locked === false,
      JSON.stringify(afterSetup)
    )

    const credentialPath = path.join(QA_USERDATA, 'credentials.json')
    const credentialRaw = fs.readFileSync(credentialPath, 'utf8')
    check('凭据文件不含 PIN 明文', !credentialRaw.includes(PIN), credentialPath)

    // settings.json 写盘有 150ms 防抖，等它落盘再查，否则读到的是旧文件。
    await sleep(300)
    const settingsRaw = fs.readFileSync(path.join(QA_DATA, 'settings.json'), 'utf8')
    check('设置落盘 appLockEnabled=true', JSON.parse(settingsRaw).appLockEnabled === true)

    const locked = await evaluate(wc, `window.reader.appLock.lock()`)
    check('立即锁定', locked.locked === true, JSON.stringify(locked))

    await evaluate(wc, `window.location.reload(); true`)
    await waitFor(() =>
      evaluate(wc, `document.querySelector('[data-testid="app-lock-screen"]') !== null`)
    )
    check('刷新后显示锁屏', true)

    await setPinAndSubmit(wc, '0000')
    const errorText = await waitFor(() =>
      evaluate(wc, `document.querySelector('[data-testid="app-lock-error"]')?.textContent ?? ''`)
    )
    check('错误 PIN 显示错误提示', errorText.length > 0, errorText)
    check(
      '错误 PIN 后仍停在锁屏',
      await evaluate(wc, `document.querySelector('[data-testid="app-lock-screen"]') !== null`)
    )

    await setPinAndSubmit(wc, PIN)
    await waitFor(() =>
      evaluate(wc, `document.querySelector('[data-testid="app-lock-screen"]') === null`)
    )
    const unlocked = await evaluate(wc, `window.reader.appLock.status()`)
    check('正确 PIN 解锁并进入主界面', unlocked.locked === false, JSON.stringify(unlocked))

    const afterDisable = await evaluate(wc, `window.reader.appLock.disable(${JSON.stringify(PIN)})`)
    check('验证当前 PIN 后可关闭应用锁', afterDisable.enabled === false, JSON.stringify(afterDisable))

    if (failures > 0) {
      console.error(`\n[qa-app-lock] ${failures} 项失败`)
      app.exit(1)
    } else {
      console.log('\n[qa-app-lock] 全部通过')
      app.exit(0)
    }
  } catch (error) {
    console.error('[qa-app-lock] harness 失败：', error)
    app.exit(1)
  }
})
