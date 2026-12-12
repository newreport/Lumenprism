# 架构（as-built）

> 本文描述**代码现在是什么样**，不是设计愿望。改动涉及分层、存储或跨层契约时先读这里。
> 一页速览：[README](../README.md)；历史设计与需求见 [docs/README](README.md) 里的批次文档。

## 1. 两层 Electron 进程 + 一层纯内核

```
┌─────────────────────────────────────────────────────────────┐
│ packages/core  @reader/core    纯 TS：零 DOM、零 Node、零 Electron │
│   解析 / 判定 / 分页 / 进度 / 排序 / 方向 / 命名 / 地址             │
└───────────────▲─────────────────────────▲───────────────────┘
                │ 纯函数与类型              │ 同一套类型
┌───────────────┴─────────────┐  ┌─────────┴───────────────────┐
│ apps/desktop  main（Electron）│  │ apps/desktop  renderer（React）│
│   fs / net / 凭据 / 插件宿主    │  │   UI / 布局 / 手势 / 渲染       │
└───────────────▲─────────────┘  └─────────▲───────────────────┘
                │        shared/ipc.ts 通道契约 │
                └───────── preload（window.reader）──────────────┘
```

关键约束：**core 不认识 Electron，renderer 不认识 fs**。
桌面端要读文件、连 SMB、解 ZIP，一律回到 main；渲染层只拿「已经算好丢过来的」数据。

> 本仓库只做 Windows 桌面端。Android 与 iOS 不在这里，也没有对应的代码、构建或目录约定；数据库表结构见 [SCHEMA.md](SCHEMA.md)。

## 2. 目录与职责

### packages/core/src（纯内核，82 个文件）

| 目录 | 职责 |
| --- | --- |
| `types.ts` | 领域契约：`BookItem` / `SourceRecord` / `ScanProgress` / `Collection` / `TagNode` … |
| `provider.ts` | 三个 Port：`FileSystemProvider` / `RangeReader` / `PageSource` |
| `archive/zipDirectory.ts` | ZIP 中央目录流式解析（Range 读，不整包下载） |
| `archive/tarDirectory.ts` | TAR / CBT 头解析（ustar / GNU longname / pax / base-256），自然序图片条目，限 20000 条 |
| `sources/` | ZIP / 图片目录 / EPUB / MOBI / TAR / UMD → 统一 `PageSource` |
| `classify/bookClassifier.ts` | 漫画 / 小说 / 不支持 的证据打分管线；B11 起嗅探 TAR / DjVu / CHM / UMD / RTF / MHTML / OLE |
| `novel/` | EPUB（OPF / NCX，含 `.kepub.epub`；EPUB3 Media Overlays 解析 SMIL 段落与音频时钟）/ TXT / Markdown（块级渲染 + 标题切章）/ 文本 ZIP / PalmDOC / PPTX / RTF / MHTML / UMD，编码探测、切章、HTML→块 |
| `mobi/` | PalmDOC 解码、记录表、图片、EXTH；`novel/mobiNovel.ts`（BOOKMOBI）与 `novel/palmDocNovel.ts`（TEXtREAd）分别接小说链路 |
| `image/enhance.ts` | waifu2x 算法后端（降噪 / 放大） |
| `comic/imageSize.ts` | 漫画页尺寸只读文件头解析：JPEG SOF、PNG IHDR、GIF、WebP（VP8 / VP8L / VP8X）、BMP；不解码像素 |
| `util/` | 自动阅读节奏、自然排序、进度换算、阅读上下限、书架布局与排序、目录名正则、远程地址 |
| `util/readerDirection.ts` | 手势与翻页方向的纯规则：点击分区（30/40/30）、跟手拖拽门槛、甩动速度（窗口取平均）、窄窗口单页、边缘判定（静置 / 用户主动操作才算「离开过边缘」） |
| `util/flowLayout.ts` | 长文档跳页后的逐帧落位校正（未渲染页只有估算高度，第一落点会偏） |
| `util/shelfSceneLayout.ts` | 3D 书库纯布局：封面流可见窗口与平面位姿、书堆黄金角螺旋、炸开偏移、无 WebGL 时的矩形树图；确定性、无重叠、数量守恒，20,000 元素预算内 |
| `bookmarks.ts` | PDF 页书签的规范形 / 去重 / 上限 / 印刷页码标签 |
| `importer.ts` | 拖拽导入的纯规则：能收的扩展名、重名让路、结果话术、「在不在书库里」 |
| `theme.ts` | 10 套主题色 + 明暗 / 纯黑 / 跟随系统的 token 定义 |
| `viewer/viewerKernel.ts` | 页序列状态机：预加载窗口、缩放、进度 |
| `sync/types.ts` / `sync/keys.ts` / `sync/merge.ts` | 跨设备同步契约：载荷结构、稳定书键（cyrb128）、LWW + 墓碑合并；纯函数，多台安装共用同一套规则（见 `SCHEMA.md` §5） |

### apps/desktop/src/main（Electron 主进程，61 个文件）

| 模块 | 职责 |
| --- | --- |
| `index.ts` | 生命周期、窗口、`lpcover://` / `lpplugin://` / `lpaudio://` / `lpcomic://` 协议、依赖装配（唯一知道所有服务怎么拼的地方） |
| `ipc/` | `ReaderApi` → `ipcMain` handler，按域分文件：`sources`（远程段，2026-12 已解冻）/ `library` / `settings` / `reading` / `sync` / `data` / `window` / `ingest`；参数最后一道校验在 `shared.ts`；异常转可读中文 |
| `ipc/ingest.ts` | 拖拽导入 + 运行日志（新加的「与外部世界的杂务」放这里，不混进挂载域） |
| `sync/webdavClient.ts` | 极简 WebDAV：GET/PUT 字节流、MKCOL、DELETE、`If-Match` 条件写、超时与中文错误 |
| `sync/syncService.ts` | 同步编排：导出本地状态 → 下载合并 → 应用 → gzip 回写；412 重拉重试；自动同步计时 |
| `store/libraryStore.ts` | 书库业务规则（增删改、进度、覆盖表、schema 版本）；`listBooks()` 缓存 `compareForShelf` 排序数组，写入口只失效缓存 |
| `store/sqliteStore.ts` | SQLite 持久层：行 ↔ 内存对象映射、ABI 选择、WAL |
| `store/settingsStore.ts` | 偏好读写与清洗（枚举白名单、数值夹紧） |
| `store/dataRoot.ts` / `cacheRoot.ts` | 数据根 / 缓存根的解析、指针写入、便携判定 |
| `store/credentialStore.ts` | 远程凭据，走系统安全存储，不落明文 |
| `store/migrateStore.ts` | 数据目录搬迁（复制 → 校验 → 切指针） |
| `store/runtimeLog.ts` | 运行日志：主进程 console 接到 `<userData>/logs/main.log`，2MB 轮转，内存留最近 500 行；渲染进程的报错经 `log:write` 汇入同一文件 |
| `library/scanner.ts` | 增量扫描编排、暂停 / 放弃、判定版本、0 字节占位防护；v9 起把 EPUB / ComicInfo 元数据落到书目 |
| `classify/comicInfo.ts` | CBZ/ZIP 内 `ComicInfo.xml` 解析（Title / Series / Number / Writer），限 512KB，坏条目不影响扫描 |
| `library/health.ts` | 书库体检纯函数：重复分组、缺文件、元数据缺口、空文件与不支持项；只报告不删除 |
| `library/readerService.ts` | 打开书 → `PageSource` 会话、按页取图；支持 `TransientBookSource`（远程书库临时书） |
| `library/novelService.ts` | 小说会话：章列表、章正文、图片资源；同样支持临时书；CHM / 旧版 PPT 走整包读取分支（64MB 上限） |
| `library/chmNovel.ts` / `pptNovel.ts` | CHM（`chmkit`，HTML 页 + 目录，脚本剥离）与旧版 PPT（`ppt-to-text`，仅文字）解析 |
| `library/djvuPageSource.ts` / `pngEncode.ts` | DjVu WASM 页源（Range 懒取页，150dpi RGBA→PNG）与纯 `node:zlib` PNG 编码 |
| `comic/comicSizeService.ts` / `comicSizeWorker.ts` | 漫画页尺寸后台预解析：`pages.open` 时先算进度前后各 16 页、再补全书；主进程只按 Range 读文件头（ZIP 流式解压到够用即停），解析放进 `worker_threads`；每 8 页批量写 `comic_page_sizes`。`pages:sizes` 一次返回整本尺寸数组，没算完的项为 `null` |
| `library/transientBooks.ts` | 书库之外的书（远程缓存）解析口：`getBook` / `providerFor` / `notePageCount` |
| `library/fileOps.ts` | 文件级操作：删除 / 改名 / 移动（含批量） |
| `library/importer.ts` | 拖拽导入：拷进本地书库目录并重扫（同名同大小跳过、同名不同大小让路、不覆盖带进度的旧文件） |
| `opds/` | 网络书库：OPDS/Komga/Kavita/LANraragi/Suwayomi 浏览、下载队列、远程书缓存（`remote-books`）、进度回写 |
| `opds/opdsServer.ts` | B12 只读 OPDS 服务端：默认关闭、默认 `127.0.0.1:8787`；绑 `0.0.0.0` 强制 Basic 口令；导航 / acquisition / 原文件 Range / 封面 |
| `audio/audioTrackService.ts` | B12 本地音轨侧车（`audio-tracks.json`）：只存路径与元数据，不进 SQLite BLOB；`lpaudio://track` 按 Range 读真实文件，`lpaudio://epub` 读 EPUB 内音频 |
| `tts/ttsService.ts` | B12 TTS：系统语音仍走渲染层，Edge TTS 用 `msedge-tts`，OpenAI 兼容走 `/audio/speech`；key 只从 `credentialStore` 取，单段 1800 字上限 |
| `kosync/kosyncService.ts` | B12 KOReader kosync：`partialMD5` 算文档哈希、Basic 密码取 MD5、pull/push 与时间戳冲突判定 |
| `notes/notesExportService.ts` + `notes/htmlPdf.ts` | B12 笔记导出：Obsidian 写 `<库>/Lumenprism/<书名>.md`，Notion 走父页面 blocks；PDF 用隐藏窗口 `printToPDF` |
| `library/sourceRegistry.ts` | 挂载源在 store / provider 缓存 / 凭据之间的注册与注销 |
| `covers/` | 封面缩略图（WebP 离屏转码）、远程第一页缓存 |
| `providers/localProvider.ts` | 本地目录 Provider |
| `providers/remoteFactory.ts` + `providers/remote/` | SMB / FTP / WebDAV Provider（含 SMB NTLMv2 补丁、WebDAV/FTP Range 读） |
| `plugins/` | 清单校验、沙箱、安装 / 卸载、权限、宿主 API、waifu2x 限额 |

### apps/desktop/src/renderer（React，200 个文件）

| 目录 | 职责 |
| --- | --- |
| `App.tsx` | 外壳：只装配 `AppShell` / `OverlayHost`。阅读器与设置页走 `React.lazy`，首帧只解析书架 |
| `features/shell/` | P0 新壳层：`AppTitleBar`（48px）/ `AppRail`（一级 5 项）/ `AppSubSidebar` + `sub/*`（二级栏）/ `AppShell`（路由渲染、书架常驻保留滚动）。旧 `AppSidebar` 已删除 |
| `features/library/LibraryWorkspace.tsx` | 书库主体：页头 / 筛选条 / 四视图网格；旧 `components/Toolbar.tsx` 已删除，入口拆到 `LibraryHeader` / `LibraryFilterBar` / `LibraryMoreMenu` |
| `features/library/shelf-scene/` | 3D 书库：`SceneHost` 统一写 `data-lp-shelf-scene=ready\|fallback\|off`，只有画布 `onCreated` 首帧建立后才 ready；收口 WebGL2 / 上下文丢失 / 帧时间降级。`CoverFlowCanvas` / `ExplodedCanvas` 都由 `React.lazy` 动态加载 three.js，几何只读 `@reader/core` 的 `layoutCoverFlow` / `layoutClusters` / `explodeOffset`；`coverTextures` 负责封面纹理 LRU 与按 quality 档位取尺寸，`explodedGroups` 是画布与 DOM 树图共用的分组 / 维度 / 搜索匹配来源。无 WebGL 或降级时封面流回网格、爆炸回 `ShelfTreemap` DOM 树图；`ShelfExplodedView` 保留维度切换 / 搜索淡化 / Esc，与画布语义一致 |
| `store/slices/route.ts` + `scope.ts` | 单一导航真值：`Route` 6 种（library+scope / continue / notes / stats / reader / settings）；`view` 只作兼容镜像 |
| `SettingsView.tsx` | 设置页骨架：桌面左 dock + 右 6 组 29 叶瀑布流，窄屏横向 chip + 单叶；叶子懒挂载 |
| `store/appStore.ts` + `store/slices/` | zustand：壳只剩组合，状态按 slice 拆（`library` / `sources` / `scan` / `session` / `progress` / `preferences` / `organization` / `enhance` / `toast`） |
| `components/` | 书架网格 / 列表 / 目录卡、右键菜单、各类对话框、设置分区 |
| `features/reader-shell/` | 阅读器共用外壳：`ReaderTopBar`（固定槽位）/ `ReaderBottomBar` / `ReaderPanelHost`（320px 停靠面板 + `tabs` / `activeTab` / `pinned` / `footer`）/ `ComicThumbGrid`（4 列虚拟缩略图）/ `ReaderMoreMenu`；三态写 `data-lp-reader-chrome=immersive\|tools\|panel`。漫画 / PDF 左面板五页签、小说左面板三页签（无缩略图与页书签），右面板按格式分别为漫画「显示 / 识别 / 增强」、小说「显示 / AI / 词典 / 朗读」+「⋯」导图 / 翻译、PDF「显示 / 批注 / 整理 / 工作流」；各格式在自身组件内挂载宿主 |
| `reader/ReaderView.tsx` | 阅读器外壳：顶栏、进度、目录抽屉、自动阅读、跨本连读；按格式分派给子阅读器 |
| `reader/novel/NovelReader.tsx` | 小说引擎：连续滚动 + 按页翻页、章缓存窗口、自动阅读、边缘判定、TTS 接线 |
| `reader/novel/NovelReaderChrome.tsx` | 小说纯视图：顶栏、翻页浮条、Aa 设置面板、右键朗读菜单（状态全部靠 props 传入） |
| `reader/novel/NovelChapter.tsx` / `NovelToc.tsx` | 章节正文渲染、目录抽屉 |
| `reader/novel/novelTheme.ts` / `useNovelTts.ts` | 主题 token 与排版选项、朗读控制器 |
| `reader/comic/ComicScrollReader.tsx` | 漫画纵向连续（`ttb`，唯一支持自动阅读的形态） |
| `reader/comic/ComicPagerReader.tsx` | 漫画横向翻页（`ltr` / `rtl`，含双页与仿真卷页） |
| `reader/PdfReader.tsx` | PDF 按页渲染（虚拟列表 + 跳页落位校正）；左右 `ReaderPanelHost` 停靠列、SVG 矢量标注层、内部链接层、前进 / 后退历史、页面编排与工作流入口挂在这里 |
| `reader/pdf/` | 可复用内容组件（`PdfSidePanel` 的目录 / 缩略图 / 书签 / 批注 / 搜索段、`PdfRightPanel`）、pdf.js 目录解析（`pdfOutline`）、按需渲染的缩略图（`PdfThumbnail`）、按书持久化的页书签（`usePageBookmarks`）、多标签栏（`PdfTabsBar`）、页面编排弹窗（`PdfOrganizeDialog`）、打印 / 图片 / Markdown / 插入 / 压缩工作流弹窗（`PdfWorkflowDialog`） |
| `main/library/pdfTools.ts` | `PdfToolService`：`pdf-marks.json` 标注侧车；编排 / 标注 / Markdown / 图片 / 插入 / 保守重写副本都写到 `exports/`；原 PDF 永不改写。图片导出按页流式写盘，Markdown 先抽文字层再去页眉页脚；`pdf-lib` 不做真正线性化，结果里 `linearized` 恒为 `false` |
| `reader/comic/comicPageSource.ts` | 原图 `lpcomic://` 地址、缓存世代、增强结果接入；增强 / OCR 才 `fetch` 协议字节 |
| `reader/shared/autoRead.tsx` / `useContinuousReading.tsx` / `pageTurnFx.ts` | 自动阅读、连读边界提示、翻页动画实现 |
| `reader/shared/useReadingSession.ts` | 阅读时长心跳：可见时每秒累计、60 秒结算、隐藏/卸载补报（<5 秒碎片丢弃） |
| `components/DropImportZone.tsx` | 拖拽导入蒙层：挂在应用根上（阅读器里也生效），松手走 `library.importPaths` |
| `components/LogSection.tsx` | 设置页「运行日志」段：看尾部 / 导出 / 清空 / 只看警告 |
| `lib/runtimeLogBridge.ts` | 界面 console.error / warn / 未捕获异常 → 主进程日志（限流 40 条/秒） |
| `lib/` | 纯前端小工具：格式化、分组折叠、标签树、视图尺寸、封面展示、远程表单 |
| `shared/`（`apps/desktop/src/shared`） | `ipc.ts` 通道契约、`i18n/` 文案、`pluginApi/` 插件面向 UI 的类型 |

### 启动链路（`main/index.ts` 的 `bootstrap()`，按顺序）

| 步骤 | 做什么 | 阻塞首帧？ | 规矩 |
| --- | --- | --- | --- |
| 1 | 运行日志装上（异步队列写盘，不等待） | 否 | 最先装，下面每一步都留痕 |
| 2 | 解析数据根、缓存根（只读指针 + 建两个目录） | 是，毫秒级 | 只读指针，不改写 |
| 3 | 旧封面一次性迁移（`migrateLegacyCoversOnce`） | 是，**首次**百毫秒到秒级；之后只 stat 一个标记 | 已有的跳过、缺的硬链接、有失败不落标记下次增量补；**禁止**在这里做无条件全量复制 |
| 4 | 建服务、注册 IPC 与协议（纯内存装配） | 是，毫秒级 | — |
| 5 | 插件目录播种 + `pluginManager.init()` | 是，当前 7 个内置插件约 100–200 ms | 注释里的「activate 可能卡几十秒」是潜在风险；要改成窗口后异步，必须同时给渲染层补「插件列表刷新」通知 |
| 6 | `createMainWindow()` → `loadFile` → `ready-to-show` | — | 打 `[startup] 窗口首帧就绪` |
| 7 | 窗口后：历史封面压缩（3 s 后）、分类器落后补扫（2.5 s 后）、自动同步首次运行（开启后 8 s） | 否 | 失败只 warn |

`[startup] 主进程装配完成` / `[startup] 窗口首帧就绪` 两行日志（ms）是排查「启动慢」的第一手依据；
2026-12-01 实测同一份 3677 张旧封面的数据：修前 10.2 s，修后首次 1.2 s、之后 0.5 s。
单实例：第二次双击在窗口未建时不再静默丢弃，而是等窗口出现后恢复并聚焦。

## 3. 一次请求怎么走

```
renderer 组件
  └─ window.reader.xxx(...)            （preload 暴露的唯一入口，contextIsolation 开启）
      └─ ipcRenderer.invoke(IPC.channel)
          └─ main/ipc/<域>.ts handler（参数校验 → 调服务）
              └─ LibraryStore / Scanner / ReaderService / NovelService / CoverService
                  └─ FileSystemProvider（本地 or 远程）
                      └─ RangeReader（ZIP 只读需要的字节区间）
```

- **通道名只写在 `shared/ipc.ts`**，两侧都 import 常量，不允许硬编码字符串。
- 主进程 handler 统一 `try/catch`，把异常变成一条面向用户的中文 message；主进程不允许因为 IPC 抛异常而崩。
- 进度类结果（扫描 / 数据迁移）走 `webContents.send` 推送，不阻塞 IPC 返回。

## 4. 存储

| 内容 | 位置 | 说明 |
| --- | --- | --- |
| 书库 / 标签 / 合集 / 进度 | `<数据目录>/lumenprism.db` | **SQLite 是生产唯一真值**，业务规则仍在 `LibraryStore`，`sqliteStore` 只做映射 |
| 设置偏好 | `<数据目录>/lumenprism.db`（app_meta） | 清洗在 `settingsStore.sanitizeSettings`，IPC 白名单漏字段 = 改了不生效 |
| 封面 / 远程页缓存 | `<缓存根>/covers`、`<缓存根>/remote` | 可再生；可独立迁到别的盘 |
| 页书签 | `<数据目录>/lumenprism.db`（`page_bookmarks` 表） | 按书、按页唯一，500 条/本；删书 / 移出书库级联清理 |
| 备份 / 快照 | `<数据目录>/backups/*.zip` | 只含 `lumenprism.db` 一致性快照 + 封面 + manifest；挂载源原文件与 `.display` 缓存不进包；恢复暂存 `<数据目录>/.restore`，启动前原子替换 |
| 运行日志 | `<userData>/logs/main.log`（轮转留一代 `main.1.log`） | 排障用；设置页可导出；不随数据目录迁移 |
| 数据根指针 | `<程序目录>/bootstrap.json` | 只存 `dataDir`；迁移只改指针，不删旧目录 |
| 一次性迁移标记 | `<缓存根>/.legacy-covers-migrated.json`、`<缓存根>/covers/.compact-v3` | 存在即跳过；标记在 covers **外**或以点开头，不会被当成封面 |

数据根解析优先级：`LUMENPRISM_DATA_DIR` → 程序目录 `bootstrap.json` → `<userData>/bootstrap.json`（当前 `%APPDATA%\Lumenprism`，见 [STORAGE.md §九](STORAGE.md) 的路径变更说明）→ 程序目录 `data/`。
SQLite 的 17 张表、迁移六步与缓存策略见 [STORAGE.md](STORAGE.md)；表结构本身（`sqliteStore.ts` 为真值、[schema.sql](schema.sql) 为镜像，改 DDL 必跑 `verify:schema`）见 [SCHEMA.md](SCHEMA.md)。JSON 快照（`library.json` / `progress.json` / `settings.json`）只在开启调试镜像时落盘。

`better-sqlite3` 是原生模块：**一个 .node 只能对应一个 ABI**。Node 测试进程用 `.tmp/native/better_sqlite3-node.node`，Electron 用打包前由 `npm run sqlite:electron` 换好的预编译产物。跑 `verify:*` 前不要混。

## 5. 不可破坏的契约

| 契约 | 内容 |
| --- | --- |
| 方向命名 | `ttb` = 上下滚动、`ltr` = 从左向右、`rtl` = 从右向左。纵向走 `ComicScrollReader`，横向走 `ComicPagerReader`；rtl 在数据层反转页序，不能用 CSS `direction` 凑 |
| 漫画页地址 | 原图统一 `lpcomic://page/{bookId}/{index}?v={体积}-{mtime}-{页数}`，只接受书库或临时书里登记过的 `bookId`，不接受路径；响应 `Content-Type` 由主进程按文件头判定。协议用 `v` 与 ETag 强校验（`Cache-Control: no-cache`，不再用 `max-age=60`），文件替换后旧地址不会命中旧字节。`pages:get` 只作兜底，增强 / OCR 需要字节时才 `fetch` 协议地址 |
| 漫画页尺寸 | `comic_page_sizes(book_id, page_index, width, height, revision)` 是持久真值，`revision` 跟书文件体积 / mtime / 页数一致；扫描发现文件替换或读取时 revision 对不上，整本作废重算。主进程只读文件头、不在渲染层解码取比例；`pages:sizes` 未算完的项返回 `null`，渲染层回退 `decodeAspect`。虚拟列表总高**禁止 CSS 过渡**：总高只该在测量后立即生效，过渡会把首帧旧总高补间到真实值 |
| 小说左右翻页 | 多列排版几何必须满足「列宽 + 列间距 = 视口宽」：列容器宽度严格等于 `视口宽 − 48`，左右各 24px 页边、列间距 48。列容器一旦被拉宽，列步长就比视口宽多 24，每翻一页正文右移 24px（2026-11-29 修的就是这个）。翻页用舞台 `transform: translate3d(-p * 视口宽)`，不用 `scrollLeft`（末列右缘不含右侧页边，会被夹紧）。页数 = `ceil(列内容宽 / 视口宽)` |
| 自动阅读 | 只有 `ttb` 有「平滑滚到下一页 → 距末尾 ≤3 页预读下一本 → 无缝切书」；`ltr`/`rtl` 只按页翻，末页停住 |
| 缩放步长 | 阅读器顶栏 `+/−` 每次 10%；方向键与滚轮 1%；书架卡片大小 `+/−` 也是 10%（50–200%） |
| 设置页 dock | 六栏固定顺序：外观 → 阅读 → 智能与扩展 → 书库 → 数据与安全 → 局域网。桌面为「左一级 dock + 右瀑布流」：6 组 29 叶纵向铺开，页头与 dock sticky，点 dock 平滑滚到组；叶子由 `SettingsLeafSlot` 以滚动容器为 root、600px rootMargin 懒挂载，滚远卸载，未挂载保留 460px 占位；相邻叶子可同时挂载，远端组不挂载。窄屏仍横向 chip + 单叶。默认落「阅读」。叶子内容在 `features/settings/*Leaves.tsx` |
| 书库显示格式 | 固定六档 `ShelfFormat`：`flat` 平铺 / `folder` 目录 / `list` 列表 / `spine` 书脊 / `coverflow` 封面流 / `exploded` 爆炸；页头搜索框右侧一段切换，无独立「分组方式」行。六档全部可用；旧 `directoryLayout='coverflow'` 仍迁 `spine` |
| 3D 书库场景 | 场景状态只有 `ready` / `fallback` / `off`，由 `SceneHost` 写 `data-lp-shelf-scene`，焦点写 `data-lp-shelf-scene-focus`（空值不写属性），降级原因写 `data-lp-shelf-scene-reason`。`ready` 必须同时满足：渲染元素存在、`ready` 回调已由 R3F `onCreated` 置位、没有降级原因；lazy chunk 未到 / 首帧未建立一律按 fallback 渲染并显示 warmup。无 WebGL2、上下文丢失 2 次、连续 2 秒帧时间 > 40ms 三者任一即回落，提示只弹一次。布局纯函数在 `packages/core`，`verify:shelf-scene` 守确定性 / 不重叠 / 数量守恒 / 20,000 元素 < 50ms；`shelfSceneQuality` 默认 `medium`，`explodedGroupBy` 默认 `auto` |
| 一级栏 | 6 项固定顺序：书库 → 续读 → 笔记 → 整理 → 统计 → 设置；整理页管理标签 / 合集，书库只做筛选 |
| 续读大库 | 在读 / 读完每页 60，滚到底追加；页内先挂 24 张再按帧补到 60；页头显示真实总数，不用隐藏或改排序换性能 |
| 阅读器弹窗 | 纸白 + 2px 墨线 + 8px 硬投影；`data-testid` / `aria-label` / Esc / 焦点留在原组件，不强行套统一 Dialog |
| 阅读器三态 | `immersive`（顶/底栏 `hidden`，正文占满）→ `tools`（顶/底栏可见）→ `panel`（左右面板在正常流里挤压正文，同一时刻最多一个）；Esc 按「更多菜单 → 面板 → PDF 侧栏 → 全屏 → 工具态 → 退出」逐层收；开关面板不改页码。漫画与 PDF 左面板固定「目录 → 缩略图 → 书签 → 标注 → 搜索」+ 底部阅读进度；小说左面板「目录 → 标注 → 搜索」+ 底部进度。右面板漫画「显示 / 识别 / 增强」、小说「显示 / AI / 词典 / 朗读」+（⋯ 打开时）导图 / 翻译、PDF「显示 / 批注 / 整理 / 工作流」；左右面板都有默认关闭的图钉，按 side 分别记。缩略图 4 列虚拟化，不设页数上限；小说没有缩略图画布，也不存在页书签能力，不造占位页签 |
| 插件 | 目录名 === `plugin.json` 的 `id`；源码必须是 IIFE；九项权限；路径穿越判定先解码再判；AI 未启用时不得拿算法结果冒充 AI；`catalog` 插件只声明订阅源，不内置站点/书源 |
| 远程挂载 | 实际路径固定 `\\host\share\path`；共享名不进共享内路径；URL 规范化后再交给客户端。SMB 自定义端口走内置 smb2 + NTLMv2；Windows 445 且无显式凭据走系统客户端；WebDAV/FTP 的范围读不得整包下载 |
| 数据 | 改数据根只改指针，不删旧目录 |
| 漫画点击分区 | 左右各 30% 翻页、中间 40% 叫出工具条（`tapZoneAction`）；rtl 由 `rightStep` 镜像。增强面板 / PDF 侧栏开着时，点画面只收面板、不顺手翻页 |
| 漫画拖拽 | 位移 ≥ 视口 30% 或甩动（≥24px 且 ≥0.45 px/ms）才算翻页，否则弹回（`dragTurnStep`）；速度按 100ms 窗口取平均并跳过开头静止段（`flickVelocity`）；松手后紧跟的 click 必须吞掉，解除时机是下一次 pointerdown |
| 边缘判定 | 只有「位置静置 ≥320ms」或「1000ms 内有用户主动操作」才算离开过边缘（`edgeAwayCounts`）——首次定位的逐步落位不算，打开在末页的书不会自己跳书 |
| 竖排 | `writing-mode: vertical-rl`，页界按段落对齐（`verticalPageOffsets`），**页界不加页边** |
| 拖拽导入 | 是「拷」不是「移」；同名同大小跳过、同名不同大小让路；全程 `preventDefault`（Electron 默认会导航到被拖进来的文件） |
| 启动 / 迁移 | 建窗口之前只允许「首次」的 IO：所有历史迁移必须**带标记 + 增量**（已有的跳过），不允许无条件全量复制；重活（压缩、补扫）一律挪到 `ready-to-show` 之后 |

### 5.1 i18n（四语：英 / 简中 / 繁中 / 日）

- **分层**：`apps/desktop/src/shared/i18n/`
  `types.ts`（`Locale` / `LOCALES` / `LOCALE_LABELS`）→ `translate.ts`（纯函数：回退链 / 插值 / 复数）
  → `runtime.ts`（当前语言 + `t()` + 订阅 + `applyLocale`）→ `format.ts`（`Intl` 日期 / 数字 / 体积 / 相对时间）
  → `locales/{en,zh-Hans,zh-Hant,ja}.json`（四份语言包，key 集合必须全等）。
- **取词**：根组件 `App` 用 `useLocale()` 订阅运行时（当前组件树没有 `React.memo`，一次 `setLocale` 即整树重渲染），
  普通组件直接 `t()`；需要独立订阅的子树（设置栏 / 语言选择器）用 `useT()`。
  非组件（store / lib / 主进程）用 `t()`。
  `t()` 返回**永远非空**：缺词条回退 当前语言 → `en` → `zh-Hans` → key 本身。
- **覆盖**：1617 条词条（2026-12-03 核实）、四语 key 集合全等（含远程挂载弹窗 / 备份 / 订阅源 / 统计目标 / AI 与词典 / 应用锁 / 阅读辅助 / 书库检索），
  渲染层（书架、阅读器、设置、弹窗、toast）已零硬编码中文；
  主进程传给渲染层的**错误 message 仍是中文**（REQ-08.10 的 P1 债务，见 §7）。
- **复数**：`key#one` / `key#other`（按 `Intl.PluralRules` 选），中文 / 日文只写基础键即可。
- **落库文案不翻译**（`evidence` 等）：保持中文原文，换语言后旧数据不会漂成两种语言；
  刻意不随语言变化的字符串在源码里行尾标 `// i18n:locked`，`verify:i18n` 据此豁免。
- **语言持久化**：`settings.json` / SQLite `app_meta` 的 `locale`；首启按系统语言检测（REQ-08.6），
  用户手选后不再被覆盖。主进程与渲染层各持一份运行时实例，共享同一套语言包，
  `SettingsStore` 在 `load()` / `patch()` 时同步主进程语言。
- **排版**：`applyLocale()` 写 `<html lang>`，`styles.css` 按 `html[lang='ja']` 换字体栈（日文字形与中文字形不同）。
- **闸门**：`npm run verify:i18n` —— 四份 key 集合全等、源码 `t('…')` 的 key 全存在、渲染层字符串字面量无中文、
  繁中与简中差异率 > 30% 且无简体独有字、日语含假名条目 > 20%、`settings.locale` 白名单与回退、
  `Intl` 格式化随语言变化。**新增 UI 文案必须走词条**，否则这条闸门会红。

## 6. 验证

默认只跑改动对应的增量：`npm run typecheck` + 相关 `verify:*`；触及真实 UI / IPC / 阅读链路时再跑对应 `qa:*`。
**全量测试只有用户明确要求时才做**，不要因为阶段完成或提交而自动全量。策略、命令选择与 Windows 桌面 2 的测试方式见 [TESTING.md](TESTING.md)。

## 7. 已知技术债（按优先级）

1. `renderer/reader/novel/NovelReader.tsx`（≈2.5k 行）：视图层（顶栏 / 设置面板 / 翻页条 / 朗读菜单）已抽到 `NovelReaderChrome.tsx`，剩下的滚动、分页、接章、边缘判定、TTS 接线仍在同一组件里，下一步按 hook 拆。
2. **旧 userData 路径不再被读取**：应用名固定为 `Lumenprism` 后，`%APPDATA%\@lumenprism\desktop\bootstrap.json` 里的旧指针与 `credentials.json` 都读不到；只有旧指针的存量用户升级后会看到空书架，远程密码要重输。修法是 `dataRoot.ts` / `CredentialStore` 多探一次旧路径，先给 `verify-store` 补断言再动（详见 [STORAGE.md §九](STORAGE.md)）。
3. 纵向虚拟列表（`ComicScrollReader`）在**第一次**打开一本新书、且进度在较后页时仍按估算行高落位：上方页没解码、尺寸也还没入库，落点会偏前。第二次打开有 `comic_page_sizes`，落位与首屏总高已准确。彻底修法是首次落位后逐帧校正（PDF 已用 `flowLayout` 这么做），漫画侧还没接。
4. PDF 目录只保留层级缩进，不做折叠；缩略图网格每次打开重新渲染。
5. 小说与 PDF 的左右面板尚未迁入 `ReaderPanelHost` 页签模型：小说仍是目录抽屉 + Aa 浮层 + AI / 词典 / 朗读独立浮层，PDF 仍是 `PdfSidePanel` 自带五页签（已补底部进度）；PDF 右面板「显示 / 批注 / 整理 / 工作流」、小说右面板「显示 / AI / 词典 / 朗读」与图钉仍未落地。
5. **B11 长尾格式仍是「能读」而非「全功能」**：旧版 `.ppt` 只取文字（`ppt-to-text` 不解析图片记录）；DjVu 只按 150dpi 渲染当前页，没有文本层、目录与全文搜索；CHM 只把 HTML 页当章节，不执行脚本；UMD 混合版的图片没有行内位置，统一附在正文末尾。`npm install` 仍报 16 个依赖告警，B11 只做了许可确认，未跑 `npm audit`，发版前应单独审一次。
6. **B12 互操作只做到协议闭环，未全部接真实服务**：Edge TTS 未接 `127.0.0.1:7897` 代理，国内网络实际能否合成未验证；kosync 只连本地 mock，未连真实 KOReader 服务；OPDS 只验本机 HTTP，未用真实阅读器 / 局域网客户端拉取；Notion 只测 mock，PDF 标注导出只验调用链、未逐页目检排版。音频播放器也还没做打包后的真实文件 / 媒体键验收。这些都要在发版说明里如实标注，不能当成端到端已验。
7. **网络书库的远程阅读只做了最小闭环**：LANraragi / Suwayomi 目前只有 mock 验证，
   未接真实服务器；Kavita 的 `ProgressDto.libraryId` 暂传 `0`，旧版 Komga 若只支持
   `PUT /read-progress` 还需要按版本降级。T26 / T27 的边界见 CHANGELOG 的 B2 条目。
8. FTP 的范围读每次主动中止都会关掉控制连接，大批量封面抽取比 WebDAV/SMB 慢；后续可加连接池或「已读首页」缓存。
9. `pluginManager.init()` 仍在建窗口之前 await：当前 7 个内置插件约 100–200 ms，不是瓶颈；若插件变慢，要改成窗口后异步，并同步给渲染层补「插件列表刷新」通知。
10. **主进程错误消息仍是中文**（REQ-08.10 / P1）：渲染层的 `errorText()` 会把 IPC reject 的 message 原样弹 toast，因此英文 / 日文界面下，文件操作、挂载、导入等失败提示会露出中文。正确做法是主进程返回「错误码 + 参数」由渲染层 `t()`，或主进程改用同一套 `t()`；两种都要给 `tools/verify-*.ts` 补断言后再动。

## 8. 参考项目与取舍

重构时对照了三类同类项目，只借结构，不搬代码（许可见各仓库）。本节只回答「桌面端要不要换栈」。

| 项目 | 栈与做法 | 我们借了什么 / 没借什么 |
| --- | --- | --- |
| [HomuraReader](https://github.com/Leon-Ning-san/HomuraReader) | Vue 3 + Tauri 2（Rust），IndexedDB 为真值、SQLite 只做元数据镜像，`services / stores / composables / components` 四层，文档分「功能细则 + references 规范」 | 借：纯逻辑层与视图层彻底分开、文档分「现状 / 批次 / 参考」、验收清单化。没借：Tauri 换栈（会打断现有 IPC、插件宿主与打包链）；「IndexedDB 主 + SQLite 镜像」也不适合桌面端（我们反过来，SQLite 才是真值） |
| [Koodo Reader](https://github.com/koodo-reader/koodo-reader) | Electron + React，解析抽成独立 `kookit` 包；`ConfigService` / `DatabaseService` 把「Electron+SQLite」与「浏览器+IndexedDB」抽象成同一接口（AGPL-3.0） | 借：解析与渲染下沉成可复用包、存储接口与实现分离 —— 我们的 `@reader/core` 与 `LibraryStore` / `sqliteStore` 是同一条思路。没借：云同步与账号体系；**AGPL 代码一律不抄** |
| [Foliate](https://github.com/johnfactotum/foliate) | GTK4 + WebKitGTK + 自研 `foliate-js` 解析库；进度与批注存成纯 JSON，便于导出 | 借：解析入口单一、进度数据保持可读可导出（`progress` 仍在库里，`STORAGE.md` 的 JSON 结构可当导出格式）。没借：GTK/WebKit 渲染管线 |

结论：**不换栈**。当前分层（core 纯函数 → main 服务 → IPC → renderer）已经与上述项目的主流做法一致，问题不在架构方向，而在几个超大文件没拆（见 §7）。

## 9. 加代码时的规矩

- 新纯逻辑优先进 `packages/core` 并配 `tools/verify-*.ts`；只在桌面端成立的逻辑才留在 `main/`。
- 新增 IPC 通道：先改 `shared/ipc.ts` 常量与类型，再改 preload、main handler、renderer 调用点，四处一起提。
- 新增设置项：`AppSettingsPayload` → IPC 白名单 → `settingsStore` 清洗 → store 初值与 `load()` 映射 → 设置页控件，五处一起补，漏一处就是「改了不生效」。
- 渲染层不要直接 `fetch` 本地文件或自己拼路径；一切经过 `window.reader`。
- 重对象（大数组、解码结果、定时器、DOM 引用）不要塞进会深度遍历的状态里。
