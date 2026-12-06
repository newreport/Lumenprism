/**
 * 批 0 / 真实库只读量测（不改产品代码）
 *
 * 前置：先跑 tools/perf-real-prepare.cjs，数据在 .tmp/perf-real-data。
 *
 * 用法：
 *   $env:LUMEN_PERF_LIBRARY = 'D:\\library'
 *   node tools/qa-run-electron.cjs tools/perf-real-measure.cjs
 *
 * 输出：.tmp/perf-real-baseline.json
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
let app = null
let BrowserWindow = null

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'perf-real-data')
const USERDATA = path.join(REPO, '.tmp', 'perf-real-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'perf-real-manifest.json')
const COLD = path.join(REPO, '.tmp', 'perf-real-cold.json')
const OUT = path.join(REPO, '.tmp', 'perf-real-baseline.json')
const LIBRARY = process.env.LUMEN_PERF_LIBRARY ?? null
if (!fs.existsSync(path.join(DATA, 'lumenprism.db'))) {
  console.error('[perf-real] 缺少 .tmp/perf-real-data/lumenprism.db，先跑 perf-real-prepare.cjs')
  process.exit(2)
}
const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : null
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const evalPage = (wc, code) => wc.executeJavaScript(`(async () => { ${code} })()`, true)

/* ── M1：冷启动 5 次，读主进程 [startup] 首帧日志 ─────────────────────── */

function coldStartOnce(index, electronExe) {
  return new Promise((resolve) => {
    const userData = path.join(REPO, '.tmp', `perf-real-userdata-cold-${index}`)
    fs.rmSync(userData, { recursive: true, force: true })
    fs.mkdirSync(userData, { recursive: true })
    const env = { ...process.env, LUMENPRISM_DATA_DIR: DATA }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_OPTIONS
    const child = spawn(
      electronExe,
      [
        path.join(REPO, 'apps', 'desktop'),
        '--no-sandbox',
        '--disable-dev-shm-usage',
        `--user-data-dir=${userData}`
      ],
      { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let output = ''
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      try {
        spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' })
      } catch {}
      resolve(value)
    }
    const onChunk = (chunk) => {
      output += chunk.toString('utf8')
      const match = output.match(/\[startup\] 窗口首帧就绪：(\d+)ms/)
      if (match?.[1] !== undefined) finish({ ms: Number(match[1]), log: output })
    }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.on('error', () => finish({ ms: null, log: output }))
    child.on('exit', () => finish({ ms: null, log: output }))
    setTimeout(() => finish({ ms: null, log: output }), 30000).unref()
  })
}

/* ── 初始化脚本：M2 的 booted→首卡 + 全局长任务 ─────────────────────── */

const INIT_SCRIPT = `
(() => {
  window.__perfBoot = { injectedAt: performance.now(), scrollerAt: null, firstCardAt: null };
  window.__perfLongTasks = [];
  if (window.PerformanceObserver) {
    try {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__perfLongTasks.push({ start: entry.startTime, duration: entry.duration });
      });
      po.observe({ entryTypes: ['longtask'] });
    } catch (error) { window.__perfLongTaskError = String(error); }
  }
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight * 2;
  };
  const check = () => {
    if (window.__perfBoot.scrollerAt === null && document.querySelector('[data-testid="shelf-scroller"]')) {
      window.__perfBoot.scrollerAt = performance.now();
    }
    if (window.__perfBoot.scrollerAt !== null && window.__perfBoot.firstCardAt === null) {
      const card = document.querySelector('[data-book-card], [data-testid="folder-card"]');
      if (visible(card)) requestAnimationFrame(() => { window.__perfBoot.firstCardAt = performance.now(); });
    }
  };
  const start = () => {
    try { new MutationObserver(check).observe(document.documentElement, { childList: true, subtree: true, attributes: true }); } catch {}
    check();
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
`

/* ── 页面内量测助手 ──────────────────────────────────────────────────── */

const HELP_SCRIPT = `
window.__pm = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  raf: () => new Promise((r) => requestAnimationFrame(() => r())),
  visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight * 2;
  },
  async waitSelectors(selectors, timeout = 30000) {
    const t0 = performance.now();
    while (true) {
      if (selectors.every((sel) => document.querySelector(sel) !== null)) {
        await new Promise((r) => requestAnimationFrame(() => r()));
        return performance.now() - t0;
      }
      if (performance.now() - t0 > timeout) throw new Error('等待超时: ' + selectors.join(' && '));
      await new Promise((r) => setTimeout(r, 16));
    }
  },
  async waitGone(selector, timeout = 10000) {
    const t0 = performance.now();
    while (document.querySelector(selector) !== null) {
      if (performance.now() - t0 > timeout) throw new Error('等待消失超时: ' + selector);
      await new Promise((r) => setTimeout(r, 16));
    }
    await new Promise((r) => requestAnimationFrame(() => r()));
    return performance.now() - t0;
  },
  async waitComic() {
    return await this.waitSelectors(['[data-testid="comic-page-image"]'], 60000).then(async () => {
      const t0 = performance.now();
      while (true) {
        const img = document.querySelector('[data-testid="comic-page-image"]');
        if (img && img.complete && img.naturalWidth > 0) {
          await new Promise((r) => requestAnimationFrame(() => r()));
          return performance.now() - t0;
        }
        if (performance.now() - t0 > 60000) throw new Error('漫画首图解码超时');
        await new Promise((r) => setTimeout(r, 16));
      }
    });
  },
  async waitNovel() {
    const t0 = performance.now();
    while (true) {
      const n = document.querySelector('[data-testid="novel-content"], [data-testid="novel-paged-page"]');
      if (n && (n.textContent ?? '').trim().length > 0) {
        await new Promise((r) => requestAnimationFrame(() => r()));
        return performance.now() - t0;
      }
      if (performance.now() - t0 > 60000) throw new Error('小说正文超时');
      await new Promise((r) => setTimeout(r, 16));
    }
  },
  async waitPdf() {
    const t0 = performance.now();
    while (true) {
      const c = document.querySelector('[data-testid="pdf-page"] canvas');
      if (c && c.width > 0) {
        await new Promise((r) => requestAnimationFrame(() => r()));
        return performance.now() - t0;
      }
      if (performance.now() - t0 > 60000) throw new Error('PDF 首屏超时');
      await new Promise((r) => setTimeout(r, 16));
    }
  },
  async waitReader() {
    return await this.waitSelectors(['[data-testid="comic-page-image"], [data-testid="novel-content"], [data-testid="novel-paged-page"], [data-testid="pdf-page"]'], 60000);
  },
  async clickMeasure(selector, readySelectors, timeout = 30000, ready = 'selectors') {
    const t0 = performance.now();
    const taskStart = window.__perfLongTasks.length;
    const el = document.querySelector(selector);
    if (!el) throw new Error('找不到: ' + selector);
    el.click();
    if (ready === 'comic') await this.waitComic();
    else if (ready === 'novel') await this.waitNovel();
    else if (ready === 'pdf') await this.waitPdf();
    else if (ready === 'reader') await this.waitReader();
    else await this.waitSelectors(readySelectors, timeout);
    const ms = performance.now() - t0;
    await this.sleep(80);
    const tasks = window.__perfLongTasks.slice(taskStart);
    return { ms, longTasks: tasks.length, maxTask: tasks.reduce((m, t) => Math.max(m, t.duration), 0) };
  },
  async framesScrollShelf(step, count) {
    const deltas = [];
    let last = performance.now();
    return await new Promise((resolve) => {
      let i = 0;
      const tick = (now) => {
        deltas.push(now - last);
        last = now;
        try { window.__pmShelfScroll.scrollTop += step; } catch {}
        i += 1;
        if (i < count) requestAnimationFrame(tick);
        else resolve(deltas);
      };
      requestAnimationFrame(tick);
    });
  },
  async framesScrollComic(step, count) {
    const deltas = [];
    let last = performance.now();
    return await new Promise((resolve) => {
      let i = 0;
      const tick = (now) => {
        deltas.push(now - last);
        last = now;
        try { window.__pmComicScroll.scrollTop += step; } catch {}
        i += 1;
        if (i < count) requestAnimationFrame(tick);
        else resolve(deltas);
      };
      requestAnimationFrame(tick);
    });
  }
};
return true;
`

function stats(values) {
  const list = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (list.length === 0) return { n: 0, median: null, p95: null, max: null }
  const at = (p) => list[Math.min(list.length - 1, Math.max(0, Math.ceil((p / 100) * list.length) - 1))]
  return { n: list.length, median: at(50), p95: at(95), max: list[list.length - 1] }
}

function addResult(all, key, sample) {
  if (!all[key]) all[key] = []
  all[key].push(sample)
}

function summarize(samples) {
  const ms = stats(samples.map((s) => s.ms))
  const longTasks = samples.reduce((sum, s) => sum + (s.longTasks ?? 0), 0)
  const maxTask = samples.reduce((m, s) => Math.max(m, s.maxTask ?? 0), 0)
  return { ...ms, longTasks, maxTask }
}

/* ── 主流程 ──────────────────────────────────────────────────────────── */

const results = {}
const meta = {}

async function main() {
  fs.mkdirSync(USERDATA, { recursive: true })
  app.setPath('userData', USERDATA)
  process.env.LUMENPRISM_DATA_DIR = DATA

  console.log('[perf-real] 读取 M1 冷启动结果')
  const cold = fs.existsSync(COLD) ? JSON.parse(fs.readFileSync(COLD, 'utf8')) : { runs: [] }
  addResult(results, 'M1', { runs: cold.runs, ...stats(cold.runs), longTasks: 0, maxTask: 0 })
  console.log(`[perf-real] M1 runs: ${cold.runs.join(', ')}`)

  require('../apps/desktop/out/main/index.js')
  await app.whenReady()
  let win = null
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win !== null) break
    await sleep(250)
  }
  if (win === null) throw new Error('没有主窗口')
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  win.unmaximize()
  win.setSize(1440, 900)
  win.center()
  win.setAlwaysOnTop(true, 'screen-saver')
  win.show()
  win.focus()
  wc.on('console-message', (_event, level, message) => {
    if (level >= 2) console.log(`[renderer:${level}] ${message}`)
  })

  // M2：用 debugger 在文档脚本之前注入；reload 后量 booted→首卡
  wc.debugger.attach('1.3')
  await wc.debugger.sendCommand('Page.enable')
  const { identifier } = await wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: INIT_SCRIPT })
  wc.reload()
  await waitFor(wc, `return Boolean(window.__perfBoot && window.__perfBoot.firstCardAt)`, 60000)
  const boot = await evalPage(wc, `return window.__perfBoot`)
  const m2ms = boot.scrollerAt !== null && boot.firstCardAt !== null ? boot.firstCardAt - boot.scrollerAt : null
  const m2RunsFile = path.join(REPO, '.tmp', 'perf-real-m2-runs.json')
  const m2Runs = fs.existsSync(m2RunsFile) ? JSON.parse(fs.readFileSync(m2RunsFile, 'utf8')) : null
  const m2Stats = Array.isArray(m2Runs) && m2Runs.length >= 5 ? stats(m2Runs) : null
  addResult(results, 'M2', m2Stats !== null
    ? { ms: m2Stats.median, ...m2Stats, runs: m2Runs, longTasks: 0, maxTask: 0 }
    : { ms: m2ms, longTasks: 0, maxTask: 0, boot })
  console.log(`[perf-real] M2 booted→首卡: ${m2Stats !== null ? m2Stats.median : m2ms}`)
  if (process.env.PERF_REAL_ONLY_M2 === '1') {
    fs.writeFileSync(path.join(REPO, '.tmp', 'perf-real-m2.json'), JSON.stringify({ ms: m2ms, boot, generatedAt: new Date().toISOString() }, null, 2), 'utf8')
    app.exit(0)
    return
  }
  try {
    await wc.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    wc.debugger.detach()
  } catch {}

  await waitFor(wc, `return document.querySelector('[data-testid="shelf-scroller"]') !== null`, 30000)
  await evalPage(wc, HELP_SCRIPT)
  await sleep(4000)

  // 选书：漫画 / 小说 / PDF 各取中位体积的真实书
  const pick = await evalPage(wc, `
    const books = await window.reader.library.list();
    const pickOne = (predicate) => {
      const list = books.filter(predicate).sort((a, b) => a.size - b.size);
      return list.length === 0 ? null : list[Math.floor(list.length / 2)];
    };
    const slim = (b) => b === null ? null : { id: b.id, title: b.title, format: b.format, kind: b.kind, size: b.size, pageCount: b.pageCount, sourceId: b.sourceId };
    return {
      comic: slim(pickOne((b) => b.kind === 'comic' && b.format === 'zip')),
      novel: slim(pickOne((b) => b.kind === 'novel' && b.format === 'epub')),
      pdf: slim(pickOne((b) => b.format === 'pdf')),
      total: books.length
    }
  `)
  meta.books = pick.total
  meta.selection = pick
  console.log(`[perf-real] 选书: ${JSON.stringify(pick)}`)
  if (pick.comic === null || pick.novel === null) throw new Error('缺少漫画 / 小说样本')

  async function selectSource(sourceId) {
    await evalPage(wc, `document.querySelector('[data-rail="library"]')?.click(); return true`)
    await waitFor(wc, `return document.querySelector('[data-testid="shelf-scroller"]') !== null`, 20000)
    await evalPage(wc, `
      const row = document.querySelector('[data-sub-source="${sourceId}"]');
      if (row) row.click();
      return Boolean(row);
    `)
    await evalPage(wc, `await __pm.waitSelectors(['[data-sub-item="${sourceId}:all"]'], 20000); return true`)
    await evalPage(wc, `document.querySelector('[data-sub-item="${sourceId}:all"]')?.click(); return true`)
    await evalPage(wc, `await __pm.waitSelectors(['[data-sub-item="${sourceId}:all"][aria-current="page"]'], 20000); return true`)
    await sleep(250)
  }

  // M3：一级栏 6 项，5 轮
  const routes = [
    ['continue', '[data-testid="continue-page"]'],
    ['notes', '[data-testid="notes-page"]'],
    ['organize', '[data-testid="organize-page"]'],
    ['stats', '[data-testid="stats-page"]'],
    ['settings', '[data-testid="settings-page"]'],
    ['library', '[data-testid="shelf-scroller"]']
  ]
  for (let round = 0; round < 5; round++) {
    for (const [key, ready] of routes) {
      console.log(`[perf-real] M3 round ${round + 1} → ${key}`)
      const sample = await evalPage(wc, `return await __pm.clickMeasure('[data-rail="${key}"]', ${JSON.stringify([ready])}, 30000)`)
      addResult(results, `M3.${key}`, sample)
      await sleep(120)
    }
  }
  console.log('[perf-real] M3 done')

  // 回书库，准备 M4
  await evalPage(wc, `document.querySelector('[data-rail="library"]').click(); return true`)
  await waitFor(wc, `return document.querySelector('[data-testid="shelf-scroller"]') !== null`, 20000)

  // M4：书源 + 五个分类，各 5 次
  const sourceInfo = await evalPage(wc, `
    const nodes = [...document.querySelectorAll('[data-testid="source-tree-node"] [role="treeitem"]')];
    return nodes.map((n) => ({ label: n.getAttribute('aria-label') ?? '', text: n.textContent ?? '' }));
  `)
  for (let round = 0; round < 5; round++) {
    for (const key of ['all', 'novel', 'comic', 'favorites', 'archived']) {
      const sel = `[data-sub-item$=":${key}"]`
      const readySel = `[data-sub-item$=":${key}"][aria-current="page"]`
      const sample = await evalPage(wc, `return await __pm.clickMeasure(${JSON.stringify(sel)}, ${JSON.stringify([readySel, '[data-testid="shelf-scroller"]'])}, 30000)`)
      addResult(results, `M4.${key}`, sample)
      await sleep(120)
    }
    for (let si = 0; si < Math.min(3, sourceInfo.length); si++) {
      const sample = await evalPage(wc, `
        const el = [...document.querySelectorAll('[data-testid="source-tree-node"] [role="treeitem"]')][${si}];
        if (!el) return { ms: null, longTasks: 0, maxTask: 0, missing: true };
        const t0 = performance.now(); const taskStart = window.__perfLongTasks.length;
        const label = (el.getAttribute('aria-label') ?? '').split(' · ')[0];
        el.click();
        await __pm.waitSelectors(['[data-testid="shelf-scroller"]'], 20000);
        const ms = performance.now() - t0;
        await __pm.sleep(80);
        return { ms, longTasks: window.__perfLongTasks.slice(taskStart).length, maxTask: window.__perfLongTasks.slice(taskStart).reduce((m, t) => Math.max(m, t.duration), 0), label };
      `)
      addResult(results, 'M4.source', sample)
      await sleep(120)
    }
  }
  console.log('[perf-real] M4 done')
  await selectSource(pick.comic.sourceId)
  console.log(`[perf-real] 已切到漫画源 ${pick.comic.sourceId}`)
  await evalPage(wc, `document.querySelector('[data-view-mode="folder"]')?.click(); return true`)
  await sleep(400)

  // M5：六格式，5 轮
  const formats = ['flat', 'folder', 'list', 'spine', 'coverflow', 'exploded']
  for (let round = 0; round < 5; round++) {
    for (const format of formats) {
      const readySelectors = format === 'coverflow' || format === 'exploded'
        ? [`[data-lp-shelf-format="${format}"]`, '[data-lp-shelf-scene="ready"], [data-lp-shelf-scene="fallback"]']
        : format === 'folder'
          ? ['[data-lp-shelf-format="folder"]', '[data-testid="folder-card"]']
          : format === 'list'
            ? ['[data-lp-shelf-format="list"]', '[data-testid="shelf-list-row"]']
            : format === 'spine'
              ? ['[data-lp-shelf-format="spine"]', '[data-testid="spine-shelf"]']
              : ['[data-lp-shelf-format="flat"]', '[data-book-card]']
      const sample = await evalPage(wc, `return await __pm.clickMeasure('[data-view-mode="${format}"]', ${JSON.stringify(readySelectors)}, 30000)`)
      if (format === 'coverflow' || format === 'exploded') {
        sample.scene = await evalPage(wc, `return document.querySelector('[data-lp-shelf-scene]')?.getAttribute('data-lp-shelf-scene') ?? null`)
      }
      addResult(results, `M5.${format}`, sample)
      await sleep(150)
    }
  }
  console.log('[perf-real] M5 done')

  // 回平铺，准备 M6
  await evalPage(wc, `document.querySelector('[data-view-mode="flat"]').click(); return true`)
  await sleep(300)

  // M6：排序 / 筛选 / 搜索，各 5 次
  const sortToggle = `document.querySelector('[data-testid="library-header"] button[aria-label]')`
  for (let round = 0; round < 5; round++) {
    const before = await evalPage(wc, `return document.querySelector('[data-book-card]')?.getAttribute('data-book-card') ?? ''`)
    await evalPage(wc, `${sortToggle}.click(); return true`)
    await waitFor(wc, `return document.querySelector('[data-menu-action="dir"]') !== null`, 10000)
    const sample = await evalPage(wc, `
      const t0 = performance.now(); const taskStart = window.__perfLongTasks.length; const before = ${JSON.stringify(before)};
      document.querySelector('[data-menu-action="dir"]')?.click();
      await __pm.waitGone('[data-menu-action="dir"]', 10000);
      const after = document.querySelector('[data-book-card]')?.getAttribute('data-book-card') ?? '';
      const ms = performance.now() - t0;
      await __pm.sleep(80);
      const tasks = window.__perfLongTasks.slice(taskStart);
      return { ms, longTasks: tasks.length, maxTask: tasks.reduce((m, t) => Math.max(m, t.duration), 0), changed: before !== after };
    `)
    addResult(results, 'M6.sort', sample)
    await sleep(150)
  }

  for (let round = 0; round < 5; round++) {
    const sample = await evalPage(wc, `
      const t0 = performance.now(); const taskStart = window.__perfLongTasks.length;
      document.querySelector('[data-filter="kind"]').click();
      await __pm.waitSelectors(['[data-menu-action="novel"]'], 10000);
      document.querySelector('[data-menu-action="novel"]').click();
      await __pm.waitGone('[data-menu-action="novel"]', 10000);
      const ms = performance.now() - t0;
      await __pm.sleep(80);
      const tasks = window.__perfLongTasks.slice(taskStart);
      return { ms, longTasks: tasks.length, maxTask: tasks.reduce((m, t) => Math.max(m, t.duration), 0) };
    `)
    addResult(results, 'M6.filter', sample)
    await evalPage(wc, `document.querySelector('[data-filter="kind"]').click(); return true`)
    await sleep(100)
    await evalPage(wc, `document.querySelector('[data-menu-action="all"]')?.click(); return true`)
    await sleep(250)
  }

  for (let round = 0; round < 5; round++) {
    const sample = await evalPage(wc, `
      const target = ${JSON.stringify(pick.comic.title)};
      const targetId = ${JSON.stringify(pick.comic.id)};
      const input = document.querySelector('input[type="search"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const t0 = performance.now(); const taskStart = window.__perfLongTasks.length;
      setter.call(input, target);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await __pm.waitSelectors(['[data-book-card="' + targetId + '"]'], 20000);
      const ms = performance.now() - t0;
      await __pm.sleep(80);
      const tasks = window.__perfLongTasks.slice(taskStart);
      return { ms, longTasks: tasks.length, maxTask: tasks.reduce((m, t) => Math.max(m, t.duration), 0) };
    `)
    addResult(results, 'M6.search', sample)
    await evalPage(wc, `
      const input = document.querySelector('input[type="search"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); return true;
    `)
    await sleep(300)
  }
  console.log('[perf-real] M6 done')

  // M7：书库长列表滚动帧耗时
  for (let round = 0; round < 5; round++) {
    const deltas = await evalPage(wc, `
      window.__pmShelfScroll = document.querySelector('[data-testid="shelf-scroller"]');
      window.__pmShelfScroll.scrollTop = 0;
      await __pm.sleep(100);
      const list = await __pm.framesScrollShelf(500, 120);
      return list;
    `)
    const s = stats(deltas)
    addResult(results, 'M7', { ms: s.median, p95: s.p95, max: s.max, longTasks: 0, maxTask: 0, frames: deltas.length })
    await sleep(200)
  }
  console.log('[perf-real] M7 done')

  // 打开书：搜索 → 点卡 → 等正文 → 返回
  async function openByTitle(book, readyMode) {
    await selectSource(book.sourceId)
    await evalPage(wc, `document.querySelector('[data-rail="library"]')?.click(); return true`)
    await waitFor(wc, `return document.querySelector('[data-testid="shelf-scroller"]') !== null`, 20000)
    await evalPage(wc, `document.querySelector('[data-view-mode="flat"]')?.click(); return true`)
    await sleep(250)
    return await evalPage(wc, `
      const title = ${JSON.stringify(book.title)};
      const input = document.querySelector('input[type="search"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, title); input.dispatchEvent(new Event('input', { bubbles: true }));
      await __pm.waitSelectors(['[data-book-card="${book.id}"]'], 20000);
      return await __pm.clickMeasure('[data-book-card="${book.id}"]', [], 60000, ${JSON.stringify(readyMode)});
    `)
  }

  async function backToLibrary() {
    await evalPage(wc, `document.querySelector('[data-testid="reader-back"]')?.click(); return true`)
    await waitFor(wc, `return document.querySelector('[data-testid="shelf-scroller"]') !== null`, 30000)
    await sleep(300)
  }

  // M9：漫画打开 5 次
  if (pick.comic !== null) {
    for (let round = 0; round < 5; round++) {
      const sample = await openByTitle(pick.comic, 'comic')
      addResult(results, 'M9', sample)
      await backToLibrary()
      console.log(`[perf-real] M9 run ${round + 1}: ${sample.ms}`)
    }
    // 写入真实进度，供 M13 / M8 使用
    await evalPage(wc, `await window.reader.library.saveProgress(${JSON.stringify(pick.comic.id)}, { permille: 5, pageIndex: 0, charOffset: 0 }); return true`)
    await sleep(200)
  }

  // M10：小说打开 5 次
  for (let round = 0; round < 5; round++) {
    const sample = await openByTitle(pick.novel, 'novel')
    addResult(results, 'M10', sample)
    await backToLibrary()
    console.log(`[perf-real] M10 run ${round + 1}: ${sample.ms}`)
  }
  await evalPage(wc, `await window.reader.library.saveProgress(${JSON.stringify(pick.novel.id)}, { permille: 5, pageIndex: 0, charOffset: 0 }); return true`)

  // M11：PDF 打开 5 次（若源里没有 PDF 则明确跳过）
  if (pick.pdf !== null) {
    for (let round = 0; round < 5; round++) {
      const sample = await openByTitle(pick.pdf, 'pdf')
      addResult(results, 'M11', sample)
      await backToLibrary()
      console.log(`[perf-real] M11 run ${round + 1}: ${sample.ms}`)
    }
  } else {
    meta.skipped = ['M11：源内没有 PDF']
  }

  // M12：漫画滚动帧耗时（打开一次，跑 5 段）
  const comicOpen = await openByTitle(pick.comic, 'comic')
  await sleep(1000)
  for (let round = 0; round < 5; round++) {
    const deltas = await evalPage(wc, `
      const findScroll = () => {
        let el = document.querySelector('[data-testid="comic-page-image"]');
        while (el && el !== document.body) {
          if (el.scrollHeight > el.clientHeight + 4) return el;
          el = el.parentElement;
        }
        return document.scrollingElement;
      };
      const sc = findScroll();
      window.__pmComicScroll = sc;
      sc.scrollTop = 0;
      await __pm.sleep(100);
      return await __pm.framesScrollComic(700, 90);
    `)
    const s = stats(deltas)
    addResult(results, 'M12', { ms: s.median, p95: s.p95, max: s.max, longTasks: 0, maxTask: 0, frames: deltas.length })
    await sleep(150)
  }
  await backToLibrary()
  console.log(`[perf-real] M12 done (open once ${comicOpen.ms}ms)`)

  // M13：续读卡片进入 5 次
  for (let round = 0; round < 5; round++) {
    await evalPage(wc, `document.querySelector('[data-rail="continue"]')?.click(); return true`)
    await waitFor(wc, `return document.querySelector('[data-testid="continue-page"]') !== null`, 20000)
    await evalPage(wc, `document.querySelector('[data-sub-item]')?.click(); return true`)
    await sleep(300)
    const sample = await evalPage(wc, `return await __pm.clickMeasure('[data-testid="continue-open"]', [], 60000, 'reader')`)
    addResult(results, 'M13', sample)
    await backToLibrary()
    console.log(`[perf-real] M13 run ${round + 1}: ${sample.ms}`)
  }

  // M8：续读三页签（此时已有进度 / 会话）
  for (let round = 0; round < 5; round++) {
    await evalPage(wc, `document.querySelector('[data-rail="continue"]')?.click(); return true`)
    await waitFor(wc, `return document.querySelector('[data-testid="continue-page"]') !== null`, 20000)
    for (let tab = 0; tab < 3; tab++) {
      const sample = await evalPage(wc, `
        const t0 = performance.now(); const taskStart = window.__perfLongTasks.length;
        const buttons = [...document.querySelectorAll('aside button[data-sub-item]')];
        if (!buttons[${tab}]) return { ms: null, longTasks: 0, maxTask: 0, missing: true };
        buttons[${tab}].click();
        await __pm.waitSelectors(['[data-testid="continue-page"]'], 30000);
        const ms = performance.now() - t0;
        await __pm.sleep(80);
        return { ms, longTasks: window.__perfLongTasks.slice(taskStart).length, maxTask: window.__perfLongTasks.slice(taskStart).reduce((m, t) => Math.max(m, t.duration), 0), hasCard: Boolean(document.querySelector('[data-testid="continue-card"], [data-testid="continue-queue"] li, [data-testid="finished-grid"] > *')) };
      `)
      addResult(results, `M8.${['reading', 'queue', 'finished'][tab]}`, sample)
      await sleep(120)
    }
  }
  console.log('[perf-real] M8 done')

  // M15：整库 IPC 列表载荷（投影后的体积与耗时）
  for (let round = 0; round < 5; round++) {
    const sample = await evalPage(wc, `
      const t0 = performance.now();
      const books = await window.reader.library.list();
      const ms = performance.now() - t0;
      const bytes = new Blob([JSON.stringify(books)]).size;
      return { ms, books: books.length, bytes, hasEvidence: books.some((b) => 'evidence' in b), hasReview: books.some((b) => 'review' in b) };
    `)
    addResult(results, 'M15.list-ipc', sample)
    console.log(`[perf-real] M15 run ${round + 1}: ${sample.ms}ms, books=${sample.books}, bytes=${sample.bytes}`)
  }

  // M14：全量三源重扫 5 轮
  await evalPage(wc, `
    if (!window.__perfScanHook) {
      window.__perfScanCommits = [];
      window.__perfScanHook = window.reader.library.onScanProgress((progress) => {
        if (progress.commit) window.__perfScanCommits.push({ ...progress.commit, sourceId: progress.sourceId });
      });
    }
    window.__perfScanCommits.length = 0;
    return true;
  `)
  for (let round = 0; round < 5; round++) {
    await evalPage(wc, `document.querySelector('[data-rail="library"]')?.click(); return true`)
    await waitFor(wc, `return document.querySelector('[data-testid="shelf-scroller"]') !== null`, 20000)
    await sleep(300)
    await evalPage(wc, `window.__perfScanCommits.length = 0; return true`)
    const sample = await evalPage(wc, `
      const t0 = performance.now(); const taskStart = window.__perfLongTasks.length;
      const results = await window.reader.library.rescanAll();
      const ms = performance.now() - t0;
      await __pm.sleep(300);
      const tasks = window.__perfLongTasks.slice(taskStart);
      return {
        ms,
        longTasks: tasks.length,
        maxTask: tasks.reduce((m, t) => Math.max(m, t.duration), 0),
        books: results.reduce((s, r) => s + (r.scanned ?? 0), 0),
        elapsed: results.map((r) => r.elapsedMs ?? null),
        commits: window.__perfScanCommits.slice(),
      };
    `)
    const gaps = sample.commits.map((c) => c.sincePreviousMs).filter((v) => typeof v === 'number')
    const durations = sample.commits.map((c) => c.durationMs)
    sample.commitCount = sample.commits.length
    sample.commitMaxGapMs = gaps.length === 0 ? null : Math.max(...gaps)
    sample.commitMedianGapMs = gaps.length === 0 ? null : stats(gaps).median
    sample.commitMaxDurationMs = durations.length === 0 ? null : Math.max(...durations)
    sample.commitMedianDurationMs = durations.length === 0 ? null : stats(durations).median
    sample.commitBatchSizes = sample.commits.map((c) => c.batchSize)
    delete sample.commits
    addResult(results, 'M14', sample)
    console.log(`[perf-real] M14 run ${round + 1}: ${sample.ms}ms, books=${sample.books}, longTasks=${sample.longTasks}, commits=${sample.commitCount}, maxGap=${sample.commitMaxGapMs}`)
  }

  // 汇总
  const summary = {}
  for (const [key, samples] of Object.entries(results)) {
    if (key === 'M1') { summary[key] = samples[0]; continue }
    if (key === 'M2') { summary[key] = samples[0]; continue }
    if (key.startsWith('M7') || key.startsWith('M12')) {
      summary[key] = { n: samples.length, median: stats(samples.map((s) => s.ms)).median, p95: Math.max(...samples.map((s) => s.p95 ?? 0)), max: Math.max(...samples.map((s) => s.max ?? 0)), longTasks: samples.reduce((s, x) => s + x.longTasks, 0), maxTask: Math.max(...samples.map((s) => s.maxTask ?? 0)) }
      continue
    }
    summary[key] = summarize(samples)
  }
  const payload = {
    generatedAt: new Date().toISOString(),
    library: LIBRARY,
    manifest,
    meta,
    summary,
    raw: results
  }
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2), 'utf8')
  console.log(`[perf-real] baseline: ${OUT}`)
  console.log('[perf-real] SUMMARY')
  for (const [key, value] of Object.entries(summary)) {
    console.log(`[perf-real] ${key}: median=${value.median ?? '-'} p95=${value.p95 ?? '-'} max=${value.max ?? '-'} n=${value.n ?? '-'} longTasks=${value.longTasks ?? 0} maxTask=${value.maxTask ?? 0}`)
  }
  app.exit(0)
}

async function waitFor(wc, code, timeout = 30000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { if (await evalPage(wc, code)) return true } catch {}
    await sleep(200)
  }
  return false
}

async function runColdPhase() {
  console.log('[perf-real] M1 冷启动 ×5（独立进程）')
  const resolved = require('electron')
  const electronExe = typeof resolved === 'string' ? resolved : process.execPath
  const runs = []
  for (let i = 0; i < 5; i++) {
    const run = await coldStartOnce(i, electronExe)
    runs.push(run.ms)
    console.log(`[perf-real] M1 run ${i + 1}: ${run.ms ?? 'FAIL'}`)
    await sleep(1200)
  }
  fs.writeFileSync(COLD, JSON.stringify({ runs, generatedAt: new Date().toISOString() }, null, 2), 'utf8')
  const child = spawn(process.execPath, [path.join(REPO, 'tools', 'qa-run-electron.cjs'), __filename], {
    cwd: REPO,
    env: { ...process.env, PERF_REAL_PHASE: 'measure', LUMEN_PERF_LIBRARY: LIBRARY ?? '' },
    stdio: 'inherit'
  })
  const code = await new Promise((resolve) => child.on('exit', (value) => resolve(value ?? 1)))
  process.exit(code)
}

if ((process.env.PERF_REAL_PHASE ?? 'cold') === 'cold') {
  runColdPhase().catch((error) => {
    console.error(`[perf-real] 冷启动阶段失败：${String(error)}`)
    process.exit(1)
  })
} else {
  const electron = require('electron')
  app = electron.app
  BrowserWindow = electron.BrowserWindow
  main().catch((error) => {
    console.error(`[perf-real] 失败：${String(error && error.stack ? error.stack : error)}`)
    app.exit(1)
  })
}
