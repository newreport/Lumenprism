/**
 * ntlm@0.1.3 没有自带类型声明；这里只声明本仓库用到的三个函数。
 * 运行时的行为由 remote/smbNtlm.ts 接管（NTLMv2 + SPNEGO）。
 */
declare module 'ntlm' {
  export function encodeType1(hostname: string, domain: string): Buffer
  export function decodeType2(buffer: Buffer): Buffer
  export function encodeType3(
    username: string,
    hostname: string,
    domain: string,
    nonce: Buffer,
    password: string,
  ): Buffer
}
