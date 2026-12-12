import { useCallback, useEffect, useState } from 'react'
import type { BackupListItem, WebdavSnapshotItem } from '../../../shared/ipc'
import { formatBytes } from '@/lib/format'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { useWhenVisible } from '@/lib/useWhenVisible'
import { readableError } from '../reader/shared/hooks'
import { t } from '@/lib/i18n'
import { InfoIcon, RefreshIcon, TrashIcon } from './icons'

const KEEP_OPTIONS = [3, 5, 10] as const

function formatWhen(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—'
  return new Date(timestamp).toLocaleString()
}

function shortDevice(deviceId: string): string {
  if (deviceId.length === 0) return '—'
  return deviceId.replace(/^dev-/, '').slice(0, 8)
}

/**
 * 备份与恢复。
 *
 * 本地列表回答“我有什么可以回滚”；WebDAV 列表回答“别的设备/以前传到云上的还能不能拿回来”。
 * 恢复不是按钮点完就结束：主进程先校验并暂存，再重启替换，所以这里只负责把“会重启”说清楚。
 */
export function BackupSection(): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)
  const [items, setItems] = useState<BackupListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [remote, setRemote] = useState<WebdavSnapshotItem[]>([])
  const [remoteError, setRemoteError] = useState<string | null>(null)
  const [keep, setKeep] = useState<number>(5)
  // 本地备份列表延迟到叶子首次可见；创建 / 恢复 / 删除后的 refresh 不受影响。
  const { ref: sectionRef, visible } = useWhenVisible<HTMLDivElement>()

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setItems(await window.reader.data.backupList())
    } catch (error) {
      pushToast(readableError(error, t('backup.error.list')), 'error')
    } finally {
      setLoading(false)
    }
  }, [pushToast])

  useEffect(() => {
    if (!visible) return
    void refresh()
  }, [visible, refresh])

  const create = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('create')
    try {
      const result = await window.reader.data.backupCreate()
      pushToast(t('backup.toast.created', { size: formatBytes(result.item.bytes) }), 'success')
      await refresh()
    } catch (error) {
      pushToast(readableError(error, t('backup.error.create')), 'error')
    } finally {
      setBusy(null)
    }
  }

  const restore = async (item: BackupListItem): Promise<void> => {
    if (busy !== null) return
    setBusy(item.fileName)
    try {
      await window.reader.data.backupRestore(item.path)
      pushToast(t('backup.toast.restoring'), 'success')
    } catch (error) {
      pushToast(readableError(error, t('backup.error.restore')), 'error')
      setBusy(null)
      setConfirmRestore(null)
    }
  }

  const remove = async (item: BackupListItem): Promise<void> => {
    if (busy !== null) return
    setBusy(item.fileName)
    try {
      await window.reader.data.backupDelete(item.path)
      setItems((current) => current.filter((entry) => entry.path !== item.path))
      setConfirmDelete(null)
    } catch (error) {
      pushToast(readableError(error, t('backup.error.delete')), 'error')
    } finally {
      setBusy(null)
    }
  }

  const loadRemote = async (): Promise<void> => {
    setBusy('remote-list')
    setRemoteError(null)
    try {
      setRemote(await window.reader.data.snapshotRemoteList())
    } catch (error) {
      setRemoteError(readableError(error, t('backup.error.remote-list')))
    } finally {
      setBusy(null)
    }
  }

  const upload = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('upload')
    try {
      const result = await window.reader.data.snapshotUpload(keep)
      setRemote(result.items)
      pushToast(t('backup.toast.uploaded', { pruned: result.pruned }), 'success')
    } catch (error) {
      pushToast(readableError(error, t('backup.error.upload')), 'error')
    } finally {
      setBusy(null)
    }
  }

  const download = async (item: WebdavSnapshotItem): Promise<void> => {
    if (busy !== null) return
    setBusy(`download:${item.fileName}`)
    try {
      const result = await window.reader.data.snapshotDownload(item)
      pushToast(t('backup.toast.downloaded', { size: formatBytes(result.bytes) }), 'success')
      await refresh()
    } catch (error) {
      pushToast(readableError(error, t('backup.error.download')), 'error')
    } finally {
      setBusy(null)
    }
  }

  const prune = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('prune')
    try {
      const result = await window.reader.data.snapshotPrune(keep)
      setRemote(result.items)
      pushToast(t('backup.toast.pruned', { count: result.pruned }), 'success')
    } catch (error) {
      pushToast(readableError(error, t('backup.error.prune')), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div ref={sectionRef} data-testid="backup-section">
      <p className="px-1 text-footnote text-ink-500">{t('backup.subtitle')}</p>

      <div className="mt-2 rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard ">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void create()}
            disabled={busy !== null}
            data-testid="backup-create"
            className="rounded-control bg-accent px-3 py-1.5 text-footnote font-medium text-accent-contrast transition-opacity disabled:opacity-50"
          >
            {busy === 'create' ? t('backup.creating') : t('backup.create')}
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading || busy !== null}
            className="flex items-center gap-1 rounded-control px-2 py-1.5 text-caption text-ink-500 hover:bg-ink-900/[0.05] disabled:opacity-50"
          >
            <RefreshIcon size={12} /> {t('common.refresh')}
          </button>
          <span className="ml-auto text-footnote text-ink-500">{t('backup.local-hint')}</span>
        </div>

        <div className="mt-3 divide-y-2 divide-dashed divide-dash">
          {loading ? (
            <p className="py-4 text-center text-footnote text-ink-500">{t('common.loading')}</p>
          ) : items.length === 0 ? (
            <p className="py-4 text-center text-footnote text-ink-500">{t('backup.empty')}</p>
          ) : (
            items.map((item) => (
              <div key={item.path} className="flex flex-wrap items-center gap-2 py-2.5" data-testid="backup-item">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-footnote text-ink-700">{formatWhen(item.createdAt)}</p>
                  <p className="mt-0.5 text-footnote text-ink-500">
                    {t('backup.meta', {
                      size: formatBytes(item.bytes),
                      books: item.books,
                      schema: item.schemaVersion
                    })}
                    {' · '}
                    {shortDevice(item.deviceId)}
                  </p>
                </div>
                {confirmRestore === item.path ? (
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void restore(item)}
                      data-testid="backup-restore-confirm"
                      className="rounded-control bg-rose-500 px-2 py-1 text-caption text-accent-contrast"
                    >
                      {t('backup.confirm-restore')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRestore(null)}
                      data-testid="backup-restore-cancel"
                      className="rounded-control px-2 py-1 text-footnote text-ink-500"
                    >
                      {t('common.cancel')}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmRestore(item.path)
                      setConfirmDelete(null)
                    }}
                    disabled={busy !== null}
                    data-testid="backup-restore"
                    className="rounded-control px-2 py-1 text-caption text-accent hover:bg-accent-soft disabled:opacity-50"
                  >
                    {t('backup.restore')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void window.reader.data.backupReveal(item.path).catch(() => undefined)}
                  className="rounded-control px-2 py-1 text-footnote text-ink-500 hover:bg-ink-900/[0.05]"
                >
                  {t('common.open')}
                </button>
                {confirmDelete === item.path ? (
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void remove(item)}
                      data-testid="backup-delete-confirm"
                      className="rounded-control bg-rose-500 px-2 py-1 text-caption text-accent-contrast"
                    >
                      {t('backup.confirm-delete')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(null)}
                      data-testid="backup-delete-cancel"
                      className="rounded-control px-2 py-1 text-footnote text-ink-500"
                    >
                      {t('common.cancel')}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(item.path)
                      setConfirmRestore(null)
                    }}
                    disabled={busy !== null}
                    aria-label={t('common.delete')}
                    data-testid="backup-delete"
                    className="rounded-control p-1 text-ink-500 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                  >
                    <TrashIcon size={12} />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard ">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-footnote font-medium text-ink-700">{t('backup.remote.title')}</p>
            <p className="mt-0.5 text-footnote leading-relaxed text-ink-500">{t('backup.remote.hint')}</p>
          </div>
          <label className="flex items-center gap-1 text-footnote text-ink-500">
            {t('backup.remote.keep')}
            <select
              value={keep}
              onChange={(event) => setKeep(Number(event.target.value))}
              className="rounded-control border-2 border-ink-900 bg-surface px-1.5 py-1 text-caption text-ink-700"
            >
              {KEEP_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void upload()}
            disabled={busy !== null}
            className="rounded-control bg-ink-900 px-2.5 py-1.5 text-caption text-accent-contrast disabled:opacity-50"
          >
            {busy === 'upload' ? t('backup.remote.uploading') : t('backup.remote.upload')}
          </button>
          <button
            type="button"
            onClick={() => void loadRemote()}
            disabled={busy !== null}
            data-testid="snapshot-refresh"
            className="rounded-control px-2 py-1.5 text-caption text-ink-500 hover:bg-ink-900/[0.05] disabled:opacity-50"
          >
            {t('common.refresh')}
          </button>
        </div>

        {remoteError !== null ? (
          <p className="mt-2 flex items-start gap-1 text-caption leading-relaxed text-amber-700">
            <InfoIcon size={12} className="mt-0.5 shrink-0" /> {remoteError}
          </p>
        ) : null}

        {remote.length > 0 ? (
          <>
            <div className="mt-3 divide-y-2 divide-dashed divide-dash">
              {remote.map((item) => (
                <div key={item.fileName} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-caption text-ink-700">{item.fileName}</p>
                    <p className="mt-0.5 text-footnote text-ink-500">
                      {formatWhen(item.modifiedAt ?? 0)} · {formatBytes(item.bytes)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void download(item)}
                    disabled={busy !== null}
                    className="rounded-control px-2 py-1 text-caption text-accent hover:bg-accent-soft disabled:opacity-50"
                  >
                    {busy === `download:${item.fileName}` ? t('backup.remote.downloading') : t('backup.remote.download')}
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void prune()}
              disabled={busy !== null}
              className={cn(
                'mt-2 rounded-control px-2 py-1 text-footnote text-ink-500 hover:bg-ink-900/[0.05] disabled:opacity-50'
              )}
            >
              {t('backup.remote.prune')}
            </button>
          </>
        ) : null}
      </div>
    </div>
  )
}
