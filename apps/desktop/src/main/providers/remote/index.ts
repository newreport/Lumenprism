/**
 * 远程 Provider 统一出口。
 *
 * 协议实现各自独立（smbProvider / ftpProvider / webdavProvider），
 * 但对外只暴露这三个工厂函数。
 */

export {
  createSmbProvider,
  smbDisplayUnc,
  smbPathFor,
  smbShareUnc,
  smbStatusHint,
  smbTransientHint,
  type SmbProviderOptions
} from './smbProvider'
export { createFtpProvider, type FtpProviderOptions } from './ftpProvider'
export { createWebdavProvider, type WebdavProviderOptions } from './webdavProvider'
export {
  normalizeRelPath,
  providerIdFor,
  relPathOfUri,
  sanitizeError,
  uriForRelPath,
  uriPrefixFor
} from './remoteCommon'
