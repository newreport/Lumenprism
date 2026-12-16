import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type {
  DataLocationInfo,
  MigrationProgress,
  MigrationResult
} from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { formatBytes, truncateMiddle } from '@/lib/format'
import { cn } from '@/lib/cn'
import { readableError } from '../reader/shared/hooks'
import { Button } from '@/ui'
import { useTouchLayout } from '@/lib/useLayoutTier'
import { SyncSection } from './SyncSection'
import { BackupSection } from './BackupSection'
import { AppLockSection } from './AppLockSection'
import { CacheSection } from './CacheSection'
import { CheckIcon, FolderIcon, InfoIcon, RefreshIcon } from './icons'
import { t } from '@/lib/i18n'

const EASE = [0.22, 1, 0.36, 1] as const

type DialogStage = 'idle' | 'confirm' | 'migrating' | 'done' | 'failed'

const PHASE_LABEL: Record<MigrationProgress['phase'], string> = {
  get preparing() { return t('data.migration.step-prepare') },
  get copying() { return t('data.migration.step-copy') },
  get verifying() { return t('data.migration.step-verify') },
  get switching() { return t('data.migration.step-switch') },
  get done() { return t('common.done') },
  get failed() { return t('data.migration.step-failed') }
}

/** 数据根来源 → 徽标文案。'自定义' 在下面按实际落点单独判断。 */
const SOURCE_LABEL: Record<DataLocationInfo['source'], string> = {
  get env() { return t('data.origin.env') },
  get ['portable-pointer']() { return t('data.origin.program') },
  get ['portable-default']() { return t('data.origin.program') },
  get ['legacy-pointer']() { return t('data.origin.system') },
  get ['userdata-default']() { return t('data.origin.system') }
}

/** 路径比较：Windows 下大小写与斜杠方向都不敏感。 */
function samePathLike(left: string, right: string): boolean {
  const normalize = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return normalize(left) === normalize(right)
}

/** 取父目录（渲染层没有 node:path，指针文件路径够简单，正则足够）。 */
function parentDirOf(value: string): string | null {
  const match = /^(.*)[\\/][^\\/]+$/.exec(value.replace(/[\\/]+$/, ''))
  const parent = match?.[1]
  return parent !== undefined && parent.length > 0 ? parent : null
}

/**
 * 徽标只回答一个问题：数据现在到底躺在哪。
 *
 * 判定顺序按「来源」走，而不是先看 isCustom：`defaultDir` 现在是 `<程序目录>/data`，
 * 先判 isCustom 会把「数据其实在 %APPDATA%」的存量用户错标成「自定义」。
 *
 * 来源之后再看落点：`portable-pointer` 被用户改到 D 盘、`legacy-pointer` 被改到别的盘时，
 * 徽标必须说「自定义」而不是撒谎说在程序目录 / 系统目录。
 */
function locationBadge(info: DataLocationInfo): string {
  if (info.source === 'env') return SOURCE_LABEL.env
  // 「数据在哪」优先于「为什么在那」：落点就是程序目录时，即便走的是旧指针也要如实说程序目录
  if (info.portableDir !== null && samePathLike(info.dataDir, info.portableDir)) return t('data.origin.program')
  if (info.source === 'portable-pointer' || info.source === 'portable-default') return t('common.custom')
  if (info.source === 'legacy-pointer' || info.source === 'userdata-default') {
    // 旧指针就在 userData 根里，用它反推 userData，不必再加一个字段
    const legacyRoot = parentDirOf(info.configPath)
    if (legacyRoot !== null && samePathLike(info.dataDir, legacyRoot)) return t('data.origin.system')
    return t('common.custom')
  }
  return info.isCustom ? t('common.custom') : t('data.origin.system')
}

function PathRow({
  path,
  onCopy,
  label,
  testId
}: {
  path: string
  onCopy(path: string): void
  /** 手机树「值行」上方的标签行（桌面不渲染这条）。 */
  label?: string
  /** 手机树值行的 data-testid，QA 用它量宽度与是否被截断。 */
  testId?: string
}): JSX.Element {
  const touch = useTouchLayout()
  const openFolder = (): void => {
    void window.reader.system.openFolder(path).catch(() => undefined)
  }
  /*
   * 第十四批：手机按「行」—— 标签一行、**完整路径一行**（不截断，换行看全）、
   * 打开 / 复制各占一整行 44 高按钮。桌面保持原来的一行多操作。
   */
  if (touch) {
    return (
      <div className="lp-m-row" data-lp-path-row>
        {label !== undefined ? <p className="lp-m-row-label">{label}</p> : null}
        <p className="lp-m-row-value" data-testid={testId} data-lp-path-value>
          {path}
        </p>
        <button type="button" onClick={openFolder} className="lp-m-row-button lp-tap" data-testid="path-open">
          <FolderIcon size={14} />
          {t('data.open-folder')}
        </button>
        <button
          type="button"
          onClick={() => onCopy(path)}
          className="lp-m-row-button lp-tap"
          data-testid="path-copy"
        >
          {t('data.copy-path')}
        </button>
      </div>
    )
  }
  return (
    <div className="mt-1 flex items-center gap-2">
      <button
        type="button"
        onClick={openFolder}
        title={t('data.open-in-explorer', { path: path })}
        className="group flex min-w-0 flex-1 items-center gap-2 rounded-control bg-cream px-2.5 py-1.5 text-left transition-colors hover:bg-paper-100"
      >
        <FolderIcon size={13} className="shrink-0 text-ink-400 group-hover:text-accent" />
        <span className="min-w-0 flex-1 break-all font-mono text-caption leading-relaxed text-ink-700">
          {truncateMiddle(path, 72)}
        </span>
        <span className="shrink-0 text-footnote text-ink-500 group-hover:text-ink-500">{t('common.open')}</span>
      </button>
      <button
        type="button"
        onClick={() => onCopy(path)}
        className="h-7 shrink-0 rounded-full px-2.5 text-caption text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
      >
        {t('data.copy-path')}</button>
    </div>
  )
}

function InfoSkeleton(): JSX.Element {
  return (
    <div className="animate-pulse space-y-3">
      <div className="h-3 w-24 rounded-full bg-paper-200" />
      <div className="h-7 w-full rounded-control bg-paper-100" />
      <div className="h-3 w-3/4 rounded-full bg-paper-100" />
      <div className="h-3 w-2/5 rounded-full bg-paper-100" />
    </div>
  )
}

export type DataSectionPart = 'all' | 'location' | 'cache' | 'backup' | 'sync' | 'lock'

export function DataSection({ part = 'all' }: { part?: DataSectionPart } = {}): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)

  const [info, setInfo] = useState<DataLocationInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [loadingInfo, setLoadingInfo] = useState(true)

  const [stage, setStage] = useState<DialogStage>('idle')
  const [target, setTarget] = useState<string | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [progress, setProgress] = useState<MigrationProgress | null>(null)
  const [result, setResult] = useState<MigrationResult | null>(null)
  const [migrationError, setMigrationError] = useState<string | null>(null)
  const [pendingRestart, setPendingRestart] = useState(false)

  const unsubRef = useRef<(() => void) | null>(null)

  const loadInfo = useCallback(async () => {
    setLoadingInfo(true)
    setInfoError(null)
    try {
      const next = await window.reader.data.info()
      setInfo(next)
    } catch (error) {
      setInfoError(readableError(error, t('data.toast.read-failed')))
    } finally {
      setLoadingInfo(false)
    }
  }, [])

  useEffect(() => {
    void loadInfo()
    return () => {
      unsubRef.current?.()
      unsubRef.current = null
    }
  }, [loadInfo])

  const copyPath = useCallback(
    async (path: string) => {
      try {
        await navigator.clipboard.writeText(path)
        pushToast(t('data.toast.path-copied'), 'success')
      } catch {
        pushToast(t('data.toast.copy-failed'), 'error')
      }
    },
    [pushToast]
  )

  const chooseLocation = useCallback(async () => {
    setChoosing(true)
    try {
      const picked = await window.reader.data.chooseLocation()
      if (!picked) return
      setTarget(picked)
      setProgress(null)
      setResult(null)
      setMigrationError(null)
      setStage('confirm')
    } catch (error) {
      pushToast(readableError(error, t('data.toast.choose-failed')), 'error')
    } finally {
      setChoosing(false)
    }
  }, [pushToast])

  /** 一键搬回程序目录：复用同一套迁移四态与进度条，不另写流程。 */
  const moveToPortable = useCallback(() => {
    const portable = info?.portableDir ?? null
    if (portable === null) return
    setTarget(portable)
    setProgress(null)
    setResult(null)
    setMigrationError(null)
    setStage('confirm')
  }, [info])

  const startMigration = useCallback(async () => {
    if (!target) return
    setStage('migrating')
    setProgress(null)
    setMigrationError(null)
    unsubRef.current?.()
    try {
      unsubRef.current = window.reader.data.onMigrationProgress((next) => setProgress(next))
    } catch {
      unsubRef.current = null
    }
    try {
      const migrated = await window.reader.data.migrate(target)
      if (migrated.ok) {
        setResult(migrated)
        setPendingRestart(true)
        setStage('done')
      } else {
        setMigrationError(migrated.warnings[0] ?? t('data.toast.migrate-incomplete'))
        setStage('failed')
      }
    } catch (error) {
      setMigrationError(readableError(error, t('data.toast.migrate-failed')))
      setStage('failed')
    } finally {
      unsubRef.current?.()
      unsubRef.current = null
    }
  }, [target])

  const relaunch = useCallback(async () => {
    try {
      await window.reader.data.relaunch()
    } catch (error) {
      pushToast(readableError(error, t('data.toast.restart-failed')), 'error')
    }
  }, [pushToast])

  const closeDialog = useCallback(() => {
    if (stage === 'migrating') return
    setStage('idle')
    setTarget(null)
  }, [stage])

  const progressPercent = progress
    ? progress.totalFiles > 0
      ? Math.round((progress.copiedFiles / progress.totalFiles) * 100)
      : progress.totalBytes > 0
        ? Math.round((progress.copiedBytes / progress.totalBytes) * 100)
        : 0
    : 0

  const legacyDir = info?.migratedFromExists ? info.migratedFrom : null
  // 环境变量优先级最高，迁移写了指针也压不过它 —— 按钮直接不给，避免用户白点一次
  const envLocked = info?.source === 'env'
  const canMoveToPortable =
    info !== null && !envLocked && info.portableDir !== null && !samePathLike(info.dataDir, info.portableDir)

  if (part === 'cache') {
    return (
      <div className="mt-8">
        <CacheSection />
      </div>
    )
  }
  if (part === 'backup') return <div className="mt-8"><BackupSection /></div>
  if (part === 'sync') return <div className="mt-8"><SyncSection /></div>
  if (part === 'lock') return <div className="mt-8"><AppLockSection /></div>

  return (
    <>
      <div>
      {pendingRestart ? (
        <div className="flex justify-end px-1">
          <span className="rounded-full bg-amber-50 px-2 py-[2px] text-caption text-amber-600">
            {t('data.restart-to-apply')}</span>
        </div>
      ) : null}

      <div className={pendingRestart ? 'mt-2 rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard ' : 'rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard '}>
        {loadingInfo ? (
          <InfoSkeleton />
        ) : infoError ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-footnote leading-relaxed text-ink-500">{infoError}</p>
            <button
              type="button"
              onClick={() => void loadInfo()}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full border-2 border-ink-900 px-3 text-footnote text-ink-500 transition-colors hover:text-ink-900"
            >
              <RefreshIcon size={12} />
              {t('common.retry')}</button>
          </div>
        ) : info ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sub bg-accent-soft text-accent">
                  <FolderIcon size={15} />
                </span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-callout font-medium text-ink-900">
                    {t('data.location.current')}<span className="inline-flex items-center gap-1 rounded-full bg-paper-100 px-1.5 py-[1px] text-caption font-normal text-ink-500">
                      <InfoIcon size={10} />
                      {locationBadge(info)}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {canMoveToPortable ? (
                  <button
                    type="button"
                    onClick={moveToPortable}
                    disabled={choosing}
                    title={info.portableDir ?? undefined}
                    className="h-8 shrink-0 rounded-full border-2 border-ink-900 px-3 text-footnote text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:opacity-50"
                  >
                    {t('data.location.move-to-program')}</button>
                ) : null}
                {envLocked ? null : (
                  <button
                    type="button"
                    onClick={() => void chooseLocation()}
                    disabled={choosing}
                    className="h-8 shrink-0 rounded-full border-2 border-ink-900 px-3 text-footnote text-ink-500 transition-colors hover:text-ink-900 disabled:opacity-50"
                  >
                    {choosing ? t('data.location.choosing') : t('data.location.change')}
                  </button>
                )}
              </div>
            </div>

            <PathRow
              path={info.dataDir}
              label={t('data.path-label')}
              testId="storage-data-path"
              onCopy={(path) => void copyPath(path)}
            />

            <div className="mt-3 space-y-4" data-testid="data-storage-bars">
              <StorageBar
                testId="storage-bar-library"
                title={t('data.bucket.library')}
                total={info.libraryBytes}
                meta={
                  info.bookCount > 0
                    ? `${formatBytes(info.libraryBytes)} · ${t('common.books', { count: info.bookCount })}`
                    : formatBytes(info.libraryBytes)
                }
                segments={[
                  {
                    key: 'comic',
                    label: t('data.bucket.comic'),
                    bytes: info.libraryBytesByKind?.comic ?? 0,
                    hint: t('common.books', { count: info.bookCountByKind?.comic ?? 0 }),
                    dotClass: 'bg-accent'
                  },
                  {
                    key: 'novel',
                    label: t('data.bucket.novel'),
                    bytes: info.libraryBytesByKind?.novel ?? 0,
                    hint: t('common.books', { count: info.bookCountByKind?.novel ?? 0 }),
                    dotClass: 'bg-accent/60'
                  },
                  {
                    key: 'unsupported',
                    label: t('data.bucket.unsupported'),
                    bytes: info.libraryBytesByKind?.unsupported ?? 0,
                    hint: t('common.books', { count: info.bookCountByKind?.unsupported ?? 0 }),
                    dotClass: 'bg-ink-300'
                  }
                ]}
              />
              <StorageBar
                testId="storage-bar-data"
                title={t('data.bucket.files')}
                total={info.coverBytes + info.databaseBytes + info.backupBytes}
                meta={`${formatBytes(info.coverBytes + info.databaseBytes + info.backupBytes)} · ${t('data.storage.regenerable')} ${formatBytes(info.coverBytes)}`}
                segments={[
                  {
                    key: 'covers',
                    label: t('data.bucket.covers'),
                    bytes: info.coverBytes,
                    hint: t('data.bucket.regenerable'),
                    dotClass: 'bg-accent/45'
                  },
                  {
                    key: 'database',
                    label: t('data.bucket.database'),
                    bytes: info.databaseBytes,
                    dotClass: 'bg-accent/25'
                  },
                  {
                    key: 'backups',
                    label: t('data.bucket.backups'),
                    bytes: info.backupBytes,
                    dotClass: 'bg-amber-300'
                  }
                ]}
              />
            </div>

            {info.warning ? (
              <p className="mt-1 flex items-start gap-1 text-caption leading-relaxed text-amber-600">
                <InfoIcon size={11} className="mt-[2px] shrink-0" />
                <span className="min-w-0 break-words">{info.warning}</span>
              </p>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t-2 border-dashed border-dash pt-3">
              <span className="font-mono text-caption text-ink-700">
                library.json · schema v{info.schemaVersion}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-paper-100 px-2 py-[2px] text-caption text-ink-500">
                <InfoIcon size={11} />
                {t('data.json-snapshot')}</span>
            </div>

            <p className="mt-2 flex items-baseline gap-1 text-caption leading-relaxed text-ink-400">
              <span className="shrink-0">{t('data.pointer-hint')}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-ink-500" title={info.configPath}>
                {info.configPath}
              </span>
            </p>

            <p className="mt-2 text-caption leading-relaxed text-ink-400">
              {t('data.help.default-prefix')}
              <span className="font-mono text-ink-500">{info.portableDir ?? info.defaultDir}</span>
              {envLocked
                ? t('data.help.env-suffix')
                : t('data.help.choose-prefix', { canMoveToPortable: canMoveToPortable ? t('data.help.move-back') : '' })}
              <span className="font-mono text-ink-500">dataDir</span>
              {t('data.help.restart-suffix')}
            </p>
            {envLocked ? (
              <p className="mt-1 text-caption leading-relaxed text-amber-600">
                {t('data.help.env-current-prefix')}
                <span className="font-mono">LUMENPRISM_DATA_DIR</span>
                {t('data.help.env-current-suffix')}
              </p>
            ) : null}

            {legacyDir ? (
              <div className="mt-3 rounded-sub bg-cream px-3 py-2">
                <p className="text-caption leading-relaxed text-ink-500">
                  {t('data.help.old-prefix')}<span className="text-ink-700">{truncateMiddle(legacyDir, 60)}</span>
                  {t('data.help.old-suffix')}</p>
                <div className="mt-1 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void window.reader.system.openFolder(legacyDir).catch(() => undefined)}
                    className="text-caption text-accent transition-opacity hover:opacity-70"
                  >
                    {t('data.open-folder')}</button>
                  <button
                    type="button"
                    onClick={() => void copyPath(legacyDir)}
                    className="text-caption text-accent transition-opacity hover:opacity-70"
                  >
                    {t('data.copy-path')}</button>
                </div>
              </div>
            ) : null}

            {pendingRestart ? (
              <p className="mt-3 flex items-center gap-1.5 text-caption leading-relaxed text-amber-600">
                <InfoIcon size={12} />
                {t('data.migration.done-banner')}</p>
            ) : null}
          </>
        ) : null}

        {/* 缓存和本地数据是同一个「数据根」的两部分，放在同一张卡片里读起来才完整。 */}
        {part === 'all' ? <CacheSection embedded /> : null}
      </div>

      <AnimatePresence>
        {stage !== 'idle' ? (
          <motion.div
            key="data-dialog"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 px-6 "
            onClick={() => {
              if (stage !== 'migrating') closeDialog()
            }}
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE }}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-[420px] rounded-dialog border-2 border-ink-900 bg-surface p-card shadow-l3 "
            >
              {stage === 'confirm' ? (
                <>
                  <h3 className="text-title-2 font-semibold tracking-tight text-ink-900">
                    {t('data.location.change')}</h3>
                  <p className="mt-2 text-footnote leading-relaxed text-ink-500">
                    {t('data.migration.confirm-desc')}</p>
                  {target ? (
                    <div className="mt-3 rounded-sub bg-cream px-3 py-2">
                      <p className="text-footnote text-ink-500">
                        {t('data.migration.target')}</p>
                      <p className="mt-1 break-all font-mono text-caption leading-relaxed text-ink-700">
                        {target}
                      </p>
                    </div>
                  ) : null}
                  <p className="mt-2 text-footnote text-ink-500">
                    {t('data.migration.estimate', { totalBytes: formatBytes(info?.totalBytes ?? 0) })}</p>
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeDialog}
                      className="h-9 rounded-full px-4 text-footnote font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                    >
                      {t('common.cancel')}</button>
                    <Button variant="primary" size="sm" onClick={() => void startMigration()}>
                      {t('data.migration.start')}</Button>
                  </div>
                </>
              ) : null}

              {stage === 'migrating' ? (
                <>
                  <h3 className="text-title-2 font-semibold tracking-tight text-ink-900">
                    {progress ? PHASE_LABEL[progress.phase] : t('data.migration.running-title')}
                  </h3>
                  <p className="mt-2 text-footnote leading-relaxed text-ink-500">
                    {t('data.migration.running-desc')}</p>

                  <div className="mt-4">
                    <div className="flex items-center justify-between text-footnote text-ink-500">
                      <span className="tabular-nums">
                        {progress
                          ? t('data.migration.progress-files', { copiedFiles: progress.copiedFiles, totalFiles: progress.totalFiles })
                          : t('data.migration.preparing')}
                      </span>
                      <span className="tabular-nums">{progressPercent}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-paper-200">
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-300"
                        style={{ width: `${Math.max(2, progressPercent)}%` }}
                      />
                    </div>
                    {progress?.currentFile ? (
                      <p className="mt-1.5 truncate font-mono text-footnote text-ink-500">
                        {truncateMiddle(progress.currentFile, 56)}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-5 flex justify-end">
                    <button
                      type="button"
                      disabled
                      className="h-9 cursor-not-allowed rounded-full px-4 text-footnote font-medium text-ink-500"
                    >
                      {t('data.migration.running')}</button>
                  </div>
                </>
              ) : null}

              {stage === 'done' && result ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-50 text-emerald-500">
                      <CheckIcon size={16} />
                    </span>
                    <h3 className="text-title-2 font-semibold tracking-tight text-ink-900">
                      {t('data.migration.done-title')}</h3>
                  </div>
                  <p className="mt-2 text-footnote leading-relaxed text-ink-500">
                    {t('data.migration.done-desc')}</p>
                  <div className="mt-3 rounded-sub bg-cream px-3 py-2">
                    <p className="text-footnote text-ink-500">
                      {t('data.migration.new-location')}</p>
                    <p className="mt-1 break-all font-mono text-caption leading-relaxed text-ink-700">
                      {result.dataDir}
                    </p>
                  </div>
                  {result.warnings.length > 0 ? (
                    <p className="mt-2 text-caption leading-relaxed text-amber-600">
                      {result.warnings[0]}
                    </p>
                  ) : null}
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeDialog}
                      className="h-9 rounded-full px-4 text-footnote font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                    >
                      {t('data.migration.later')}</button>
                    <Button variant="primary" size="sm" onClick={() => void relaunch()}>
                      {t('data.migration.restart-now')}</Button>
                  </div>
                </>
              ) : null}

              {stage === 'failed' ? (
                <>
                  <h3 className="text-title-2 font-semibold tracking-tight text-ink-900">
                    {t('data.migration.incomplete-title')}</h3>
                  <p className="mt-2 break-words text-footnote leading-relaxed text-ink-500">
                    {migrationError ?? t('common.unknown-error')}
                  </p>
                  <p className="mt-2 text-footnote leading-relaxed text-ink-500">
                    {t('data.migration.incomplete-desc')}</p>
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeDialog}
                      className="h-9 rounded-full px-4 text-footnote font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                    >
                      {t('common.close')}</button>
                    <button
                      type="button"
                      onClick={() => void chooseLocation()}
                      disabled={choosing}
                      className="h-9 rounded-full border-2 border-ink-900 px-4 text-footnote font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-50"
                    >
                      {t('data.migration.choose-another')}</button>
                    <Button variant="primary" size="sm" onClick={() => void startMigration()}>
                      {t('common.retry')}</Button>
                  </div>
                </>
              ) : null}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      </div>
      {part === 'all' ? (
        <>
          <BackupSection />
          <SyncSection />
          <AppLockSection />
        </>
      ) : null}
    </>
  )
}

/**
 * 一条独立占用条：整条以自身总量为 100%，下方一行图例。
 *
 * 两条（书库文件 / 数据文件）各自归一化，不再混在一个跨桶总量里：
 * 混在一起时，几百 MB 的数据库会被几 GB 的漫画压成看不见的一像素，
 * 用户想清的「缓存」到底占多少反而看不出来。
 */
function StorageBar(props: {
  testId: string
  title: string
  total: number
  meta: string
  segments: Array<{ key: string; label: string; bytes: number; hint?: string; dotClass: string }>
}): JSX.Element {
  return (
    <div data-testid={props.testId} data-bytes={props.total} data-total={props.total}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-caption font-semibold text-ink-700">{props.title}</p>
        <p className="font-mono text-caption tabular-nums text-ink-400">{props.meta}</p>
      </div>
      <div
        role="img"
        aria-label={`${props.title} ${props.meta}`}
        className="mt-1.5 flex h-3 w-full overflow-hidden rounded-full bg-paper-100"
      >
        {props.total > 0
          ? props.segments.map((segment) =>
              segment.bytes > 0 ? (
                <span
                  key={segment.key}
                  data-testid={`storage-segment-${segment.key}`}
                  data-bytes={segment.bytes}
                  className={cn('h-full', segment.dotClass)}
                  style={{ width: `${(segment.bytes / props.total) * 100}%`, minWidth: 3 }}
                />
              ) : null
            )
          : null}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption">
        {props.segments.map((segment) => (
          <span key={segment.key} className="inline-flex min-w-0 items-center gap-1.5">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', segment.dotClass)} />
            <span className="text-ink-500">{segment.label}</span>
            {segment.hint !== undefined && segment.hint !== '' ? (
              <span className="text-ink-500">· {segment.hint}</span>
            ) : null}
            <span className="font-mono tabular-nums text-ink-700">{formatBytes(segment.bytes)}</span>
          </span>
        ))}
      </div>
    </div>
  )
}
