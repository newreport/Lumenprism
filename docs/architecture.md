# 架构（as-built）

> 本文描述**代码现在是什么样**，不是设计愿望。改动涉及分层、存储或跨层契约时先读这里。
> 一页速览：[README](../README.md)；历史设计与需求见 [docs/README](README.md) 里的批次文档。

## 1. 两层宿主 + 一层纯内核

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

## 2. 目录与职责

### packages/core/src（纯内核，50 个文件）

| 目录 | 职责 |
| --- | --- |
| `types.ts` | 领域契约：`BookItem` / `SourceRecord` / `ScanProgress` / `Collection` / `TagNode` … |
| `provider.ts` | 三个 Port：`FileSystemProvider` / `RangeReader` / `PageSource` |
| `archive/zipDirectory.ts` | ZIP 中央目录流式解析（Range 读，不整包下载） |
| `sources/` | ZIP / 图片目录 / EPUB / MOBI → 统一 `PageSource` |
| `classify/bookClassifier.ts` | 漫画 / 小说 / 不支持 的证据打分管线 |
| `novel/` | EPUB（OPF / NCX，含 `.kepub.epub`）/ TXT / Markdown（块级渲染 + 标题切章）/ 文本 ZIP / PalmDOC，编码探测、切章、HTML→块 |
| `mobi/` | PalmDOC 解码、记录表、图片、EXTH；`novel/mobiNovel.ts`（BOOKMOBI）与 `novel/palmDocNovel.ts`（TEXtREAd）分别接小说链路 |
| `image/enhance.ts` | waifu2x 算法后端（降噪 / 放大） |
| `util/` | 自动阅读节奏、自然排序、进度换算、阅读上下限、书架布局与排序、目录名正则、远程地址 |
| `util/readerDirection.ts` | 手势与翻页方向的纯规则：点击分区（30/40/30）、跟手拖拽门槛、甩动速度（窗口取平均）、窄窗口单页、边缘判定（静置 / 用户主动操作才算「离开过边缘」） |
| `util/flowLayout.ts` | 长文档跳页后的逐帧落位校正（未渲染页只有估算高度，第一落点会偏） |
| `bookmarks.ts` | PDF 页书签的规范形 / 去重 / 上限 / 印刷页码标签 |
| `importer.ts` | 拖拽导入的纯规则：能收的扩展名、重名让路、结果话术、「在不在书库里」 |
| `theme.ts` | 10 套主题色 + 明暗 / 纯黑 / 跟随系统的 token 定义 |
| `viewer/viewerKernel.ts` | 页序列状态机：预加载窗口、缩放、进度 |

### apps/desktop/src/main（Electron 主进程，47 个文件）

| 模块 | 职责 |
| --- | --- |
| `index.ts` | 生命周期、窗口、`lpcover://` 协议、依赖装配（唯一知道所有服务怎么拼的地方） |
| `ipc/` | `ReaderApi` → `ipcMain` handler，按域分文件：`sources`（**远程段冻结**）/ `library` / `settings` / `reading` / `data` / `window` / `ingest`；参数最后一道校验在 `shared.ts`；异常转可读中文 |
| `ipc/ingest.ts` | 拖拽导入 + 运行日志（新加的「与外部世界的杂务」放这里，不碰冻结的 `sources.ts`） |
| `store/libraryStore.ts` | 书库业务规则（增删改、进度、覆盖表、schema 版本） |
| `store/sqliteStore.ts` | SQLite 持久层：行 ↔ 内存对象映射、ABI 选择、WAL |
| `store/settingsStore.ts` | 偏好读写与清洗（枚举白名单、数值夹紧） |
| `store/dataRoot.ts` / `cacheRoot.ts` | 数据根 / 缓存根的解析、指针写入、便携判定 |
| `store/credentialStore.ts` | 远程凭据，走系统安全存储，不落明文 |
| `store/migrateStore.ts` | 数据目录搬迁（复制 → 校验 → 切指针） |
| `store/runtimeLog.ts` | 运行日志：主进程 console 接到 `<userData>/logs/main.log`，2MB 轮转，内存留最近 500 行；渲染进程的报错经 `log:write` 汇入同一文件 |
| `library/scanner.ts` | 增量扫描编排、暂停 / 放弃、判定版本、0 字节占位防护 |
| `library/readerService.ts` | 打开书 → `PageSource` 会话、按页取图 |
| `library/novelService.ts` | 小说会话：章列表、章正文、图片资源 |
| `library/fileOps.ts` | 文件级操作：删除 / 改名 / 移动（含批量） |
| `library/importer.ts` | 拖拽导入：拷进本地书库目录并重扫（同名同大小跳过、同名不同大小让路、不覆盖带进度的旧文件） |
| `library/sourceRegistry.ts` | 挂载源在 store / provider 缓存 / 凭据之间的注册与注销 |
| `covers/` | 封面缩略图（WebP 离屏转码）、远程第一页缓存 |
| `providers/localProvider.ts` | 本地目录 Provider |
| `providers/remoteFactory.ts` + `providers/remote/` | SMB / FTP / WebDAV Provider（**当前冻结，不改**） |
| `plugins/` | 清单校验、沙箱、安装 / 卸载、权限、宿主 API、waifu2x 限额 |

### apps/desktop/src/renderer（React，82 个文件）

| 目录 | 职责 |
| --- | --- |
| `App.tsx` | 外壳：书架 / 阅读器 / 设置三视图切换、扫描提示、目录卡与分组 |
| `SettingsView.tsx` | 设置页骨架；dock 五栏顺序见 §5 |
| `store/appStore.ts` | zustand 单一 store：书库、会话、偏好、标签、合集、增强镜像、toast |
| `components/` | 书架网格 / 列表 / 目录卡、右键菜单、各类对话框、设置分区 |
| `reader/ReaderView.tsx` | 阅读器外壳：顶栏、进度、目录抽屉、自动阅读、跨本连读；按格式分派给子阅读器 |
| `reader/novel/NovelReader.tsx` | 小说引擎：连续滚动 + 按页翻页、章缓存窗口、自动阅读、边缘判定、TTS 接线 |
| `reader/novel/NovelReaderChrome.tsx` | 小说纯视图：顶栏、翻页浮条、Aa 设置面板、右键朗读菜单（状态全部靠 props 传入） |
| `reader/novel/NovelChapter.tsx` / `NovelToc.tsx` | 章节正文渲染、目录抽屉 |
| `reader/novel/novelTheme.ts` / `useNovelTts.ts` | 主题 token 与排版选项、朗读控制器 |
| `reader/comic/ComicScrollReader.tsx` | 漫画纵向连续（`ttb`，唯一支持自动阅读的形态） |
| `reader/comic/ComicPagerReader.tsx` | 漫画横向翻页（`ltr` / `rtl`，含双页与仿真卷页） |
| `reader/PdfReader.tsx` | PDF 按页渲染（虚拟列表 + 跳页落位校正）；目录 / 缩略图 / 书签三页签侧栏挂在这里 |
| `reader/pdf/` | 侧栏视图（`PdfSidePanel`）、pdf.js 目录解析（`pdfOutline`）、按需渲染的缩略图（`PdfThumbnail`）、按书持久化的页书签（`usePageBookmarks`） |
| `reader/comic/comicPageSource.ts` | 页 URL 解码、缓存世代、增强结果接入 |
| `reader/shared/autoRead.tsx` / `useContinuousReading.tsx` / `pageTurnFx.ts` | 自动阅读、连读边界提示、翻页动画实现 |
| `components/DropImportZone.tsx` | 拖拽导入蒙层：挂在应用根上（阅读器里也生效），松手走 `library.importPaths` |
| `components/LogSection.tsx` | 设置页「运行日志」段：看尾部 / 导出 / 清空 / 只看警告 |
| `lib/runtimeLogBridge.ts` | 界面 console.error / warn / 未捕获异常 → 主进程日志（限流 40 条/秒） |
| `lib/` | 纯前端小工具：格式化、分组折叠、标签树、视图尺寸、封面展示、远程表单 |
| `shared/`（`apps/desktop/src/shared`） | `ipc.ts` 通道契约、`i18n/` 文案、`pluginApi/` 插件面向 UI 的类型 |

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
| 运行日志 | `<userData>/logs/main.log`（轮转留一代 `main.1.log`） | 排障用；设置页可导出；不随数据目录迁移 |
| 数据根指针 | `<程序目录>/bootstrap.json` | 只存 `dataDir`；迁移只改指针，不删旧目录 |

数据根解析优先级：`LUMENPRISM_DATA_DIR` → 程序目录 `bootstrap.json` → `%APPDATA%/@lumenprism/desktop/bootstrap.json` → 程序目录 `data/`。
JSON 快照（`library.json` / `progress.json` / `settings.json`）现在只在开启调试镜像时落盘，结构见 [STORAGE.md](STORAGE.md)（该文写于 JSON 时代，作为历史参考）。

`better-sqlite3` 是原生模块：**一个 .node 只能对应一个 ABI**。Node 测试进程用 `.tmp/native/better_sqlite3-node.node`，Electron 用打包前由 `npm run sqlite:electron` 换好的预编译产物。跑 `verify:*` 前不要混。

## 5. 不可破坏的契约

| 契约 | 内容 |
| --- | --- |
| 方向命名 | `ttb` = 上下滚动、`ltr` = 从左向右、`rtl` = 从右向左。纵向走 `ComicScrollReader`，横向走 `ComicPagerReader`；rtl 在数据层反转页序，不能用 CSS `direction` 凑 |
| 小说左右翻页 | 多列排版几何必须满足「列宽 + 列间距 = 视口宽」：列容器宽度严格等于 `视口宽 − 48`，左右各 24px 页边、列间距 48。列容器一旦被拉宽，列步长就比视口宽多 24，每翻一页正文右移 24px（2026-11-29 修的就是这个）。翻页用舞台 `transform: translate3d(-p * 视口宽)`，不用 `scrollLeft`（末列右缘不含右侧页边，会被夹紧）。页数 = `ceil(列内容宽 / 视口宽)` |
| 自动阅读 | 只有 `ttb` 有「平滑滚到下一页 → 距末尾 ≤3 页预读下一本 → 无缝切书」；`ltr`/`rtl` 只按页翻，末页停住 |
| 缩放步长 | 阅读器顶栏 `+/−` 每次 10%；方向键与滚轮 1%；书架卡片大小 `+/−` 也是 10%（50–200%） |
| 设置页 dock | 五栏固定顺序：外观 → 阅读 → 插件 → 挂载源 → 数据；**非当前栏不挂载** |
| 插件 | 目录名 === `plugin.json` 的 `id`；源码必须是 IIFE；九项权限；路径穿越判定先解码再判；AI 未启用时不得拿算法结果冒充 AI |
| 远程挂载 | 实际路径固定 `\\host\share\path`；共享名不进共享内路径；URL 规范化后再交给客户端。**这块当前冻结，不动** |
| 数据 | 改数据根只改指针，不删旧目录 |
| 漫画点击分区 | 左右各 30% 翻页、中间 40% 叫出工具条（`tapZoneAction`）；rtl 由 `rightStep` 镜像。增强面板 / PDF 侧栏开着时，点画面只收面板、不顺手翻页 |
| 漫画拖拽 | 位移 ≥ 视口 30% 或甩动（≥24px 且 ≥0.45 px/ms）才算翻页，否则弹回（`dragTurnStep`）；速度按 100ms 窗口取平均并跳过开头静止段（`flickVelocity`）；松手后紧跟的 click 必须吞掉，解除时机是下一次 pointerdown |
| 边缘判定 | 只有「位置静置 ≥320ms」或「1000ms 内有用户主动操作」才算离开过边缘（`edgeAwayCounts`）——首次定位的逐步落位不算，打开在末页的书不会自己跳书 |
| 竖排 | `writing-mode: vertical-rl`，页界按段落对齐（`verticalPageOffsets`），**页界不加页边** |
| 拖拽导入 | 是「拷」不是「移」；同名同大小跳过、同名不同大小让路；全程 `preventDefault`（Electron 默认会导航到被拖进来的文件） |

### 5.1 i18n（四语：英 / 简中 / 繁中 / 日）

- **分层**：`apps/desktop/src/shared/i18n/`
  `types.ts`（`Locale` / `LOCALES` / `LOCALE_LABELS`）→ `translate.ts`（纯函数：回退链 / 插值 / 复数）
  → `runtime.ts`（当前语言 + `t()` + 订阅 + `applyLocale`）→ `format.ts`（`Intl` 日期 / 数字 / 体积 / 相对时间）
  → `locales/{en,zh-Hans,zh-Hant,ja}.json`（四份语言包，key 集合必须全等）。
- **取词**：根组件 `App` 用 `useLocale()` 订阅运行时（当前组件树没有 `React.memo`，一次 `setLocale` 即整树重渲染），
  普通组件直接 `t()`；需要独立订阅的子树（设置栏 / 语言选择器）用 `useT()`。
  非组件（store / lib / 主进程）用 `t()`。
  `t()` 返回**永远非空**：缺词条回退 当前语言 → `en` → `zh-Hans` → key 本身。
- **覆盖**：1018 条词条、四语 key 集合全等（源码引用 899 条，其余为允许预置的条目），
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

| 层次 | 手段 |
| --- | --- |
| 类型 | `npm run typecheck`（core + desktop + tools；tools 现在**全部**纳入，无排除项） |
| 内核与业务 | `tools/verify-*.ts`：`verify:core` / `mount` / `scan` / `store` / `v5` / `v6` / `fileops` / `reading` / `direction` / `natural` / `shelf-scale` / `folder-covers` / `plugins` / `i18n` / `autoread` / `formats` / `theme` / `vertical` / `gestures` / `shelf` / `pdf` / `ingest` |
| 端到端 | `tools/qa-harness6.cjs`（`qa6:small` / `qa6:large`）驱动真实主进程，沙箱 `.tmp/qa6-*`，绝不碰正式 `data/` |
| 专项端到端 | `qa:vertical`（竖排逐页审计 16 条）/ `qa:gestures`（真鼠标点击分区、拖拽、窄窗口、全屏，26 条）/ `qa:pdf`（自带 14 页多级目录 PDF 生成器，38 条）/ `qa:ingest`（导入走 IPC、蒙层用合成 DragEvent，35 条）。都先 `npm run qa6:prepare`，收尾自己清夹具 |
| 真实样本 | 依赖外部书库的断言只从环境变量取路径（`LUMEN_VERIFY_LIBRARY` / `LUMEN_MOBI_SAMPLE_*` / `LUMEN_QA_LIBRARY`），不设就 SKIP，源码里不写死本机路径 |

默认**只跑改动对应的增量**；改 core 数据模型、扫描器、存储迁移、跨模块重构或发版前才逐条跑全量（复合 `npm run verify` 会被安全策略拦，必须逐条）。

## 7. 已知技术债（按优先级）

1. `renderer/reader/novel/NovelReader.tsx`（≈2.0k 行）：视图层（顶栏 / 设置面板 / 翻页条 / 朗读菜单）已抽到 `NovelReaderChrome.tsx`，剩下的滚动、分页、接章、边缘判定、TTS 接线仍在同一组件里，下一步按 hook 拆。
2. `store/appStore.ts`（≈1.4k 行）：书库、偏好、增强、toast 混在一个 store，可按 slice 拆。
3. 纵向虚拟列表（`ComicScrollReader`）按估算行高落位：打开在较后页时，上方页没解码，落点偏前（实测进度第 7 页落在第 2 页附近）。修法是落位后逐帧校正（PDF 已用 `flowLayout` 这么做），漫画侧还没接。
4. PDF 目录只保留层级缩进，不做折叠；缩略图网格每次打开重新渲染。
5. `RemoteMountDialog.tsx` 因远程冻结仍用旧的浅色写死样式（`verify:theme` 对它豁免）；它的文案也仍是中文（`verify:i18n` 对它豁免）。远程解冻时一并做 i18n。
6. **主进程错误消息仍是中文**（REQ-08.10 / P1）：渲染层的 `errorText()` 会把 IPC reject 的 message 原样弹 toast，因此英文 / 日文界面下，文件操作、挂载、导入等失败提示会露出中文。正确做法是主进程返回「错误码 + 参数」由渲染层 `t()`，或主进程改用同一套 `t()`；两种都要给 `tools/verify-*.ts` 补断言后再动。

## 8. 参考项目与取舍

重构时对照了三类同类项目，只借结构，不搬代码（许可见各仓库）。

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
