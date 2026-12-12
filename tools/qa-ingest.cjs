// 拖拽导入 + 运行日志 + 磁盘占用三段：真 Electron + 真构建产物 + 真文件系统。
//
//   A  拖拽导入（走 IPC）：单本拷进书库并出现在书架上、同一本拖两次零拷贝、
//      文件夹合并导入、不支持的格式失败、书库里的不重复拷、错误目标报错
//   B  运行日志：启动日志落盘、渲染进程代写、尾部读取、磁盘文件
//   C  界面：设置页「数据与缓存」里有占用三段与日志段；拖放蒙层出现 / 消失
//
// 真正的「从资源管理器拖进来」没法用脚本模拟（那是系统级的拖放），所以这里分两层验证：
// 动作层直接调 IPC（和松手后走的是同一条路），界面层用合成 DragEvent 验证蒙层的出现与消失。
//
// 前置：`npm run build` + `npm run qa6:prepare`（夹具在 .tmp/qa6-data）。
// 运行：`npm run qa:ingest`
// 导进夹具的书在收尾时走应用的「删书」清掉，残留目录手动移除，夹具回到原样。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-ingest-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-manifest.json')
const STAGING = path.join(REPO, '.tmp', 'qa-ingest-staging')
const SINGLE_NAME = '拖入的单本.cbz'
const FOLDER_NAME = '拖入的文件夹'
const MARKER = 'qa-ingest 标记'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
}

for (const required of [QA_DATA, MANIFEST, path.join(REPO, 'apps/desktop/out/main/index.js')]) {
  if (!required || !fs.existsSync(required)) {
    console.error(`[qa-ingest] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}

const SETTINGS = path.join(QA_DATA, 'settings.json')
const settingsSnapshot = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS) : null

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
try {
  fs.rmSync(QA_USERDATA, { recursive: true, force: true })
} catch {
  /* 让路 */
}
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

async function waitFor(wc, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await wc.executeJavaScript(expression).catch(() => null)
    if (v) return v
    await sleep(100)
  }
  return null
}

/** 在渲染进程里跑一段代码并取回文本（失败也变成文本，不炸流程） */
const js = (wc, body) =>
  wc
    .executeJavaScript(`(async () => { ${body} })()`)
    .then((value) => (typeof value === 'string' ? value : JSON.stringify(value)))
    .catch((error) => `error:${error.message}`)

app.whenReady().then(async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
  const sourceDir = manifest.srcDir
  const sourceId = manifest.sourceId
  // 暂存区：一个单本 + 一个文件夹（两本 + 一个说明文件）+ 一个不支持的文件，都在书库外面
  try {
    fs.rmSync(STAGING, { recursive: true, force: true })
  } catch {
    /* 让路 */
  }
  fs.mkdirSync(path.join(STAGING, FOLDER_NAME), { recursive: true })
  const seedRel = manifest.books.find((b) => b.relPath.endsWith('.cbz') && b.pageCount >= 4)?.relPath ?? manifest.books.find((b) => b.format === 'cbz')?.relPath
  const seedPath = path.join(sourceDir, ...seedRel.split('/'))
  fs.copyFileSync(seedPath, path.join(STAGING, SINGLE_NAME))
  fs.copyFileSync(seedPath, path.join(STAGING, FOLDER_NAME, '001.cbz'))
  fs.copyFileSync(seedPath, path.join(STAGING, FOLDER_NAME, '002.cbz'))
  fs.writeFileSync(path.join(STAGING, FOLDER_NAME, '说明.txt'), '拖进来的文件夹', 'utf8')
  fs.writeFileSync(path.join(STAGING, 'setup.exe'), 'MZ-fake', 'utf8')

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

  /* ---------- 先把上一轮没清干净的残留走「删书」带走 ---------- */
  const purge = () =>
    js(
      wc,
      `const list = await window.reader.library.list();
       const stale = list.filter((b) => b.relPath === ${JSON.stringify(SINGLE_NAME)} || b.relPath.startsWith(${JSON.stringify(FOLDER_NAME + '/')}));
       for (const b of stale) await window.reader.library.deleteBook(b.id).catch(() => null);
       try { await window.reader.library.rescanAll() } catch (e) {}
       return stale.length;`
    )
  await purge()
  // deleteBook 只删书（文件），文件夹本身如果还在就手动清
  try {
    fs.rmSync(path.join(sourceDir, FOLDER_NAME), { recursive: true, force: true })
  } catch {
    /* 让路 */
  }
  const stagingSingle = path.join(STAGING, SINGLE_NAME)
  const stagingFolder = path.join(STAGING, FOLDER_NAME)

  /* ---------- A 拖拽导入 ---------- */
  const imported = await wc.executeJavaScript(`window.reader.library.importPaths([${JSON.stringify(stagingSingle)}])`)
  check('A1 单本：拷进书库并触发重扫', imported.entries[0]?.status === 'copied' && imported.summary.copiedFiles === 1 && imported.scan !== null, imported.summary)
  check('A1b 默认目标是夹具的本地源', imported.sourceId === sourceId, { got: imported.sourceId, want: sourceId })
  check('A1c 文件落在书库目录里、原件还在', fs.existsSync(path.join(sourceDir, SINGLE_NAME)) && fs.existsSync(stagingSingle))
  const onShelf = await waitFor(wc, `window.reader.library.list().then((l) => l.some((b) => b.relPath === ${JSON.stringify(SINGLE_NAME)}))`, 15000)
  check('A1d 重扫后书架上有这本书', onShelf === true)

  const again = await wc.executeJavaScript(`window.reader.library.importPaths([${JSON.stringify(stagingSingle)}])`)
  check('A2 同一本拖第二次：零拷贝、整项记为跳过、不重扫、不长副本', again.summary.copiedFiles === 0 && again.summary.skipped === 1 && again.summary.skippedFiles === 1 && again.scan === null && !fs.existsSync(path.join(sourceDir, '拖入的单本 (2).cbz')), again.summary)

  const folder = await wc.executeJavaScript(`window.reader.library.importPaths([${JSON.stringify(stagingFolder)}])`)
  check('A3 文件夹：里面的 3 个文件都拷进去', folder.summary.copiedFiles === 3 && folder.entries[0]?.status === 'copied', folder.summary)
  check('A3b 文件夹结构原样保留', ['001.cbz', '002.cbz', '说明.txt'].every((name) => fs.existsSync(path.join(sourceDir, FOLDER_NAME, name))))
  const folderAgain = await wc.executeJavaScript(`window.reader.library.importPaths([${JSON.stringify(stagingFolder)}])`)
  check('A3c 文件夹拖第二次：零拷贝', folderAgain.summary.copiedFiles === 0 && folderAgain.summary.skippedFiles === 3, folderAgain.summary)

  const mixed = await wc.executeJavaScript(
    `window.reader.library.importPaths([${JSON.stringify(path.join(STAGING, 'setup.exe'))}, ${JSON.stringify(path.join(sourceDir, SINGLE_NAME))}, ${JSON.stringify(path.join(STAGING, '没有这个.cbz'))}])`
  )
  check('A4 不支持的格式：失败并说明原因', mixed.entries[0]?.status === 'failed' && mixed.entries[0]?.message.includes('.exe'), mixed.entries[0])
  check('A4b 书库里的东西：跳过', mixed.entries[1]?.status === 'skipped', mixed.entries[1])
  check('A4c 读不到的路径：失败不炸', mixed.entries[2]?.status === 'failed', mixed.entries[2])
  check('A4d 一个都没拷进去：不重扫', mixed.scan === null && mixed.summary.failed === 2 && mixed.summary.skipped === 1, mixed.summary)

  const badTarget = await js(wc, `try { await window.reader.library.importPaths([], 'no-such-source'); return 'ok' } catch (e) { return 'error:' + e.message }`)
  check('A5 不存在的目标：报可读的错误', typeof badTarget === 'string' && badTarget.startsWith('error:') && badTarget.includes('不存在'), badTarget)
  const emptyList = await wc.executeJavaScript(`window.reader.library.importPaths([])`)
  check('A6 空列表：什么都不做也不报错', emptyList.entries.length === 0 && emptyList.scan === null)

  /* ---------- B 运行日志 ---------- */
  const logDir = await wc.executeJavaScript(`window.reader.logs.dir()`)
  check('B1 日志目录在 userData/logs 下', typeof logDir === 'string' && logDir.replace(/\\/g, '/').endsWith('/logs'), logDir)
  await wc.executeJavaScript(`window.reader.logs.write('error', ${JSON.stringify(MARKER)})`)
  await sleep(300)
  const tail = await wc.executeJavaScript(`window.reader.logs.tail(50)`)
  check('B2 渲染进程代写：尾部能读到，带时间戳与级别', Array.isArray(tail) && tail.some((line) => line.includes(' E ') && line.includes(MARKER)), tail.slice(-2))
  const tailAll = await wc.executeJavaScript(`window.reader.logs.tail(500)`)
  check('B3 启动过程的日志也在（bootstrap 的 [data] 行）', tailAll.some((line) => line.includes('[data]')), tailAll.slice(0, 3))
  await sleep(400)
  const logFile = path.join(logDir, 'main.log')
  const onDisk = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : ''
  check('B4 真的落盘了', onDisk.includes(MARKER) && onDisk.includes('日志开始'), { size: onDisk.length })
  check('B5 超量取有上限（最多 500 行）', (await wc.executeJavaScript(`window.reader.logs.tail(99999)`)).length <= 500)

  /* ---------- C 界面 ---------- */
  // 进设置：书架左侧「设置」
  const opened = await js(
    wc,
    `const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '设置' || n.getAttribute('aria-label') === '设置');
     if (!btn) return 'no-button'; btn.click(); return 'ok';`
  )
  check('C1 进设置页', opened === 'ok', opened)
  await waitFor(wc, `document.querySelector('[data-testid="settings-dock"]') !== null`)
  await js(wc, `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="data"]')?.click(); return 'ok';`)
  const usage = await waitFor(wc, `(() => {
    const lib = document.querySelector('[data-testid="storage-bar-library"]');
    const data = document.querySelector('[data-testid="storage-bar-data"]');
    if (!lib || !data) return false;
    const seg = (k) => Number(document.querySelector('[data-testid="storage-segment-' + k + '"]')?.getAttribute('data-bytes') ?? 0);
    return {
      libraryTotal: Number(lib.getAttribute('data-bytes') ?? 0),
      dataTotal: Number(data.getAttribute('data-bytes') ?? 0),
      comic: seg('comic'), novel: seg('novel'), unsupported: seg('unsupported'),
      covers: seg('covers'), database: seg('database'), backups: seg('backups'),
      widthLibrary: lib.querySelector('[role="img"]')?.getBoundingClientRect().width ?? 0,
      widthData: data.querySelector('[role="img"]')?.getBoundingClientRect().width ?? 0
    };
  })()`, 10000)
  check('C2 数据卡片里有两条独立占用条', usage !== null && usage.widthLibrary > 0 && usage.widthData > 0, usage)
  check('C2b 每条都以自身总量为 100%：书库 > 0、数据库 > 0、封面/备份可读', usage !== null && usage.libraryTotal > 0 && usage.database > 0 && usage.covers >= 0 && usage.backups >= 0, usage)
  const libraryKnown = await wc.executeJavaScript(`window.reader.data.info().then((i) => i.libraryBytes)`)
  check('C2c 书库条 data-bytes = dataInfo.libraryBytes，三段之和 = 总量', usage !== null && usage.libraryTotal === libraryKnown && usage.comic + usage.novel + usage.unsupported === usage.libraryTotal, { ui: usage?.libraryTotal, ipc: libraryKnown, segments: usage ? usage.comic + usage.novel + usage.unsupported : 0 })
  const dataInfo = await wc.executeJavaScript(`window.reader.data.info()`)
  check('C2d 数据条 total = 封面 + 数据库 + 备份；dataInfo 含数据库', usage !== null && usage.dataTotal === dataInfo.coverBytes + dataInfo.databaseBytes + dataInfo.backupBytes && dataInfo.libraryBytes > 0 && dataInfo.databaseBytes > 0 && dataInfo.totalBytes >= dataInfo.databaseBytes + dataInfo.coverBytes, { ui: usage?.dataTotal, covers: dataInfo.coverBytes, db: dataInfo.databaseBytes, backups: dataInfo.backupBytes, total: dataInfo.totalBytes })


  /*
   * C-1 之后设置叶是「滚进预挂载区才挂、挂上不卸」：存储页顶部是两条占用条，
   * 日志叶已经不在这一组（第三批起运行日志归「关于与更新」，存储组只剩位置与缓存），
   * 所以要去关于与更新落日志叶，而不是在本页里滚。
   */
  await js(
    wc,
    `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="about"]')?.click(); return 'ok';`
  )
  await sleep(400)
  await js(
    wc,
    `
    const scroller = document.querySelector('[data-testid="settings-page"] .lp-scroll')
    if (!scroller) return 'no-scroller'
    scroller.scrollTop = scroller.scrollHeight
    return 'scrolled'
  `
  )
  await sleep(500)
  const logReady = await waitFor(wc, `document.querySelector('[data-testid="log-lines"]')?.textContent.length > 10`, 10000)
  check('C3 日志段在设置页里，且有内容', logReady !== null, logReady)
  const logText = await wc.executeJavaScript(`document.querySelector('[data-testid="log-lines"]').textContent`)
  check('C3b 日志里有刚才代写的那条', logText.includes(MARKER))
  await js(wc, `const cb = document.querySelector('[data-testid="log-warnings-only"]'); cb.click(); return cb.checked;`)
  await sleep(200)
  const filtered = await wc.executeJavaScript(`[...document.querySelectorAll('[data-testid="log-lines"] p')].map((p) => p.textContent)`)
  check('C3c 「只看警告 / 错误」把普通日志滤掉，标记那条还在', filtered.length > 0 && filtered.every((line) => !/^\S+ \S+ I /.test(line)) && filtered.some((line) => line.includes(MARKER)), filtered.length)
  await js(wc, `document.querySelector('[data-testid="log-warnings-only"]').click(); return 'ok';`)
  const before = await wc.executeJavaScript(`document.querySelectorAll('[data-testid="log-lines"] p').length`)
  await wc.executeJavaScript(`window.reader.logs.write('warn', ${JSON.stringify(MARKER + ' 二')})`)
  await sleep(250)
  await js(wc, `document.querySelector('[data-testid="log-refresh"]').click(); return 'ok';`)
  await sleep(250)
  const after = await wc.executeJavaScript(`document.querySelectorAll('[data-testid="log-lines"] p').length`)
  check('C3d 「刷新」拉到新行', after > before, { before, after })

  // 清空：确认框 → 确认 → 只剩一条标记
  await js(wc, `document.querySelector('[data-testid="log-clear"]').click(); return 'ok';`)
  await sleep(300)
  const confirmed = await js(
    wc,
    `const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '确认清空'); if (!btn) return 'no-dialog'; btn.click(); return 'ok';`
  )
  const cleared = await waitFor(wc, `document.querySelectorAll('[data-testid="log-lines"] p').length <= 2`, 6000)
  check('C4 清空：确认后日志只剩标记', confirmed === 'ok' && cleared !== null, { confirmed, cleared })
  const onDiskCleared = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : ''
  check('C4b 清空也落到磁盘', onDiskCleared.length < 400, { size: onDiskCleared.length })

  // 拖放蒙层：合成 DragEvent（带 Files 的 dataTransfer）
  const overlayShown = await js(
    wc,
    `const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.cbz'));
     window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
     await new Promise((r) => setTimeout(r, 300));
     const el = document.querySelector('[data-testid="drop-import-overlay"]');
     return el ? 'shown:' + (el.getAttribute('data-count') || '') + ':' + (el.getAttribute('data-target') || '') : 'none';`
  )
  check('C5 拖着文件进窗口：蒙层出现，带目标源', overlayShown.startsWith('shown:1:' + sourceId), overlayShown)
  const overlayText = await wc.executeJavaScript(`document.querySelector('[data-testid="drop-import-overlay"]')?.textContent ?? ''`)
  check('C5b 蒙层说明「松手导入」与不删原件', overlayText.includes('松手导入') && overlayText.includes('原文件'), overlayText.slice(0, 60))
  const overlayGone = await js(
    wc,
    `const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.cbz'));
     window.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true, dataTransfer: dt }));
     await new Promise((r) => setTimeout(r, 500));
     return document.querySelector('[data-testid="drop-import-overlay"]') === null ? 'gone' : 'still';`
  )
  check('C5c 拖出窗口：蒙层消失', overlayGone === 'gone', overlayGone)
  const dropFallbackRaw = await js(
    wc,
    `const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.cbz'));
     window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
     window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
     await new Promise((r) => setTimeout(r, 600));
     return { overlay: document.querySelector('[data-testid="drop-import-overlay"]') !== null, toast: (document.body.textContent || '').includes('拿不到文件路径') };`
  )
  const dropFallback = JSON.parse(dropFallbackRaw.startsWith('error:') ? '{"overlay":"err","toast":"err"}' : dropFallbackRaw)
  check('C5d 合成 drop（拿不到真实路径）：蒙层收起并给出提示，不崩', dropFallback.overlay === false && dropFallback.toast === true, dropFallback)
  const afterDrop = JSON.parse(await js(wc, `return { reader: document.querySelector('[data-lp-reader-kind="comic"]') !== null, dock: document.querySelector('[data-testid="settings-dock"]') !== null, url: location.href.slice(0, 40) }`))
  check('C6 拖放没把界面带跑（还在设置页，没有导航到文件）', afterDrop.dock === true && afterDrop.reader === false && afterDrop.url.startsWith('file'), afterDrop)

  /* ---------- 收尾：清掉导进夹具的书，残留目录手动移除 ---------- */
  const staleCount = await purge()
  try {
    fs.rmSync(path.join(sourceDir, FOLDER_NAME), { recursive: true, force: true })
  } catch {
    /* 让路 */
  }
  try {
    fs.rmSync(STAGING, { recursive: true, force: true })
  } catch {
    /* 让路 */
  }
  const leftover = await wc.executeJavaScript(`window.reader.library.list().then((l) => l.filter((b) => b.relPath === ${JSON.stringify(SINGLE_NAME)} || b.relPath.startsWith(${JSON.stringify(FOLDER_NAME + '/')})).length)`)
  console.log(`INFO 夹具清理：删了 ${staleCount} 本残留书，清单里还剩 ${leftover} 本；文件夹${fs.existsSync(path.join(sourceDir, FOLDER_NAME)) ? '仍在' : '已删'}；暂存区${fs.existsSync(STAGING) ? '仍在' : '已删'}`)
  if (settingsSnapshot !== null) fs.writeFileSync(SETTINGS, settingsSnapshot)

  const failed = results.filter((ok) => !ok).length
  console.log(`\n═══ qa:ingest：${results.length - failed} 通过 / ${failed} 失败 ═══`)
  app.exit(failed > 0 ? 1 : 0)
})
