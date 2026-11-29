/**
 * 远程挂载表单的纯逻辑（可在 node 里直接断言）。
 *
 * 为什么单独抽出来：这里出过一次很隐蔽的坑 ——
 * 端口被直接粘在地址里（`192.168.1.10:4445/share`，粘贴习惯），
 * 而「能不能用 Windows 原生客户端」只看单独的端口输入框。
 * 结果是：勾着「使用当前 Windows 登录身份」、账号密码被禁用，
 * 但 Provider 因为 URI 里带自定义端口实际走了内置 SMB2 ——
 * 用户被迫以**访客**登录一个需要账号的共享，失败信息也说不清原因。
 */

/**
 * 地址字符串里粘着的端口。没有就返回空串。
 *
 * 只认「冒号 + 数字 + 行尾或斜杠」，所以 IPv6 的 `[fe80::1]` 不会被误判；
 * `[::1]:445` 仍然能正确取到 445。
 */
export function portInHost(host: string): string {
  const match = /:(\d{1,5})(?=\/|$)/.exec(host.trim())
  return match?.[1] ?? ''
}

/**
 * 是否允许「使用当前 Windows 登录身份」。
 *
 * Windows 原生 SMB 客户端只连 445；自定义端口（写在端口框或地址里都算）
 * 必须走内置 smb2，必须让用户填账号密码（或明确按访客登录）。
 */
export function canUseWindowsIdentity(
  kind: string,
  isWindows: boolean,
  portField: string,
  host: string
): boolean {
  if (kind !== 'smb' || !isWindows) return false
  const declared = portField.trim().length > 0 ? portField.trim() : portInHost(host)
  if (declared.length === 0) return true
  return Number(declared) === 445
}
