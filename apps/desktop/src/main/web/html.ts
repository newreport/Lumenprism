/**
 * Web 模式下的 HTML 处理（纯函数，无 Electron / 无 node 依赖）。
 *
 * 两件事：
 *  1. 把 Electron 版 index.html 的 CSP **在内存里**换成 Web 版 —— Electron 模式下
 *     磁盘上那份 index.html 与它的 CSP 一个字节都不许动；
 *  2. 在应用脚本之前注入 `<script src="/__bridge.js"></script>`，让浏览器拿到
 *     与 preload 等价的 `window.reader`。
 *
 * Web 模式所有资源都同源了，所以 CSP 里不再需要 lpcover: / lpcomic: / ws:。
 */

export const WEB_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' data: blob:; connect-src 'self'"

export const BRIDGE_TAG = '<script src="/__bridge.js"></script>'

const CSP_META_PATTERN = /<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/i

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function escapeHtml(value: string): string {
  return escapeAttribute(value).replace(/'/g, '&#39;')
}

/** 换 CSP。没有 CSP meta 就在 `</head>` 前补一个（比不设 CSP 安全）。 */
export function rewriteCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(WEB_CSP)}" />`
  if (CSP_META_PATTERN.test(html)) return html.replace(CSP_META_PATTERN, meta)
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${meta}\n</head>`)
  return `${meta}\n${html}`
}

/** 在第一个 `<script` 之前插入桥脚本；一个 script 都没有就插到 `</body>` 前。 */
export function injectBridge(html: string): string {
  const index = html.search(/<script\b/i)
  if (index >= 0) return `${html.slice(0, index)}${BRIDGE_TAG}\n    ${html.slice(index)}`
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${BRIDGE_TAG}\n</body>`)
  return `${html}\n${BRIDGE_TAG}`
}

/** Web 模式下返回给浏览器的 index.html：换 CSP + 注入桥。 */
export function rewriteIndexHtml(html: string): string {
  return injectBridge(rewriteCsp(html))
}

/**
 * 登录页（纯 HTML/CSS，孟菲斯：奶油底、纸白卡、2px 墨黑描边、硬投影）。
 *
 * 表单直接 POST 到 `/__auth/login`，不依赖任何脚本 —— 桥还没加载时也能登录。
 */
export function loginPageHtml(options: { error?: string | null; next?: string | null } = {}): string {
  const error = options.error ?? null
  const next = options.next ?? null
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>棱光 · 局域网访问</title>
    <style>
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        background: #f6efe2;
        color: #1b1b1f;
        font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      }
      .card {
        width: min(420px, 100%);
        padding: 28px 24px 24px;
        background: #fffdf8;
        border: 2px solid #1b1b1f;
        border-radius: 14px;
        box-shadow: 8px 8px 0 #1b1b1f;
      }
      h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: 0.02em; }
      p.hint { margin: 0 0 20px; font-size: 13px; line-height: 1.6; opacity: 0.78; }
      label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
      input[type="password"] {
        width: 100%;
        padding: 11px 12px;
        font-size: 15px;
        color: inherit;
        background: #ffffff;
        border: 2px solid #1b1b1f;
        border-radius: 10px;
        outline: none;
      }
      input[type="password"]:focus { box-shadow: 4px 4px 0 #1b1b1f; }
      button {
        width: 100%;
        margin-top: 18px;
        padding: 12px 14px;
        font-size: 15px;
        font-weight: 700;
        color: #fffdf8;
        background: #1b1b1f;
        border: 2px solid #1b1b1f;
        border-radius: 10px;
        cursor: pointer;
        box-shadow: 5px 5px 0 #f2b84b;
      }
      button:active { transform: translate(2px, 2px); box-shadow: 3px 3px 0 #f2b84b; }
      .error {
        margin: 0 0 16px;
        padding: 10px 12px;
        font-size: 13px;
        background: #ffe3de;
        border: 2px solid #1b1b1f;
        border-radius: 10px;
      }
    </style>
  </head>
  <body>
    <form class="card" method="post" action="/__auth/login" autocomplete="off">
      <h1>棱光 · 局域网访问</h1>
      <p class="hint">在桌面端「设置 → 数据与安全 → 局域网 Web 访问」里复制访问令牌，粘贴到这里。</p>
      ${error === null ? '' : `<p class="error">${escapeHtml(error)}</p>`}
      ${next === null ? '' : `<input type="hidden" name="next" value="${escapeAttribute(next)}" />`}
      <label for="token">访问令牌</label>
      <input id="token" name="token" type="password" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="one-time-code" spellcheck="false" autofocus required />
      <button type="submit">登录</button>
    </form>
  </body>
</html>`
}

/** `out/web/bridge.js` 不存在时返回的降级脚本：说明白原因，而不是白屏。 */
export function bridgeMissingScript(): string {
  return `/* Lumenprism Web 桥未构建 */
;(function () {
  var message = 'Web 桥未构建：缺少 out/web/bridge.js，window.reader 不可用。请先构建浏览器桥。'
  function fail() { return Promise.reject(new Error(message)) }
  window.__lpWebBridgeMissing = message
  if (typeof window !== 'undefined' && window.reader === undefined) {
    window.reader = new Proxy({}, { get: function () { return fail } })
  }
})();
`
}
