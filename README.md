# 棱光 Lumenprism · 桌面端

本地漫画 / 电子书阅读器的桌面版（Windows 优先；macOS / Linux 由 Electron 覆盖，目前只有 Windows 构建链）。
界面采用 iOS 风格的布局与动效节奏，**不复用任何第三方图标、插画与品牌素材**。

当前阶段：**桌面端基本完工**。漫画、PDF、EPUB、MOBI、TXT 以及 TAR/CBT、PPT/PPTX、RTF、MHTML、DjVu、UMD、CHM 均可阅读。

- 代码分层、模块职责、不可破坏的契约：见 **[docs/architecture.md](docs/architecture.md)**（改动前先读）。
- 测试策略、命令选择与测试桌面：见 **[docs/TESTING.md](docs/TESTING.md)**。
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

- **漫画**：ZIP / CBZ / CBR / RAR / 7z / TAR / CBT / 图片目录 / PDF / DjVu / 图片型 UMD，竖向连续、左右翻页、单双页、中缝、仿真卷页。
- **小说**：EPUB / KEPUB / TXT / Markdown / FB2 / DOCX / HTML / MHTML / RTF / PPTX / UMD / CHM / MOBI / AZW3 等；目录、主题、字号、滚动 / 翻页、自动阅读、按书记忆排版。
- **书库**：增量扫描、自动分类、六档显示格式、标签 / 合集、八档排序、进度回写、全文检索、归档、评分与书评。
- **来源**：本地目录 + SMB / FTP / WebDAV；OPDS / Komga / Kavita / LANraragi / Suwayomi 网络书库，支持在线阅读与下载入库。
- **阅读器**：小说 / 漫画 / PDF 三套阅读壳；目录、标注、词典、AI 翻译与摘要、听书、竖排、阅读辅助。
- **数据与安全**：SQLite 真值、备份 / 恢复、WebDAV 快照、应用锁、系统安全存储、运行日志。
- **界面**：四语、10 套主题色、孟菲斯纸面视觉；设置页 5 组 28 叶子；一级栏书库 / 续读 / 笔记 / 整理 / 统计 / 设置。
- **打包**：Windows x64，NSIS 安装包 + 便携单文件；产物在 `dist/`。

完整能力与历史变更看 [CHANGELOG.md](CHANGELOG.md)，不必在 README 里堆长表。

## 测试

默认只跑当次改动：`npm run typecheck` + 相关 `verify:*`。
全量测试只有明确要求时才做；GUI / Electron / QA 统一在 Windows 虚拟桌面 2 跑，不在当前桌面弹窗。
具体命令、沙箱与桌面 2 的操作见 **[docs/TESTING.md](docs/TESTING.md)**。

## 工程取舍

ZIP 不整包解压、分类靠证据不靠扩展名、SQLite 为生产真值、封面只存 400px 缩略图、增量缓存带分类器版本、启动不做重复全量 IO。
这些决定的背景与代价在 [docs/architecture.md](docs/architecture.md) 与 [docs/BUILD.md](docs/BUILD.md)，README 只留结论。
