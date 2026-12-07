import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  LocalizedText,
  PluginConfigValue,
  PluginDetail,
  PluginListItem,
  PluginLogEntry,
  PluginPermission,
  PluginPermissionState,
  PluginSettingSchema,
  PluginSettingValue,
  PluginSettingsGroup,
  PluginStatus,
  PluginType
} from '../../../shared/pluginApi'
import type { Locale } from '../../../shared/i18n/types'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { readableError } from '@/reader/shared/hooks'
import {
  ChevronDownIcon,
  FolderIcon,
  InfoIcon,
  RefreshIcon,
  SparkIcon
} from '@/components/icons'
import { t } from '@/lib/i18n'

/** `order` 缺省时排到最后（声明顺序在它之前）。 */
const ORDER_LAST = Number.MAX_SAFE_INTEGER

/* ────────────────────────────── 文案与展示映射 ────────────────────────────── */

/**
 * 本地化文案的回退链：当前语言 → 简体中文 → 英文 → 第一个非空值 → 兜底串。
 *
 * 为什么要「第一个非空值」这一步：插件作者可能只写了日语（`ja`），
 * 用户界面语言是中文时前三级全落空 —— 这时显示日语标题也比显示 `undefined`
 * 或空字符串有用得多（至少能对上插件文档）。
 */
function pickText(
  text: LocalizedText | null | undefined,
  locale: Locale,
  fallback: string
): string {
  if (text === null || text === undefined) return fallback
  const chain: Locale[] = [locale, 'zh-Hans', 'en']
  for (const key of chain) {
    const value = text[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  for (const value of Object.values(text)) {
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return fallback
}

/**
 * 权限的中文用途说明。
 *
 * 为什么写死在渲染层而不是让插件自己描述：用户看到的必须是**宿主担保**的语义。
 * 若由插件提供文案，恶意插件可以把自己的「写你的书库」说成「读取封面」——
 * 权限说明是给用户做信任决策用的，不能由被审计方撰写。
 */
const PERMISSION_LABELS: Record<PluginPermission, string> = {
  get ['library.read']() { return t('plugins.permission.library-read') },
  get ['library.write']() { return t('plugins.permission.library-write') },
  get ['hash.read']() { return t('plugins.permission.hash') },
  get ['fs.read:self']() { return t('plugins.permission.fs-read') },
  get ['fs.write:self']() { return t('plugins.permission.fs-write') },
  get ['image.decode']() { return t('plugins.permission.image-decode') },
  get ['image.encode']() { return t('plugins.permission.image-encode') },
  get ['net.fetch']() { return t('plugins.permission.net') },
  get ['worker.spawn']() { return t('plugins.permission.worker') }
}

/** 状态徽标的三态配色。红/绿只表示「能不能用」，不表示操作结果。 */
const STATUS_META: Record<PluginStatus, { label: string; className: string }> = {
  active: { get label() { return t('common.enabled') }, className: 'bg-green-soft text-green-deep' },
  disabled: { get label() { return t('common.disabled') }, className: 'bg-paper-100 text-ink-500' },
  failed: { get label() { return t('plugins.status.failed') }, className: 'bg-rose-soft text-rose-deep' }
}

/** 权限状态文案：已授权 / 待确认 / 已拒绝（待确认 ≠ 已拒绝，见 PluginPermissionState）。 */
function permissionStateLabel(state: PluginPermissionState): string {
  if (state.granted) return t('plugins.trust.granted')
  return state.pending ? t('plugins.trust.pending') : t('plugins.trust.denied')
}

/** 设置项当前值的 DOM 串（`data-plugin-value`，GUI 冒烟靠它断言落盘值）。 */
function serializeValue(value: PluginConfigValue): string {
  if (value === null) return ''
  if (Array.isArray(value)) return value.join(',')
  return String(value)
}

/** 日志时间戳：`[HH:mm:ss]`。只到秒 —— 同一秒的多条按插入顺序看即可。 */
function formatClock(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/* ────────────────────────────── 设置项分组 ────────────────────────────── */

/** 一个渲染用的设置分组。`items` 为空的分组不会渲染。 */
interface RenderGroup {
  id: string
  title: LocalizedText
  description?: LocalizedText
  items: PluginSettingValue[]
}

/**
 * 按 `settingsGroups.order` 把设置项排进分组。
 *
 * 两条兜底规则：
 *  - 分组存在但里面没有项 → 不渲染这个空分组（空标题只会让人以为加载失败）；
 *  - 项的 `group` 在 `settingsGroups` 里找不到 → 归到「常规」组，**不能丢**：
 *    插件作者写错分组 id 时，设置项仍然可见可改，比静默消失好得多。
 */
function groupSettings(detail: PluginDetail): RenderGroup[] {
  const groups: PluginSettingsGroup[] = [...detail.settingsGroups].sort(
    (left, right) => (left.order ?? ORDER_LAST) - (right.order ?? ORDER_LAST)
  )
  const buckets = new Map<string, PluginSettingValue[]>()
  for (const group of groups) buckets.set(group.id, [])
  const leftovers: PluginSettingValue[] = []
  for (const setting of detail.settings) {
    const bucket = buckets.get(setting.schema.group)
    if (bucket === undefined) leftovers.push(setting)
    else bucket.push(setting)
  }
  const out: RenderGroup[] = []
  for (const group of groups) {
    const items = buckets.get(group.id) ?? []
    if (items.length === 0) continue
    out.push({ id: group.id, title: group.title, description: group.description, items })
  }
  if (leftovers.length > 0) {
    out.push({
      id: '_general',
      title: { 'zh-Hans': t('plugins.permission.group-general'), en: 'General' },
      items: leftovers
    })
  }
  return out
}

/* ────────────────────────────── 单个设置项 ────────────────────────────── */

/** 小开关（布尔设置项）。与 ImageEnhanceSettings 的开关同一套视觉。 */
function ToggleSwitch({
  checked,
  disabled,
  label,
  onClick
}: {
  checked: boolean
  disabled: boolean
  label: string
  onClick(): void
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        checked ? 'border-ink-900 bg-ink-900' : 'border-ink-100 bg-paper-100 hover:border-ink-300'
      )}
    >
      <span
        className={cn(
          'absolute top-[3px] h-4 w-4 rounded-full bg-surface shadow-sm transition-all',
          checked ? 'left-[25px]' : 'left-[3px]'
        )}
      />
    </button>
  )
}

/**
 * 数字设置项：滑杆 + 数值。
 *
 * ★ 受控输入 + **松手才提交**：`onChange` 只更新本地草稿，`onPointerUp` /
 * `onBlur` / `onKeyUp` 才发 IPC。拖动时每移动一个像素就发一次 IPC 会把
 * 主进程的写盘队列塞满，而且宿主会夹紧数值 —— 本地乐观更新会让滑杆「弹回去」。
 */
function NumberSetting({
  schema,
  value,
  disabled,
  pluggedId,
  onCommit
}: {
  schema: PluginSettingSchema
  value: number
  disabled: boolean
  pluggedId: string
  onCommit(next: number): void
}): JSX.Element {
  const [draft, setDraft] = useState<number>(value)
  const dragging = useRef(false)

  // 宿主的真实值回来了（夹紧 / 别的入口改的）就对齐草稿，但拖动过程中不打断手指
  useEffect(() => {
    if (!dragging.current) setDraft(value)
  }, [value])

  const min = schema.min ?? 0
  const max = schema.max ?? 100
  const step = schema.step ?? 1
  const commit = (next: number): void => {
    if (!Number.isFinite(next) || next === value) return
    onCommit(next)
  }

  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        aria-label={schema.key}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={draft}
        data-plugin-range={pluggedId}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(event) => {
          dragging.current = true
          setDraft(Number(event.target.value))
        }}
        onPointerUp={(event) => {
          dragging.current = false
          commit(Number(event.currentTarget.value))
        }}
        onBlur={(event) => {
          dragging.current = false
          commit(Number(event.currentTarget.value))
        }}
        onKeyUp={(event) => {
          commit(Number(event.currentTarget.value))
        }}
        className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-ink-100 accent-ink-900 disabled:cursor-not-allowed disabled:opacity-40"
      />
      <span className="w-10 shrink-0 text-right text-[12px] font-medium tabular-nums text-ink-700">
        {draft}
      </span>
    </div>
  )
}

/** 文本设置项：本地草稿，失焦 / 回车才提交（同 number 的理由：别每键一次 IPC）。 */
function StringSetting({
  schema,
  value,
  disabled,
  locale,
  onCommit
}: {
  schema: PluginSettingSchema
  value: string
  disabled: boolean
  locale: Locale
  onCommit(next: string): void
}): JSX.Element {
  const [draft, setDraft] = useState<string>(value)
  const focused = useRef(false)

  useEffect(() => {
    if (!focused.current) setDraft(value)
  }, [value])

  const commit = (next: string): void => {
    if (next === value) return
    onCommit(next)
  }

  return (
    <input
      type="text"
      value={draft}
      disabled={disabled}
      maxLength={schema.maxLength}
      placeholder={pickText(schema.placeholder, locale, '')}
      onFocus={() => {
        focused.current = true
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        focused.current = false
        commit(event.currentTarget.value)
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter') {
          focused.current = false
          commit(event.currentTarget.value)
          event.currentTarget.blur()
        }
      }}
      className="h-8 w-full rounded-lg border border-ink-100 bg-surface/80 px-2.5 text-[12.5px] text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-300 disabled:cursor-not-allowed disabled:opacity-40"
    />
  )
}

/**
 * 一个设置项：标题 / 说明 / 控件 + 契约要求的三个 data 属性。
 *
 * `data-plugin-value` 是**宿主视角**的当前值（不是本地草稿）：GUI 冒烟用它确认
 * 「点完之后真的落到了宿主那边」，而不是只改了界面。
 */
function SettingRow({
  pluginId,
  item,
  locale,
  disabled,
  onCommit
}: {
  pluginId: string
  item: PluginSettingValue
  locale: Locale
  disabled: boolean
  onCommit(key: string, value: PluginConfigValue): void
}): JSX.Element {
  const { schema, value } = item
  const title = pickText(schema.title, locale, schema.key)
  const description = schema.description ? pickText(schema.description, locale, '') : ''

  const numericValue = typeof value === 'number' ? value : Number(value)
  const safeNumber = Number.isFinite(numericValue) ? numericValue : (schema.min ?? 0)
  const stringValue = typeof value === 'string' ? value : ''
  const booleanValue = value === true

  // 「有 options 的 number」按 select 渲染：两者语义一样，range 反而选不出离散值
  const renderAsRange = schema.type === 'number' && (schema.options?.length ?? 0) === 0

  return (
    <div
      data-testid="plugin-setting"
      data-plugin-id={pluginId}
      data-setting-key={schema.key}
      data-plugin-value={serializeValue(value)}
      className="space-y-1.5"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12.5px] font-medium text-ink-900">{title}</p>
        {schema.type === 'boolean' ? (
          <ToggleSwitch
            checked={booleanValue}
            disabled={disabled}
            label={title}
            onClick={() => onCommit(schema.key, !booleanValue)}
          />
        ) : null}
      </div>
      {description.length > 0 ? (
        <p className="text-[11px] leading-relaxed text-ink-300">{description}</p>
      ) : null}

      {renderAsRange ? (
        <NumberSetting
          schema={schema}
          value={safeNumber}
          disabled={disabled}
          pluggedId={`${pluginId}-${schema.key}`}
          onCommit={(next) => onCommit(schema.key, next)}
        />
      ) : null}

      {schema.type === 'select' || (schema.type === 'number' && !renderAsRange) ? (
        <select
          value={String(value ?? '')}
          disabled={disabled}
          onChange={(event) => {
            // select 的值域是字符串（scale 的 '1' / '2' 就是这样）；number 型
            // 带 options 的情况很少见，仍按选项字符串原样提交，由插件自己转数字。
            onCommit(schema.key, event.target.value)
          }}
          className="h-8 w-full rounded-lg border border-ink-100 bg-surface/80 px-2 text-[12.5px] text-ink-900 outline-none transition-colors focus:border-ink-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {(schema.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {pickText(option.label, locale, option.value)}
            </option>
          ))}
        </select>
      ) : null}

      {schema.type === 'string' ? (
        <StringSetting
          schema={schema}
          value={stringValue}
          disabled={disabled}
          locale={locale}
          onCommit={(next) => onCommit(schema.key, next)}
        />
      ) : null}
    </div>
  )
}

/* ────────────────────────────── 主组件 ────────────────────────────── */

/**
 * 插件设置区块（设置页「插件」栏的正文）。
 *
 * 无 props：自己从 `window.reader.plugins` 拉清单与详情，`SettingsView` 只负责挂载
 * （它对这里的内部结构一无所知，所以插件框架怎么改都不会波及设置页的布局）。
 *
 * 交互要点：
 *  - **行内展开**，不弹窗：设置页本身已经是「一组卡片」的形态，再叠一层弹窗会让
 *    用户丢失上下文（改完想对照别组的插件时得先关掉它）。
 *  - 启停开关与展开区**分离**：开关是高频、可逆的操作，展开是「看详情」，
 *    两者的点击意图不同，做成嵌套点击会让「想展开却误关掉插件」变成常见事故。
 *  - 所有写操作（启停 / 改设置 / 授撤权限）之后都用**宿主返回的 detail** 整体替换
 *    本地状态：宿主会夹紧数值、补默认值，本地乐观更新只会让界面与真相分叉。
 */
export function PluginSettingsSection(): JSX.Element {
  const locale = useAppStore((state) => state.locale)
  const pushToast = useAppStore((state) => state.pushToast)
  const hydrateEnhance = useAppStore((state) => state.hydrateEnhance)

  /** null = 还没拿到过（首屏加载中）；[] = 拿到了但确实没有插件 */
  const [items, setItems] = useState<PluginListItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  /** 已取回的详情，按 id 存：展开 / 收起不用重新拉一次 IPC */
  const [details, setDetails] = useState<Record<string, PluginDetail>>({})
  /** 同一时刻只展开一个插件（设置页纵向空间有限） */
  const [openId, setOpenId] = useState<string | null>(null)
  /** 正在写哪个插件（用来禁用那一行的控件，避免连点） */
  const [busyId, setBusyId] = useState<string | null>(null)
  /** 正在弹信任确认的插件 id */
  const [trustId, setTrustId] = useState<string | null>(null)

  const fetchList = useCallback(async (): Promise<void> => {
    setLoading(true)
    setListError(null)
    try {
      const list = await window.reader.plugins.list()
      setItems(list)
      setOpenId((previous) =>
        previous !== null && !list.some((item) => item.id === previous) ? null : previous
      )
    } catch (error) {
      setListError(readableError(error, t('plugins.toast.load-failed')))
      setItems(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchList()
  }, [fetchList])

  /** 用宿主返回的 detail 同时刷新「列表行」与「详情」。 */
  const applyDetail = useCallback((detail: PluginDetail): void => {
    setDetails((previous) => ({ ...previous, [detail.id]: detail }))
    setItems((previous) => {
      if (previous === null) return previous
      const exists = previous.some((item) => item.id === detail.id)
      if (!exists) return previous
      return previous.map((item) => (item.id === detail.id ? { ...item, ...detail } : item))
    })
  }, [])

  const loadDetail = useCallback(
    async (id: string): Promise<PluginDetail | null> => {
      try {
        const detail = await window.reader.plugins.detail(id)
        if (detail !== null) applyDetail(detail)
        return detail
      } catch (error) {
        pushToast(readableError(error, t('plugins.toast.detail-failed')), 'error')
        return null
      }
    },
    [applyDetail, pushToast]
  )

  const handleExpand = useCallback(
    (id: string): void => {
      setOpenId((previous) => (previous === id ? null : id))
      if (details[id] === undefined) void loadDetail(id)
    },
    [details, loadDetail]
  )

  /** 真正的启停写操作（信任确认之后也走这里）。 */
  const writeEnabled = useCallback(
    async (id: string, enabled: boolean): Promise<void> => {
      setBusyId(id)
      try {
        const detail = await window.reader.plugins.setEnabled(id, enabled)
        if (detail !== null) applyDetail(detail)
        else await fetchList()
        // 增强镜像要跟着变：阅读器可能正开着，改了启用状态必须立刻生效
        await hydrateEnhance()
      } catch (error) {
        pushToast(readableError(error, enabled ? t('plugins.toast.enable-failed') : t('plugins.toast.disable-failed')), 'error')
      } finally {
        setBusyId(null)
        setTrustId(null)
      }
    },
    [applyDetail, fetchList, hydrateEnhance, pushToast]
  )

  /**
   * 点开关。
   *
   * 首次启用（`!trustAcknowledged`）时**先弹行内确认条**，不直接启用：
   * 插件能读写书库，用户至少要知道一次「这玩意能碰你的数据」。
   */
  const handleToggle = useCallback(
    async (item: PluginListItem): Promise<void> => {
      const next = item.status !== 'active'
      if (next) {
        const detail = details[item.id] ?? (await loadDetail(item.id))
        if (detail === null) {
          pushToast(t('plugins.toast.detail-unavailable'), 'error')
          return
        }
        if (!detail.trustAcknowledged) {
          setTrustId(item.id)
          return
        }
      }
      await writeEnabled(item.id, next)
    },
    [details, loadDetail, pushToast, writeEnabled]
  )

  /** 「不再提示并启用」：记下确认，再启用。 */
  const handleTrust = useCallback(
    async (id: string): Promise<void> => {
      setBusyId(id)
      try {
        const detail = await window.reader.plugins.acknowledgeTrust(id)
        if (detail !== null) applyDetail(detail)
      } catch (error) {
        pushToast(readableError(error, t('plugins.toast.trust-failed')), 'error')
        setBusyId(null)
        return
      }
      setBusyId(null)
      await writeEnabled(id, true)
    },
    [applyDetail, pushToast, writeEnabled]
  )

  const handleSetting = useCallback(
    async (id: string, key: string, value: PluginConfigValue): Promise<void> => {
      setBusyId(id)
      try {
        const detail = await window.reader.plugins.setSetting(id, key, value)
        if (detail !== null) applyDetail(detail)
        // 插件栏里改的增强参数，阅读器那边必须能立刻看到
        await hydrateEnhance()
      } catch (error) {
        pushToast(readableError(error, t('plugins.toast.settings-save-failed')), 'error')
      } finally {
        setBusyId(null)
      }
    },
    [applyDetail, hydrateEnhance, pushToast]
  )

  const handleGrant = useCallback(
    async (
      id: string,
      permission: PluginPermission,
      decision: 'allow' | 'deny'
    ): Promise<void> => {
      setBusyId(id)
      try {
        const detail = await window.reader.plugins.grant(id, permission, decision)
        if (detail !== null) applyDetail(detail)
        await hydrateEnhance()
      } catch (error) {
        pushToast(readableError(error, decision === 'allow' ? t('plugins.toast.authorize-failed') : t('plugins.toast.revoke-failed')), 'error')
      } finally {
        setBusyId(null)
      }
    },
    [applyDetail, hydrateEnhance, pushToast]
  )

  /** 重新加载：让宿主重扫插件目录（新放进来的插件不用重启应用）。 */
  const handleReload = useCallback(async (): Promise<void> => {
    setLoading(true)
    setListError(null)
    try {
      const list = await window.reader.plugins.reload()
      setItems(list)
      // 清单变了，详情全部作废（版本 / 设置 schema 可能已经不同）
      setDetails({})
      setOpenId((previous) =>
        previous !== null && !list.some((item) => item.id === previous) ? null : previous
      )
      await hydrateEnhance()
      pushToast(t('plugins.toast.reloaded'), 'success')
    } catch (error) {
      setListError(readableError(error, t('plugins.toast.reload-failed')))
    } finally {
      setLoading(false)
    }
  }, [hydrateEnhance, pushToast])

  /**
   * 「打开插件目录」。
   *
   * ~~当初的判断~~：渲染层拿不到插件目录的绝对路径，为此新增一条 IPC 只为显示一段路径不值得，
   * 所以只给一句指路文案。
   * **这个结论已经被推翻了**：价值变了 —— 用户要的不是"知道路径在哪"，是"把第三方插件放进去"，
   * 那一步在文件管理器里做，光给文案等于让用户自己去翻数据目录（还得先知道数据目录在哪）。
   * 现在这条 IPC 能真的把人送进目录，所以值得。
   *
   * 失败时不弹错误卡片，而是回落成原来那句指路文案 **并带上真实路径**：
   * 打不开（Linux 缺 xdg-open、文件管理器被策略禁用）时用户手里仍然有一条可走的路，
   * 这比"打开失败"四个字有用。
   */
  const handleOpenDir = useCallback(async (): Promise<void> => {
    try {
      const result = await window.reader.plugins.openDir()
      if (result.ok) {
        // 窗口弹出来本身就是反馈，再 toast 一次是噪音
        return
      }
      pushToast(t('plugins.toast.open-dir-manual', { path: result.path }), 'info')
    } catch (error) {
      pushToast(readableError(error, t('plugins.toast.open-dir-failed')), 'error')
    }
  }, [pushToast])

  const comicItems = useMemo(
    () => (items ?? []).filter((item) => item.type === 'comic'),
    [items]
  )
  const novelItems = useMemo(
    () => (items ?? []).filter((item) => item.type === 'novel'),
    [items]
  )
  const catalogItems = useMemo(
    () => (items ?? []).filter((item) => item.type === 'catalog'),
    [items]
  )

  /** 一组插件（漫画 / 小说 / 订阅源）。空组保留标题 + 一行说明。 */
  const renderGroup = (type: PluginType, groupItems: PluginListItem[]): JSX.Element => {
    const typeText: Record<PluginType, { section: string; empty: string }> = {
      comic: { section: t('plugins.section.comic'), empty: t('plugins.empty.comic') },
      novel: { section: t('plugins.section.novel'), empty: t('plugins.empty.novel') },
      catalog: { section: t('plugins.section.catalog'), empty: t('plugins.empty.catalog') }
    }
    const emptyText = typeText[type].empty
    return (
      <section
        data-testid="plugin-group"
        data-plugin-type={type}
        className="min-w-0 space-y-2"
      >
        <div className="flex items-baseline justify-between px-1">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
            {typeText[type].section}
          </h2>
          <span className="text-[11px] text-ink-300">{t('plugins.count', { count: groupItems.length })}</span>
        </div>

        {groupItems.length === 0 ? (
          <div className="rounded-xl2 border border-surface/70 bg-surface/70 px-4 py-5 shadow-card backdrop-blur-sm">
            <p data-testid="plugin-empty" className="text-center text-[12.5px] text-ink-300">
              {emptyText}
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl2 border border-surface/70 bg-surface/70 shadow-card backdrop-blur-sm">
            {groupItems.map((item, index) => {
              const detail = details[item.id] ?? null
              const open = openId === item.id
              const busy = busyId === item.id
              const status = STATUS_META[item.status]
              const name = pickText(item.name, locale, item.id)
              return (
                <div
                  key={item.id}
                  data-testid="plugin-item"
                  data-plugin-id={item.id}
                  data-plugin-status={item.status}
                  className={cn(index > 0 && 'border-t border-ink-100/70')}
                >
                  <div className="flex items-center gap-2 pr-4">
                    <button
                      type="button"
                      onClick={() => handleExpand(item.id)}
                      aria-expanded={open}
                      className="flex min-w-0 flex-1 items-center gap-3 py-3.5 pl-4 text-left"
                    >
                      {item.icon !== null ? (
                        // 图标由宿主的 lpplugin:// 协议提供，直接塞 <img>
                        <img
                          src={item.icon}
                          alt=""
                          className="h-8 w-8 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        // 无图标：纯 CSS 方块占位（不引入图标库、也不猜插件内容）
                        <span
                          aria-hidden
                          className="h-8 w-8 shrink-0 rounded-lg bg-gradient-to-br from-paper-100 to-accent-soft"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2">
                          <span className="truncate text-[13.5px] font-medium text-ink-900">
                            {name}
                          </span>
                          <span
                            className={cn(
                              'shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-medium',
                              status.className
                            )}
                          >
                            {status.label}
                          </span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-300">v{item.version}</p>
                        {item.status === 'failed' && item.error !== null ? (
                          // 加载失败的具体原因：这是用户唯一能看到原因的地方，不截断
                          <p className="mt-1 break-words text-[11px] leading-relaxed text-rose-deep">
                            {item.error}
                          </p>
                        ) : null}
                      </div>
                      <ChevronDownIcon
                        size={14}
                        className={cn(
                          'shrink-0 text-ink-300 transition-transform',
                          open && 'rotate-180'
                        )}
                      />
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={item.status === 'active'}
                      aria-label={`${item.status === 'active' ? t('plugins.disable') : t('plugins.enable')}${name}`}
                      data-testid="plugin-enable"
                      data-plugin-id={item.id}
                      disabled={busy}
                      onClick={() => void handleToggle(item)}
                      className={cn(
                        'relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                        item.status === 'active'
                          ? 'border-ink-900 bg-ink-900'
                          : 'border-ink-100 bg-paper-100 hover:border-ink-300'
                      )}
                    >
                      <span
                        className={cn(
                          'absolute top-[3px] h-4 w-4 rounded-full bg-surface shadow-sm transition-all',
                          item.status === 'active' ? 'left-[25px]' : 'left-[3px]'
                        )}
                      />
                    </button>
                  </div>

                  {/* 首次启用前的行内信任确认（不用 window.confirm：那是阻塞式系统弹窗，
                      样式割裂、也无法在自动化里稳定断言） */}
                  {trustId === item.id ? (
                    <div
                      data-testid="plugin-trust"
                      className="mx-4 mb-3 rounded-xl border border-amber-200/80 bg-amber-soft px-3 py-2.5"
                    >
                      <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-amber-deep">
                        <span className="mt-[2px] shrink-0">
                          <InfoIcon size={12} />
                        </span>
                        {t('plugins.trust.desc')}</p>
                      {/* 主进程内执行是真实限制：不能承诺「插件卡死也能救回来」 */}
                      <p className="mt-1.5 text-[11px] leading-relaxed text-amber-deep/80">
                        {t('plugins.trust.blocking-note')}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void writeEnabled(item.id, true)}
                          disabled={busy}
                          className="h-7 rounded-full bg-ink-900 px-3 text-[11.5px] font-medium text-paper-100 transition-opacity hover:opacity-90 disabled:opacity-40"
                        >
                          {t('plugins.trust.allow-once')}</button>
                        <button
                          type="button"
                          onClick={() => void handleTrust(item.id)}
                          disabled={busy}
                          className="h-7 rounded-full px-3 text-[11.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:opacity-40"
                        >
                          {t('plugins.trust.allow-always')}</button>
                        <button
                          type="button"
                          onClick={() => setTrustId(null)}
                          disabled={busy}
                          className="h-7 rounded-full px-3 text-[11.5px] text-ink-300 transition-colors hover:text-ink-900 disabled:opacity-40"
                        >
                          {t('common.cancel')}</button>
                      </div>
                    </div>
                  ) : null}

                  {open ? (
                    <div
                      data-testid="plugin-detail"
                      data-plugin-id={item.id}
                      className="border-t border-ink-100/70 bg-surface/40 px-4 py-4"
                    >
                      {detail === null ? (
                        <p className="text-[12px] text-ink-300">{t('plugins.detail-loading')}</p>
                      ) : (
                        <PluginDetailBody
                          detail={detail}
                          locale={locale}
                          busy={busy}
                          onSetting={(key, value) => void handleSetting(item.id, key, value)}
                          onGrant={(permission, decision) =>
                            void handleGrant(item.id, permission, decision)
                          }
                        />
                      )}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </section>
    )
  }

  return (
    <div data-testid="plugin-settings-section" className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">{t('plugins.installed-title')}</p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleReload()}
            disabled={loading}
            className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:opacity-40"
          >
            <RefreshIcon size={12} className={cn(loading && 'animate-spin')} />
            {t('plugins.reload')}</button>
          <button
            type="button"
            onClick={handleOpenDir}
            className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
          >
            <FolderIcon size={12} />
            {t('plugins.open-dir')}</button>
        </div>
      </div>

      {loading && items === null ? (
        <div className="flex items-center gap-2 rounded-xl2 border border-surface/70 bg-surface/70 px-4 py-5 shadow-card backdrop-blur-sm">
          <SparkIcon size={14} className="text-ink-300" />
          <p className="text-[12.5px] text-ink-300">{t('plugins.loading')}</p>
        </div>
      ) : listError !== null ? (
        // 不白屏：说清哪一步失败，并给一个当场可点的重试
        <div className="rounded-xl2 border border-surface/70 bg-surface/70 px-4 py-5 shadow-card backdrop-blur-sm">
          <p className="text-[12.5px] font-medium text-rose-deep">{t('plugins.list-failed')}</p>
          <p className="mt-1 break-words text-[11.5px] leading-relaxed text-ink-500">
            {listError}
          </p>
          <button
            type="button"
            onClick={() => void fetchList()}
            className="mt-3 h-7 rounded-full bg-ink-900 px-3 text-[11.5px] font-medium text-paper-100 transition-opacity hover:opacity-90"
          >
            {t('common.retry')}</button>
        </div>
      ) : (
        // 两栏：用户要求的「漫画插件 / 小说插件」的产品形态，窄屏自动堆叠
        <div className="grid gap-4 md:grid-cols-2">
          {renderGroup('comic', comicItems)}
          {renderGroup('novel', novelItems)}
          {renderGroup('catalog', catalogItems)}
        </div>
      )}
    </div>
  )
}

/* ────────────────────────────── 详情正文 ────────────────────────────── */

/** 详情区：设置项（按分组）→ 权限 → 日志。 */
function PluginDetailBody({
  detail,
  locale,
  busy,
  onSetting,
  onGrant
}: {
  detail: PluginDetail
  locale: Locale
  busy: boolean
  onSetting(key: string, value: PluginConfigValue): void
  onGrant(permission: PluginPermission, decision: 'allow' | 'deny'): void
}): JSX.Element {
  const groups = groupSettings(detail)
  // 日志倒序 + 只留 20 条：设置页是「快速核对」的地方，不是日志查看器
  const logs: PluginLogEntry[] = [...detail.logs].reverse().slice(0, 20)

  return (
    <div className="space-y-4">
      {groups.length === 0 ? (
        <p className="text-[12px] text-ink-300">{t('plugins.no-settings')}</p>
      ) : (
        groups.map((group) => (
          <section key={group.id} className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
              {pickText(group.title, locale, group.id)}
            </p>
            {group.description ? (
              <p className="text-[11px] leading-relaxed text-ink-300">
                {pickText(group.description, locale, '')}
              </p>
            ) : null}
            <div className="space-y-3 rounded-xl border border-surface/70 bg-surface/70 px-3.5 py-3">
              {group.items.map((item) => (
                <SettingRow
                  key={item.schema.key}
                  pluginId={detail.id}
                  item={item}
                  locale={locale}
                  disabled={busy}
                  onCommit={onSetting}
                />
              ))}
            </div>
          </section>
        ))
      )}

      <section className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
          {t('plugins.permissions')}</p>
        {detail.permissions.length === 0 ? (
          <p className="text-[12px] text-ink-300">{t('plugins.no-permissions')}</p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-surface/70 bg-surface/70">
            {detail.permissions.map((permission, index) => (
              <div
                key={permission.name}
                data-testid="plugin-permission"
                data-permission={permission.name}
                data-granted={permission.granted ? 'true' : 'false'}
                className={cn(
                  'flex items-center gap-2 px-3.5 py-2',
                  index > 0 && 'border-t border-ink-100/70'
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] text-ink-700">
                    {PERMISSION_LABELS[permission.name]}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-ink-300">{permission.name}</p>
                </div>
                <span
                  className={cn(
                    'shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-medium',
                    permission.granted
                      ? 'bg-green-soft text-green-deep'
                      : permission.pending
                        ? 'bg-paper-100 text-amber-deep'
                        : 'bg-paper-100 text-ink-500'
                  )}
                >
                  {permissionStateLabel(permission)}
                </span>
                {permission.granted ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onGrant(permission.name, 'deny')}
                    className="h-6 shrink-0 rounded-full px-2 text-[11px] text-ink-500 transition-colors hover:bg-rose-soft hover:text-rose-deep disabled:opacity-40"
                  >
                    {t('plugins.revoke')}</button>
                ) : permission.pending ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onGrant(permission.name, 'allow')}
                    className="h-6 shrink-0 rounded-full px-2 text-[11px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:opacity-40"
                  >
                    {t('plugins.allow')}</button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
          {t('plugins.recent-logs')}</p>
        <div
          data-testid="plugin-log"
          className="max-h-[180px] overflow-y-auto rounded-xl border border-surface/70 bg-surface/70 px-3.5 py-2.5"
        >
          {logs.length === 0 ? (
            <p className="text-[11.5px] text-ink-300">{t('plugins.no-logs')}</p>
          ) : (
            <ul className="space-y-1">
              {logs.map((entry, index) => (
                <li
                  key={`${entry.at}-${index}`}
                  className={cn(
                    'break-words font-mono text-[10.5px] leading-relaxed',
                    entry.level === 'error'
                      ? 'text-rose-deep'
                      : entry.level === 'warn'
                        ? 'text-amber-deep'
                        : 'text-ink-500'
                  )}
                >
                  [{formatClock(entry.at)}] {entry.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
