/**
 * IPC 域：挂载源（sources）。
 *
 * ⚠️ **远程挂载当前冻结**（AGENTS.md §2）。本文件是从原 `ipc.ts` 的 sources 段**逐字节搬来**的，
 * 行为零改动；唯一差异是封面预热改为注入的 `RemoteCoverWarmup`（逻辑在 covers/remoteWarmup.ts）。
 * 要改这里的行为，先拿到明确授权。
 */

import { dialog } from 'electron'
import * as path from 'node:path'
import type { RemoteMountConfig, RemoteProbeResult, SourceRecord } from '@reader/core'
import { buildRemoteUri, normalizeRemoteAddress, parseRemoteAddress } from '@reader/core'
import { IPC } from '../../shared/ipc'
import { sourceIdFor } from '../store/libraryStore'
import { detachMount, registerMount } from '../library/sourceRegistry'
import type { RemoteCoverWarmup } from '../covers/remoteWarmup'
import { messageOf, requireString, type IpcContext, type IpcHandle } from './shared'

/**
 * 远程挂载配置校验。
 *
 * 新版表单传 host / share / path；旧版只传 uri。两种都要接受，
 * 并统一用 core 的 `normalizeRemoteAddress` / `buildRemoteUri` 格式化，
 * 不能相信渲染层手拼的斜杠、协议名与端口。
 */
function requireRemoteConfig(value: unknown): RemoteMountConfig {
  if (typeof value !== 'object' || value === null) throw new Error('参数 config 无效')
  const raw = value as Record<string, unknown>

  const kindRaw = typeof raw['kind'] === 'string' ? raw['kind'] : ''
  const uriRaw = typeof raw['uri'] === 'string' ? raw['uri'].trim() : ''
  const scheme = /^([a-z0-9+.-]+):\/\//i.exec(uriRaw)?.[1]?.toLowerCase() ?? ''
  const kindCandidate =
    kindRaw.length > 0
      ? kindRaw
      : scheme === 'http' || scheme === 'https'
        ? 'webdav'
        : scheme === 'ftps'
          ? 'ftp'
          : scheme
  if (kindCandidate !== 'smb' && kindCandidate !== 'ftp' && kindCandidate !== 'webdav') {
    throw new Error('暂只支持 SMB、FTP、WebDAV 三种远程协议')
  }
  const kind = kindCandidate

  const hostField = typeof raw['host'] === 'string' ? raw['host'].trim() : ''
  if (hostField.length === 0 && uriRaw.length === 0) throw new Error('请填写服务器地址')

  const portRaw = raw['port']
  const port =
    typeof portRaw === 'number' && Number.isFinite(portRaw)
      ? Math.trunc(portRaw)
      : typeof portRaw === 'string' && /^\d+$/.test(portRaw.trim())
        ? Number(portRaw.trim())
        : null
  const share = typeof raw['share'] === 'string' ? raw['share'] : null
  const pathField = typeof raw['path'] === 'string' ? raw['path'] : null
  const secureFlag = raw['secure'] === true

  const address =
    hostField.length > 0
      ? normalizeRemoteAddress(kind, { host: hostField, port, share, path: pathField })
      : parseRemoteAddress(kind, uriRaw)
  const secure = secureFlag || address.inferredSecure === true

  const config: RemoteMountConfig = {
    kind,
    uri: buildRemoteUri(kind, address, secure),
    host: address.host,
    share: address.share ?? undefined,
    path: address.path,
    port: address.port ?? undefined,
    secure
  }
  if (typeof raw['username'] === 'string' && raw['username'].length > 0) {
    config.username = raw['username']
  }
  if (typeof raw['password'] === 'string' && raw['password'].length > 0) {
    config.password = raw['password']
  }
  if (typeof raw['domain'] === 'string' && raw['domain'].length > 0) {
    config.domain = raw['domain']
  }
  if (typeof raw['label'] === 'string' && raw['label'].trim().length > 0) {
    config.label = raw['label'].trim().slice(0, 60)
  }
  return config
}

export function registerSourceHandlers(context: IpcContext, ipc: IpcHandle, warmup: RemoteCoverWarmup): void {
  const {
    store,
    scanner,
    reader,
    novel,
    covers,
    forgetProvider,
    dropCredential,
    mountRemote,
    editRemoteMount,
    probeRemote,
    probeSource,
    emitProgress,
  } = context
  const { handle } = ipc
  // 与原实现同名同义：sources 段内部调用点保持原样
  const startRemoteCoverWarmup = (sourceId: string): void => warmup.start(sourceId)

  handle(IPC.sourcesList, () => store.listSources())

  handle(IPC.sourcesMountLocal, async () => {
    const result = await dialog.showOpenDialog({
      title: '选择要挂载的文件夹',
      buttonLabel: '挂载',
      properties: ['openDirectory'],
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    if (picked === undefined || picked.length === 0) return null

    const absolute = path.resolve(picked)
    const duplicated = store
      .listSources()
      .find(
        (source) =>
          source.kind === 'local' && path.resolve(source.uri).toLowerCase() === absolute.toLowerCase(),
      )
    if (duplicated !== undefined) return duplicated

    const source: SourceRecord = {
      id: sourceIdFor('local', absolute),
      kind: 'local',
      label: path.basename(absolute) || absolute,
      uri: absolute,
      createdAt: Date.now(),
    }
    store.addSource(source)

    // 先返回 source 让书架先渲染，扫描通过进度事件推进
    void scanner.scan(source.id).catch((error: unknown) => {
      console.error('[scan] 首次扫描失败：', error)
      emitProgress({
        sourceId: source.id,
        phase: 'failed',
        scanned: 0,
        total: 0,
        currentPath: '',
        counts: { comic: 0, novel: 0, unsupported: 0, pending: 0 },
      })
    })

    return source
  })

  handle(IPC.sourcesTestRemote, async (configArg) => {
    const config = requireRemoteConfig(configArg)
    return probeRemote(config)
  })

  handle(IPC.sourcesTestSource, async (sourceIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    if (store.getSource(sourceId) === null) throw new Error('这个挂载源已经不存在了')
    return probeSource(sourceId)
  })

  handle(IPC.sourcesRemove, async (sourceIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')

    // ★ 正在扫的源被移除：先放弃这一轮，别让暂停中的扫描永远卡在闸门上
    scanner.abandon(sourceId)

    await reader.closeSource(sourceId)
    await novel.closeSource(sourceId)

    // ★ 移除必须幂等：旧版本挂载远程源时没落库，留下过「渲染层有、主进程没有」
    //   的幻影源 —— 那种源永远删不掉（每次都报「这个挂载源已经不存在了」）。
    //   现在即使 store 里没有，也照样把 Provider 缓存与凭据清干净，不抛错。
    const detached = detachMount({ store, forgetProvider, dropCredential }, sourceId)
    if (!detached.existed) {
      console.info(`[sources] 移除不存在的源 ${sourceId}（幻影源），已清理 Provider 与凭据`)
      return
    }

    // 顺手清掉这批书的封面缓存，避免 covers 目录无限增长
    await Promise.all(detached.removed.map((book) => covers.remove(book.id)))
    // 源没了，它名下的远程首页缓存（图片 + 身份 sidecar）一并清掉
    await context.remotePages.invalidateSource(sourceId)
  })

  handle(IPC.sourcesUpdateRemote, async (sourceIdArg, configArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    const existing = store.getSource(sourceId)
    if (existing === null) throw new Error('这个挂载源已经不存在了')
    if (existing.kind === 'local') throw new Error('本地目录不能当远程源修改')

    const config = requireRemoteConfig(configArg)
    if (config.kind !== existing.kind) throw new Error('协议不能原地修改，请移除后重新挂载')

    // ★ 先放弃正在跑的扫描并断开旧连接：改地址的同时还在用旧路径读数据，
    //   会把「新源不存在」和「旧文件读到一半」两种状态混在一起。
    scanner.abandon(sourceId)
    await reader.closeSource(sourceId)
    await novel.closeSource(sourceId)

    // 探测成功才落库：地址错 / 密码错 / 目录不存在时，旧源保持原样，不让用户丢掉已有索引。
    const updated = await editRemoteMount(existing, config)
    const removed = store.updateSource(sourceId, { uri: updated.uri, label: updated.label })
    forgetProvider(sourceId)
    await Promise.all(removed.map((book) => covers.remove(book.id)))
    // 换地址重挂后同名书可能指向另一份文件，整源首页缓存作废
    await context.remotePages.invalidateSource(sourceId)

    // 旧索引已清空，接着自动重扫；远程目录可能很大，不能阻塞 IPC 返回
    startRemoteCoverWarmup(updated.id)
    void scanner.scan(updated.id).catch((error: unknown) => {
      console.error('[scan] 修改挂载源后重扫失败：', error)
      emitProgress({
        sourceId: updated.id,
        phase: 'failed',
        scanned: 0,
        total: 0,
        currentPath: '',
        counts: { comic: 0, novel: 0, unsupported: 0, pending: 0 },
      })
    })
    return updated
  })

  handle(IPC.sourcesMountRemote, async (configArg) => {
    const config = requireRemoteConfig(configArg)
    const source = await mountRemote(config)
    // ★ 挂载成功的判据是「store 里有这条记录」，不是「能 list 根目录」。
    //   漏了这一步：侧栏有源、主进程没有 → 扫描 / 重扫 / 移除全部报
    //   「这个挂载源已经不存在了」，而且重启后源凭空消失。
    const registered = registerMount({ store, forgetProvider, dropCredential }, source)
    // 封面缓存跟着扫描一起跑（扫描器内部是单飞的，重复调用不会开第二轮）
    startRemoteCoverWarmup(registered.id)
    // 扫描通过进度事件推进：远程源可能很慢，不能让 IPC 调用一直挂着
    void scanner.scan(registered.id).catch((error: unknown) => {
      console.error('[scan] 远程源首次扫描失败：', error)
      emitProgress({
        sourceId: registered.id,
        phase: 'failed',
        scanned: 0,
        total: 0,
        currentPath: '',
        counts: { comic: 0, novel: 0, unsupported: 0, pending: 0 },
      })
    })
    return registered
  })
}
