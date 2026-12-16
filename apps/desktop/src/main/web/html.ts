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
 * 登录页直达链接的内嵌文案。
 *
 * 登录页是桥加载前的纯静态 HTML，跑不了渲染层的 `t()`，所以这里自带一份
 * 四语字典；键与 `.tmp/keys-p3-web.json`（`web.login.*`）保持一致，主线程
 * 合并语言包后，React 侧的同类提示直接走 `t()`。
 */
const LOGIN_DIRECT_MESSAGES: Record<'zh-Hans' | 'zh-Hant' | 'en' | 'ja', { signing: string; invalid: string; unavailable: string }> = {
  'zh-Hans': {
    signing: '正在验证访问令牌…',
    invalid: '直达链接无效或已过期，请重新输入访问令牌。',
    unavailable: '暂时无法登录，请稍后重试，或手动输入访问令牌。'
  },
  'zh-Hant': {
    signing: '正在驗證存取權杖…',
    invalid: '直達連結無效或已過期，請重新輸入存取權杖。',
    unavailable: '目前無法登入，請稍後重試，或手動輸入存取權杖。'
  },
  en: {
    signing: 'Verifying access token…',
    invalid: 'This direct link is invalid or expired. Please enter the access token again.',
    unavailable: 'Sign-in is temporarily unavailable. Please try again later, or enter the access token manually.'
  },
  ja: {
    signing: 'アクセストークンを確認中…',
    invalid: 'ダイレクトリンクが無効または期限切れです。アクセストークンを入力し直してください。',
    unavailable: '現在ログインできません。しばらくしてから再試行するか、アクセストークンを手動で入力してください。'
  }
}

/**
 * 登录页（纯 HTML/CSS，孟菲斯：奶油底、纸白卡、2px 墨黑描边、硬投影）。
 *
 * 表单直接 POST 到 `/__auth/login`，不依赖任何脚本 —— 桥还没加载时也能登录。
 *
 * 直达链接 `/#/p=<token>`：片段不会发给服务器（不进访问日志），页面脚本读取后
 * 走同一个 `/__auth/login` 换会话 Cookie；失败（令牌轮换 / 过期 / 网络问题）时
 * 收起状态行、露出密码框并给一句本地化提示。成功后立刻用 replaceState 抹掉
 * 地址栏里的 token，避免它留在浏览器历史 / 截图里。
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
    <script>
      // 首帧前就给 <html> 打标：带直达 token 时先藏起密码框，避免闪一帧。
      // 片段不会发给服务器；脚本禁用时表单照常可用（渐进增强）。
      try {
        if (/(^|[#&?])[/]?p=[^&]+/.test(window.location.hash || '')) {
          document.documentElement.classList.add('lp-direct-login')
        }
      } catch (e) { /* 忽略 */ }
    </script>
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
      .direct-status {
        margin: 0 0 16px;
        padding: 10px 12px;
        font-size: 13px;
        background: #e7f0ff;
        border: 2px solid #1b1b1f;
        border-radius: 10px;
      }
      /* 直达链接自动登录中：只留标题与状态行，密码框不显示（失败后由脚本移除该类）。 */
      html.lp-direct-login form .hint,
      html.lp-direct-login form label,
      html.lp-direct-login form input,
      html.lp-direct-login form button {
        display: none;
      }
    </style>
  </head>
  <body>
    <form class="card" id="web-login-form" data-testid="web-login-form" method="post" action="/__auth/login" autocomplete="off">
      <h1>棱光 · 局域网访问</h1>
      <p class="hint">在桌面端「设置 → 局域网」里复制访问令牌，粘贴到这里。</p>
      <p class="direct-status" id="web-login-direct-status" data-testid="web-login-direct-status" hidden></p>
      <p class="error" id="web-login-error" data-testid="web-login-error"${error === null ? ' hidden' : ''}>${error === null ? '' : escapeHtml(error)}</p>
      ${next === null ? '' : `<input type="hidden" name="next" value="${escapeAttribute(next)}" />`}
      <label for="token">访问令牌</label>
      <input id="token" data-testid="web-login-token" name="token" type="password" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="one-time-code" spellcheck="false" autofocus required />
      <button type="submit" data-testid="web-login-submit">登录</button>
    </form>
    <script>
      (function () {
        function detectLang() {
          var tag = ''
          try {
            tag = (navigator.languages && navigator.languages[0]) || navigator.language || ''
          } catch (e) { tag = '' }
          tag = String(tag).toLowerCase()
          if (tag.indexOf('zh') === 0) {
            if (tag.indexOf('hant') >= 0 || /(^|[-_])(tw|hk|mo)([-_]|$)/.test(tag)) return 'zh-Hant'
            return 'zh-Hans'
          }
          if (tag.indexOf('ja') === 0) return 'ja'
          return 'en'
        }
        var DICT = ${JSON.stringify(LOGIN_DIRECT_MESSAGES)}
        function tr(key) {
          var table = DICT[detectLang()] || DICT.en
          return table[key] || DICT.en[key] || key
        }
        function readDirectToken() {
          var hash = window.location.hash || ''
          var match = /[#&?][/]?p=([^&]+)/.exec(hash)
          if (!match) return null
          try { return decodeURIComponent(match[1]) } catch (e) { return match[1] }
        }
        function stripTokenFromUrl() {
          // 片段只在浏览器本地，replaceState 抹掉后不进历史 / 截图 / 后续请求。
          try {
            window.history.replaceState(null, '', window.location.pathname + window.location.search)
          } catch (e) { /* 受限环境忽略 */ }
        }
        var directToken = readDirectToken()
        if (!directToken) return
        var form = document.getElementById('web-login-form')
        var statusBox = document.getElementById('web-login-direct-status')
        var errorBox = document.getElementById('web-login-error')
        var tokenInput = document.getElementById('token')
        var nextInput = form ? form.querySelector('input[name="next"]') : null
        var next = nextInput && nextInput.value ? nextInput.value : '/'
        if (statusBox) {
          statusBox.textContent = tr('signing')
          statusBox.hidden = false
        }
        function showManual(errorKey) {
          stripTokenFromUrl()
          if (statusBox) statusBox.hidden = true
          // 移除首帧隐藏类，密码框 / 按钮重新出现。
          try { document.documentElement.classList.remove('lp-direct-login') } catch (e) { /* 忽略 */ }
          if (errorBox) {
            errorBox.textContent = tr(errorKey)
            errorBox.hidden = false
          }
          if (tokenInput) {
            tokenInput.value = ''
            try { tokenInput.focus() } catch (e) { /* 忽略 */ }
          }
        }
        fetch('/__auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: directToken, next: next })
        }).then(function (response) {
          if (response.ok) {
            stripTokenFromUrl()
            window.location.replace(next)
            return
          }
          // 401 = 令牌错误 / 已轮换 / 会话失效；其余（429、5xx、断网）给通用提示。
          showManual(response.status === 401 ? 'invalid' : 'unavailable')
        }).catch(function () {
          showManual('unavailable')
        })
      })()
    </script>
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
