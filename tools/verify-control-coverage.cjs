#!/usr/bin/env node
/* ============================================================================
 * verify-control-coverage.cjs
 *
 * 断言 apps/desktop/src/renderer/src/styles/theme-controls.css：
 *   1. 矩阵覆盖：4 套定制主题（cyber/clay/y2k/brutal）× 控件清单，每格至少
 *      命中 1 条「以该主题档位选择器开头」且提到对应控件钩子的规则；
 *      memphis 默认档位（round/thick/hard/default）必须零命中。
 *   2. 关键属性快照：每套主题抽查 6 个控件，必须出现该主题独有的签名属性。
 *   3. 合规：无背景模糊滤镜、无 hex 色值、无未标注的强制覆盖声明；
 *      颜色一律走 rgb(var(--token) / alpha)；透明度刻度取自 styles.css；
 *      自定义属性必须在 styles.css 定义（或登记为内联令牌）；
 *      class / 属性钩子必须来自既有源码，或在 FORWARD_* 中登记为前向钩子。
 *
 * 纯 Node、零依赖。失败 exit 1。
 * ========================================================================== */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CSS_PATH = path.join(
  ROOT,
  'apps/desktop/src/renderer/src/styles/theme-controls.css'
);
const STYLES_PATH = path.join(
  ROOT,
  'apps/desktop/src/renderer/src/styles.css'
);
const RENDERER_SRC = path.join(
  ROOT,
  'apps/desktop/src/renderer/src'
);
const TAILWIND_CONFIG = path.join(
  ROOT,
  'apps/desktop/tailwind.config.js'
);

const failures = [];
let passCount = 0;

function pass(msg) {
  passCount += 1;
  console.log(`  PASS  ${msg}`);
}
function fail(msg) {
  failures.push(msg);
  console.log(`  FAIL  ${msg}`);
}
function section(title) {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 64 - title.length))}`);
}

/* ------------------------------------------------------------------ */
/* 0. 读取文件                                                          */
/* ------------------------------------------------------------------ */

if (!fs.existsSync(CSS_PATH)) {
  console.error(`找不到 CSS：${CSS_PATH}`);
  process.exit(1);
}
const css = fs.readFileSync(CSS_PATH, 'utf8');
const stylesCss = fs.existsSync(STYLES_PATH)
  ? fs.readFileSync(STYLES_PATH, 'utf8')
  : '';

/* ------------------------------------------------------------------ */
/* 1. 解析规则（保留前导注释，便于 ContextMenu 等共享 DOM 的控件标注）   */
/* ------------------------------------------------------------------ */

// 先把注释整体替换成等长空白（保留换行与下标位置），再解析规则；
// 注释文本按位置关联到它之后的第一条规则（ContextMenu 等共享 DOM 的控件靠它标注）。
function parseRules(text) {
  const comments = [];
  const commentRe = /\/\*[\s\S]*?\*\//g;
  let cm;
  while ((cm = commentRe.exec(text)) !== null) {
    comments.push({ start: cm.index, end: cm.index + cm[0].length, text: cm[0] });
  }
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, (m) =>
    m.replace(/[^\n]/g, ' ')
  );

  const rules = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  let lastRuleEnd = 0;
  while ((m = ruleRe.exec(stripped)) !== null) {
    // 选择器捕获组含前导空白（注释已被替换成空格），要用 trim 后的真实起点
    const leadWs = m[1].length - m[1].trimStart().length;
    const selStart = m.index + leadWs;
    const leading = comments
      .filter((c) => c.end <= selStart && c.start >= lastRuleEnd)
      .map((c) => c.text.replace(/^\/\*|\*\/$/g, '').trim());
    const comment = leading.join('\n');
    const selector = m[1].trim();
    const body = m[2];
    rules.push({
      comment,
      selector,
      body,
      text: `${comment} ${selector}{${body}}`,
    });
    lastRuleEnd = ruleRe.lastIndex;
  }
  return rules;
}

const rules = parseRules(css);
// 去注释文本：颜色 / 令牌 / 透明度扫描都基于它，避免注释里的示例被误判
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

/* ------------------------------------------------------------------ */
/* 2. 主题门控与签名                                                    */
/* ------------------------------------------------------------------ */

const THEMES = {
  cyber: {
    label: 'cyberpunk',
    gates: [
      "[data-lp-radius='sharp']",
      "[data-lp-border='thin']",
      "[data-lp-shadow='glow']",
    ],
    // 切角 / 霓虹外发光 / 扫描线
    signature: /clip-path|drop-shadow|repeating-linear-gradient/,
  },
  clay: {
    label: 'clay',
    gates: [
      "[data-lp-radius='clay']",
      "[data-lp-border='none']",
      "[data-lp-shadow='clay']",
    ],
    // 内高光鼓起
    signature: /inset/,
  },
  y2k: {
    label: 'y2k',
    gates: [
      "[data-lp-radius='bubble']",
      "[data-lp-border='gloss']",
      "[data-lp-shadow='gloss']",
      "[data-lp-type='wide']",
    ],
    // 顶部亮面渐变
    signature: /linear-gradient/,
  },
  brutal: {
    label: 'neo-brutalist',
    gates: [
      "[data-lp-radius='square']",
      "[data-lp-border='bold']",
      "[data-lp-shadow='sticker']",
      "[data-lp-type='heavy']",
    ],
    // 零模糊实心偏移硬投影
    signature: /\d+(?:\.\d+)?px\s+\d+(?:\.\d+)?px\s+0\s+var\(--lp-edge/,
  },
};

const DEFAULT_GATE_RE =
  /data-lp-radius='round'|data-lp-border='thick'|data-lp-shadow='hard'|data-lp-type='default'/;

function selectorParts(selector) {
  return selector.split(',').map((s) => s.trim()).filter(Boolean);
}

function startsWithAnyGate(part, gates) {
  return gates.some((g) => part.startsWith(g));
}

function ruleBelongsToTheme(rule, theme) {
  const parts = selectorParts(rule.selector);
  if (parts.length === 0) return false;
  return parts.every((p) => startsWithAnyGate(p, theme.gates));
}

/* ------------------------------------------------------------------ */
/* 3. 控件矩阵定义                                                      */
/* ------------------------------------------------------------------ */

const STATE_PSEUDO = {
  hover: ':hover',
  active: ':active',
  disabled: ':disabled',
  focus: ':focus-visible',
};

function toneSelector(tone, state) {
  const pseudo = STATE_PSEUDO[state];
  if (tone === 'primary') {
    return new RegExp(`bg-accent(?!-)[^,{]*${pseudo.replace(':', '\\:')}`);
  }
  if (tone === 'ghost') {
    return new RegExp(
      `bg-transparent\\.border-transparent[^,{]*${pseudo.replace(':', '\\:')}`
    );
  }
  // danger
  return new RegExp(`bg-c1(?!\\w)[^,{]*${pseudo.replace(':', '\\:')}`);
}

const CELLS = [];

for (const tone of ['primary', 'ghost', 'danger']) {
  for (const state of ['hover', 'active', 'disabled', 'focus']) {
    CELLS.push({
      id: `button-${tone}-${state}`,
      label: `Button ${tone} / ${state}`,
      test: (r) => toneSelector(tone, state).test(r.selector),
    });
  }
}

CELLS.push(
  { id: 'iconbutton', label: 'IconButton', test: (r) => /button\.lp-pressable\.rounded-full/.test(r.selector) },
  { id: 'toggle', label: 'Toggle 滑轨/拇指', test: (r) => /\[role='switch'\]/.test(r.selector) },
  { id: 'slider', label: 'Slider 轨/填充/拇指/刻度', test: (r) => /\.lp-slider/.test(r.selector) },
  { id: 'segmented', label: 'SegmentedControl', test: (r) => /\[role='radiogroup'\]|\[role='radio'\]/.test(r.selector) },
  { id: 'textfield', label: 'TextField', test: (r) => /input:not\(\[type\]\)/.test(r.selector) },
  { id: 'searchfield', label: 'SearchField（含 placeholder）', test: (r) => /\[role='search'\]/.test(r.selector) },
  { id: 'chip', label: 'Chip', test: (r) => /button\[aria-pressed\]\.rounded-pill/.test(r.selector) },
  { id: 'card', label: 'Card', test: (r) => /\.rounded-card/.test(r.selector) },
  { id: 'dialog', label: 'Dialog', test: (r) => /\.lp-dialog-enter/.test(r.selector) },
  { id: 'sheet', label: 'Sheet', test: (r) => /\.lp-sheet-enter/.test(r.selector) },
  { id: 'menu', label: 'Menu', test: (r) => /\[data-lp-menu\]/.test(r.selector) },
  {
    id: 'contextmenu',
    label: 'ContextMenu（复用菜单面板，注释标注）',
    test: (r) =>
      /\[data-lp-menu\]/.test(r.selector) && /contextmenu/i.test(r.text),
  },
  { id: 'popover', label: 'Popover', test: (r) => /\[role='dialog'\]\.lp-menu-enter/.test(r.selector) },
  { id: 'tooltip', label: 'Tooltip', test: (r) => /\[role='tooltip'\]/.test(r.selector) },
  { id: 'toast-neutral', label: 'Toast neutral', test: (r) => /\.lp-toast-enter[^{]*\.bg-fill/.test(r.selector) },
  { id: 'toast-success', label: 'Toast success', test: (r) => /\.lp-toast-enter[^{]*\.bg-green-soft/.test(r.selector) },
  { id: 'toast-warning', label: 'Toast warning', test: (r) => /\.lp-toast-enter[^{]*\.bg-amber-soft/.test(r.selector) },
  { id: 'toast-danger', label: 'Toast danger', test: (r) => /\.lp-toast-enter[^{]*\.bg-rose-soft/.test(r.selector) },
  { id: 'progressring', label: 'ProgressRing', test: (r) => /\[role='progressbar'\]/.test(r.selector) },
  { id: 'emptystate', label: 'EmptyState', test: (r) => /\.rounded-full\.shadow-hard-sm/.test(r.selector) },
  { id: 'tabs', label: 'Tabs / 页签', test: (r) => /\[role='tablist'\]|\[role='tab'\]/.test(r.selector) },
  { id: 'tablerow', label: '表格/列表行 hover', test: (r) => /\.lp-table-row|tbody\s+tr|\[role='row'\]/.test(r.selector) },
  { id: 'scrollbar', label: '滚动条', test: (r) => /::-webkit-scrollbar/.test(r.selector) },
  { id: 'focusring', label: '焦点环 :focus-visible', test: (r) => /:focus-visible/.test(r.selector) },
  { id: 'disabled', label: '禁用态', test: (r) => /:disabled/.test(r.selector) },
  { id: 'skeleton', label: '骨架屏', test: (r) => /\.animate-pulse/.test(r.selector) },
  { id: 'select-panel', label: '自绘下拉面板', test: (r) => /\.lp-select-panel\[data-lp-popover='select'\]/.test(r.selector) },
  { id: 'select-option', label: '自绘下拉选项', test: (r) => /\.lp-select-option/.test(r.selector) },
  { id: 'select-check', label: '下拉勾选标记', test: (r) => /\.lp-select-check/.test(r.selector) },
  { id: 'select-group', label: '下拉分组标题', test: (r) => /\.lp-select-group-label/.test(r.selector) },
  { id: 'select-scroll', label: '下拉面板滚动条', test: (r) => /\.lp-select-panel[^{]*::-webkit-scrollbar/.test(r.selector) }
);

/* ------------------------------------------------------------------ */
/* 4. 矩阵覆盖                                                          */
/* ------------------------------------------------------------------ */

section('矩阵覆盖：4 套定制主题 × 控件清单');

let matrixCells = 0;
let matrixHits = 0;

for (const [themeKey, theme] of Object.entries(THEMES)) {
  console.log(`\n  [${theme.label}]`);
  for (const cell of CELLS) {
    matrixCells += 1;
    const hit = rules.find(
      (r) => ruleBelongsToTheme(r, theme) && cell.test(r)
    );
    if (hit) {
      matrixHits += 1;
      pass(`${themeKey}/${cell.id}`);
    } else {
      fail(`${themeKey}/${cell.id} 缺：${cell.label}`);
    }
  }
}

/* memphis 零命中 */
section('memphis 默认档位零改动');

let memphisHits = 0;
for (const r of rules) {
  if (DEFAULT_GATE_RE.test(r.selector)) {
    memphisHits += 1;
    fail(`memphis 默认档位被命中：${r.selector.slice(0, 160)}`);
  }
}
if (memphisHits === 0) {
  pass('没有任何选择器命中 round/thick/hard/default（孟菲斯零像素变化）');
}

/* 每条规则都必须挂在非默认档位下（不允许裸选择器） */
let ungated = 0;
for (const r of rules) {
  for (const part of selectorParts(r.selector)) {
    const okGate = Object.values(THEMES).some((t) =>
      startsWithAnyGate(part, t.gates)
    );
    if (!okGate) {
      ungated += 1;
      fail(`未挂主题档位的选择器：${part.slice(0, 160)}`);
    }
  }
}
if (ungated === 0) pass(`全部 ${rules.length} 条规则均以非默认档位选择器开头`);

/* ------------------------------------------------------------------ */
/* 5. 关键属性快照（每套 6 个控件）                                     */
/* ------------------------------------------------------------------ */

section('关键属性快照：独有语汇');

const SNAPSHOTS = [
  { id: 'button-primary', label: 'Button primary', sel: /bg-accent(?!-)/, extra: null },
  { id: 'toggle', label: 'Toggle', sel: /\[role='switch'\]/, extra: null },
  { id: 'slider-thumb', label: 'Slider thumb', sel: /\.lp-slider::-webkit-slider-thumb/, extra: null },
  { id: 'dialog', label: 'Dialog', sel: /\.lp-dialog-enter/, extra: null },
  { id: 'toast', label: 'Toast', sel: /\.lp-toast-enter/, extra: null },
  { id: 'select-option', label: 'Select 选项', sel: /\.lp-select-option/, extra: null },
];

for (const [themeKey, theme] of Object.entries(THEMES)) {
  for (const snap of SNAPSHOTS) {
    const matched = rules.filter(
      (r) => ruleBelongsToTheme(r, theme) && snap.sel.test(r.selector)
    );
    const bodyUnion = matched.map((r) => r.body).join('\n');
    const hasSig = theme.signature.test(bodyUnion);
    let extraOk = true;
    let extraMsg = '';
    if (themeKey === 'brutal' && snap.id === 'button-primary') {
      // brutal 按钮还必须有位移（hover/active）
      extraOk = /translate\(/.test(bodyUnion);
      extraMsg = extraOk ? '' : '（缺 transform 位移）';
    }
    if (matched.length > 0 && hasSig && extraOk) {
      pass(`${themeKey}/${snap.id} 含独有属性${extraMsg}`);
    } else {
      fail(
        `${themeKey}/${snap.id} 快照失败：命中规则 ${matched.length} 条，` +
          `签名 ${theme.signature} ${hasSig ? '有' : '无'}${extraMsg}`
      );
    }
  }
}

/* ------------------------------------------------------------------ */
/* 6. 合规检查                                                          */
/* ------------------------------------------------------------------ */

section('合规：颜色 / 透明度 / 令牌 / 钩子 / 强制覆盖');

/* 6.1 禁止背景模糊滤镜 */
if (/backdrop-filter/i.test(css)) {
  fail('出现 backdrop-filter（任务禁止）');
} else {
  pass('无 backdrop-filter');
}

/* 6.2 禁止 hex 色值（注释除外） */
const hexMatches = cssNoComments.match(/#[0-9a-fA-F]{3,8}\b/g);
if (hexMatches) {
  fail(`出现 hex 色值：${[...new Set(hexMatches)].join(', ')}`);
} else {
  pass('无 hex 色值');
}

/* 6.3 禁止未标注的强制覆盖声明 */
const importantLines = css
  .split(/\r?\n/)
  .map((line, i) => ({ line, i: i + 1 }))
  .filter((l) => /!important/i.test(l.line));
const unannotated = importantLines.filter(
  (l) => !/verify-exempt/i.test(l.line)
);
if (unannotated.length > 0) {
  fail(
    `出现 ${unannotated.length} 处未标注 !important：` +
      unannotated.map((l) => `L${l.i}`).join(', ')
  );
} else {
  pass(
    importantLines.length === 0
      ? '无 !important'
      : `!important 均带 verify-exempt 标注（${importantLines.length} 处）`
  );
}

/* 6.4 颜色必须走 var(--token)；alpha 可省略（styles.css 里有 rgb(var(--x))） */
const rgbVarRe = /rgb\(\s*var\(--[\w-]+\)\s*(?:\/\s*[\d.]+\s*)?\)/g;
const rgbAllRe = /rgba?\(/g;
const rgbCount = (cssNoComments.match(rgbAllRe) || []).length;
const rgbVarCount = (cssNoComments.match(rgbVarRe) || []).length;
if (rgbCount !== rgbVarCount) {
  const bad = (cssNoComments.match(/rgba?\([^;}]{0,80}/g) || []).filter(
    (c) => !/^rgb\(\s*var\(--[\w-]+\)\s*(?:\/\s*[\d.]+\s*)?\)$/.test(c.trim())
  );
  fail(`存在未按令牌形式书写的颜色函数：${[...new Set(bad)].slice(0, 5).join(' | ')}`);
} else {
  pass(`全部 ${rgbCount} 处 rgb 均引用 var(--token)`);
}

/* 6.5 透明度刻度：从 styles.css 提取允许的 alpha 数值集合（斜杠式 + 逗号式） */
const allowedAlpha = new Set([0, 1]);
const stylesSlashAlpha = /rgb\(\s*var\(--[\w-]+\)\s*\/\s*([\d.]+)\s*\)/g;
const stylesCommaAlpha = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/g;
let am;
while ((am = stylesSlashAlpha.exec(stylesCss)) !== null) allowedAlpha.add(parseFloat(am[1]));
while ((am = stylesCommaAlpha.exec(stylesCss)) !== null) allowedAlpha.add(parseFloat(am[1]));

const usedAlpha = new Set();
let aMatch;
const usedAlphaRe = /rgb\(\s*var\(--[\w-]+\)\s*\/\s*([\d.]+)\s*\)/g;
while ((aMatch = usedAlphaRe.exec(cssNoComments)) !== null) usedAlpha.add(parseFloat(aMatch[1]));
const badAlpha = [...usedAlpha].filter((a) => !allowedAlpha.has(a));
if (badAlpha.length > 0) {
  fail(`透明度不在 styles.css 既有刻度：${badAlpha.join(', ')}`);
} else {
  pass(`透明度刻度合规（${[...usedAlpha].sort((x, y) => x - y).join(', ')}）`);
}

/* 6.6 自定义属性必须已定义（或登记为内联令牌） */
const definedTokens = new Set();
const tokenDefRe = /--([\w-]+)\s*:/g;
let tm;
while ((tm = tokenDefRe.exec(stylesCss)) !== null) definedTokens.add(tm[1]);

const INLINE_TOKENS = new Set(['lp-slider-value']); // Slider.tsx 内联写入
const usedTokens = new Set();
const tokenUseRe = /var\(--([\w-]+)/g;
let um;
while ((um = tokenUseRe.exec(cssNoComments)) !== null) usedTokens.add(um[1]);

const undefinedTokens = [...usedTokens].filter(
  (t) => !definedTokens.has(t) && !INLINE_TOKENS.has(t)
);
if (undefinedTokens.length > 0) {
  fail(`引用了未在 styles.css 定义的令牌：${undefinedTokens.join(', ')}`);
} else {
  pass(`全部 ${usedTokens.size} 个令牌均有定义或登记为内联令牌`);
}

/* 6.7 class / 属性钩子必须来自既有源码，或登记为前向钩子 */
const FORWARD_HOOKS = new Set([
  'lp-select-panel',
  'lp-select-option',
  'lp-select-check',
  'lp-select-group-label',
  'lp-table-row',
]);
const FORWARD_ATTRS = new Set([
  'data-lp-popover', // 自绘下拉面板（任务指定，当前 DOM 未渲染）
  'data-selected', // 自绘下拉选中项
  'data-active', // 自绘下拉键盘激活项
  'role=row', // 表格/虚拟列表行（当前无原生 table）
]);

function walkFiles(dir, acc) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'out') continue;
      walkFiles(full, acc);
    } else if (/\.(tsx?|css|js)$/.test(entry.name)) {
      acc.push(full);
    }
  }
}

const corpusFiles = [];
if (fs.existsSync(RENDERER_SRC)) walkFiles(RENDERER_SRC, corpusFiles);
if (fs.existsSync(TAILWIND_CONFIG)) corpusFiles.push(TAILWIND_CONFIG);

let corpus = '';
for (const f of corpusFiles) {
  try {
    corpus += `\n${fs.readFileSync(f, 'utf8')}`;
  } catch {
    /* 忽略不可读文件 */
  }
}

const usedClasses = new Set();
for (const r of rules) {
  const classRe = /\.([a-zA-Z][\w-]*)/g;
  let cm;
  while ((cm = classRe.exec(r.selector)) !== null) usedClasses.add(cm[1]);
}
const unknownClasses = [...usedClasses].filter(
  (c) => !corpus.includes(c) && !FORWARD_HOOKS.has(c)
);
if (unknownClasses.length > 0) {
  fail(
    `未登记的新 class 钩子（请在 FORWARD_HOOKS 登记或改用既有钩子）：${unknownClasses.join(', ')}`
  );
} else {
  pass(
    `全部 ${usedClasses.size} 个 class 钩子均来自既有源码或已登记前向钩子`
  );
}

const usedDataAttrs = new Set();
const dataAttrRe = /\[(data-[\w-]+)(?:=|[\]])/g;
for (const r of rules) {
  let dm;
  while ((dm = dataAttrRe.exec(r.selector)) !== null) usedDataAttrs.add(dm[1]);
}
const KNOWN_DATA_ATTRS = new Set([
  'data-lp-radius',
  'data-lp-border',
  'data-lp-shadow',
  'data-lp-type',
  'data-theme',
  'data-lp-menu',
]);
const unknownAttrs = [...usedDataAttrs].filter(
  (a) => !KNOWN_DATA_ATTRS.has(a) && !FORWARD_ATTRS.has(a)
);
if (unknownAttrs.length > 0) {
  fail(`未登记的 data 属性钩子：${unknownAttrs.join(', ')}`);
} else {
  pass(
    `data 属性钩子合规：${[...usedDataAttrs].sort().join(', ')}`
  );
}

/* 6.8 大括号配平 */
const open = (cssNoComments.match(/{/g) || []).length;
const close = (cssNoComments.match(/}/g) || []).length;
if (open !== close) {
  fail(`大括号不配平：{ ${open} vs } ${close}`);
} else {
  pass(`大括号配平（${open} 对）`);
}

/* 6.9 分段标记 */
if (/====\s*主题\s*·\s*控件\s*====/.test(css)) {
  pass('含「==== 主题 · 控件 ====」分段标记');
} else {
  fail('缺少「==== 主题 · 控件 ====」分段标记');
}

/* ------------------------------------------------------------------ */
/* 7. 汇总                                                              */
/* ------------------------------------------------------------------ */

section('汇总');
console.log(
  `  矩阵：${matrixHits}/${matrixCells} 格覆盖（4 套定制主题 × ${CELLS.length} 控件格）`
);
console.log(`  规则总数：${rules.length}；PASS 断言：${passCount}`);

if (failures.length > 0) {
  console.log(`\n  ✗ ${failures.length} 项失败：`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}

console.log('\n  ✓ verify-control-coverage 全绿');
process.exit(0);
