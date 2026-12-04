# 棱光 Lumenprism · 桌面端

本地漫画 / 电子书阅读器的桌面版（Windows 优先；macOS / Linux 由 Electron 覆盖，目前只有 Windows 构建链）。
界面采用 iOS 风格的布局与动效节奏，**不复用任何第三方图标、插画与品牌素材**。

当前阶段：**桌面端基本完工**。漫画、PDF、EPUB、MOBI、TXT 以及 TAR/CBT、PPT/PPTX、RTF、MHTML、DjVu、UMD、CHM 均可阅读。

- 代码分层、模块职责、不可破坏的契约：见 **[docs/architecture.md](docs/architecture.md)**（改动前先读）。
- 全部文档索引：**[docs/README.md](docs/README.md)**。
- 书库存在哪、怎么迁移：见 **[docs/STORAGE.md](docs/STORAGE.md)**。**生产库是 SQLite**（`lumenprism.db`）；JSON 快照只在调试镜像时落盘。
- 数据库表结构（三端共用，以本仓库为准）：见 **[docs/SCHEMA.md](docs/SCHEMA.md)** 与 **[docs/schema.sql](docs/schema.sql)**。
- 启动、打包、数据位置与启动慢排查：见 **[docs/BUILD.md](docs/BUILD.md)**（双击 `启动.bat` / `打包.bat`，产物在 `dist\`）。
- 每个版本改了什么：见 **[CHANGELOG.md](CHANGELOG.md)**；版本号怎么定、Release 怎么发：见 **[docs/RELEASE.md](docs/RELEASE.md)**。

## 版本介绍

当前版本：**v0.1.0 · 桌面预览**。

| 版本 | 阶段 | 状态 | 主要内容 |
| --- | --- | --- | --- |
| **v0.1.0** | 桌面 | 当前 | 漫画 / 小说 / PDF 阅读、本地与远程挂载、书架管理、插件、自动阅读 |

v0.1.0 已覆盖：

- **漫画**：ZIP / CBZ / CBR / RAR / 7z / TAR / CBT / 图片目录 / PDF / DjVu / 图片型 UMD / 图片型 EPUB（RAR 与 7z 走内置 wasm，不要求系统装 WinRAR / 7-Zip；DjVu 走 djvu-rs WASM，不新增原生模块）；竖向连续、左右翻页、单页 / 双页、可调中缝（支持负值重叠）、仿真卷页。
- **小说**：EPUB / KEPUB（`.kepub.epub`）/ TXT / Markdown（`.md`、`.mdown`、`.mkd`，按标题切章并渲染标题、列表、引用、代码块）/ FB2 / DOCX / 单文件 HTML / MHTML / RTF / PPTX / 旧版 PPT（仅文字）/ 文本 UMD / CHM / 文本 ZIP / MOBI / AZW / AZW3 / 纯 PalmDOC（`.prc`、`.pdb`）；目录、主题、字号、无极滚动、按页翻页、自动阅读、右键从正文朗读。排版按书记忆（字体 / 字号 / 行距 / 页边距 / 单双页 / 方向 / 主题），TXT 可选章节正则预设并支持全局 / 按书替换净化。
- **书库**：增量扫描、自动分类与人工改判、四种视图、多级标签、合集、八档排序、阅读进度回写。
- **来源**：本地目录 + SMB / FTP / WebDAV，远程封面缓存，密码走系统安全存储。
- **网络书库**：侧栏「网络书库」可添加 OPDS 1/2、Komga、Kavita、LANraragi、Suwayomi 地址，
  浏览库 / 系列 / 书，支持封面、面包屑、分页与 OpenSearch 搜索；可把书下载到本地源，
  下载队列并发 2，支持暂停 / 恢复（Range 续传）/ 重试 / 取消，完成后自动扫描入库。
  也可以直接「在线阅读」：按需缓存整本到 `cache/remote/remote-books`，不写书库表；
  Komga / Kavita 的进度自动回写，断网时仍可打开已缓存的书。密码与 API key
  只进系统安全存储，不写进目录配置。
- **可选 AI 与词典**：OpenAI 兼容接口（baseURL / 模型 / key；key 只进系统安全存储），小说与 PDF 支持划词翻译、段落摘要与全书问答；每次外发前必须确认，默认关闭、不内置 key、不自动上传正文。本地 StarDict / MDX 离线词典支持划词查词，查词不联网。
- **数据**：SQLite（`lumenprism.db`）为生产真值 + 六步自动迁移，数据目录与缓存目录均可独立迁移；JSON 快照退为调试镜像。
- **多语言**：English / 简体中文 / 繁體中文 / 日本語 四语覆盖书架、阅读器、设置、弹窗、远程挂载与提示，
  设置页内即时切换、无需重启；首启按系统语言选择，手动选择后不再被覆盖。
  （主进程错误 message 仍是中文，见 `docs/architecture.md` §7。）
- **发布包**：Windows x64，NSIS 安装包 + Portable 单文件。

正式发布包放在 **[GitHub Releases](https://github.com/newreport/Lumenprism/releases/latest)**（私有仓库，需登录有权限的 GitHub 账号后下载）。

### 版本号与自动发布

版本号遵循 `MAJOR.MINOR.PATCH`，根 `package.json` 与 `apps/desktop/package.json` 必须保持一致。

- push 到 `main`：如果 `v<版本号>` 这个 tag 还不存在，GitHub Actions 会自动构建 Windows 包并创建 Release。
- push `v*` tag：直接按该 tag 发布。
- 同一个版本号已经发过 Release 时，普通 push 不会重复发包；要发新版，先同时改两个 `package.json` 的版本号，再 push。

---

## 三个仓库，三端各自原生

Lumenprism 拆成三个独立仓库，互不引用代码：

| 仓库 | 平台 | 栈 |
| --- | --- | --- |
| 本仓库 | Windows / macOS / Linux 桌面 | Electron + React + TypeScript |
| `LumenprismAndroid` | Android | Kotlin + Jetpack Compose |
| `LumenprismIOS` | iOS | Swift + SwiftUI |

三端只共用一样东西：**同一个 SQLite 文件和同一份表结构**（`lumenprism.db`，见 [docs/SCHEMA.md](docs/SCHEMA.md)）。
表结构以本仓库的 `sqliteStore.ts` 为真值，`docs/schema.sql` 是给另外两个仓库的镜像。

## 目录结构

```
packages/core/            纯 TS 内核（零 DOM / 零 Node，只被 apps/desktop 使用，57 个文件）
  src/types.ts            领域契约：BookItem / Classification / ScanProgress…
  src/provider.ts         FileSystemProvider / RangeReader / PageSource 三个 Port
  src/archive/            ZIP 中央目录流式解析（Range 读，不整包下载）
  src/sources/            ZIP / 图片目录 / EPUB / MOBI → 统一 PageSource
  src/classify/           漫画 / 小说 / 不支持 的证据打分管线
  src/novel/              EPUB / TXT / Markdown / 文本 ZIP / PalmDOC → NovelSource
  src/mobi/               PalmDOC 解码、记录表、图片、EXTH
  src/util/               排序 / 方向 / 进度 / 自动阅读节奏 / 阅读上下限 / 远程地址
  src/viewer/             页序列状态机（预加载窗口、缩放、进度）

apps/desktop/             Electron 桌面应用
  src/main/               窗口 / 封面协议 / IPC / 扫描编排 / 服务 / Provider / 插件宿主（51 个文件）
  src/main/store/         业务存储（LibraryStore）、SQLite 映射、设置、数据根、缓存根、凭据、迁移、运行日志
  src/main/library/       扫描器、页面与小说会话、文件操作、导入、挂载源注册表
  src/main/providers/     本地 Provider + 远程 Provider（SMB / FTP / WebDAV，2026-12 已解冻）
  src/main/plugins/       插件清单、沙箱、安装、权限、宿主 API
  src/main/covers/        封面缩略图与远程第一页缓存
  src/preload/            仅暴露 window.reader，contextIsolation 开启
  src/renderer/           React + 自有样式组件（81 个文件），store 已拆成 slices
  src/shared/ipc.ts       IPC 契约（三方共用的唯一真相）
  src/shared/i18n/        四语词条与运行时（1617 个 key）

tools/                    内核复核（verify-*）与端到端冒烟（qa-*），非产品代码
docs/                     现状文档 + 共用数据库 schema + 历史批次文档（docs/history）
```

细节与调用链见 [docs/architecture.md](docs/architecture.md)。

## 运行

```bash
npm install          # 首次
npm run dev          # 开发模式（electron-vite，热更新）
npm run build        # 产出 out/main、out/preload、out/renderer
npm run typecheck    # core + desktop + tools 类型检查
```

不想敲命令：双击仓库根的 **`启动.bat`**（有打包产物就直接开 exe，没有就自动装依赖 + 构建 + 开发模式启动）。

## 启动与打包

| 想做的事 | 命令 / 文件 |
| --- | --- |
| 启动 | 双击 `启动.bat`，或 `npm run dev`，或直接双击打包后的 exe |
| 打 Windows 包 | 双击 `打包.bat`，或 `npm run dist`（NSIS 安装包 + 便携单文件） |
| 只出免安装目录 | `npm run dist:dir` → `dist\win-unpacked\Lumenprism.exe` |
| 杀软误报时 | `npm run dist:stock` → `dist-stock\win-unpacked\Lumenprism.exe`（兼容构建：不改写 Electron 二进制，代价与用法见 [docs/BUILD.md](docs/BUILD.md)） |

产物都在 `dist/`：`win-unpacked\Lumenprism.exe`、`Lumenprism-<version>-setup.exe`、
`Lumenprism-<version>-portable.exe`。

**数据默认就在程序目录下的 `data\`**（便携：解压即用、U 盘一拷就走），指针文件是同目录的
`bootstrap.json`。要换位置：设置 → 本地数据（选目录 / 一键搬回程序目录）、手改指针里的 `dataDir`、
或设环境变量 `LUMENPRISM_DATA_DIR`。完整说明（含镜像、常见坑）见 **[docs/BUILD.md](docs/BUILD.md)**。

生成冒烟素材（8 页漫画 zip、4 页 cbz、长条漫画目录、EPUB、TXT、PDF、垃圾文件）：

```bash
python tools/gen-fixtures.py
# 然后在应用里「挂载本地目录」选择仓库里的 fixtures
```

## 当前能力

| 能力 | 状态 |
| --- | --- |
| 挂载本地目录、增量扫描、书架网格 | ✅ |
| 自动判定 漫画 / 小说 / 不支持（带证据与置信度） | ✅ |
| 「全部 / 漫画 / 小说 / 未识别」四类筛选，未识别单独成区 | ✅ |
| 置信度 < 0.7 标「待确认」，右键一键改判；改错可「恢复自动判定」 | ✅ |
| **四种书架视图随时切换**：全部平铺 / 原始目录 / 标签 / 合集（工具栏分段控件，一键换） | ✅ |
| **按原目录结构分组显示**：`D:\library\comics` 下的「连载 / 短篇 / 合集」等顶层目录各成一组，组内仍按所选口径排序 | ✅ |
| **卡片显示页数与文件大小**：扫描时算出 `XXP` 与体积（目录型漫画取图片字节和） | ✅ |
| **多级标签树**：标签下可再挂子标签；一本书可同时挂多个标签；按标签分组时按**顶级祖先**落组，筛父标签连带命中全部后代 | ✅ |
| **合集模块**：手动批量挑书或按规则（类型 / 标签 / 来源 / 系列 / 作者 / 阅读状态 / 评分）自动收集；漫画小说可混搭，跨挂载源可混搭 | ✅ |
| **B9 书库与检索**：全库正文搜索（小说 + PDF，索引可重建、30 秒预算、进度与取消）；归档 / 隐藏与归档筛选；个人评分 / 书评 / 阅读状态；标签重命名与合并、批量打标签（可撤销）；Cover Flow / 书脊视图；手动拖拽排序 | ✅ |
| **文件操作**：同一挂载点内重命名 / 移动 / 删除（连磁盘原文件一起动）；改名保留扩展名、进度与标签全部跟着走 | ✅ |
| **多标签 / 作者 / 系列**：右键「编辑信息」打多个标签、填作者与系列卷号；标签在工具栏成筛选胶囊，搜索同时匹配书名 / 作者 / 系列 | ✅ |
| **排序八档 + 升降序切换**：最近阅读 / 名称 / 作者 / 系列 / 大小 / 页数 / 添加时间 / 手动顺序，方向按钮一键翻转（手动顺序固定正向，任何口径下分组结构都成立） | ✅ |
| 漫画阅读：ZIP / CBZ / CBR / RAR / 7z / TAR / CBT / 图片目录 / PDF / DjVu / 图片型 UMD，竖向连续滚动 + 预取 + 缩放 | ✅ |
| **图片型 EPUB 按漫画逐页翻**（vol.moe / Kmoe 导出的「一页一图」EPUB） | ✅ |
| 小说阅读：EPUB / KEPUB（OPF/NCX 目录、章节内嵌图）、FB2（XML 元数据 / base64 图片 / 注音）、DOCX（标题切章 / 图片关系 / 表格）、单文件 HTML / XHTML、TXT（UTF-8/GBK/GB18030 探测、自动切章）、Markdown（标题切章 + 块级渲染）、文本 ZIP、MOBI / AZW / AZW3 / 纯 PalmDOC（`.prc`） | ✅ |
| **B11 格式长尾**：PPTX（按放映顺序取文字与图片）、旧版 PPT（仅文字）、RTF、MHTML（主 HTML + 内联图片，不执行脚本）、文本 UMD、CHM（HTML 页 + 目录） | ✅ |
| **B12 听书**：本地音频音轨（绑定书籍、0.75–2×、媒体键、续听位置）、EPUB3 Media Overlays 跟读高亮、Edge TTS 与 OpenAI 兼容 TTS（凭据走系统安全存储，未配置不冒充可用） | ✅ |
| **B12 互操作**：KOReader kosync 双向进度同步（冲突按时间戳，不覆盖新进度）、只读 OPDS 服务端（默认关闭，绑 `0.0.0.0` 强制口令）、标注导出 HTML/PDF 与 Obsidian 目录 / Notion 页面 | ✅ |
| **小说无极滚动**：向下滚自动接下一章、向上滚回插上一章且视口不跳；窗口最多同时挂 24 章，超出裁掉离当前阅读位置最远的一端 | ✅ |
| 阅读器：目录抽屉、字号四档、浅色/护眼/夜间主题、超长章分页、进度回写与续读 | ✅ |
| 封面缓存：EPUB/目录/单图扫描时抽取，ZIP 视口懒抽，PDF 首屏回存，统一 400px JPEG | ✅ |
| **SMB / FTP / WebDAV 远程挂载**：与本地源同等能力（浏览、阅读、删除、改名、移动）；密码用系统级加密存储，错误信息里自动脱敏 | ✅ |
| **远程源首页图本地缓存**：扫描后后台低并发抓第一页落到缓存目录，断网也能看封面 | ✅ |
| **缓存目录独立且可改位置**：封面与远程首页图统一在缓存目录（可搬到任意盘），设置内可看占用、搬迁、清空；缓存可随时重建，不影响书库数据 | ✅ |
| 本地数据：默认放程序目录 `data/`，设置内可查看位置/占用、迁移到任意目录（复制→校验→切换→重启） | ✅ |
| **磁盘占用三段**：书库文件 / 封面缓存 / 数据库与备份，各标数字，一眼看出该清缓存还是该删书 | ✅ |
| **全库备份 / 恢复**：SQLite 一致性快照 + 封面 + manifest 打成 ZIP；恢复前自动备份当前库，校验版本与 SHA256 后在下次启动、打开连接前原子替换；不打包挂载源原文件与缓存 | ✅ |
| **WebDAV 快照版本**：手动上传 / 下载、保留最近 N 份、列表显示时间 / 设备 / 大小，下载前比对 ETag，云端被另一台设备替换时明确报冲突 | ✅ |
| **阅读目标 / 成就**：每日分钟目标进度环、阅读器内达成提示；首本读完、连续 7/30 天、100 小时、1000 条标注五项成就，解锁时间持久化且不回退 | ✅ |
| **订阅源插件化**：OPDS / Komga / Kavita / LANraragi / Suwayomi 由 `catalog` 类型插件声明，宿主只保留协议适配器与安全边界；禁用插件即移除对应来源，主程序不内置站点、书源或索引 | ✅ |
| **拖拽导入**：把文件 / 文件夹拖到窗口任何位置松手即导入（拷进书库、原件不动；同一本拖两次不长副本；同名不同文件另起名字不盖旧的） | ✅ |
| **运行日志**：启动 / 扫描 / 导入 / 报错落到文件，界面上的未捕获异常也汇进去；设置页可看尾部、导出、清空 | ✅ |
| **应用主题系统**：浅色 / 深色 / 纯黑 / 跟随系统 + 10 套主题色，漫画暖色滤镜 | ✅ |
| **多语言**：English / 简体中文 / 繁體中文 / 日本語，设置页即时切换、首启跟随系统语言 | ✅ |
| **收藏与格式筛选**：书架「收藏」视图、按格式（cbz / pdf / epub…）筛选、自定义封面 | ✅ |
| **漫画手势**：左右各 30% 点击翻页、中间叫工具条；按住跟手拖拽，过门槛或甩动才翻页；窗口 <768 自动收成单页；F 全屏 | ✅ |
| **漫画跨页 / 全景 / 动图**：宽幅页拆成上下两半，全景铺满并自动收起外壳；GIF / 动态 WebP / APNG 原样播放 | ✅ |
| **小说真·竖排**：字从上到下、列从右到左，按段落对齐翻页 | ✅ |
| **PDF 导航**：目录 / 缩略图 / 书签三页签侧栏，页书签按书持久化（B 键） | ✅ |
| **PDF 多标签 / 编排 / 矢量标注**：标签拖拽与会话恢复；页面排序 / 旋转 / 删除 / 插空白页；画笔 / 高亮 / 矩形 / 箭头 / 文字，导出副本不改原文件 | ✅ |
| **标注与笔记**：小说正文选区 → 高亮 / 下划线 / 笔记；按章分组侧栏、筛选、跳转、二次确认删除；四语界面 | ✅ |
| **PDF 标注与搜索**：pdf.js 文字层选区 → 高亮 / 笔记（归一化矩形跨缩放）、页批注、全文搜索 | ✅ |
| **漫画页批注**：当前页笔记 + 五色标记，重开可回读 | ✅ |
| **全书搜索**：章节文本缓存、按章分组结果、上一处 / 下一处、跳转闪烁；取消、8 秒时间预算、进度提示 | ✅ |
| **全局标注页**：跨书关键词搜索，按书 / 类型 / 颜色筛选，打开书，导出 Markdown / JSON / CSV | ✅ |
| **可选 AI**：设置页配置 OpenAI 兼容接口，小说与 PDF 划词翻译 / 段落摘要 / 全书问答；默认关闭，发送前逐次确认范围与字符数，key 不落 settings、不返回渲染层 | ✅ |
| **本地词典**：StarDict（含 `.idx.gz` / `.dict.dz`）与未加密 MDX 离线查词，小说选区与 PDF 工具栏均可查，递归扫描词典目录，查词零网络请求 | ✅ |
| **应用锁**：4–8 位 PIN，启动锁屏、连续错误等待、修改 / 关闭 / 立即锁定；只存 scrypt 哈希并交给系统安全存储，界面锁不加密磁盘书库 | ✅ |
| **阅读辅助**：仿生阅读（只加粗西文词前缀）、段落聚焦（跨章只亮当前段）、阅读标尺（跟随鼠标），按书/全局持久化，不新增 schema | ✅ |
| **标注跨设备同步**：schema v8 + payload v2，LWW + 墓碑；单书与全库导出 | ✅ |
| 阅读进度记录与书架回显（含重新打开续读，精确到章内位置） | ✅ |
| **识别规则升级后启动自动补扫**：老库的新字段（分组 / 页数 / 作者）不会留空 | ✅ |
| iOS 风格视觉与动效（系统蓝、毛玻璃、hairline 分隔、只动 transform/opacity、支持 `prefers-reduced-motion`） | ✅ |
| **侧栏可折叠**，窗口最窄可缩到 420px（手机可用宽度） | ✅ |

## 怎么验证它真的能读

静态闸门（改什么跑什么，别串成复合命令）：

```bash
npm run typecheck                 # core + desktop + tools
npm run verify:core               # 内核判定与页序（完整 46 条见 docs/architecture.md §6）
npm run verify:i18n               # 改了任何 UI 文案就必跑
npm run verify:schema             # 改了表结构就必跑（含旧库补列迁移演练）
npm run verify:app-lock           # PIN 哈希、失败节流、凭据丢失降级
npm run verify:reader-aids        # 仿生阅读 / 段落聚焦 / 阅读标尺纯函数
npm run verify:perf               # 启动 / 20k 书架 / 标注查询 / 百万字搜索预算
```

端到端（都在 `.tmp/` 沙箱里跑，绝不碰正式 `data/`）：

```bash
npm run qa6:prepare && npm run qa6:small        # 小库冒烟（真实主进程：书架 / 阅读 / 进度）
npm run qa6:large                               # 3500 本级大库冒烟
npm run qa:vertical                              # 竖排逐页审计（先 qa6:prepare）
npm run qa:gestures                              # 漫画手势、拖拽、窄窗、全屏
npm run qa:pdf                                   # PDF 导航（自带 14 页多级目录生成器）
npm run qa:ingest                                # 拖拽导入与运行日志
npm run qa:mount                                 # SMB / FTP / WebDAV 挂载流程
npm run qa:b5:prepare                            # 生成 PDF / 跨页 / GIF / 动态 WebP 夹具
npm run qa:pdf-tabs                              # PDF 多标签、拖拽、会话恢复
npm run qa:pdf-organize                          # PDF 页面编排与副本导出
npm run qa:pdf-annotate                          # PDF 五种矢量标注与副本导出
npm run qa:comic-view                            # 漫画拆分 / 全景 / 动图播放
npm run qa:ai:prepare && npm run qa:ai          # 可选 AI（设置 / 确认 / 取消 / PDF）与离线词典
npm run qa:app-lock                              # 应用锁：设置 / 锁屏 / 错误 PIN / 解锁
npm run qa:reader-aids                           # 仿生阅读 / 段落聚焦 / 阅读标尺（真实 Electron）
npm run qa:startup                               # 跨平台启动冒烟（Linux 需 xvfb-run）
npm run dist:dir && npm run qa:exe               # 打包产物能不能真的启动（CDP 断言 + fuse 位）
```

- `tools/verify-*.ts` 共 49 条，各自覆盖范围见 [docs/architecture.md §6](docs/architecture.md)。依赖真实书库的断言只从环境变量取样本（`LUMEN_VERIFY_LIBRARY` / `LUMEN_MOBI_SAMPLE_*` / `LUMEN_QA_LIBRARY`），不设就 SKIP。
- 旧 harness（`qa-harness*.cjs` / `qa5-prepare` / `qa-stale-rescan` / `cdp-qa.mjs`）仍在 `tools/`，已不是发布闸门。
- `fixtures/`、`.tmp/` 均为本地生成物，不入库。生成冒烟素材：`python tools/gen-fixtures.py`。

> **为什么要单独验打包产物**：有些缺陷只在运行时暴露，typecheck / build / verify 全都看不出来。
> 典型例子：`webdav@5` 是纯 ESM 包，顶层 `import` 会被外部化成 `require('webdav')`，
> 运行时抛 `ERR_REQUIRE_ESM` —— 构建全绿，应用一启动就崩。
> `qa-exe-launch.cjs` 就是为了把这类「构建通过 ≠ 能跑」的缺陷挡在发布前。

> 跑 GUI 冒烟前记得 `wc.setBackgroundThrottling(false)` + `win.setAlwaysOnTop(true, 'screen-saver')`：
> 窗口被遮挡时 Electron 会节流 `requestAnimationFrame`，而书架分批加载、无极滚动、进度回写全靠 rAF，
> 不关掉就会误判成「功能没生效」。

## 几个刻意的工程取舍

- **ZIP 不整包解压**：只读尾部 EOCD + 中央目录，按页 inflate 单条数据。远程源将来只需 Range 请求即可翻页，不必先下载整本。
- **判定靠证据不靠扩展名**：扩展名只作先验加分，最终看容器内图片/文本占比、EPUB 的 mimetype 与 OPF、PDF 的页对象。每条依据都写进 `evidence` 展示给用户。
- **存储已切 SQLite**：`library.json` 每次翻页/改标签都要整文件重写，扫描 3000+ 本时序列化会卡主进程，崩溃只能整份回滚。现在生产库是 `<数据目录>/lumenprism.db`（WAL、按源删改），`LibraryStore` 的对外接口不变，业务规则仍在那里；JSON 快照退为「调试镜像」。代价是 `better-sqlite3` 是原生模块，Node 测试进程与 Electron 各需一份 ABI 对应的 `.node`（由 `npm run sqlite:node` / `sqlite:electron` 切换）。细节见 [docs/architecture.md](docs/architecture.md)。
- **封面只存缩略图**：原图直接落盘会让 3000 本书的缓存涨到 2GB。统一 400px JPEG（WebP 走隐藏窗口离屏转码），并把 ZIP 封面改成进入视口才抽，首扫不再为几千张图付代价。
- **增量缓存带分类器版本**：修完 ZIP 解包 bug 后，文件 mtime/size 没变，旧结论会被复用。`SourceRecord.classifierVersion` 让规则一升级就自动失效重判。
- **`overrides` 永远优先**：用户手动改判的书籍，后续扫描不得覆盖。自动识别可以错，但不能和用户抢方向盘。改判时把 `autoKind` 一并落库，右键「恢复自动判定」才能真的退回去。
- **启动链路里不做重复的全量 IO**：旧版封面目录以前是每次启动都全量重写进缓存（3677 张要 10 秒，用户等不及再点一次，第二个实例静默退出，表现成「点了没反应」）。现在所有迁移都是一次性 + 标记 + 增量，窗口首帧稳定在 0.5 秒；运行日志用 `[startup]` 两行把「装配 / 首帧」耗时写明，再有「慢」先看它。
- **改名保留扩展名**：用户改的是「书名」不是文件名。少了扩展名，`.cbz` 就成了野文件，扫描会判成「未识别」，书等于凭空消失。显式写了别的扩展名才尊重用户。
- **排序口径统一用「升序」做基准**：文字口径天然是 `localeCompare`（a 在前），数值口径如果顺手写成 `b - a`，两者基准方向就反了 —— 结果是「大小·升序」给出从大到小。比较器放在 `@reader/core`（纯函数），`verify-v5` 对七个口径各正反断言一次。
- **webdav 用动态 `import()` 加载**：`webdav@5` 是纯 ESM 包，而 Electron 主进程产物是 CommonJS。顶层 `import` 会被外部化成 `require('webdav')`，运行时抛 `ERR_REQUIRE_ESM` —— **应用根本起不来**。动态 import 既绕开这个问题，也让不用 WebDAV 的用户不必背这个依赖的加载成本。
- **打包时烧掉 Electron Fuses 的 RunAsNode 后门**：`ELECTRON_RUN_AS_NODE` 是**存在性检查**，只要它在环境里存在（哪怕是空字符串），Electron 就以纯 Node 模式启动 —— 不显示窗口、进程秒退、退出码 0、无任何日志。用户在自己电脑上双击 exe 就是「一点就没」，而且查不到任何报错。`electron-builder.yml` 里用 `electronFuses.runAsNode: false` 在二进制层面关掉它，顺带关掉 `NODE_OPTIONS` 注入与 `--inspect` 附加调试。`启动.bat` 里的 `set "ELECTRON_RUN_AS_NODE="` 只是双保险 —— cmd 的 `set "VAR="` 是删除变量，但那只对 bat 生效，用户直接双击 exe 就绕过去了。
- **缓存与数据分家**：缓存（封面缩略图、远程首页图）占空间但可再生，丢了只是重新抽一遍。它住在独立的、可配置的缓存目录里，用户不必连着书库一起搬。换位置走「复制 → 统计 → 切设置」而不是移动：移动中途失败会丢缓存，复制失败最多是下次重新生成。
