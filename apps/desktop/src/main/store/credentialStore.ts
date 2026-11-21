/**
 * 远程挂载凭据存储（credentials.json）。
 *
 * 凭据**不进 library.json** —— 那个文件是要给用户备份、可能分享出去的，
 * 里面出现明文密码是事故。
 *
 * 加密用 Electron 的 safeStorage：它走操作系统的凭据加密设施
 * （Windows DPAPI / macOS Keychain / Linux libsecret），
 * 密文只有同一台机器上的同一用户能解开。解不开时（换机器、重装系统）
 * 就让用户重新输一次密码，而不是降级成明文存储。
 *
 * 文件本身放在**用户数据目录**（userData），不是数据目录：
 * 凭据跟着「这台机器上的这个用户」走，不跟着书库走。
 * 用户把书库搬到另一台机器时，远程源需要重新连一次 —— 这是对的：
 * 凭据本来就不该跟着数据一起被复制走。
 */

import { safeStorage } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'

const CREDENTIALS_FILE = 'credentials.json'
const CREDENTIALS_VERSION = 1

export interface RemoteCredential {
  username?: string
  password?: string
  domain?: string
  secure?: boolean
  port?: number
}

interface CredentialsFile {
  version: number
  /** sourceId → base64 密文 */
  entries: Record<string, string>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export class CredentialStore {
  private readonly filePath: string
  private readonly tempPath: string
  private entries: Record<string, string> = {}

  constructor(userDataDir: string) {
    this.filePath = path.join(path.resolve(userDataDir), CREDENTIALS_FILE)
    this.tempPath = `${this.filePath}.tmp`
    this.load()
  }

  private load(): void {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as unknown
      if (!isPlainObject(parsed)) return
      const entries = parsed['entries']
      if (!isPlainObject(entries)) return
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value === 'string') this.entries[key] = value
      }
    } catch {
      // 文件不存在是正常情况；坏档也当空表，用户重新输一次密码即可
      this.entries = {}
    }
  }

  /** 取出某个源的凭据；解密失败（换机器）返回 null，让调用方按「需要重新输入」处理。 */
  get(sourceId: string): RemoteCredential | null {
    const cipher = this.entries[sourceId]
    if (cipher === undefined) return null
    try {
      if (!safeStorage.isEncryptionAvailable()) return null
      const plain = safeStorage.decryptString(Buffer.from(cipher, 'base64'))
      const parsed = JSON.parse(plain) as unknown
      if (!isPlainObject(parsed)) return null
      const credential: RemoteCredential = {}
      if (typeof parsed['username'] === 'string') credential.username = parsed['username']
      if (typeof parsed['password'] === 'string') credential.password = parsed['password']
      if (typeof parsed['domain'] === 'string') credential.domain = parsed['domain']
      if (parsed['secure'] === true) credential.secure = true
      if (typeof parsed['port'] === 'number' && Number.isFinite(parsed['port'])) {
        credential.port = Math.trunc(parsed['port'])
      }
      return credential
    } catch {
      // 密文解不开（换了机器 / 系统重装）：当没有凭据，用户重新输一次
      return null
    }
  }

  set(sourceId: string, credential: RemoteCredential): void {
    try {
      if (!safeStorage.isEncryptionAvailable()) {
        // 系统没有可用的加密设施：宁可不存，也不落明文
        console.warn('[credential] 系统不支持加密，未保存远程凭据')
        return
      }
      const plain = JSON.stringify(credential)
      const cipher = safeStorage.encryptString(plain).toString('base64')
      this.entries[sourceId] = cipher
      this.save()
    } catch (error) {
      console.warn('[credential] 保存远程凭据失败：', error)
    }
  }

  remove(sourceId: string): void {
    if (!(sourceId in this.entries)) return
    delete this.entries[sourceId]
    this.save()
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const payload: CredentialsFile = { version: CREDENTIALS_VERSION, entries: this.entries }
      fs.writeFileSync(this.tempPath, JSON.stringify(payload), 'utf8')
      fs.renameSync(this.tempPath, this.filePath)
    } catch (error) {
      console.warn('[credential] 写入凭据文件失败：', error)
    }
  }
}
