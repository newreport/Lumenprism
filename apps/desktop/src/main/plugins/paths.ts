/**
 * 插件目录相关的路径计算与**目录包含校验**。
 *
 * 为什么全项目的插件文件访问都要过 `resolveInside` / `resolvePluginAsset`：
 * 插件 id 与相对路径都来自**外部输入**（manifest、插件自己的代码、`lpplugin://` URL）。
 * 只要有一处直接 `path.join(pluginDir, rel)`，一个 `../../` 就能读写整块磁盘 ——
 * 而 D1 插件与用户数据同信任域（REQ-11.19），把住这一层是唯一成本最低的防线。
 *
 * 本文件零 electron：路径规则要能在纯 Node 断言里跑。
 */

import * as path from 'node:path'

/** 插件 id 的合法形态。与 manifest.ts 的规则一致（这里再写一次是刻意的：路径层不信任上游）。 */
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9.-]{1,63}$/

/** 插件私有设置文件：`<插件目录>/config.json`（REQ-11.14，不污染宿主 settings.json）。 */
export function pluginConfigPath(dir: string): string {
  return path.join(dir, 'config.json')
}

/** 插件私有缓存目录：`<插件目录>/cache/`（REQ-12.17，处理结果落这里，绝不改用户原图）。 */
export function pluginCacheDir(dir: string): string {
  return path.join(dir, 'cache')
}

/**
 * 宿主侧的插件状态文件：`<plugins 根>/plugin-state.json`。
 *
 * 放在插件根下而不是宿主 settings.json 里：插件状态（启用/授权/信任确认）是**插件子系统**
 * 的数据，放进 settings.json 会让「设置项白名单漏一个就静默丢失」的老问题又多几处。
 */
export function pluginStatePath(pluginsRoot: string): string {
  return path.join(pluginsRoot, 'plugin-state.json')
}

/**
 * 把相对路径解析到 `root` 之内；越界返回 `null`（不抛异常 —— 越界是预期内的输入，不是 bug）。
 *
 * 判定用 `path.resolve` 之后的前缀比较而不是「查 `..` 字符串」：后者能挡住 `../x`，
 * 挡不住 `cache/../../x`（`resolve` 折叠之后才见真章），也挡不住 Windows 的 `\\`。
 */
export function resolveInside(root: string, relative: string): string | null {
  if (typeof relative !== 'string' || relative.length === 0) return null
  // NUL 字节会在底层系统调用处截断路径（Path Truncation），必须显式拒绝
  if (relative.includes('\0')) return null

  const rootResolved = path.resolve(root)
  const target = path.resolve(rootResolved, relative)
  // 与 root 相同不算「内含」：插件不该拿着 `''` 或 `'.'` 去读目录自身
  if (target === rootResolved) return null
  if (!target.startsWith(rootResolved + path.sep)) return null
  return target
}

/**
 * 解析 `lpplugin://<pluginId>/<path>` 的目标文件。
 *
 * 与 `resolveInside` 的区别：多一道 pluginId 白名单与 URL 解码。
 * `pluginId` 有 `/` 或大写就直接 `null` —— 前者是穿越，后者会在大小写不敏感的文件系统上
 * 造成「同一个插件两个身份」。
 */
export function resolvePluginAsset(
  pluginsRoot: string,
  pluginId: string,
  urlPath: string,
): string | null {
  if (typeof pluginId !== 'string' || !PLUGIN_ID_PATTERN.test(pluginId)) return null
  if (typeof urlPath !== 'string') return null

  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    // 非法的百分号编码：宁可 404，也不要让一个畸形 URL 打到文件系统上
    return null
  }
  // 解码之后再查一次 NUL 与 `..`：`%2e%2e%2f` 这类编码攻击在解码后才现形
  if (decoded.includes('\0')) return null
  const relative = decoded.replace(/^\/+/, '')
  if (relative.split(/[\\/]/).includes('..')) return null

  const pluginDir = path.join(path.resolve(pluginsRoot), pluginId)
  return resolveInside(pluginDir, relative)
}
