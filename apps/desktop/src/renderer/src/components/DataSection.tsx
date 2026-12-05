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
import { ShimmerButton } from './magic/ShimmerButton'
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
  onCopy
}: {
  path: string
  onCopy(path: string): void
}): JSX.Element {
  const openFolder = (): void => {
    void window.reader.system.openFolder(path).catch(() => undefined)
  }
  return (
    <div className="mt-1 flex items-center gap-2">
      <button
        type="button"
        onClick={openFolder}
        title={t('data.open-in-explorer', { path: path })}
        className="group flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-paper-100/70 px-2.5 py-1.5 text-left transition-colors hover:bg-paper-100"
      >
        <FolderIcon size={13} className="shrink-0 text-ink-400 group-hover:text-accent" />
        <span className="min-w-0 flex-1 break-all font-mono text-[11px] leading-relaxed text-ink-700">
          {truncateMiddle(path, 72)}
        </span>
        <span className="shrink-0 text-[10.5px] text-ink-300 group-hover:text-ink-500">{t('common.open')}</span>
      </button>
      <button
        type="button"
        onClick={() => onCopy(path)}
        className="h-7 shrink-0 rounded-full px-2.5 text-[11px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
      >
        {t('data.copy-path')}</button>
    </div>
  )
}

function InfoSkeleton(): JSX.Element {
  return (
    <div className="animate-pulse space-y-3">
      <div className="h-3 w-24 rounded-full bg-paper-200" />
      <div className="h-7 w-full rounded-lg bg-paper-100" />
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
      <section className="mt-8">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
          {t('data.section.local')}</h2>
        {pendingRestart ? (
          <span className="rounded-full bg-amber-50 px-2 py-[2px] text-[10.5px] text-amber-600">
            {t('data.restart-to-apply')}</span>
        ) : null}
      </div>

      <div className="mt-2 rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm">
        {loadingInfo ? (
          <InfoSkeleton />
        ) : infoError ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12.5px] leading-relaxed text-ink-500">{infoError}</p>
            <button
              type="button"
              onClick={() => void loadInfo()}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-ink-100 px-3 text-[12px] text-ink-500 transition-colors hover:text-ink-900"
            >
              <RefreshIcon size={12} />
              {t('common.retry')}</button>
          </div>
        ) : info ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <FolderIcon size={15} />
                </span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink-900">
                    {t('data.location.title')}<span className="inline-flex items-center gap-1 rounded-full bg-paper-100 px-1.5 py-[1px] text-[10px] font-normal text-ink-500">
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
                    className="h-8 shrink-0 rounded-full border border-ink-100 px-3 text-[12px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:opacity-50"
                  >
                    {t('data.location.move-to-program')}</button>
                ) : null}
                {envLocked ? null : (
                  <button
                    type="button"
                    onClick={() => void chooseLocation()}
                    disabled={choosing}
                    className="h-8 shrink-0 rounded-full border border-ink-100 px-3 text-[12px] text-ink-500 transition-colors hover:text-ink-900 disabled:opacity-50"
                  >
                    {choosing ? t('data.location.choosing') : t('data.location.change')}
                  </button>
                )}
              </div>
            </div>

            <PathRow path={info.dataDir} onCopy={(path) => void copyPath(path)} />

            <UsageBar
              libraryBytes={info.libraryBytes}
              cacheBytes={info.coverBytes}
              dataBytes={info.databaseBytes + info.backupBytes}
              bookCount={info.bookCount}
            />

            {/*
              B15：用户要求把「书库文件」和「数据文件」拆成两个清楚的桶。
              书库文件按类型再分漫画 / 小说 / 未判；数据文件分封面缓存（可再生）、
              数据库、备份。字节数仍来自书目记录，不遍历源目录，避免几千本时卡设置页。
            */}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <StorageBucket
                title={t('data.bucket.library')}
                total={info.libraryBytes}
                rows={[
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
              <StorageBucket
                title={t('data.bucket.files')}
                total={info.coverBytes + info.databaseBytes + info.backupBytes}
                rows={[
                  {
                    key: 'covers',
                    label: t('data.bucket.covers'),
                    bytes: info.coverBytes,
                    hint: t('data.bucket.regenerable'),
                    dotClass: 'bg-accent/40'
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
                    dotClass: 'bg-amber-300/70'
                  }
                ]}
              />
            </div>

            {info.warning ? (
              <p className="mt-1 flex items-start gap-1 text-[11px] leading-relaxed text-amber-600">
                <InfoIcon size={11} className="mt-[2px] shrink-0" />
                <span className="min-w-0 break-words">{info.warning}</span>
              </p>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink-100/70 pt-3">
              <span className="font-mono text-[11.5px] text-ink-700">
                library.json · schema v{info.schemaVersion}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-paper-100 px-2 py-[2px] text-[10.5px] text-ink-500">
                <InfoIcon size={11} />
                {t('data.json-snapshot')}</span>
            </div>

            <p className="mt-2 flex items-baseline gap-1 text-[11px] leading-relaxed text-ink-400">
              <span className="shrink-0">{t('data.pointer-hint')}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-ink-500" title={info.configPath}>
                {info.configPath}
              </span>
            </p>

            <p className="mt-2 text-[11px] leading-relaxed text-ink-400">
              {t('data.help.default-prefix')}
              <span className="font-mono text-ink-500">{info.portableDir ?? info.defaultDir}</span>
              {envLocked
                ? t('data.help.env-suffix')
                : t('data.help.choose-prefix', { canMoveToPortable: canMoveToPortable ? t('data.help.move-back') : '' })}
              <span className="font-mono text-ink-500">dataDir</span>
              {t('data.help.restart-suffix')}
            </p>
            {envLocked ? (
              <p className="mt-1 text-[11px] leading-relaxed text-amber-600">
                {t('data.help.env-current-prefix')}
                <span className="font-mono">LUMENPRISM_DATA_DIR</span>
                {t('data.help.env-current-suffix')}
              </p>
            ) : null}

            {legacyDir ? (
              <div className="mt-3 rounded-xl bg-paper-100/60 px-3 py-2">
                <p className="text-[11px] leading-relaxed text-ink-500">
                  {t('data.help.old-prefix')}<span className="text-ink-700">{truncateMiddle(legacyDir, 60)}</span>
                  {t('data.help.old-suffix')}</p>
                <div className="mt-1 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void window.reader.system.openFolder(legacyDir).catch(() => undefined)}
                    className="text-[11px] text-accent transition-opacity hover:opacity-70"
                  >
                    {t('data.open-folder')}</button>
                  <button
                    type="button"
                    onClick={() => void copyPath(legacyDir)}
                    className="text-[11px] text-accent transition-opacity hover:opacity-70"
                  >
                    {t('data.copy-path')}</button>
                </div>
              </div>
            ) : null}

            {pendingRestart ? (
              <p className="mt-3 flex items-center gap-1.5 text-[11.5px] leading-relaxed text-amber-600">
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 px-6 backdrop-blur-[2px]"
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
              className="w-full max-w-[420px] rounded-xl3 border border-surface/70 bg-surface/95 p-5 shadow-lift backdrop-blur-xl"
            >
              {stage === 'confirm' ? (
                <>
                  <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">
                    {t('data.location.change')}</h3>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                    {t('data.migration.confirm-desc')}</p>
                  {target ? (
                    <div className="mt-3 rounded-xl bg-paper-100/70 px-3 py-2">
                      <p className="text-[10.5px] uppercase tracking-[0.08em] text-ink-300">
                        {t('data.migration.target')}</p>
                      <p className="mt-1 break-all font-mono text-[11.5px] leading-relaxed text-ink-700">
                        {target}
                      </p>
                    </div>
                  ) : null}
                  <p className="mt-2 text-[11.5px] text-ink-300">
                    {t('data.migration.estimate', { totalBytes: formatBytes(info?.totalBytes ?? 0) })}</p>
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeDialog}
                      className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                    >
                      {t('common.cancel')}</button>
                    <ShimmerButton tone="dark" size="sm" onClick={() => void startMigration()}>
                      {t('data.migration.start')}</ShimmerButton>
                  </div>
                </>
              ) : null}

              {stage === 'migrating' ? (
                <>
                  <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">
                    {progress ? PHASE_LABEL[progress.phase] : t('data.migration.running-title')}
                  </h3>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                    {t('data.migration.running-desc')}</p>

                  <div className="mt-4">
                    <div className="flex items-center justify-between text-[11px] text-ink-300">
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
                      <p className="mt-1.5 truncate font-mono text-[10.5px] text-ink-300">
                        {truncateMiddle(progress.currentFile, 56)}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-5 flex justify-end">
                    <button
                      type="button"
                      disabled
                      className="h-9 cursor-not-allowed rounded-full px-4 text-[12.5px] font-medium text-ink-300"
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
                    <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">
                      {t('data.migration.done-title')}</h3>
                  </div>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                    {t('data.migration.done-desc')}</p>
                  <div className="mt-3 rounded-xl bg-paper-100/70 px-3 py-2">
                    <p className="text-[10.5px] uppercase tracking-[0.08em] text-ink-300">
                      {t('data.migration.new-location')}</p>
                    <p className="mt-1 break-all font-mono text-[11.5px] leading-relaxed text-ink-700">
                      {result.dataDir}
                    </p>
                  </div>
                  {result.warnings.length > 0 ? (
                    <p className="mt-2 text-[11px] leading-relaxed text-amber-600">
                      {result.warnings[0]}
                    </p>
                  ) : null}
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeDialog}
                      className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                    >
                      {t('data.migration.later')}</button>
                    <ShimmerButton tone="dark" size="sm" onClick={() => void relaunch()}>
                      {t('data.migration.restart-now')}</ShimmerButton>
                  </div>
                </>
              ) : null}

              {stage === 'failed' ? (
                <>
                  <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">
                    {t('data.migration.incomplete-title')}</h3>
                  <p className="mt-2 break-words text-[12.5px] leading-relaxed text-ink-500">
                    {migrationError ?? t('common.unknown-error')}
                  </p>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-ink-300">
                    {t('data.migration.incomplete-desc')}</p>
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeDialog}
                      className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                    >
                      {t('common.close')}</button>
                    <button
                      type="button"
                      onClick={() => void chooseLocation()}
                      disabled={choosing}
                      className="h-9 rounded-full border border-ink-100 px-4 text-[12.5px] font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-50"
                    >
                      {t('data.migration.choose-another')}</button>
                    <ShimmerButton tone="dark" size="sm" onClick={() => void startMigration()}>
                      {t('common.retry')}</ShimmerButton>
                  </div>
                </>
              ) : null}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      </section>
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
 * 一个存储桶：组标题 + 三行明细。
 *
 * 只做展示，不再发 IPC —— 数据都来自一次 `data.info()`；几千本书也只遍历
 * 一次书目记录，避免设置页打开时重复统计。
 */
function StorageBucket(props: {
  title: string
  total: number
  rows: Array<{ key: string; label: string; bytes: number; hint?: string; dotClass: string }>
}): JSX.Element {
  return (
    <div data-testid="data-bucket" className="rounded-xl border border-ink-100/70 bg-paper-50/60 px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[11px] font-semibold text-ink-600">{props.title}</p>
        <p className="font-mono text-[11px] tabular-nums text-ink-400">{formatBytes(props.total)}</p>
      </div>
      <dl className="mt-1.5 space-y-1">
        {props.rows.map((row) => (
          <div key={row.key} className="flex items-baseline justify-between gap-2 text-[11px]">
            <dt className="flex min-w-0 items-center gap-1.5 text-ink-500">
              <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', row.dotClass)} />
              <span className="truncate">{row.label}</span>
              {row.hint !== undefined && row.hint !== '' ? (
                <span className="shrink-0 text-ink-300">· {row.hint}</span>
              ) : null}
            </dt>
            <dd className="shrink-0 font-mono text-[11px] tabular-nums text-ink-700">
              {formatBytes(row.bytes)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/**
 * 磁盘占用三段：书库文件 / 封面缓存 / 数据（数据库与备份）。
 *
 * 只给一个总数时，用户不知道「到底是谁占了地方」；分成三段、各标上数字，
 * 一眼就能看出该清缓存还是该删书。三段用同一主题色的深浅，换哪套主题都分得开。
 */
function UsageBar(props: { libraryBytes: number; cacheBytes: number; dataBytes: number; bookCount: number }): JSX.Element {
  const segments = [
    { key: 'library', label: t('data.storage.library'), bytes: props.libraryBytes, hint: props.bookCount > 0 ? t('common.books', { count: props.bookCount }) : '', className: 'bg-accent' },
    { key: 'cache', label: t('data.storage.covers'), bytes: props.cacheBytes, hint: t('data.storage.regenerable'), style: { background: 'rgb(var(--accent) / 0.55)' } },
    { key: 'data', label: t('data.storage.database'), bytes: props.dataBytes, hint: '', style: { background: 'rgb(var(--accent) / 0.25)' } }
  ]
  const total = segments.reduce((sum, segment) => sum + segment.bytes, 0)
  return (
    <div className="mt-3" data-testid="usage-breakdown" data-total={total}>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-paper-100">
        {total > 0
          ? segments.map((segment) => (
              <span
                key={segment.key}
                data-testid={`usage-segment-${segment.key}`}
                data-bytes={segment.bytes}
                className={segment.className ?? ''}
                style={{ width: `${(segment.bytes / total) * 100}%`, ...('style' in segment ? segment.style : undefined) }}
              />
            ))
          : null}
      </div>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
        {segments.map((segment) => (
          <div key={segment.key} className="min-w-0">
            <dt className="flex items-center gap-1.5 truncate text-ink-400">
              <span
                className={cn('h-2 w-2 shrink-0 rounded-full', segment.className ?? '')}
                style={'style' in segment ? segment.style : undefined}
              />
              {segment.label}
              {segment.hint !== '' ? <span className="text-ink-300">· {segment.hint}</span> : null}
            </dt>
            <dd className="mt-0.5 font-mono text-[11.5px] text-ink-700">{formatBytes(segment.bytes)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
