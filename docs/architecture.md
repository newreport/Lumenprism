# 架构（as-built）

> 描述代码现在是什么样。跨层/存储/契约改动先读这里；一页索引见 [README](README.md)。

## 1. 当前有效结论（30 秒版）

- 三层：`packages/core`（纯 TS，零 DOM/Node/Electron）→ `apps/desktop/src/main`（Electron 主进程：FS/网络/凭据/插件/服务）→ `apps/desktop/src/renderer`（React UI）。**core 不认识 Electron，renderer 不认识 fs**，一切经 preload 的 `window.reader` + `shared/ipc.ts` 通道契约。
- 只做 Windows 桌面端（Electron 39 + React）；数据库结构见 [SCHEMA.md](SCHEMA.md)，存储细节见 [STORAGE.md](STORAGE.md)。
- **三棵独立界面树**（第十八批）：`desktop`（≥1200，静态 `AppShell`）/ `tablet`（640–1199，`lazy TabletShell`）/ `mobile`（≤639，`lazy MobileShell`）；`AppRoot` 按树互斥渲染，切档卸载旧树，无隐藏层。`html[data-lp-tree]` 为唯一树属性，壳根用 `data-lp-tree-root`；`data-lp-tier` 保留三档，`data-lp-density` 在 tablet 记 `portrait/landscape`。
- 状态：zustand 按 slice 拆（`store/slices/`）；路由单一真值在 `store/slices/route.ts` + `scope.ts`。

## 2. 目录与职责

### packages/core/src（纯内核）

| 目录 | 职责 |
| --- | --- |
| `types.ts` / `provider.ts` | 领域契约（`BookItem` / `SourceRecord` / `Collection` / `TagNode` …）；三个 Port：`FileSystemProvider` / `RangeReader` / `PageSource` |
| `archive/` | ZIP 中央目录流式解析、TAR/CBT 头解析（ustar/GNU longname/pax/base-256） |
| `sources/` | ZIP/图片目录/EPUB/MOBI/TAR/UMD → 统一 `PageSource` |
| `classify/` | 漫画/小说/不支持 证据打分；嗅探 TAR/DjVu/CHM/UMD/RTF/MHTML/OLE |
| `novel/` / `mobi/` | EPUB（OPF/NCX、EPUB3 Media Overlays）/TXT/Markdown/文本 ZIP/PalmDOC/PPTX/RTF/MHTML/UMD、编码探测、切章、HTML→块；MOBI/PalmDOC 解码 |
| `comic/` | 页尺寸只读文件头解析（JPEG/PNG/GIF/WebP/BMP），不解码像素 |
| `util/` | 自然排序、进度换算、阅读上下限、书架布局与排序、目录名正则、远程地址、方向规则 `readerDirection.ts`、长文档落位 `flowLayout.ts`、3D 书库布局 `shelfSceneLayout.ts` |
| `theme.ts` / `sync/` | 主题色/token 定义；跨设备同步契约 `types/keys/merge`（LWW + 墓碑） |
| `image/enhance.ts` / `viewer/viewerKernel.ts` | waifu2x 算法后端；页序列状态机（预加载窗口/缩放/进度） |

### apps/desktop/src/main（Electron 主进程）

| 模块 | 职责 |
| --- | --- |
| `index.ts` | 生命周期、窗口、`lpcover://`/`lpplugin://`/`lpaudio://`/`lpcomic://` 协议、服务装配 |
| `ipc/` | 按域 handler：sources/library/settings/reading/sync/data/window/ingest；参数最后一道校验在 `shared.ts`；异常转面向用户的中文 message |
| `store/` | `libraryStore`（书库规则+排序缓存失效）、`sqliteStore`（SQLite 持久层/WAL/ABI）、`settingsStore`（清洗/白名单）、`dataRoot`/`cacheRoot`、`credentialStore`（系统安全存储）、`migrateStore`、`runtimeLog` |
| `library/` | `scanner`（增量扫描/暂停）、`health`（体检纯函数）、`readerService`（漫画 PageSource 会话）、`novelService`（小说会话）、`fileOps`（删/改/移）、`importer`（拖拽拷入）、`transientBooks`、`djvuPageSource`、`comic/` 尺寸后台预解析 worker |
| `covers/` `providers/` `plugins/` | 封面缩略图与缓存；本地/SMB/FTP/WebDAV Provider；插件清单校验/沙箱/权限/宿主 API |
| `opds/` `sync/` `audio/` `tts/` `kosync/` `notes/` | 网络书库与只读 OPDS 服务端；WebDAV 同步；音轨侧车；TTS；KOReader 同步；笔记导出 |
| `web/` | 局域网 Web 桥（`webServer.ts` HTTP/WS、`dispatch.ts` invoke/send 双通道）。`webAccessMode: 'full'|'readonly'` 时由 `shared/webReadOnly.ts` 策略在服务端权威拦截：查询/打开书/存进度/阅读显示偏好与显示类设置键放行，其余写操作抛 `LP_WEB_READONLY`（HTTP invoke 业务错误码、send 403）；`settings:set` 混入非显示键时整批拒绝并回传 `rejectedKey` |

### apps/desktop/src/renderer（React）

| 目录 | 职责 |
| --- | --- |
| `AppRoot.tsx` / `App.tsx` | 三树互斥挂载（desktop 静态 / tablet、mobile 各自 `React.lazy` 按需加载，**无跨树空闲预取**：动态 import 会执行壳层模块并注入其 CSS，预取另一棵树会让当前树提前解析多余 JS/CSS）；根组件装配 OverlayHost 等 |
| `features/shell/` | 桌面壳：标题栏、`AppRail`（6 项：书库/续读/笔记/整理/统计/设置）、二级侧栏、`AppShell` 路由渲染与书库常驻 |
| `features/tablet/` | 平板独立树：`shell/{TabletShell,TabletRail,TabletPageHeader,TabletSubTabs,TabletRowAction,scrollMemory}` + `screens/{library,continue,notes,organize,stats,settings}/` 每屏独立组件；左侧常驻导轨、设置双栏 260px、书库多列；阅读器复用 `ReaderView` + `useTouchLayout` + `styles/tablet/v20-reader.css` |
| `features/mobile/` | 手机独立树：`shell/{MobileShell,MobileDock,MobilePageHeader,MobileSubTabs,WorkbenchTabs,MobileRowAction,mobileRoutes,scrollMemory}` + `screens/...` 每屏独立组件；底部 dock（书库/续读/三合一工作台/设置）+ 页内分段 |
| `features/library/` | 桌面书库：页头/筛选条/六视图（flat/folder/list/spine/coverflow/exploded）、3D 场景 `shelf-scene/`（`data-lp-shelf-scene=ready|fallback|off`、无 WebGL 回退 DOM） |
| `features/pages/` | 桌面各主屏页面与共享 `PageKit`（桌面树专用；平板/手机不复用桌面屏）；`organizeMembers.ts` 是合集/标签「移除成员 / 批量加入」的共用写操作（桌面与触控 `touch-shared/organize` 对齐同一语义） |
| `features/settings/` | 设置叶子组件；平板/手机/桌面对接各自设置壳，共享 SettingsProvider/模型；`LicenseTextDialog.tsx` 以 `?raw` 懒加载 AGPL-3.0 全文（根 LICENSE）与 `THIRD_PARTY_NOTICES.md`（web 兼容、只读） |
| `features/reader-shell/` + `reader/` | 阅读器共用外壳（顶栏/底栏/停靠面板/缩略图/更多菜单，三态 `data-lp-reader-chrome=immersive|tools|panel`）；`ReaderView.tsx` 按格式分派：小说（NovelReader 连续/分页、章缓存、自动阅读、TTS）、漫画（纵向 ComicScrollReader / 横向 ComicPagerReader）、PDF（虚拟页、标注层、工作流） |
| `styles/` | 桌面基础 CSS + `responsive.css` + `styles/mobile/v20-*.css` + `styles/tablet/v20-*.css`（触控样式全部挂 `html[data-lp-tree='mobile'|'tablet']`，`!important=0`，无 `vh/dvh`，用 `--lp-vh`） |
| `store/` `components/` `ui/` `lib/` | zustand slices；通用组件/对话框；图标与基础 UI Kit；纯前端工具（封面展示、格式化、主题应用、布局树等）；`lib/webAccess.ts` 提供 `isWebReadOnly`/`useWebReadOnly`/`refreshWebReadOnly`/`startWebReadOnlySync`，并维护 `<html data-lp-web-readonly>`，触控两树据此禁用写操作 |
| `shared/`（apps/desktop/src/shared） | `ipc.ts` 通道契约、`i18n/` 四语言包、`pluginApi/` 主题插件类型、`responsive.ts` 断点常量、`themePacks/` 内置主题 |

### 启动链路（`main/index.ts` bootstrap）

1. 运行日志（异步写盘，最先装）
2. 解析数据根/缓存根（读指针；毫秒级）
3. 首次旧封面迁移（带标记，之后只 stat；不做无条件全量复制）
4. 建服务、注册 IPC/协议（内存装配）
5. 插件目录播种 + `pluginManager.init()`（当前约数百 ms，阻塞窗口创建；见 §6 债）
6. `createMainWindow()` → `loadFile` → `ready-to-show`（日志 `[startup] 窗口首帧就绪`）
7. 窗口后：历史封面压缩（3s）、分类器补扫（2.5s）、自动同步（开启后 8s）；失败只 warn

## 3. 一次请求怎么走

```
renderer 组件 → window.reader.xxx()（preload，contextIsolation）
  → ipcRenderer.invoke(IPC.channel)（通道名只在 shared/ipc.ts）
  → main/ipc/<域>.ts（参数校验 → 调服务，try/catch 转用户 message）
  → LibraryStore / Scanner / ReaderService / NovelService / CoverService
  → FileSystemProvider（本地或远程）→ RangeReader（ZIP 只读所需区间）
```

- 进度类结果（扫描/迁移）走 `webContents.send` 推送，不阻塞 IPC 返回。
- 渲染层不得直接 fetch 本地文件或拼路径，一切经 `window.reader`。
- 局域网 Web 桥（`main/web`）复用同一套 `dispatch.ts` 通道注册表，但在注册/kind 校验之后、实际 handler 之前插入只读策略（`shared/webReadOnly.ts`）：`readonly` 模式下非放行通道一律拒绝，错误带 `code: 'LP_WEB_READONLY'`；渲染层 `lib/webAccess.ts` 只做展示与禁用，**服务端拦截才是权威边界**，不能只靠前端隐藏按钮。

## 4. 存储

| 内容 | 位置 | 说明 |
| --- | --- | --- |
| 书库/标签/合集/进度/设置/页书签 | `<数据目录>/lumenprism.db` | SQLite 是生产唯一真值；业务规则在 `LibraryStore`，`sqliteStore` 只做映射；表结构见 [SCHEMA.md](SCHEMA.md) |
| 封面 / 远程页缓存 | `<缓存根>/covers`、`<缓存根>/remote` | 可再生，可独立迁移 |
| 备份/快照 | `<数据目录>/backups/*.zip` | `lumenprism.db` 一致性快照 + 封面 + manifest；恢复暂存 `.restore` 启动前原子替换 |
| 运行日志 | `<userData>/logs/main.log`（轮转留一代） | 排障用，设置页可导出；不随数据目录迁移 |
| 数据根指针 | `<程序目录>/bootstrap.json` | 只存 `dataDir`；迁移只改指针，不删旧目录 |

数据根优先级：`LUMENPRISM_DATA_DIR` → 程序目录 `bootstrap.json` → `<userData>/bootstrap.json` → 程序目录 `data/`。`better-sqlite3` 是原生模块，一个 `.node` 只对应一个 ABI：Node 测试用 `.tmp/native/better_sqlite3-node.node`，Electron 前跑 `npm run sqlite:electron`。

## 5. 不可破坏的契约

| 契约 | 内容 |
| --- | --- |
| 三树与切档 | `treeForTier`：expanded→desktop、medium→tablet、compact→mobile；`html[data-lp-tree]` 全局唯一；壳根 `data-lp-tree-root`；切档卸载旧树，禁止隐藏 DOM/`display:none` 残留；每屏独立组件、同一时刻只挂当前屏 |
| 触控尺寸 | 触控热区 ≥44px；手机/平板按钮文本不省略（无 ellipsis 截断）；触控 CSS 无 `!important`、无 `vh/dvh` |
| 方向命名 | `ttb` 上下滚动、`ltr` 左→右、`rtl` 右→左；rtl 在数据层反转页序，不用 CSS direction |
| 漫画页地址/尺寸 | `lpcomic://page/{bookId}/{index}?v={体积}-{mtime}-{页数}` 强校验；`comic_page_sizes` 持久真值，主进程只读文件头；虚拟列表总高禁止 CSS 过渡 |
| 小说左右翻页 | 列宽+列间距=视口宽；列容器宽 = 视口宽−48；舞台 `translate3d` 翻页，不用 scrollLeft |
| 自动阅读 | 只有 ttb 支持平滑滚页+预读下一本无缝切书；ltr/rtl 只按页翻、末页停住 |
| 缩放步长 | 阅读器顶栏 +/− 10%，方向键/滚轮 1%；书架卡片 10%（50–200%） |
| 一级栏 | 6 项固定顺序：书库→续读→笔记→整理→统计→设置 |
| 书库视图 | 六档 `ShelfFormat`：flat/folder/list/spine/coverflow/exploded；页头搜索右侧切换，无独立分组行 |
| 3D 书库 | `data-lp-shelf-scene=ready|fallback|off`；ready 需渲染元素存在+onCreated+无降级原因；无 WebGL2/上下文丢失 2 次/连续 2s 帧时间 >40ms 即回落；布局纯函数在 core |
| 续读大库 | 在读/读完每页 60，滚动追加；页内先挂 24 张再按帧补到 60；页头显示真实总数 |
| 阅读器三态/面板 | `immersive`↔`tools`↔`panel`；左右面板最多一个、正常流挤压正文、不改页码；漫画/PDF 左面板目录/缩略图/书签/标注/搜索，右面板按格式；小说无缩略图与页书签不造占位；Esc 逐层关闭 |
| 阅读器弹窗 | 纸白+2px 墨线+8px 硬投影；保留 `data-testid`/`aria-label`/Esc/焦点在原组件 |
| 设置页 | 7 个一级组 / 25 个叶子；平板左列 260px + 右详情、手机单列+组列表、桌面左 dock + 右瀑布流懒挂载；默认落「阅读」；契约 `settings-groups` / `[data-settings-group-id]` / `settings-intro` |
| 插件主题 | 主题=整套风格（图标/字体档/造型/布局/氛围）；插件不能碰 DOM/脚本/宿主代码/图片，只能点名白名单档位；默认孟菲斯观感不变（详见 [THEME-PACKS.md](THEME-PACKS.md)） |
| 竖排 | `writing-mode: vertical-rl`，页界按段落对齐，页界不加页边 |
| 拖拽导入 | 拷不是移；同名同大小跳过、同名不同大小让路；全程 preventDefault |
| 启动/迁移 | 建窗口前只允许带标记的增量迁移；重活放 ready-to-show 后 |
| i18n | 四语（zh-Hans/zh-Hant/en/ja）key 集合全等；UI 文案必须走 `t()`；主进程错误 message 目前仍是中文（见 §6） |
| 局域网只读 | `webAccessMode` 默认 `full`；只读放行集 = 查询/打开书/存进度与阅读会话/显示类设置键（`WEB_READONLY_SETTING_KEYS`），其余写操作服务端拒绝并返回 `LP_WEB_READONLY`；`settings:set` 补丁混入非显示键时整批拒绝（`rejectedKey`）。前端 `useWebReadOnly()` 仅用于禁用与徽标，不构成安全边界 |
| 合集/标签成员 | 桌面与触控只保留一个「添加书籍」入口（页头/空态/折叠条共用同一回调）；成员卡可移除（桌面 hover/键盘、触控常显/长按），移除只改成员关系不删文件，计数由派生数据自动同步；共用写操作走 `features/pages/organizeMembers.ts` |
| 许可全文 | 关于页 AGPL-3.0 与 THIRD_PARTY_NOTICES 弹层为只读、`?raw` 构建期内联，禁止 Electron-only API，保证 web 桥可用 |

## 6. 验证与已知技术债

- 验证策略、全量清单、QA 环境变量见 [TESTING.md](TESTING.md)；布局矩阵与触控规则见 [RESPONSIVE.md](RESPONSIVE.md)；性能口径与实测见 [PERF.md](PERF.md)。
- 已知技术债（按优先级）：
  1. `reader/novel/NovelReader.tsx` 约 2.5k 行，滚动/分页/接章/边缘判定/TTS 接线仍集中在一个组件，下一步按 hook 拆。
  2. 旧 userData 路径（应用名改 `Lumenprism` 前的旧 `%APPDATA%` 指针/凭据）不再读取，存量用户升级可能需重配数据目录与远程密码。
  3. 纵向虚拟列表首次打开新漫画且进度靠后时按估算行高落位会偏；第二次有 `comic_page_sizes` 后准确，可补首次逐帧校正。
  4. PDF 目录不折叠；缩略图网格每次打开重新渲染。
  5. 长尾格式（旧 PPT 只文字、DjVu 仅当前页无文本层/目录/搜索、CHM 不执行脚本、UMD 图片附正文末）为「能读」而非全功能。
  6. B12 互操作（Edge TTS 国内网络、kosync/Notion 真服务、OPDS 真客户端等）部分只做协议/mock 闭环，发版前需真实服务验收；`npm install` 仍有依赖告警，发版前单独审。
  7. `pluginManager.init()` 仍在建窗口前 await（当前数百 ms 量级）；若继续变慢需移到窗口后异步并补渲染层插件列表刷新通知。
  8. 主进程错误 message 为中文，英/日界面失败 toast 会露中文；正确做法是错误码+参数由渲染层 `t()`。
  9. 性能热点（统计页 IPC 缓存、主题切换订阅粒度、屏重挂重拉、CSS 分树加载）见 [PERF.md](PERF.md) 第十八批实测与改后记录。

## 7. 加代码时的规矩

- 新纯逻辑优先进 `packages/core` 并配 `tools/verify-*.ts`；只在桌面端成立的逻辑才留 `main/`。
- 新增 IPC 通道：`shared/ipc.ts` 常量与类型 → preload → main handler → renderer 调用点，四处一起改。
- 新增设置项：`AppSettingsPayload`（`shared/ipc/settings.ts`）→ IPC 白名单/`settingsPatch` 拾取键 → `settingsStore` 接口/默认/清洗 → 渲染层 `preferences` 类型/默认/`settingsIntoStore` → `load()` 初值 → 设置页控件，六处一起补；若该键属于局域网只读下可改的显示偏好，还要加入 `shared/webReadOnly.ts` 的 `WEB_READONLY_SETTING_KEYS`。
- 渲染层不直接 fetch 本地文件/拼路径；重对象（大数组、解码结果、定时器、DOM 引用）不要塞进深遍历状态。
- 改三树/样式前先读 [RESPONSIVE.md](RESPONSIVE.md) 的树边界与测试命令；改性能前先看 [PERF.md](PERF.md) 的基准口径。