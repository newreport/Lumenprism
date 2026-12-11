/**
 * `lpplugin://<pluginId>/<path>` 自定义协议：插件图标与图片资源的唯一出口。
 *
 * 为什么不用 `file://`：实测（PRD REQ-11.4 / 11.17）在开发态（`http://localhost` 页面）下
 * 渲染层加载 `file://` 子资源**恒失败**，加不加 CSP 白名单都一样 —— 那会把「本地开发永远调不通，
 * 只有打包后才正常」变成日常。自建协议没有这个问题，还能顺手做路径校验。
 *
 * 实现照抄 `main/index.ts` 的 `registerCoverProtocol`：同样的 `protocol.handle` + `net.fetch`，
 * 同样的「校验失败返回 400/404 而不是抛异常」（协议处理器抛异常会让请求挂住，页面表现为白图）。
 */

import { net, protocol } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolvePluginAsset } from './paths'

/** 与 main/index.ts 的 COVER_SCHEME 同级；两处必须在 registerSchemesAsPrivileged 前就定好。 */
export const PLUGIN_SCHEME = 'lpplugin'

/**
 * 放行的扩展名。
 *
 * 只放行**静态资源**：插件不需要通过这个协议拿到 `.js` / `.cjs` / `.html`。
 * 尤其是别放行 `.html` —— 那等于给插件一个能在渲染层打开任意页面的入口，
 * 与「插件代码不进渲染层」（REQ-11.4）直接冲突。
 */
const ALLOWED_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'avif',
  'bmp',
  'jxl',
  'json',
  'md',
  'txt',
])

/**
 * `lpplugin://<pluginId>/<path>` 的请求处理体。
 *
 * 抽成具名导出是为了让局域网 Web 访问复用**同一个**函数（Web 侧把
 * `/__lp/lpplugin/...` 还原成 `lpplugin://...` 再调它）：
 * pluginId 形态、`..` 穿越、扩展名白名单都只在这一处判定。
 */
export async function handlePluginRequest(request: Request, pluginsRoot: string): Promise<Response> {
  try {
    const url = new URL(request.url)
    // hostname = pluginId。空 hostname 的 `lpplugin:///x` 是无主请求，直接拒
    if (url.hostname.length === 0) return new Response('Bad Request', { status: 400 })

    const resolved = resolvePluginAsset(pluginsRoot, url.hostname, url.pathname)
    // null 同时覆盖：pluginId 非法、编码畸形、`..` 穿越、NUL 字节
    if (resolved === null) return new Response('Bad Request', { status: 400 })

    const extension = path.extname(resolved).slice(1).toLowerCase()
    if (!ALLOWED_EXTENSIONS.has(extension)) return new Response('Forbidden', { status: 403 })

    // 先 stat 再 fetch：目录用 file:// 取会抛，交给 try/catch 兜也能兜住，
    // 但这里显式判 isFile 能少一次异常路径（异常里有堆栈，噪音大）
    const stats = await fsp.stat(resolved).catch(() => null)
    if (stats === null || !stats.isFile()) return new Response('Not Found', { status: 404 })

    return await net.fetch(pathToFileURL(resolved).toString())
  } catch (error) {
    console.warn('[plugin] 读取插件资源失败：', error)
    return new Response('Not Found', { status: 404 })
  }
}

/**
 * 注册插件资源协议。
 *
 * `pluginsRoot` 是插件根目录（`<数据目录>/plugins`）。所有路径都必须解析到某个插件目录之内，
 * 由 `resolvePluginAsset` 统一判定（它同时校验 pluginId 形态与 `..` 穿越）。
 */
export function registerPluginProtocol(pluginsRoot: string): void {
  protocol.handle(PLUGIN_SCHEME, (request) => handlePluginRequest(request, pluginsRoot))
}
