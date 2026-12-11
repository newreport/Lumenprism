/**
 * 主机路径擦除（纯函数）。
 *
 * Web 模式下，任何回给浏览器的文字都不该带主机绝对路径 —— 局域网设备看到
 * `D:\library\books\…` 既是信息泄漏，也是「下一步该去猜什么」的提示。
 * handler 的业务报错（书不存在、目录无效…）照常回，只把路径形状的片段换成 `<路径>`。
 *
 * 只匹配 Windows 盘符路径与 UNC（本项目只做 Windows 桌面端），不动 URL 里的
 * `http://host/path` —— 那是用户自己填的远程地址，不算主机路径泄漏。
 */

const DRIVE_PATH = /\b[A-Za-z]:[\\/][^\s"'<>|]*/g
const UNC_PATH = /\\\\[^\s"'<>|]*/g

export function scrubHostPaths(message: string): string {
  return message.replace(UNC_PATH, '<路径>').replace(DRIVE_PATH, '<路径>')
}
