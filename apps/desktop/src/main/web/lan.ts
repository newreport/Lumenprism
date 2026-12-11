/**
 * 局域网访问地址（纯 node，无 Electron）。
 *
 * `0.0.0.0` 时把本机所有**非内部 IPv4** 列出来；只给 URL，不给网卡名。
 * 真实内网 IP 绝不写进源码 / 文档 / 测试（AGENTS.md 硬约束），验收里统一用 192.168.1.x。
 */

import { networkInterfaces } from 'node:os'

export function lanIpv4List(): string[] {
  const addresses = new Set<string>()
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry === undefined) continue
      const family = String(entry.family)
      if (family !== 'IPv4' && family !== '4') continue
      if (entry.internal) continue
      if (entry.address.length === 0) continue
      addresses.add(entry.address)
    }
  }
  return [...addresses].sort()
}

/**
 * 状态里展示的访问地址。
 *
 * `127.0.0.1` 只给回环；`0.0.0.0` 给全部局域网 IPv4（一个都没有时回落到回环，
 * 免得设置页出现空列表，用户以为服务没起来）。
 */
export function webUrlsOf(bind: '127.0.0.1' | '0.0.0.0', port: number): string[] {
  if (bind === '127.0.0.1') return [`http://127.0.0.1:${port}/`]
  const list = lanIpv4List()
  if (list.length === 0) return [`http://127.0.0.1:${port}/`]
  return list.map((address) => `http://${address}:${port}/`)
}
