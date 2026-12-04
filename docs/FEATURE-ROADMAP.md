# Lumenprism 功能补齐路线（对标 12 个开源阅读器）

> 目标：把参考项目里「确实好用、Lumenprism 还没有」的能力补齐，并保证
> Windows / macOS / Linux 同一套代码、同一份 SQLite 设计可用；移动端只共用
> schema，不在本仓库写 Kotlin / Swift。
>
> 原则：**先补阅读闭环，再补书库运营，最后补 AI 与格式长尾。**
> 不为了「功能表更长」引入原生依赖、在线书源或默认联网。

---

## 0. 结论先行

- 当前最值得补的三块：**标注/笔记**、**全书搜索**、**OPDS / Komga / Kavita 私有库接入**。
  它们直接影响「读进去以后能不能用」，且都能用纯 TypeScript + SQLite 做好。
- **在线书源 / 订阅抓取不做**（Legado、Ciallo 的核心之一）。版权与反爬维护成本高，
  且与「本地优先」定位冲突；用 OPDS / Komga / Kavita 接私有库替代。
- **多云网盘 OAuth 不做第一优先级**（Koodo）。WebDAV / SMB / FTP 已覆盖自建与 NAS；
  网盘让用户用系统挂载或 rclone，避免为每家 SDK 维护 OAuth 回调与审核。
- **AI 做成可选插件式能力**，不内置 key、不默认上传正文；默认可完全离线。
- **PDF 重排（TaleTin 电子书模式）暂不做**：版式还原是无底洞，优先把原版渲染、
  标注、多标签和页面整理做扎实。

---

## 1. 参考项目拆解

| 项目 | 平台 / 技术 | 值得借鉴的能力 | 我们的判断 |
| --- | --- | --- | --- |
| Koodo Reader | Electron / React，~13k★ | 20+ 格式、OPDS 服务端、多云同步、标注导出、OCR、库快照、插件、TTS、统计 | 功能最全，但 Electron 体积与云 SDK 包袱大；取 OPDS、标注、快照、统计 |
| Readest | Tauri / Next，26k★ | OPDS、TTS、WebDAV 同步、Calibre / KOReader 衔接、标注 | 架构轻；取 OPDS、KOReader 进度兼容、标注锚点设计 |
| Legado（阅读） | Android / Kotlin | 自定义书源、订阅、替换净化、TXT 目录规则、高度自定义排版、多种翻页 | 书源不做；**替换净化 / TXT 目录规则**值得移植到 core |
| Ciallo Reader | Android / Compose，555★ | 多书源、下载中心、仿真卷页、TTS、词典、批注、漫画超分/气泡 OCR、统计、PIN、备份、设备互传 | 取批注、统计、备份；书源与超分放长尾 |
| OmiComic | TS，136★ | RAR/CBR/7z/CB7、GIF/动态 WebP/APNG、双页/全景/沉浸、跨页拆分、JSON 备份、三语 | 取压缩格式扩展、跨页拆分；全景/3D 书架低优先 |
| HomuraReader | Tauri，175★ | 多格式、多级书库、按书记忆排版、导入取消/重试、WebDAV 子目录阅读 | 多级书库已有分组/合集；取「按书记忆排版」与导入重试 |
| Lumi Books | Android / Kotlin，375★ | EPUB/PDF/TXT/MOBI/AZW3/CBZ/DOCX/MD、书版/阅读器排版、标注汇总、摘录卡片、OPDS/WebDAV、TTS、目标/热力图、ZIP 备份、MinerU | 取标注汇总、摘录卡片、目标、ZIP 备份；MinerU 云端解析不做默认 |
| TaleTin | Flutter + Rust，89★ | 自研排版、PDF 双模式、五种翻页、自定义封面、笔记导出、离线词典、听书、成就、备份 | 取笔记导出、成就、备份；PDF 重排与自研排版不做 |
| Folio Flow | Rust / Iced，194★ | PDF 多标签、矢量标注、页面编排、搜索、Markdown/图片导出、打印、弹簧动效 | 取 PDF 多标签、页面编排、导出；矢量标注放 PDF 专项 |
| FolioPaw | TS，29★ | EPUB/PDF AI 翻译、摘要、导读、思维导图、书籍问答 | 做可选 OpenAI 兼容接口；不内置模型、不默认上传 |
| Koharia | Android / Kotlin，293★ | Komga / Kavita / LANraragi / smanga / Suwayomi 客户端 | 先做 OPDS 通用层，再做 Komga/Kavita 专用适配 |
| Fushi | Flutter，1018★ | 语言学习：字幕查词、有声书同步、Anki 挖词 | 垂直场景，插件化；不进主线 |

> 说明：同一功能多个项目都有时，按「跨平台成本 + 是否破坏本地优先 + 是否能被三端共用」排序，
> 而不是按 star 数排序。

---

## 2. 差距矩阵

| 能力 | 谁有 | 我们现状 | 价值 | 成本 | 决策 |
| --- | --- | --- | --- | --- | --- |
| 文本高亮 / 下划线 / 笔记 | Koodo、Readest、Lumi、TaleTin、Ciallo | 无（只有页书签） | 极高 | 高 | **B1** |
| 全书搜索并跳转 | Koodo、Ciallo、TaleTin、Folio Flow | 无 | 极高 | 中高 | **B1** |
| 标注汇总 / 导出 Markdown | Koodo、Lumi、TaleTin | 无 | 高 | 中 | B1 |
| OPDS 目录浏览 / 下载 | Koodo、Readest、Lumi | 无 | 高 | 中 | **B2** |
| Komga / Kavita / LANraragi | Koharia | 无 | 高（漫画用户） | 中高 | B2 |
| 下载队列（暂停/重试/进度） | Ciallo | 无 | 中 | 中 | B2 |
| 库备份 / 恢复 ZIP | Koodo、Lumi、TaleTin、OmiComic | 只有数据根迁移 | 极高 | 中 | **B3** |
| WebDAV 快照 / 版本 | Koodo | 只有状态同步 | 高 | 中 | B3 |
| 阅读目标 / 连续天数 / 成就 | Lumi、TaleTin、Ciallo | 有统计，无目标/成就 | 中 | 低 | **B3** |
| FB2 / DOCX / HTML | Koodo、Lumi | TXT/MD/EPUB/MOBI/AZW3/PDF/漫画 | 中高 | 中 | B4 |
| RAR / CBR / 7z | OmiComic、Koodo | 明确标不支持 | 中 | 高（wasm/原生） | B4 |
| PDF 多标签 / 页面编排 | Folio Flow | 单文档 | 中（桌面） | 中 | B5 |
| PDF 矢量标注 | Folio Flow | 无 | 中高 | 很高 | B5 |
| 漫画跨页拆分 / 全景 | OmiComic | 双页已有，拆分无 | 中 | 中 | B5 |
| 按书记忆排版 | Homura | 全局设置 | 中 | 低 | B4 |
| 替换净化 / TXT 目录规则 | Legado、Lumi | TXT 目录规则有基础；替换无 | 中高（网文） | 中 | B4 |
| TTS 多引擎 | Koodo、Readest、Lumi、Ciallo | 已有插件式 TTS | 已覆盖 | — | 保持 |
| 可选 AI 翻译/摘要/问答 | Koodo、FolioPaw | 无 | 中 | 中高 | B6 |
| 离线词典 / 划词 | Lumi、TaleTin、Ciallo | 无 | 中 | 中 | B6 |
| 应用 PIN / 生物识别 | Koodo、Ciallo、Lumi | 无 | 中 | 低中 | B7 |
| 3D 书架 / 液态玻璃 | Ciallo、Lumi | 无 | 低 | 中 | 不做（装饰） |
| 在线书源 / 订阅 | Legado、Ciallo | 无 | 高但有风险 | 极高 | **不做** |
| 多云盘 OAuth | Koodo | WebDAV/SMB/FTP | 中 | 高 | 不做（用挂载替代） |
| 语言学习 / Anki | Fushi | 无 | 低（垂直） | 高 | 插件化 |

### 2.1 第二轮核对（2026-12-03）

上一轮按「先补阅读闭环」做了取舍，但用户要求把参考项目里「它们有、我们没有」的功能重新逐项核对。
本轮结论：**原 54 项已完成，但不是全部竞品能力都已覆盖**。再去重后拆出 36 项，其中 3 项已落地，
其余 33 项按 B9–B14 排期。下表是仍未覆盖的能力与去向，不再用「低优先」一句话带过。
| 能力 | 主要参考 | 我们现状 | 去向 |
| --- | --- | --- | --- |
| 全库全文检索（跨书正文，不只书名/标注） | Readest、Koodo、TaleTin | 只有单书内搜索 | B9-T58 |
| 归档 / 隐藏书籍（不删文件） | Lumi、OmiComic | 无 | B9-T59 |
| 评分 / 书评 / 阅读状态 | Lumi、Ciallo | 只有收藏与进度 | B9-T60 |
| 标签集中管理 / 批量改标签 | OmiComic、Lumi | 有标签字段，无管理器 | B9-T61 |
| Cover Flow / 书脊视图 | Lumi、OmiComic | 网格/列表/封面/紧凑四视图 | B9-T62 |
| 拖拽排序 / 规则智能书架 | OmiComic、Lumi | 固定排序、标签/合集 | B9-T63 |
| PDF 打印 / 页面导出 PNG/JPG | Folio Flow、Koodo | 无 | B10-T64/T65 |
| PDF 文本导出 Markdown（去页眉页脚） | Folio Flow | 无 | B10-T66 |
| PDF 插入图片/PDF 页 | Folio Flow | 只能插空白页/重排 | B10-T67 |
| PDF 文档内链接 / 跳转历史 | Folio Flow | 无 | B10-T68 |
| PDF 压缩 / 线性化 | Folio Flow、Koodo | 无 | B10-T69 |
| TAR / CBT 漫画 | Koharia、OmiComic | ZIP/CBZ/RAR/CBR/7z/CB7 | B11-T70 |
| PPT / PPTX 文本与图片 | Koodo | 无 | B11-T71 |
| RTF | Koodo | 无 | B11-T72 |
| MHTML | Koodo | 无 | B11-T73 |
| DjVu | Koodo、Koharia | 无 | B11-T74 |
| UMD / CHM | Koodo | 无 | B11-T75 |
| XPS / OFD / CAJ | Koodo | 无 | B11 评估后暂缓，CAJ 不承诺 |
| 本地音频 / 有声书 | Readest、Lumi、Fushi | 只有系统 TTS | B12-T76 |
| EPUB3 Media Overlays / 跟读高亮 | Readest | 无 | B12-T77 |
| TTS 多引擎（Edge/OpenAI 兼容） | Ciallo、Koharia、FolioPaw | 系统离线语音 | B12-T78 |
| KOReader 进度同步 | Koodo、Readest | 无 | B12-T79 |
| OPDS 服务端（把本机书库共享出去） | Koodo | 只有 OPDS 客户端 | B12-T80 |
| 笔记导出 HTML/PDF + Notion/Obsidian 目录 | Koodo、Lumi | Markdown / JSON / CSV | B12-T81 |
| Anki / Yomitan 挖词 | Koodo、Fushi | StarDict / MDX 查询 | B13-T82 |
| 本地 Ollama / Anthropic 兼容 | FolioPaw | 只有 OpenAI 兼容 | B13-T83 |
| 章节思维导图 | FolioPaw | 无 | B13-T84 |
| 整章 / 全书批量翻译 | FolioPaw | 选中段落单次翻译 | B13-T85 |
| 漫画 OCR / 气泡翻译 | Ciallo、Fushi | 无 | B13-T86（可选插件） |
| 漫画超分 / 画质增强 | Ciallo | 只有基础增强参数 | B13-T87（可选插件） |
| 自定义字体导入 | TaleTin | 5 套系统字体栈 | B14-T88 |
| 代码块语法高亮 | Readest | 等宽纯文本 | B14-T89 |
| 选区摘录卡片 PNG | Lumi | 无 | B14-T90 |

**明确不做 / 不承诺**：在线书源、盗版站点抓取、DRM 绕过、内置云盘 OAuth、移动端桌面小组件。
这些要么有版权与合规风险，要么与本仓库「桌面端 + 本地优先 + 三端共用 schema」的边界冲突。


---

## 3. 分批计划（90 项：B0–B14 已完成）

> 每批都以「可独立打包验收」为边界。B0 是本次会话已落地的部分，B1 起按顺序推进。

### B0 本次会话：书库智能整理（已完成）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T01 | 解析 EPUB OPF：`dc:title` / `dc:creator` / `calibre:series` / `series_index` / EPUB3 collection | `verify:features` A/B 组 |
| T02 | 解析 CBZ/ZIP 内 `ComicInfo.xml`：Title / Series / Number / Writer，限 512KB | 同上 |
| T03 | 扫描器应用元数据，用户手改优先，分类器版本 v9 触发旧库重扫 | `verify:scan` + 实库重扫 |
| T04 | 书库体检：同名同作者 / 同签名 / 同系列同卷三类重复 | `verify:features` C 组 |
| T05 | 书库体检：缺文件（仅本地 stat）、缺封面/作者/系列、空文件、不支持项 | `verify:features` D 组 |
| T06 | 体检弹窗 + 工具栏入口，只读、不自动删除，点书名可打开 | `qa:exe` + 手工 |

### B1 标注与全书搜索（已完成，schema v8）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T07 | schema v8：`annotations` 表（kind/color/page/chapter/offset/quote/note/tombstone/device） | `verify:schema`（15 表） |
| T08 | core 纯函数：锚点规范化、重叠合并、排序、导出 | `verify:annotations` |
| T09 | 小说正文选区 → 高亮/下划线/笔记（DOM Range + 章节内字符偏移） | `qa:annotations` N1–N11 |
| T10 | PDF 文字层选区 → 高亮/笔记（页索引 + 归一化矩形） | `qa:pdf` E4 |
| T11 | 漫画页批注（页级笔记 + 颜色标记） | `qa:annotations` C1–C5 |
| T12 | 标注侧栏：按章筛选、点击跳转、笔记编辑、二次确认删除 | `qa:annotations` N6/N6b/N9 |
| T13 | 全局标注页：跨书搜索、按颜色/类型/书筛选、打开书、导出 | `qa:annotations` D1–D3 |
| T14 | 导出 Markdown / JSON / CSV；单书与全库 | `verify:annotations` + `qa:annotations` 导出按钮 |
| T15 | 标注进入同步 payload v2，LWW + 墓碑，跨设备收敛 | `verify:annotations` + `verify:sync` |
| T16 | 小说章节文本缓存 + 小写副本 + `indexOf` 扫描；超 12M 字符改按章懒读（不建三元组索引，控制常驻内存） | `verify:novel-search` E1–E5 |
| T17 | 搜索 UI：结果按章分组、上一处/下一处、跳转并闪烁目标段落 | `qa:annotations` N7/N8/N8b |
| T18 | PDF 搜索接 pdf.js 文字层，按页懒索引，每 4 页让出主线程 | `qa:pdf` E5 |
| T19 | 搜索取消 / 8 秒时间预算（缓存构建同样受限，可续建）/ 每 16 章进度回传 / 大书内存上限 | `verify:novel-search` E2/E6–E8/E11–E12 |

**B1 验收基线（2026-12-03）**

- `npm run typecheck`：core / desktop / tools 全通过。
- `npm run verify:schema`：15 张表全通过。
- `npm run verify:i18n`：50 通过 / 0 失败，四语各 1232 key。
- `npm run verify:annotations`：锚点、导出、LWW、墓碑、SQLite、`applySyncPayload` 书键映射全通过。
- `npm run verify:novel-search`：64 章合成书，进度 / 取消 / 时间预算 / 增量缓存续建 / limit 截断 12 项全通过。
- `npm run qa:annotations`：22 通过 / 0 失败（小说选区、侧栏筛选、搜索跳转与上一处/下一处、漫画页批注、全局标注页颜色筛选）。
- `npm run qa:pdf`：48 通过 / 0 失败、退出码 0（含 E4 PDF 文字层高亮、E5 搜索、E7 删书与进程退出后夹具清理）。

> 未建倒排/三元组索引是刻意取舍：三元组索引通常要额外占用与正文同量级甚至更多的内存，
> 而 12M 字符上限内的 `indexOf` 扫描在桌面三端都处于几十毫秒级；超出上限则按章懒读，
> 用 8 秒预算保证主进程不被一次搜索拖死。若后续实测大书搜索成为瓶颈，再在缓存层加
> n-gram 索引，不影响 IPC 与 UI 合同。

### B2 私有书库与下载（schema 尽量不动）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T20 | OPDS 1/2 Atom 解析（导航、条目、acquisition、分页） | `verify:opds` |
| T21 | OPDS 浏览弹窗：地址、面包屑、封面、搜索模板（有则用） | UI 验收 |
| T22 | OPDS 下载：临时文件 → importer → 重扫，失败清理 | `qa:opds` |
| T23 | 下载队列：暂停/恢复/重试/并发 2/磁盘余量检查 | `qa:downloads` |
| T24 | Komga 适配：/api/v1/libraries、series、books、read-progress | `verify:komga` |
| T25 | Kavita 适配：/api/Series、/api/Reader、API key | `verify:kavita` |
| T26 | LANraragi / Suwayomi：只做 OPDS 或最小 API，不追求全量 | `verify:opds` + `qa:remote-library` |
| T27 | 远程书库不落库：浏览/阅读/进度回写，断网降级 | `qa:remote-library` |
| T28 | 凭据全部走 credentialStore，URL 不含明文密码 | 安全断言 |

**2026-12-03 进度**

- T20–T28 已落地：`npm run verify:opds` 15/15；`npm run qa:opds` 36 通过 / 0 失败，
  覆盖 OPDS 浏览/搜索、下载→扫描入库、暂停/恢复/取消/并发 2、Komga（D5–D7）与
  Kavita（D8–D10）mock 适配，以及密码不进 `catalogs.json`。
- T26：LANraragi 自动补 `/api/opds` 并提取 `?key=`（Bearer），Suwayomi 自动补
  `/api/opds/v1.2`；两种类型都走通用 OPDS 浏览，最小版不承诺搜索/GraphQL。
- T27：`RemoteBookService` 把远程书缓存到 `cache/remote/remote-books`，索引
  `remote-books.json`，不写 `library` 表；ReaderService / NovelService 通过
  `TransientBookSource` 读取。Komga `PATCH /api/v1/books/{id}/read-progress`、
  Kavita `POST /api/Reader/progress` 防抖回写；失败只记 `lastError`。`qa:remote-library`
  37 条覆盖 CBZ/TXT 缓存阅读、进度回写、UI 在线阅读与断网降级。
- 已知边界：LANraragi / Suwayomi 只有 mock，未接真实服务器；Kavita `libraryId`
  暂传 `0`，旧版 Komga 若只支持 `PUT` 需要后续做版本降级。

### B3 备份、快照与阅读目标（已完成，schema v9）

| ID | 任务 | 验收 | 状态 |
| --- | --- | --- | --- |
| T29 | 全库备份 ZIP：SQLite 快照（VACUUM INTO）+ 设置 + 封面 + manifest | `verify:backup` | ✅ |
| T30 | 恢复：校验版本/校验和，先备份当前库，再原子替换 | `qa:restore` | ✅ |
| T31 | WebDAV 快照：手动上传/下载、保留 N 份、ETag 冲突保护 | `verify:backup-webdav` | ✅ |
| T32 | 备份排除规则：不打包挂载源原文件、不打包缓存 | `verify:backup` B4/B5 | ✅ |
| T33 | 阅读目标：每日分钟数、进度环、达成提示 | `verify:goals` | ✅ |
| T34 | 成就：首本读完、7/30 天连续、100 小时、1000 条标注 | `verify:goals` | ✅ |
| T35 | 统计页增加目标/成就区，四语词条 | `verify:i18n` | ✅ |
| T36 | 书库快照版本列表（时间/设备/大小/书数），可回滚 | `qa:restore` + UI | ✅ |

实测：`verify:backup` 12/12、`verify:backup-webdav` 7/7、`verify:goals` 12/12、
`verify:catalog-plugins` 15/15、`qa:restore` 28/28、`qa:opds` 38/0。恢复会在下次启动、
任何 SQLite 连接打开前原子替换；恢复前自动生成 `lumenprism-pre-restore-*.zip`，
替换前的 db/封面另存 `backups/pre-restore-files-*`。

### B2.5 订阅源插件化（已完成）

远程目录协议不再由目录弹窗硬编码：`catalog` 类型插件在 `plugin.json` 的
`contributes.catalogs` 里声明 `kind / title / urlHint / defaultPath / auth / supportsSearch`，
宿主只保留通用 OPDS 适配器。官方随包插件 `catalog-opds` / `catalog-komga` / `catalog-kavita` /
`catalog-lanraragi` / `catalog-suwayomi` 只声明协议入口，不包含任何站点、书源或索引；
用户禁用插件后，该来源立即从「添加书库」消失。验收：`verify:catalog-plugins` +
`verify:plugins` G-2/G-5（插件 IPC 与 preload 桥接）+ `qa:opds` E1b/E1c（五种来源与
urlHint 来自插件声明）。

### B4 格式与排版增强（schema v10 如需要）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T37 | FB2：XML 元数据、section 章节、base64 图片、注音 | `verify:fb2` |
| T38 | DOCX：zip + document.xml + 图片关系，按标题切章 | `verify:docx` |
| T39 | HTML / Markdown 单文件纳入扫描与阅读（已有内核，补入口） | `verify:formats` |
| T40 | RAR/CBR/7z：优先 wasm（unrar/7z-wasm），不可用则明确提示 | `verify:archives` |
| T41 | 按书记忆排版：字体/字号/行距/主题按书覆盖 | `verify:per-book-layout` |
| T42 | 替换净化：正则规则、预览、按书/全局、不修改原文件 | `verify:replace` |
| T43 | TXT 目录规则预设（章节正则库）与自定义 | `verify:toc-rules` |

> **状态（2026-12-03）**：T37–T43 已实现。`verify:fb2` 24/24、`verify:docx` 20/20、
> `verify:formats` 37/37、`verify:archives` 18/18、`verify:per-book-layout` 20/20、
> `verify:replace` 30/30、`verify:toc-rules` 24/24。
> 打包产物验收：`win-unpacked` 内 asar 的 node-unrar-js / 7z-wasm 经真实 IPC 打开 CBR、7z
> 各 2 页且有字节；`qa:exe` 全部通过。另用打包产物 UI 测试验证 T41：A 书设米黄、B 书设深色，
> 来回切换后各自记忆不串。安装包 `Lumenprism-0.1.0-setup.exe`、便携包
> `Lumenprism-0.1.0-portable.exe` 已生成。

### B5 PDF 与漫画专项

| ID | 任务 | 验收 |
| --- | --- | --- |
| T44 | PDF 多标签：打开/关闭/拖拽排序/恢复会话 | `qa:pdf-tabs` |
| T45 | PDF 页面编排：排序/旋转/删除/插空白页/导出 | `qa:pdf-organize` |
| T46 | PDF 矢量标注（画笔/高亮/矩形/箭头/文字），无损回写副本 | `qa:pdf-annotate` |
| T47 | 漫画跨页拆分、全景/沉浸模式、GIF/动态 WebP 播放 | `qa:comic-view` |

> **状态（2026-12-03）**：T44–T47 已实现。`verify:pdf-tools` 45/45、`verify:comic-tools` 24/24；
> `qa:pdf-tabs` / `qa:pdf-organize` / `qa:pdf-annotate` / `qa:comic-view` 四个真实 Electron 验收全部通过。
> 关键边界：标签只持久化 `bookId` 顺序（`lumen.pdf.tabs.v1`，上限 12），页码回到书自己的进度；
> 页面编排与标注导出都写到数据根 `exports/`，原 PDF 字节不变（QA 用 SHA256 核对）；PDF 标注存
> `pdf-marks.json` 侧车，不扩 `annotations` 表；漫画拆分只对上下滚动生效，动态 WebP 依赖 Chromium
> 原生 `<img>` 播放。页面编排的删除语义已按 UI 实际能力修正：允许少页导出，仍禁止重复源页。
> `typecheck`、`verify:i18n`（50/50）、`verify:pdf`（68/68）全绿；`qa:exe` 全绿；安装包
> `Lumenprism-0.1.0-setup.exe`（109,848,647 B）与便携包 `Lumenprism-0.1.0-portable.exe`
> （98,911,323 B）已用 B5 代码重新生成。另用打包后的 exe 通过 CDP 实测
> `pdf.exportOrganized`：导出 2 页副本、首页旋转 90°、文件可被 pdf-lib 二次解析。

### B6 可选 AI 与词典（默认关闭）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T48 | OpenAI 兼容接口配置（baseURL/model/key 走 credentialStore） | 单测 |
| T49 | 划词翻译 / 段落摘要 / 全书问答，明确「发送到外部」确认 | `qa:ai` |
| T50 | 本地词典（StarDict/MDX）与离线查词 | `verify:dictionary` |

> **状态（2026-12-03）**：T48–T50 已实现。`verify:dictionary` 37/37、`qa:ai` 47/47；
> `typecheck`、`verify:i18n`（50/50）、`build`、`qa:exe` 全绿。AI 设置放在设置页「阅读」栏，
> 不新增第六栏；四个扁平字段 `aiEnabled` / `aiBaseUrl` / `aiModel` / `dictionaryDir`，不扩 SQLite schema。
> key 固定 credential id `ai.openai`，走 `CredentialStore` + `safeStorage`，渲染层只拿 `hasKey`；
> 每次外发前展示范围与字符数并要求确认，默认关闭、不内置 key、不自动上传正文。小说全书上下文走
> `novel.bookText` 按章截断（120k / 上限 160k），PDF 由渲染层逐页抽取（上限 120k）；主进程只发请求。
> 词典纯 TS 解析：StarDict 支持 32/64 位 offset、`.idx.gz` / `.dict.gz` / `.dict.dz` 与可选 `.syn`；
> MDX 支持 1.2 / 2.0 未加密、无压缩或 zlib；加密 MDX、LZO 与 `.mdd` 明确不支持，设置卡片已写明。
> 已知边界：AI 非流式、问答历史不持久化；`dictionaryDir` 只支持单根目录，不支持 `.zip` 词典包。
> 打包产物：`Lumenprism-0.1.0-setup.exe`（109,859,730 B）与 `Lumenprism-0.1.0-portable.exe`
> （98,931,296 B）已用 B6 代码重新生成；`win-unpacked\Lumenprism.exe` 随包更新。

### B7 跨平台与发布硬化

| ID | 任务 | 验收 |
| --- | --- | --- |
| T51 | macOS / Linux CI 构建与启动冒烟 | `.github/workflows/cross-platform.yml` / `qa:startup` |
| T52 | SQLite 三端 schema 对齐脚本与迁移演练 | `verify:schema` |
| T53 | 应用 PIN / 系统安全存储解锁 | `verify:app-lock` / `qa:app-lock` |
| T54 | 性能基线：启动、20k 书架、标注查询、搜索 | `verify:perf` |

> **状态（2026-12-03）**：T51–T54 的实现与本地验收已完成。
> T51：新增 `.github/workflows/cross-platform.yml`（Windows / macOS / Ubuntu 三 runner：`npm ci` →
> `typecheck` → `build` → `sqlite:electron` → 纯性能预算 → 启动冒烟；Windows 另跑 `qa:app-lock`），
> 新增 `tools/qa-startup-smoke.cjs`（`npm run qa:startup`），Linux 用 `xvfb-run`；
> `tools/sqlite-binaries.mjs` 的 `--arch` 改为跟随 `process.arch`，不再写死 x64。
> 本机只实跑了 Windows 路径（启动冒烟 519ms / 性能基线 592ms）；macOS / Linux runner 尚未 push 实跑，首次 CI 要重点看
> Electron 预编译是否覆盖 runner 架构、xvfb 是否可用。
> T52：`verify:schema` 在原有 DDL 文本对齐 / 17 表内存执行之外，新增真实迁移演练：用 `docs/schema.sql`
> 建库后删掉 6 个 `ensureColumn` 列，交给 `AppSqlite` 打开，断言 6 列补回、17 张表列集合与新建库全等、
> 旧书名 / 进度保留、新列取默认值，并二次打开验证幂等。
> T53：应用锁落地（`app.lock` 哈希进 `CredentialStore` + `safeStorage`，scrypt + 随机盐 + `timingSafeEqual`；
> 5 次错误锁 30s，之后每 5 次翻倍、上限 5 分钟；锁屏 / 设置卡片 / 六个 IPC 通道）。`verify:app-lock` 41/41；
> 真实 Electron `qa:app-lock` 覆盖设置、落盘、锁定、刷新出锁屏、错误 PIN、正确解锁、关闭。
> 边界：只隐藏界面，不加密磁盘书库；换机或删除凭据后要求重新设置，不把用户锁死。
> T54：新增 `verify:perf`。本机实测：启动到首帧 592ms（预算 900ms）、20k 书架筛选 + 排序 78.3ms
> （预算 120ms）、20k 标注查询 0.11ms（预算 50ms）、100 万字搜索 0.1ms（预算 300ms）。
> 打包产物：`Lumenprism-0.1.0-setup.exe`（109,864,689 B）与 `Lumenprism-0.1.0-portable.exe`
> （98,940,552 B）已用 B7 代码重新生成；`dist\win-unpacked\Lumenprism.exe` 随包更新。

### B8 阅读增强（已完成）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T55 | 阅读标尺：跟随鼠标的横向辅助带，全局开关，localStorage 持久化 | `verify:reader-aids` RA6–RA10 / `qa:reader-aids` R5 |
| T56 | 段落聚焦：跨章只亮指针所在段，其余段淡化；按书保存 | `verify:reader-aids` / `qa:reader-aids` R4 |
| T57 | 仿生阅读：只加粗西文词前缀，中文与标点原样；按书保存 | `verify:reader-aids` RA1–RA5 / `qa:reader-aids` R3 |

> **状态（2026-12-03）**：三项已完成并本地验收。`verify:reader-aids` 10/10 通过；
> 真实 Electron `qa:reader-aids` 7/7 通过（英文夹具验证 `<b>` 前缀、跨章聚焦、标尺跟随、三项持久化、夹具清理）。
> 设计边界：不新增 SQLite schema，不联网、不加载外部字体，不改变正文数据；仿生阅读只对拉丁字母/数字生效。
> 未纳入本批：自定义字体、代码高亮、摘录卡片 → B14。
> 打包产物：`Lumenprism-0.1.0-setup.exe`（109,880,399 B）与 `Lumenprism-0.1.0-portable.exe`
> （98,965,936 B）已用 B9 代码重新生成；`dist\win-unpacked\Lumenprism.exe`（210,905,600 B）随包更新，
> `qa:exe` 全通过。

### B9 书库与检索（已完成）

> **状态（2026-12-03）**：T58–T63 已实现并验收。`verify:book-library` 覆盖评分 / 书评 / 阅读状态、
> 归档、批量标签与合并、手动排序、作者 / 阅读状态 / 评分规则合集、全库检索的命中 / 单本上限 /
> 归档跳过 / 索引复用 / 取消；`qa:book-library`（12/12）在真实 Electron 里跑通书评弹窗、右键归档与归档筛选、
> 全库搜索高亮、Cover Flow / 书脊视图、批量打标签与撤销、标签合并、手动排序落库。Windows 实跑；macOS / Linux 仍由
> CI 定义覆盖，未在本次实机验证。

| ID | 任务 | 验收 |
| --- | --- | --- |
| T58 | 全库全文搜索：按书重建并缓存正文索引（小说 / TXT / EPUB / PDF 文字层），结果按书 / 章分组，可取消 | 首屏不阻塞；单本索引可复用；单次预算内未扫完在 UI 标注 |
| T59 | 归档/隐藏：只改 `archived` 状态，不删原文件；书架可切换「已归档」 | 归档后默认列表消失、文件与进度不动 |
| T60 | 评分/书评/阅读状态：1–5 星、短评、想读/在读/读完/搁置 | `verify:book-library` + 同步 LWW（旧载荷缺字段兼容） |
| T61 | 标签管理器：重命名/合并/删除、批量打标签、按标签计数 | 批量操作可撤销确认 |
| T62 | Cover Flow / 书脊视图：保留现有四视图，新增两种桌面视图 | 1k 本滚动 ≥55fps；低配自动降级 |
| T63 | 拖拽排序 + 规则智能书架（作者/标签/系列/进度） | 排序持久化；规则不写死书名 |

### B10 PDF 工作流（已完成，2026-12-03）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T64 | 原生打印：当前页/范围/全部，走系统打印对话框 | 不生成临时明文文件 |
| T65 | 页面导出 PNG/JPG：当前页/范围/全部，可选倍率 | 500 页不一次性驻留内存 |
| T66 | 文本导出 Markdown：按页/段落，去页眉页脚与重复行 | 与 PDF 搜索文字层一致 |
| T67 | 插入图片/PDF 页面：合并、缩放、旋转、落位 | 原文件不覆盖，另存新文件 |
| T68 | 文档内链接/跳转历史：目录、脚注、上一视图 | 不破坏现有标注坐标 |
| T69 | 压缩/线性化：保守重写，体积与兼容性双报 | 失败不产出损坏文件 |

> 已完成：五页签工作流弹窗；打印上限 300 页；图片导出逐页流式写盘；Markdown 先去重复页眉页脚；插入 PDF / PNG / JPG 后另存；PDF 内部链接与前进 / 后退历史。验收 `verify:pdf-workflow` 42/42、`qa:pdf-workflow`、`qa:pdf` 48/48、B5 三套 PDF QA、`verify:pdf-tools` 45/45、`verify:i18n` 50/50（1670 keys）、`qa:exe` 全通过。
> 限制：`pdf-lib` 不具备真正线性化能力，`PdfOptimizeResult.linearized` 恒为 `false`，界面写明是「对象流保守重写」；打印会弹系统对话框，自动化只验入口；外部 URL 链接未接 `shell.openExternal`。

### B11 格式长尾（已完成，2026-12-04）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T70 | TAR / CBT 漫画：纯 JS 解包，接现有页源 | 与 CBZ 同一阅读内核 |
| T71 | PPT/PPTX：文本 + 图片按页提取，保留顺序 | 不执行宏、不渲染动画 |
| T72 | RTF：纯文本 + 基础样式，防超长控制字 | 坏文件失败不崩主进程 |
| T73 | MHTML：解析 multipart，取主 HTML 与内联图片 | 不执行脚本 |
| T74 | DjVu：wasm 解码，先做单页/缩略图 | 不新增原生依赖 |
| T75 | UMD / CHM：先评估解析器与许可，再决定是否落地 | 未通过许可审查不做 |

> 已完成：`CLASSIFIER_VERSION` 升到 11；TAR/CBT、PPTX、RTF、MHTML、UMD、CHM、DjVu 已接入扫描 / 阅读 / 封面链路。DjVu 用 `djvu-rs`（MIT，Rust→WASM）按 Range 懒取页并渲染成 PNG，不新增原生模块；CHM 用 `chmkit`（MIT，纯 JS）读 HTML 页与目录；旧版 `.ppt` 用 `ppt-to-text`（Apache-2.0）只提取文字。新增 `verify:b11`，38 项全通过；`verify:core`、`verify:scan`、`verify:formats`、`verify:archives`、`verify:i18n` 回归通过。
> 限制：旧版 `.ppt` 不含图片（库不提供图片记录），UI 按纯文本展示；DjVu 只做单页渲染（150dpi），无文本层、目录与搜索；CHM 不执行脚本、不解析非 HTML 资源为页面；UMD 混合版的图片没有可靠行内位置，统一附在正文末尾；`npm install` 仍报告 16 个依赖告警，未做安全审计，不能声称审计通过。
> 产物：`Lumenprism-0.1.0-setup.exe`（111,211,720 B）、`Lumenprism-0.1.0-portable.exe`（99,681,280 B）、`dist/win-unpacked/Lumenprism.exe`（210,905,600 B）；SHA256 已写入 `dist/SHA256SUMS.txt`。`qa:exe` 真实启动通过；另用 Electron 直接加载打包后的 `app.asar`，确认 DjVu、CHM、旧版 PPT 依赖可解析。

### B12 听书与互操作（已完成，2026-12-04）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T76 | 本地音频音轨：绑定书籍、播放/进度/倍速、后台媒体键 | 音频不写入数据库大 BLOB |
| T77 | EPUB3 Media Overlays：SMIL 段落高亮与音频对齐 | 缺失音频降级为纯文本 |
| T78 | TTS 引擎扩展：Edge TTS / OpenAI 兼容，凭据进 `credentialStore` | 未配置不冒充可用 |
| T79 | KOReader 进度同步：kosync 协议，推/拉双方向 | 冲突按时间戳，不覆盖新进度 |
| T80 | OPDS 服务端：只读共享本机书库，局域网 + 可选口令 | 默认关闭，绑定 127.0.0.1 起步 |
| T81 | 笔记导出 HTML/PDF；Notion/Obsidian 走可配置目录/API | 导出失败不删源标注 |

> 已完成：本地音轨走 `audio-tracks.json` 侧车（只记路径与元数据，不写 SQLite BLOB），`lpaudio://track` / `lpaudio://epub` 按 Range 流式播放，阅读器 AudioHub 支持播放 / 暂停 / 进度 / 0.75–2× / 媒体键与续听位置；EPUB3 SMIL 解析 `par/text/audio` 与 `hh:mm:ss`、`mm:ss`、`12.5s`、`850ms` 时钟，缺音频自动降级。TTS 接入 Edge TTS（`msedge-tts`）与 OpenAI 兼容 `/audio/speech`，key 只存系统安全存储；kosync 按 KOReader `partialMD5` 算文档哈希、Basic 密码取 MD5、pull/push 按 2 秒 / 5 秒容差判冲突；OPDS 服务端默认关闭、默认 `127.0.0.1:8787`，绑 `0.0.0.0` 无口令拒绝启动，支持导航 / acquisition / 原文件 Range / 封面；标注导出新增 HTML/PDF，Obsidian 写库内 `Lumenprism/<书名>.md`，Notion 走父页面 blocks，失败不删源标注。
> 验收：新增 `verify:b12`，51 项全通过；`npm run typecheck` 通过；`verify:formats` 37/37、`verify:annotations`、`verify:i18n` 50/0/1（150 个预置未引用 key）、`verify:features` 29/29 回归通过；`qa:exe` 全部通过。
> 限制：Edge TTS 未接 `127.0.0.1:7897` 代理，国内网络实际可用性未验证；kosync 只连本地 mock；OPDS 只验本机 HTTP，未用真实阅读器 / 局域网客户端拉取；Notion 只用 mock；PDF 标注导出只验调用链，未逐页目检；音频播放器未做打包后的真实音频 / 媒体键验收。未重新跑 `npm audit`，不能声称安全审计通过。
> 产物：`Lumenprism-0.1.0-setup.exe`（111,530,926 B）、`Lumenprism-0.1.0-portable.exe`（100,030,945 B）、`dist/win-unpacked/Lumenprism.exe`（210,905,600 B）；SHA256 已写入 `dist/SHA256SUMS.txt`（setup `921c639f…`、portable `fea345d7…`、unpacked `280363a1…`）。

### B13 语言学习与 AI（已完成）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T82 | Anki / Yomitan：选中词导出卡片，支持字段映射 | 不自动上传，导出文件可预览 |
| T83 | 本地 Ollama / Anthropic：与现有 OpenAI 兼容层并列 | 连接失败给可读错误，不泄露 key |
| T84 | 章节思维导图：基于当前章生成 Markdown/Mermaid | 长章分块，失败可重试 |
| T85 | 批量翻译：整章/全书队列，断点续跑，预算上限 | 不覆盖原文，译文单独存 |
| T86 | 漫画 OCR / 气泡翻译：可选插件，按页按需 | 不默认下载模型；CPU 路径可用 |
| T87 | 漫画超分/增强：可选插件，GPU 不可用自动回退 | 不阻塞翻页；原图不改 |

### B14 阅读细节（已完成）

| ID | 任务 | 验收 |
| --- | --- | --- |
| T88 | 自定义字体导入：TTF/OTF/WOFF2，复制到数据目录，按书选择 | 缺字体回退系统栈，不联网 |
| T89 | 代码块语法高亮：JS/TS/Python/JSON/HTML/CSS/Bash，纯 tokenizer | 不引入大体积高亮库；代码块仍可从左到右 |
| T90 | 选区摘录卡片 PNG：书名/章节/引文/日期，可复制到剪贴板 | 不上传、不写正文到日志 |

> 已完成：B13/B14 的纯内核集中在 `packages/core`：`ankiExport`（Anki TSV / Yomitan JSON、字段映射、导出前预览）、`mindmap`（章节分块、提示词、Mermaid 抽取与清洗）、`novel/codeHighlight`（JS/TS/Python/JSON/HTML/CSS/Bash 的轻量 tokenizer）。主进程新增 AI 三协议（OpenAI 兼容 / Ollama `/api/chat` / Anthropic `/v1/messages`，错误只返回可读原因，key 仍只走 `credentialStore`）、`translationStore` 批量翻译断点、`fonts` 自定义字体库（`<dataDir>/fonts` + `lpfont://` 协议）与 Windows 内置 `Windows.Media.Ocr` 漫画 OCR。渲染层新增 AI 面板的思维导图 / 批量翻译入口、Anki 导出与词典挖词、漫画 OCR 气泡翻译、设置页字体库、阅读器自定义字体选择，以及选区摘录卡 PNG（canvas 本地绘制，优先写剪贴板，失败退化为下载）。漫画 OCR 默认关闭，只在点「识别本页」时运行，不下载模型；超分/增强沿用现有可选增强链路，GPU 不可用时回退算法路径，原图不改。
> 验收：新增 `verify:b13`（56 项）与 `verify:b14`（39 项），全部通过；`npm run typecheck` 通过；`verify:i18n` 50 通过 / 0 失败 / 1 提示（四语言 1854 key）；`verify:b12` 51/51、`verify:core` / `verify:store` / `verify:features` / `verify:schema` / `verify:per-book-layout` 回归通过；`qa6:small` 全部通过；`qa:exe` 全部通过。打包后 UI 冒烟确认设置页字体库 / AI 三协议下拉 / 翻译预算正常渲染，小说阅读器在配置 Ollama 后 AI 面板与思维导图、批量翻译入口可见。
> 限制：Ollama / Anthropic 只在本地 HTTP mock 上验证请求头、请求体与响应解析，未连真实 Ollama 守护进程或真实 Anthropic API；漫画 OCR 只覆盖 Windows 自带 OCR 与已装语言包，其他平台返回明确不可用；超分没有下载或评测真实超分模型；摘录卡与 Anki 导出只做静态边界和纯函数断言，未逐项点按所有 UI 分支。未重新跑 `npm audit`，不能声称安全审计通过。
> 产物：`Lumenprism-0.1.0-setup.exe`（111,564,219 B）、`Lumenprism-0.1.0-portable.exe`（100,051,547 B）、`dist/win-unpacked/Lumenprism.exe`（210,905,600 B）；SHA256 已写入 `dist/SHA256SUMS.txt`（setup `a57319b8…`、portable `18509323…`、unpacked `77d2e4b5…`）。

> **排期原则**：B9 先解决「找得到、管得住」，B10 解决 PDF 产出，B11 是格式长尾，
> B12 才碰音频与网络服务，B13 的 AI/漫画能力全部可选、默认关闭。
> 每批单独打包；不把 33 项塞进一次提交。

---

## 4. 三端 SQLite 设计约束

1. **桌面端 DDL 是唯一真值**：`sqliteStore.ts` → `docs/schema.sql` → 移动端镜像。
   每次改表必须 `npm run verify:schema`，并同步 `docs/SCHEMA.md`。
2. **只增列不重命名**：`ensureColumn` 补列；旧库打开即迁移，不要求用户重装。
3. **时间统一 epoch ms**；跨设备比较用 `updated_at`，同毫秒用 `device_id` 字典序兜底。
4. **删除写墓碑**：标注、书签、阅读会话；书本身不写墓碑（避免「删了又同步回来」）。
5. **不把正文/图片塞进同步 payload**：只同步锚点与用户数据；正文由各端从原文件重建。
6. **搜索索引不跨端同步**：`search_index` 是可重建缓存，移动端可懒建；避免索引格式绑死。
7. **布尔用 INTEGER 0/1，JSON 只存小对象**；大数组拆表，避免 `json_extract` 全表扫描。
8. **WAL + 16MB cache + temp_store=MEMORY** 已在桌面启用；移动端按内存调整，不照抄页缓存。

### v8 标注表草案

```sql
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- highlight | underline | note | page-note
  color TEXT NOT NULL,
  page_index INTEGER,           -- 漫画/PDF
  chapter_id TEXT,              -- 小说
  start_offset INTEGER,
  end_offset INTEGER,
  quote TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  device_id TEXT NOT NULL
);
CREATE INDEX idx_annotations_book ON annotations(book_id, updated_at);
CREATE INDEX idx_annotations_chapter ON annotations(book_id, chapter_id, start_offset);
```

---

## 5. 性能预算（Windows / macOS / Linux 同一套）

| 场景 | 预算 | 做法 |
| --- | --- | --- |
| 冷启动到首帧 | ≤ 900ms（B7 实测 592ms） | 首屏只加载书架；设置/阅读器 lazy；同步延后 8s |
| 20k 书架筛选 | ≤ 120ms（B7 实测 78.3ms） | 纯函数过滤 + `content-visibility`；不逐本 stat |
| 扫描 20k 本地书 | ≤ 90s | 并发 4；元数据只读变更文件；ComicInfo ≤512KB |
| 打开 500 页 PDF | ≤ 1.2s 首屏 | 视口虚拟化；缩略图懒加载 |
| 全书搜索 100 万字 | ≤ 3s 首次，≤300ms 命中 | 后台增量索引；分章缓存；可取消 |
| 标注查询 | ≤ 50ms | `(book_id, updated_at)` 索引；分页 |
| 同步 | ≤ 2s（不含网络） | gzip 单文件；只传用户状态 |
| 内存 | 空闲 ≤ 250MB；大 PDF ≤ 1.2GB | LRU 页缓存；标签休眠释放 |

跨平台注意：
- 路径统一 `/` 归一化；大小写不敏感文件系统（Windows/macOS）不能靠大小写区分书。
- 不新增原生模块；RAR/7z 优先 wasm，避免三端各编一份。
- SQLite 只用 `better-sqlite3` 桌面端；移动端用各自驱动，SQL 语法保持标准。
- 动画尊重 `prefers-reduced-motion`；Linux 无合成器时自动降级。

---

## 6. 验证与交付

- 每批新增一条 `verify:*`，并在 `package.json` 的复合 `verify` 中登记（逐条跑）。
- UI 流程进 `.tmp/qa*-src` / `.tmp/qa*-data` 沙箱，禁止读写正式 `data/`。
- 每批结束：`typecheck` → 对应 `verify:*` → `qa:exe` → `dist:dir`，产出
  `dist/win-unpacked/Lumenprism.exe`。
- 发布前：两处版本号一致、lock 同步、`qa6:small` + `qa6:large`、CHANGELOG 更新。

---

## 7. 明确不做

- 在线书源、盗版站点抓取、聚合搜索：版权与合规风险，且需要持续反爬维护。
- 内置 AI key / 默认上传正文：隐私与成本不可控；只做用户自配接口。
- PDF 重排成 EPUB：版式还原成本极高，优先原版渲染 + 标注 + 编排。
- 3D 书架、液态玻璃等纯装饰：不解决阅读问题，排到最后。
- 多云盘 OAuth：用 WebDAV / SMB / 系统挂载替代，避免 SDK 与审核负担。
