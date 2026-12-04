/**
 * 把 Electron IPC reject 的包装文本还原成用户能读的错误。
 *
 * Electron 39 的 `ipcRenderer.invoke` 会把主进程错误包成：
 *   Error invoking remote method 'app-lock:unlock': Error: PIN 错误，还可尝试 4 次
 * 直接丢给 UI 会把通道名和两层 Error 前缀一起显示出来。
 */
export function ipcErrorMessage(reason: unknown): string {
  const raw = reason instanceof Error ? reason.message : String(reason)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
    .trim()
}
