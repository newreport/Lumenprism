/**
 * SMB 的 NTLMv2 认证补丁。
 *
 * 为什么不直接用依赖链里的 ntlm：
 *  - @marsaud/smb2 0.18 依赖的 ntlm@0.1.3 只会算 NTLMv1，且实现里用了
 *    DES-ECB / MD4 这两个 OpenSSL 3 已经移到 legacy provider 的算法。
 *    Electron 39 用的是 BoringSSL，`crypto.createCipheriv('DES-ECB')` 与
 *    `crypto.createHash('md4')` 都直接抛 ERR_OSSL_EVP_UNSUPPORTED。
 *  - 现代 SMB 服务器（含本项目实测的 LumaShare / Samba）返回的是 SPNEGO
 *    包裹的 NTLMSSP challenge，ntlm@0.1.3 也不认，会报 “magic was not NTLMSSP”。
 *
 * 这里做两件事，不改 @marsaud/smb2 本身：
 *  1. 在 decodeType2 里剥掉 SPNEGO 外壳，并记住 target info（NTLMv2 的 blob 需要）；
 *  2. 用纯 JS 的 MD4（js-md4）+ Node 自带的 HMAC-MD5 自己构造 NTLMv2 Type3。
 *
 * 补丁是进程级、幂等的；只在第一次创建 SMB provider 时安装。
 */

import { createHmac, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { hostname } from 'node:os'

interface NtlmModule {
  encodeType1(hostname: string, domain: string): Buffer
  decodeType2(buffer: Buffer): Buffer
  encodeType3(
    username: string,
    hostname: string,
    domain: string,
    nonce: Buffer,
    password: string,
  ): Buffer
}

interface Md4Module {
  arrayBuffer(message: Buffer): ArrayBuffer
}

/*
 * 用 createRequire 而不是 ESM import：
 *  - js-md4 的 .d.ts 只导出命名 `md4`，运行时 CJS 导出的是函数本身，
 *    `import md4 from` 的类型会对不上；
 *  - ntlm 的命名空间在类型上是只读的，而这里必须原地替换三个函数。
 * createRequire 拿到的是和 @marsaud/smb2 内部完全相同的那个模块实例。
 */
const requireFromHere =
  typeof __filename === 'string' ? createRequire(__filename) : createRequire(import.meta.url)
const ntlm = requireFromHere('ntlm') as NtlmModule
const md4 = requireFromHere('js-md4') as Md4Module

/** Type1 里补上 NEGOTIATE_EXTENDED_SESSIONSECURITY（NTLMv2 必须）。 */
const ESS_FLAG = 0x0008_0000

/** Type3 的 flags：UNICODE | NTLM | ALWAYS_SIGN | EXTENDED_SESSIONSECURITY。 */
const TYPE3_FLAGS = 0x0008_8201

/** 一个 SMB 会话的 challenge 只对应一个 target info；限个上限防止异常增长。 */
const TARGET_INFO_LIMIT = 32
const targetInfoByChallenge = new Map<string, Buffer>()

let installed = false

function hmacMd5(key: Buffer, data: Buffer): Buffer {
  return createHmac('md5', key).update(data).digest()
}

/**
 * 剥掉 GSS-API / SPNEGO 外壳，返回从 NTLMSSP 开始的缓冲区。
 *
 * Samba 的 SessionSetup 响应常见结构：
 *   30 81 d3 a0 03 0a 01 01 a1 0c 06 0a 2b06010401823702020a
 *   a2 81 bd 04 81 ba 4e 54 4c 4d 53 53 50 ...
 * 最后一个 OCTET STRING 里才是 NTLMSSP。直接搜 magic 比手写 ASN.1 稳，
 * 因为外层长度字段的写法在不同实现之间并不统一。
 */
export function unwrapSpnego(buffer: Buffer): Buffer {
  if (buffer.length >= 8 && buffer.subarray(0, 8).toString('latin1') === 'NTLMSSP\0') {
    return buffer
  }
  const magic = buffer.indexOf('NTLMSSP', 0, 'latin1')
  return magic >= 0 ? buffer.subarray(magic) : buffer
}

/** 从 Type2 里取 target info（AV_PAIR 列表），失败时退化为一个 EOL。 */
function readTargetInfo(type2: Buffer): Buffer {
  if (type2.length < 48) return Buffer.from([0, 0, 0, 0])
  const length = type2.readUInt16LE(40)
  const offset = type2.readUInt32LE(44)
  if (length < 4 || offset + length > type2.length) return Buffer.from([0, 0, 0, 0])
  return Buffer.from(type2.subarray(offset, offset + length))
}

/**
 * 构造 NTLMv2 Type3。
 *
 * 关键点：NTLMv2 不需要 DES；NT hash 用 MD4，响应用 HMAC-MD5，
 * 这两个在 BoringSSL 里都可用（MD4 由 js-md4 提供）。
 */
export function buildNtlmV2Type3(
  username: string,
  hostnameOrIp: string,
  domain: string,
  serverChallenge: Buffer,
  password: string,
  targetInfo: Buffer,
): Buffer {
  const ntHash = Buffer.from(md4.arrayBuffer(Buffer.from(password, 'utf16le')))
  const v2Hash = hmacMd5(ntHash, Buffer.from(username.toUpperCase() + domain, 'utf16le'))

  const clientChallenge = randomBytes(8)
  const timestamp = Buffer.alloc(8)
  // Windows FILETIME：100ns 为单位，起点 1601-01-01。
  timestamp.writeBigUInt64LE((BigInt(Date.now()) + 11_644_473_600_000n) * 10_000n)

  const blob = Buffer.concat([
    Buffer.from([1, 1, 0, 0]),
    Buffer.alloc(4),
    timestamp,
    clientChallenge,
    Buffer.alloc(4),
    targetInfo,
  ])
  const ntResponse = Buffer.concat([hmacMd5(v2Hash, Buffer.concat([serverChallenge, blob])), blob])
  const lmResponse = Buffer.concat([
    hmacMd5(v2Hash, Buffer.concat([serverChallenge, clientChallenge])),
    clientChallenge,
  ])

  const domainBytes = Buffer.from(domain, 'utf16le')
  const userBytes = Buffer.from(username, 'utf16le')
  // workstation 只是给服务器看的主机名，IP 也能用；用本机名更像真实客户端。
  const workstation = Buffer.from((hostname() || hostnameOrIp).toUpperCase(), 'utf16le')

  let offset = 64
  const lmOffset = offset
  offset += lmResponse.length
  const ntOffset = offset
  offset += ntResponse.length
  const domainOffset = offset
  offset += domainBytes.length
  const userOffset = offset
  offset += userBytes.length
  const workstationOffset = offset
  offset += workstation.length

  const out = Buffer.alloc(offset)
  out.write('NTLMSSP\0', 0, 'latin1')
  out.writeUInt8(3, 8)
  writeSecurityBuffer(out, 12, lmResponse.length, lmOffset)
  writeSecurityBuffer(out, 20, ntResponse.length, ntOffset)
  writeSecurityBuffer(out, 28, domainBytes.length, domainOffset)
  writeSecurityBuffer(out, 36, userBytes.length, userOffset)
  writeSecurityBuffer(out, 44, workstation.length, workstationOffset)
  writeSecurityBuffer(out, 52, 0, 0)
  out.writeUInt32LE(TYPE3_FLAGS, 60)

  lmResponse.copy(out, lmOffset)
  ntResponse.copy(out, ntOffset)
  domainBytes.copy(out, domainOffset)
  userBytes.copy(out, userOffset)
  workstation.copy(out, workstationOffset)
  return out
}

function writeSecurityBuffer(buf: Buffer, offset: number, length: number, dataOffset: number): void {
  buf.writeUInt16LE(length, offset)
  buf.writeUInt16LE(length, offset + 2)
  buf.writeUInt32LE(dataOffset, offset + 4)
}

/**
 * 安装补丁。可重复调用；只有第一次真正替换 ntlm 的三个函数。
 *
 * 选择原地替换而不是 fork @marsaud/smb2，是因为后者会复制一整套
 * SMB2 报文实现；而 ntlm 在运行时只有一个模块实例，smb2 内部
 * `require('ntlm')` 拿到的就是同一个对象。
 */
export function installNtlmV2(): void {
  if (installed) return
  installed = true

  const originalType1 = ntlm.encodeType1
  ntlm.encodeType1 = (host: string, domain: string): Buffer => {
    const buf = Buffer.from(originalType1(host, domain))
    buf.writeUInt32LE((buf.readUInt32LE(12) | ESS_FLAG) >>> 0, 12)
    return buf
  }

  ntlm.decodeType2 = (raw: Buffer): Buffer => {
    const type2 = unwrapSpnego(Buffer.from(raw))
    if (type2.length < 32) throw new Error('NTLM Type2 响应过短')
    const challenge = Buffer.from(type2.subarray(24, 32))
    const key = challenge.toString('hex')
    targetInfoByChallenge.set(key, readTargetInfo(type2))
    if (targetInfoByChallenge.size > TARGET_INFO_LIMIT) {
      const oldest = targetInfoByChallenge.keys().next().value
      if (oldest !== undefined) targetInfoByChallenge.delete(oldest)
    }
    return challenge
  }

  ntlm.encodeType3 = (
    username: string,
    hostnameOrIp: string,
    domain: string,
    serverChallenge: Buffer,
    password: string,
  ): Buffer => {
    const challenge = Buffer.from(serverChallenge)
    const targetInfo = targetInfoByChallenge.get(challenge.toString('hex')) ?? Buffer.from([0, 0, 0, 0])
    return buildNtlmV2Type3(username, hostnameOrIp, domain, challenge, password, targetInfo)
  }
}
