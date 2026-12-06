/**
 * @reader/core · 领域契约
 *
 * 铁律：本包是纯 TypeScript，零 DOM、零 Node API、零 Electron。
 * 只被 apps/desktop（Electron）使用；Android / iOS 是独立仓库的原生实现，不共享本包。
 * 宿主能力一律通过 Port（FileSystemProvider / RangeReader）注入。
 */

/** 挂载源类型。S0 只落地 local，其余协议共用同一 Provider 接口。 */
export type MountKind = 'local' | 'smb' | 'webdav' | 'ftp'

/** 内容判定结果 —— 用户可见的三个分类，不允许出现第四种。 */
export type BookKind = 'comic' | 'novel' | 'unsupported'

/** 容器格式。folder 指「一堆图片的目录」，image 指单张图视为单话。 */
export type BookFormat =
  | 'zip'
  | 'cbz'
  | 'cbr'
  | 'rar'
  | '7z'
  | 'folder'
  | 'pdf'
  | 'epub'
  | 'mobi'
  | 'azw3'
  | 'txt'
  | 'markdown'
  | 'html'
  | 'fb2'
  | 'docx'
  | 'tar'
  | 'cbt'
  | 'pptx'
  | 'ppt'
  | 'rtf'
  | 'mhtml'
  | 'umd'
  | 'chm'
  | 'djvu'
  | 'image'
  | 'unknown'

/** 扫描阶段，用于 UI 进度条文案（顺序即推进顺序）。 */
export type ScanPhase = 'listing' | 'probing' | 'indexing' | 'done' | 'failed'

export interface SourceRecord {
  /** 稳定 id：local 用规范化路径的哈希前缀 */
  id: string
  kind: MountKind
  /** 用户可见名称，如「下载 / 漫画」 */
  label: string
  /** local 为绝对路径，远程为 scheme://host/path */
  uri: string
  createdAt: number
  lastScanAt?: number
  /** 上次扫描使用的分类器版本；与当前实现不一致时增量缓存必须失效 */
  classifierVersion?: number
  /**
   * 跨设备逻辑名（同步用）。两台设备给同一批文件设同一个 syncKey，
   * 同一本书才会算出同一个稳定书键。缺省按 `kind:label` 推导。
   */
  syncKey?: string
}

/** 远程挂载的连接参数。凭据不进 library.json，单独加密存 credentials.json。 */
export interface RemoteMountConfig {
  /** 协议：smb / ftp / webdav */
  kind: MountKind
  /**
   * 规范化后的完整地址。新版表单由 host/share/path 生成；
   * 旧配置可能只带 uri，主进程会兼容解析。
   */
  uri: string
  /** 主机名或 IP（新版表单字段；与 uri 二选一） */
  host?: string
  /** SMB 共享名；不是完整路径 */
  share?: string
  /** 挂载根目录（不带首尾斜杠） */
  path?: string
  username?: string
  password?: string
  /** 域 / 工作组，仅 SMB 用 */
  domain?: string
  /** FTP 的 FTPS / WebDAV 的 HTTPS */
  secure?: boolean
  /** 端口；缺省按协议默认 */
  port?: number
  /** 侧栏显示名；缺省从 uri 推断 */
  label?: string
}

/** 远程连接自检结果。只返回可展示的元信息，不返回任何凭据。 */
export interface RemoteProbeResult {
  ok: true
  /** 根目录条目数（只看一层，足以验证连通 + 权限） */
  entries: number
  /** 前几个条目名，用于让用户确认「连到的是不是那个目录」 */
  sample: string[]
  elapsedMs: number
}

/**
 * 标签节点。多级标签用 parentId 串成树：parentId=null 即顶级。
 * 标签名在同一父下唯一；不同父下允许重名（显示时带完整路径）。
 */
export interface TagNode {
  id: string
  name: string
  /** 父标签 id；顶级为 null */
  parentId: string | null
  createdAt: number
}

/**
 * 合集：用户手动挑的书，或按规则自动收集的书。
 * 允许漫画与小说混搭，允许跨挂载源混搭 —— 所以成员用 bookId 而不是 sourceId+路径。
 */
export interface Collection {
  id: string
  name: string
  description: string | null
  /** 成员书 id；自动合集由规则生成后展开到这里 */
  bookIds: string[]
  /** 自动合集规则；手动合集为 null */
  rule: CollectionRule | null
  /**
   * 父合集 id；顶级为 null。
   *
   * 合集与标签一样可以多级嵌套（对标 HomuraReader 的「子书库」）：
   * 删父合集时子合集**提升到被删合集的父级**，不跟着一起消失。
   */
  parentId: string | null
  createdAt: number
  updatedAt: number
}

/** 自动合集的收集规则。扫描后按规则刷新 bookIds。 */
export type CollectionRule =
  | { kind: 'kind'; value: BookKind }
  | { kind: 'tag'; value: string }
  | { kind: 'source'; value: string }
  | { kind: 'series'; value: string }
  /** B9：同一作者的全部书 */
  | { kind: 'author'; value: string }
  /** B9：按阅读状态（想读 / 在读 / 已读 / 搁置） */
  | { kind: 'reading'; value: ReadingStatus }
  /** B9：评分不低于 value（1–5） */
  | { kind: 'rating'; value: number }

/**
 * 用户阅读状态。
 *
 * 与 `status`（连载状态，来自目录名解析）**不是一回事**：
 * `status` 是书的出版属性，`readingStatus` 是「我读到哪一步了」。
 */
export type ReadingStatus = 'unread' | 'reading' | 'finished' | 'paused'

/**
 * 书架显示格式（规格 v2.3，六档）。
 *
 * 平铺 / 目录都是网格，只是目录按文件夹分组；列表、书脊、封面流、爆炸视图
 * 各自独立。封面流与爆炸视图在 P3 之前只显示入口、不允许选中。
 */
export type ShelfFormat = 'flat' | 'folder' | 'list' | 'spine' | 'coverflow' | 'exploded'

/**
 * 3D 书库画质档（P3 规格 7.4）：只影响纹理尺寸与每帧纹理加载数。
 *
 * `medium` 是默认：低配机降 `low` 不至于糊成一片，高配机升 `high` 才有收益。
 */
export type ShelfSceneQuality = 'low' | 'medium' | 'high'

/**
 * 爆炸书库的聚合维度（P3 规格 4.3.4 / 7.4）。
 *
 * `auto` 默认跟随当前筛选：有标签按标签、有合集按合集，否则按目录。
 */
export type ExplodedGroupBy =
  | 'auto'
  | 'directory'
  | 'tag'
  | 'collection'
  | 'author'
  | 'series'


/**
 * 漫画阅读方向。
 *
 * - `ltr` / `rtl`：左右翻页（日漫 rtl、欧美/国漫 ltr）
 * - `ttb`：竖向无极滚动 = **现有行为**，所以它是默认值，老用户升级后观感不变
 */
export type ReaderDirection = 'ltr' | 'rtl' | 'ttb'

/**
 * 小说排版方向。
 *
 * `vertical` 是「左对齐纵向排版 + 章节标题吸顶」，**不是**日文纵排（writing-mode）。
 * 与漫画的 `'ttb'` **刻意不共用字面量** —— 两者同名不同义（漫画 ttb 是滚动方向，
 * 小说 vertical 是排版方向），字面量一重叠，界面上「方向」这个名字最容易被误传，
 * 传错了还看不出来（两个视图各自解释，都不报错）。
 * - `vrtl`：真·竖排（`writing-mode: vertical-rl`），字沿竖轴、列从右向左。
 *   与 `vertical`（横排 + 标题吸顶）不是一回事，所以另起一个值，
 *   不去改 `vertical` 已落盘的含义。
 */
export type NovelDirection = 'ltr' | 'vertical' | 'rtl' | 'vrtl'

/**
 * 兼容旧调用点的别名。新代码统一用 `ShelfFormat`。
 * P3 完成后删除。
 */
export type DirectoryLayout = ShelfFormat

/**
 * 封面尺寸模式（REQ-18）。
 *
 * - `uniform`（默认）：所有封面按同一比例（2:3）裁切填满，整架书视觉齐整；
 * - `firstPage`：卡片封面框按第一页真实比例撑开，封面完整显示、不裁切，
 *   不同原始比例的书高度自然不同。
 *
 * 两者都是**全局**设置：用户在设置页切一次，整架书立刻跟着变。
 */
export type CoverSizeMode = 'uniform' | 'firstPage'

/**
 * 左右翻页动画（只对横向翻页生效；上下滚动不走这里）。
 *
 * - `none`：直接切到下一页（最省性能，老设备可选）；
 * - `slide`：整页横向滑动，下一页从翻页方向进入（ltr/rtl 自动分左右）；
 * - `fade`：淡出旧页、淡入新页（不产生横向位移）；
 * - `simulate`：在滑动的基础上叠一层 3D 透视与明暗过渡，模拟纸页翻起的观感。
 */
export type PageTurnAnimation = 'none' | 'slide' | 'fade' | 'simulate'

export const PAGE_TURN_ANIMATIONS: readonly PageTurnAnimation[] = [
  'none',
  'slide',
  'fade',
  'simulate'
] as const

/** 排序方向。 */
export type SortDirection = 'asc' | 'desc'

/** Provider 返回的目录项。远程源同样用它，禁止泄漏各协议自己的对象。 */
export interface ProviderEntry {
  /** 全局唯一资源定位符，直接交给 provider.readRange 使用 */
  uri: string
  /** 相对挂载根的路径，用于展示与排序（统一用 / 分隔） */
  relPath: string
  name: string
  size: number
  /** epoch ms */
  mtime: number
  isDir: boolean
}

export interface BookProgress {
  /** 0..1000 的千分比，跨端唯一进度标尺 */
  permille: number
  /** 漫画页码；小说为 chapterIndex */
  pageIndex: number
  /** 小说用：章内偏移，漫画恒为 0 */
  charOffset: number
  updatedAt: number
}

export interface BookItem {
  /** 稳定 id：sourceId + relPath 的哈希 */
  id: string
  sourceId: string
  uri: string
  relPath: string
  title: string
  format: BookFormat
  kind: BookKind
  /** 0..1，< 0.7 时 needsConfirm=true 且书架打「待确认」角标 */
  confidence: number
  needsConfirm: boolean
  /** 判定依据，UI 详情页展示，便于用户理解为什么这么分 */
  evidence: string[]
  /** 用户手动改判过则为 true，此后自动结果不得覆盖 */
  overridden: boolean
  /**
   * 改判前的自动判定结果，供「恢复自动判定」还原。
   * 只在 overridden=true 时有意义；旧库缺该字段时由下次扫描补上。
   */
  autoKind?: BookKind
  sizeBytes: number
  mtime: number
  /**
   * 相对挂载根的目录路径（`/` 分隔，根目录为空串）。
   * 书架按它还原「挂载时的原目录结构」：benzi 下的 100/60/cos 就是分组，
   * xs 下的一级目录就是系列。空串表示直接挂在源根下的单本书。
   */
  groupPath: string
  /** 用户标签，可多个。自动判定永远不写这个字段。 */
  tags: string[]
  /** 关联的标签 id（多级标签）；与 tags 并存：tags 存可读名，tagIds 存引用 */
  tagIds: string[]
  /** 作者：EPUB 扫描时读 OPF 的 dc:creator，其余可手填 */
  author: string | null
  /** 系列 / 合集名：默认取直接父目录名，可手改 */
  series: string | null
  /**
   * 连载状态（如「完结」「连载中」）。
   *
   * 由「目录名正则识别」从原始目录名里解析出来（`parseFolderName`）；
   * 没有规则 / 规则没捕获 / 旧快照缺字段时为 null。
   */
  status?: string | null
  /**
   * 这本书的目录名是否被用户正则成功解析（`folderNamePattern`）。
   *
   * 只用于显示层判断「series 是解析出来的合集名，还是普通的父目录名」：
   * 目录分组标题不能拿普通父目录名去覆盖真实的下一级目录名。
   */
  folderNameParsed?: boolean
  /** 系列内序号（卷号），用于系列视图排序；未知为 null */
  seriesIndex: number | null
  /** 已知页数；未知为 null（扫描阶段不强行解包全部页面） */
  pageCount: number | null
  /** 首图缓存的本地绝对路径；null 表示尚未抽取 */
  coverPath: string | null
  /**
   * 自定义封面的设置时间（epoch ms）；undefined / null = 用原封面。
   *
   * 用户选一张本地图片当封面时写入；文件落在 `<coversDir>/<id>.custom.<ext>`，
   * `lpcover://` 协议**优先**返回它。恢复原封面只需删掉那个文件并清掉本字段 ——
   * 不碰挂载源、不重新解包，离线也能瞬间还原。
   *
   * 兼作渲染层 URL 的缓存穿透参数：同一个 `<img src>` 换了文件 Chromium 不会重拉。
   */
  coverCustom?: number | null
  /** 用户收藏；扫描器永远不写这个字段，重扫必须保住。undefined = 未收藏（老数据）。 */
  favorite?: boolean
  /** B9：归档（从主书架隐藏，不删除文件，也不影响阅读进度） */
  archived?: boolean
  /** B9：个人评分 1–5；null / undefined = 未评分 */
  rating?: number | null
  /** B9：书评 / 短评 */
  review?: string | null
  /** B9：阅读状态；undefined = 未设置（按进度推断为想读 / 在读） */
  readingStatus?: ReadingStatus
  /** B9：手动排序序号（升序）；null = 未手工排过 */
  manualOrder?: number | null
  /**
   * 封面的宽高比（宽 / 高，REQ-18）。
   *
   * 「按第一页大小」模式要用它决定卡片高度。三个取值语义不同：
   *  - `undefined`：这个版本的快照里还没有这个字段（v5 及更早）；
   *  - `null`：已知但拿不到（封面解不开 / 还没抽出来）→ 界面回退 2:3；
   *  - 正数：封面第一页的原始宽高比。
   *
   * 之所以区分「没有」与「拿不到」：前者是**迁移问题**（补齐即可），
   * 后者是**内容问题**（再重扫一次也拿不到），两者不该走同一条补救路径。
   */
  coverAspect?: number | null
  addedAt: number
  progress: BookProgress | null
  /**
   * 跨设备稳定书键（`bookSyncKey(source.syncKey, relPath)`）。
   * 由持久层在读写时补齐；渲染层只用于调试展示，不参与业务判断。
   */
  syncKey?: string
  /**
   * 用户可编辑字段最后一次变更时间（收藏 / 改判 / 元信息 / 自定义封面）。
   * 同步冲突按它比新旧；扫描器永远不写。
   */
  userUpdatedAt?: number
}

export interface ScanProgress {
  sourceId: string
  phase: ScanPhase
  scanned: number
  total: number
  currentPath: string
  counts: { comic: number; novel: number; unsupported: number; pending: number }
  /**
   * 最近一次分批落库的只读插桩（扫描器每批 commit 后带一次）。
   * 用于量「每批落库间隔」与「落库耗时」，不写书库、不影响扫描逻辑。
   */
  commit?: ScanCommitInfo
}

export interface ScanCommitInfo {
  /** 本批写入的书数 */
  batchSize: number
  /** 本批写入的书 id（渲染层据此只拉变化行，不再整库重拉） */
  changedIds: string[]
  /** 本批 upsertBooks 耗时（ms） */
  durationMs: number
  /** 距上一批落库的间隔（ms）；首批为 null */
  sincePreviousMs: number | null
  /** 本批完成时刻（epoch ms） */
  at: number
}

export interface ScanResult {
  sourceId: string
  scanned: number
  comic: number
  novel: number
  unsupported: number
  pending: number
  elapsedMs: number
  /** 目录不可读等「部分成功」情况，UI 需提示但不阻断 */
  warnings: string[]
}

/** 一次阅读会话的输入，shelf_ui 交给渲染内核的唯一载荷。 */
export interface ReadingSession {
  book: BookItem
  theme: ReaderTheme
}

export type ReaderTheme = 'light' | 'sepia' | 'dark'

/** 图片页载荷，跨 IPC 只传字节 + MIME，不传文件系统句柄。 */
export interface PageBlob {
  data: Uint8Array
  mediaType: string
}

export interface PageMeta {
  index: number
  byteSize: number
  mediaType: string
}

/** 分类器的结构化输出。evidence 必须是人能读懂的中文短语。 */
export interface Classification {
  kind: BookKind
  format: BookFormat
  confidence: number
  evidence: string[]
  /** 顺带得到的页数（zip 图片数 / pdf 页数 / epub spine 数），unknown 为 null */
  pageCount: number | null
  /** 顺带读到的作者（EPUB OPF / ComicInfo Writer），其余为 null */
  author?: string | null
  /** 顺带读到的书名（EPUB dc:title / ComicInfo Title）；没有则继续用文件名 */
  title?: string | null
  /** 顺带读到的系列名（calibre:series / ComicInfo Series） */
  series?: string | null
  /** 系列内卷号（calibre:series_index / ComicInfo Number） */
  seriesIndex?: number | null
}

/**
 * 用户可编辑的书目信息。
 * 标签是「多对多」——一本书可以打多个标签；作者与系列是单值，系列另有卷号。
 * 扫描器永不覆盖这些字段（与 overrides 同理：用户写下的东西不由自动判定改写）。
 *
 * tagIds 指向 TagNode.id（多级标签树里的节点）；tags 保留可读名，
 * 供「还没建标签节点」的旧数据和快速展示使用。
 */
export interface BookMetaPatch {
  tags?: string[]
  tagIds?: string[]
  author?: string | null
  series?: string | null
  seriesIndex?: number | null
  /** B9：个人评分 1–5；null = 清除 */
  rating?: number | null
  /** B9：书评；空串 / null = 清除 */
  review?: string | null
  /** B9：阅读状态；null = 恢复「按进度推断」 */
  readingStatus?: ReadingStatus | null
}

/** 书架的排序口径。天然序（relPath）永远是最后的 tie-break。 */
export type ShelfSortKey =
  | 'recent'
  | 'title'
  | 'added'
  | 'size'
  | 'pages'
  | 'author'
  | 'series'
  /** B9：用户手动拖拽的顺序；方向键对 manual 不生效 */
  | 'manual'

/**
 * 跨本连续阅读的范围（REQ-05.8）。
 *
 * - `group`（默认）：读完一本只在本**分组**内继续。目录视图的心智是「我在这个
 *   文件夹里」，跳去另一个目录会打断沉浸 —— 到本组末尾时提示「本目录已读完」。
 * - `queue`：在整个队列（当前视图的排序结果）内继续。
 *
 * 与视图模式无关，是**全局**设置：切换后立即生效。
 */
export type ContinuousScope = 'group' | 'queue'
