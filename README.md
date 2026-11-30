# 棱光 Lumenprism

跨端本地漫画 / 电子书阅读器。界面采用 iOS 风格的布局与动效节奏，**不复用任何第三方图标、插画与品牌素材**。

当前阶段：**S0 · Windows 桌面（Electron）**。漫画、PDF、EPUB、TXT 均可阅读；Android（S1）、iOS（S2）复用同一套纯 TS 内核。

- 代码分层、模块职责、不可破坏的契约：见 **[docs/architecture.md](docs/architecture.md)**（改动前先读）。
- 全部文档索引：**[docs/README.md](docs/README.md)**。
- 书库存在哪、怎么迁移：见 **[docs/STORAGE.md](docs/STORAGE.md)**。**生产库是 SQLite**（`lumenprism.db`）；JSON 快照只在调试镜像时落盘。
- 启动、打包与数据位置：见 **[docs/BUILD.md](docs/BUILD.md)**（双击 `启动.bat` / `打包.bat`，产物在 `dist\`）。
- 每个版本改了什么：见 **[CHANGELOG.md](CHANGELOG.md)**；版本号怎么定、Release 怎么发：见 **[docs/RELEASE.md](docs/RELEASE.md)**。

## 版本介绍

当前版本：**v0.1.0 · S0 Windows 桌面预览**。

| 版本 | 阶段 | 状态 | 主要内容 |
| --- | --- | --- | --- |
| **v0.1.0** | S0 · Windows 桌面 | 当前 | 漫画 / 小说 / PDF 阅读、本地与远程挂载、书架管理、插件、自动阅读 |
| S1 | Android | 规划中 | 复用 `@reader/core`，React Native 宿主 |
| S2 | iOS | 规划中 | 复用 `@reader/core`，原生文件与网络层 |

v0.1.0 已覆盖：

- **漫画**：ZIP / CBZ / 图片目录 / PDF / 图片型 EPUB；竖向连续、左右翻页、单页 / 双页、可调中缝（支持负值重叠）、仿真卷页。
- **小说**：EPUB / KEPUB（`.kepub.epub`）/ TXT / Markdown（`.md`、`.mdown`、`.mkd`，按标题切章并渲染标题、列表、引用、代码块）/ 文本 ZIP / MOBI / AZW / AZW3 / 纯 PalmDOC（`.prc`、`.pdb`）；目录、主题、字号、无极滚动、按页翻页、自动阅读、右键从正文朗读。
- **书库**：增量扫描、自动分类与人工改判、四种视图、多级标签、合集、七档排序、阅读进度回写。
- **来源**：本地目录 + SMB / FTP / WebDAV，远程封面缓存，密码走系统安全存储。
- **数据**：SQLite（`lumenprism.db`）为生产真值 + 六步自动迁移，数据目录与缓存目录均可独立迁移；JSON 快照退为调试镜像。
- **多语言**：English / 简体中文 / 繁體中文 / 日本語 四语覆盖书架、阅读器、设置、弹窗与提示，
  设置页内即时切换、无需重启；首启按系统语言选择，手动选择后不再被覆盖。
  （远程挂载弹窗因功能冻结暂未纳入；主进程错误 message 仍是中文，见 `docs/architecture.md` §7。）
- **发布包**：Windows x64，NSIS 安装包 + Portable 单文件。

正式发布包放在 **[GitHub Releases](https://github.com/newreport/Lumenprism/releases/latest)**（私有仓库，需登录有权限的 GitHub 账号后下载）。

### 版本号与自动发布

版本号遵循 `MAJOR.MINOR.PATCH`，根 `package.json` 与 `apps/desktop/package.json` 必须保持一致。

- push 到 `main`：如果 `v<版本号>` 这个 tag 还不存在，GitHub Actions 会自动构建 Windows 包并创建 Release。
- push `v*` tag：直接按该 tag 发布。
- 同一个版本号已经发过 Release 时，普通 push 不会重复发包；要发新版，先同时改两个 `package.json` 的版本号，再 push。

---

## 为什么是「双宿主」而不是一套代码跑三端

Electron 只能产出 Windows / macOS / Linux 桌面包，**打不出 Android / iOS 包**。因此本项目从一开始就分成两层：

```
        ┌──────────────────────────────────────────────┐
        │  @reader/core  （纯 TS：判定 / 解包 / 分页 / 进度）│
        └───────┬──────────────────────┬───────────────┘
                │                      │
   ┌────────────▼───────────┐   ┌──────▼──────────────────┐
   │ S0  Electron + React   │   │ S1/S2  React Native      │
   │ 主进程直连 fs/net/凭据   │   │ 原生模块直连 SMB/FTP/SAF  │
   └────────────────────────┘   └─────────────────────────┘
```

共用的是**领域算法与类型**，不是 UI 组件。MagicUI / Tailwind 只服务桌面端；移动端另用 RN 组件集实现同一套设计 token。

## 目录结构

```
packages/core/            纯 TS 内核（零 DOM / 零 Node，三端复用）
  src/types.ts            领域契约：BookItem / Classification / ScanProgress…
  src/provider.ts         FileSystemProvider / RangeReader / PageSource 三个 Port
  src/archive/            ZIP 中央目录流式解析（Range 读，不整包下载）
  src/sources/            ZIP / 图片目录 / EPUB / MOBI → 统一 PageSource
  src/classify/           漫画 / 小说 / 不支持 的证据打分管线
  src/novel/              EPUB / TXT / 文本 ZIP → NovelSource（OPF、NCX、编码探测、切章、HTML→块）
  src/mobi/               PalmDOC 解码、记录表、图片、EXTH
  src/util/               排序 / 方向 / 进度 / 自动阅读节奏 / 阅读上下限 / 远程地址
  src/viewer/             页序列状态机（预加载窗口、缩放、进度）

apps/desktop/             Electron 桌面宿主（S0）
  src/main/               窗口 / 封面协议 / IPC / 扫描编排 / 服务 / Provider / 插件宿主
  src/main/store/         业务存储（LibraryStore）、SQLite 映射、设置、数据根、缓存根、凭据、迁移
  src/main/library/       扫描器、页面与小说会话、文件操作、挂载源注册表
  src/main/providers/     本地 Provider + 远程 Provider（SMB / FTP / WebDAV，当前冻结）
  src/main/plugins/       插件清单、沙箱、安装、权限、宿主 API
  src/main/covers/        封面缩略图与远程第一页缓存
  src/preload/            仅暴露 window.reader，contextIsolation 开启
  src/renderer/           React + 自有样式组件
  src/shared/ipc.ts       IPC 契约（三方共用的唯一真相）

tools/                    内核复核（verify-*）与端到端冒烟（qa-*），非产品代码
docs/                     现状文档 + 批次文档 + 格式参考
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
| **合集模块**：手动批量挑书或按规则（类型 / 标签 / 来源 / 系列）自动收集；漫画小说可混搭，跨挂载源可混搭 | ✅ |
| **文件操作**：同一挂载点内重命名 / 移动 / 删除（连磁盘原文件一起动）；改名保留扩展名、进度与标签全部跟着走 | ✅ |
| **多标签 / 作者 / 系列**：右键「编辑信息」打多个标签、填作者与系列卷号；标签在工具栏成筛选胶囊，搜索同时匹配书名 / 作者 / 系列 | ✅ |
| **排序七档 + 升降序切换**：最近阅读 / 名称 / 作者 / 系列 / 大小 / 页数 / 添加时间，方向按钮一键翻转（任何口径下分组结构都成立） | ✅ |
| 漫画阅读：ZIP / CBZ / 图片目录 / PDF，竖向连续滚动 + 预取 + 缩放 | ✅ |
| **图片型 EPUB 按漫画逐页翻**（vol.moe / Kmoe 导出的「一页一图」EPUB） | ✅ |
| 小说阅读：EPUB / KEPUB（OPF/NCX 目录、章节内嵌图）、TXT（UTF-8/GBK/GB18030 探测、自动切章）、Markdown（标题切章 + 块级渲染）、文本 ZIP、MOBI / AZW / AZW3 / 纯 PalmDOC（`.prc`） | ✅ |
| **小说无极滚动**：向下滚自动接下一章、向上滚回插上一章且视口不跳；窗口最多同时挂 24 章，超出裁掉离当前阅读位置最远的一端 | ✅ |
| 阅读器：目录抽屉、字号四档、浅色/护眼/夜间主题、超长章分页、进度回写与续读 | ✅ |
| 封面缓存：EPUB/目录/单图扫描时抽取，ZIP 视口懒抽，PDF 首屏回存，统一 400px JPEG | ✅ |
| **SMB / FTP / WebDAV 远程挂载**：与本地源同等能力（浏览、阅读、删除、改名、移动）；密码用系统级加密存储，错误信息里自动脱敏 | ✅ |
| **远程源首页图本地缓存**：扫描后后台低并发抓第一页落到缓存目录，断网也能看封面 | ✅ |
| **缓存目录独立且可改位置**：封面与远程首页图统一在缓存目录（可搬到任意盘），设置内可看占用、搬迁、清空；缓存可随时重建，不影响书库数据 | ✅ |
| 本地数据：默认放程序目录 `data/`，设置内可查看位置/占用、迁移到任意目录（复制→校验→切换→重启） | ✅ |
| **磁盘占用三段**：书库文件 / 封面缓存 / 数据库与备份，各标数字，一眼看出该清缓存还是该删书 | ✅ |
| **拖拽导入**：把文件 / 文件夹拖到窗口任何位置松手即导入（拷进书库、原件不动；同一本拖两次不长副本；同名不同文件另起名字不盖旧的） | ✅ |
| **运行日志**：启动 / 扫描 / 导入 / 报错落到文件，界面上的未捕获异常也汇进去；设置页可看尾部、导出、清空 | ✅ |
| **应用主题系统**：浅色 / 深色 / 纯黑 / 跟随系统 + 10 套主题色，漫画暖色滤镜 | ✅ |
| **多语言**：English / 简体中文 / 繁體中文 / 日本語，设置页即时切换、首启跟随系统语言 | ✅ |
| **收藏与格式筛选**：书架「收藏」视图、按格式（cbz / pdf / epub…）筛选、自定义封面 | ✅ |
| **漫画手势**：左右各 30% 点击翻页、中间叫工具条；按住跟手拖拽，过门槛或甩动才翻页；窗口 <768 自动收成单页；F 全屏 | ✅ |
| **小说真·竖排**：字从上到下、列从右到左，按段落对齐翻页 | ✅ |
| **PDF 导航**：目录 / 缩略图 / 书签三页签侧栏，页书签按书持久化（B 键） | ✅ |
| 阅读进度记录与书架回显（含重新打开续读，精确到章内位置） | ✅ |
| **识别规则升级后启动自动补扫**：老库的新字段（分组 / 页数 / 作者）不会留空 | ✅ |
| iOS 风格视觉与动效（系统蓝、毛玻璃、hairline 分隔、只动 transform/opacity、支持 `prefers-reduced-motion`） | ✅ |
| **侧栏可折叠**，窗口最窄可缩到 420px（手机可用宽度） | ✅ |
| Android / iOS | ⏳ S1 / S2 |

## 怎么验证它真的能读

```bash
python tools/gen-fixtures.py     # 造素材：8 页 zip、4 页 cbz、长条漫画目录、EPUB、TXT、PDF、垃圾文件
npm run build
env -u ELECTRON_RUN_AS_NODE npx electron tools/qa-harness.cjs   # 打开漫画、滚动、返回，截图落到 .tmp/
```

- `tools/verify-core.ts`：不启动界面，直接验证内核的判定与页序（`npx esbuild` 打包后 node 运行）。
- `tools/verify-store.ts`：验证数据根解析、schema 迁移与指针切换（只在系统临时目录里跑，不碰真实书库）。
- `tools/verify-scan-v3.ts`：真实书库扫描核对（分组数、页数、大小、作者、EPUB 漫画翻页、标签不被重扫冲掉）。样本路径只从 `LUMEN_VERIFY_LIBRARY`（指向含 `benzi` / `mh` / `xs` 的书库根）取，不设就 SKIP。
- `tools/verify-v5.ts`：文件操作（重命名/移动/删除 + 属性搬运 + 扩展名保留）、**书架排序方向**（七个口径各正反断言一次）、远程 Provider 契约、缓存根解析、远程首图缓存。
- `tools/verify-i18n.ts`：四语（en / zh-Hans / zh-Hant / ja）key 集合全等、源码 `t('…')` 引用的 key 全存在、渲染层无硬编码中文、繁中与日文是独立翻译、`Intl` 格式化随语言变化（50 项）。
- `tools/qa-harness.cjs` / `qa-harness2.cjs` / `qa-harness4.cjs`：复用真实主进程，用 `webContents` 驱动点击与滚动的端到端验收，截图输出到 `.tmp/`。
- `tools/qa-harness5.cjs`：v5 新能力的 UI 验收 —— 四种视图模式、多级标签树、合集、文件操作、排序方向、侧栏折叠、420px 窄屏、缓存目录。跑在 `.tmp/qa5-src` 沙箱副本上，**不会碰真实书库**。
- `tools/qa5-prepare.ts`：给上面那个冒烟造沙箱（复制 fixtures → `.tmp/qa5-src`，建独立数据根）。
- `tools/qa-stale-rescan.cjs`：验证「识别规则升级后启动自动补扫」。
- `npm run qa:vertical` / `qa:gestures` / `qa:pdf` / `qa:ingest`：竖排、漫画手势与全屏、PDF 导航、拖拽导入与运行日志的端到端验收（都跑在 `.tmp/qa6-*` 沙箱上，先 `npm run qa6:prepare`）。
- `tools/cdp-qa.mjs`：CDP 远程调试版验收（需要 `--remote-debugging-port=9222`）。
- `tools/qa-exe-launch.cjs`：**打包产物能不能真的启动**。跑 `dist\win-unpacked\Lumenprism.exe`，用 CDP 确认渲染窗口真的画出来了（标题「棱光 · 阅读」+ `#root` 有子节点），并断言 fuse 位。12 项断言。

一键跑完静态验收（逐条执行，一次一条，别串成复合命令）：

```bash
npm run verify:core && npm run verify:store && npm run verify:scan    # 内核 / 存储 / 扫描
npm run verify:v5 && npm run verify:v6 && npm run verify:reading       # 文件操作 / 排序 / 阅读链路
npm run verify:i18n                                                    # 四语词条与格式化
npm run typecheck                                                      # core + desktop + tools
```

日常只跑改动对应的那一条（清单见 [docs/architecture.md §6](docs/architecture.md)）；改 core 模型、扫描器、存储迁移或发版前才跑全量。

> **为什么要单独验打包产物**：有些缺陷只在运行时暴露，typecheck / build / verify 全都看不出来。
> 典型例子：`webdav@5` 是纯 ESM 包，顶层 `import` 会被外部化成 `require('webdav')`，
> 运行时抛 `ERR_REQUIRE_ESM` —— 构建全绿，应用一启动就崩。
> `qa-exe-launch.cjs` 就是为了把这类「构建通过 ≠ 能跑」的缺陷挡在发布前。

> 跑 GUI 冒烟前记得 `wc.setBackgroundThrottling(false)` + `win.setAlwaysOnTop(true, 'screen-saver')`：
> 窗口被遮挡时 Electron 会节流 `requestAnimationFrame`，而书架分批加载、无极滚动、进度回写全靠 rAF，
> 不关掉就会误判成「功能没生效」。

`fixtures/`、`.tmp/` 均为本地生成物，不入库。

## 几个刻意的工程取舍

- **ZIP 不整包解压**：只读尾部 EOCD + 中央目录，按页 inflate 单条数据。远程源将来只需 Range 请求即可翻页，不必先下载整本。
- **判定靠证据不靠扩展名**：扩展名只作先验加分，最终看容器内图片/文本占比、EPUB 的 mimetype 与 OPF、PDF 的页对象。每条依据都写进 `evidence` 展示给用户。
- **存储已切 SQLite**：`library.json` 每次翻页/改标签都要整文件重写，扫描 3000+ 本时序列化会卡主进程，崩溃只能整份回滚。现在生产库是 `<数据目录>/lumenprism.db`（WAL、按源删改），`LibraryStore` 的对外接口不变，业务规则仍在那里；JSON 快照退为「调试镜像」。代价是 `better-sqlite3` 是原生模块，Node 测试进程与 Electron 各需一份 ABI 对应的 `.node`（由 `npm run sqlite:node` / `sqlite:electron` 切换）。细节见 [docs/architecture.md](docs/architecture.md)。
- **封面只存缩略图**：原图直接落盘会让 3000 本书的缓存涨到 2GB。统一 400px JPEG（WebP 走隐藏窗口离屏转码），并把 ZIP 封面改成进入视口才抽，首扫不再为几千张图付代价。
- **增量缓存带分类器版本**：修完 ZIP 解包 bug 后，文件 mtime/size 没变，旧结论会被复用。`SourceRecord.classifierVersion` 让规则一升级就自动失效重判。
- **`overrides` 永远优先**：用户手动改判的书籍，后续扫描不得覆盖。自动识别可以错，但不能和用户抢方向盘。改判时把 `autoKind` 一并落库，右键「恢复自动判定」才能真的退回去。
- **小说阅读宁缺毋滥**：没接 EPUB 引擎就不做假分页界面，避免「能点开但排版错乱」的坏体验。
- **改名保留扩展名**：用户改的是「书名」不是文件名。少了扩展名，`.cbz` 就成了野文件，扫描会判成「未识别」，书等于凭空消失。显式写了别的扩展名才尊重用户。
- **排序口径统一用「升序」做基准**：文字口径天然是 `localeCompare`（a 在前），数值口径如果顺手写成 `b - a`，两者基准方向就反了 —— 结果是「大小·升序」给出从大到小。比较器放在 `@reader/core`（纯函数），`verify-v5` 对七个口径各正反断言一次。
- **webdav 用动态 `import()` 加载**：`webdav@5` 是纯 ESM 包，而 Electron 主进程产物是 CommonJS。顶层 `import` 会被外部化成 `require('webdav')`，运行时抛 `ERR_REQUIRE_ESM` —— **应用根本起不来**。动态 import 既绕开这个问题，也让不用 WebDAV 的用户不必背这个依赖的加载成本。
- **打包时烧掉 Electron Fuses 的 RunAsNode 后门**：`ELECTRON_RUN_AS_NODE` 是**存在性检查**，只要它在环境里存在（哪怕是空字符串），Electron 就以纯 Node 模式启动 —— 不显示窗口、进程秒退、退出码 0、无任何日志。用户在自己电脑上双击 exe 就是「一点就没」，而且查不到任何报错。`electron-builder.yml` 里用 `electronFuses.runAsNode: false` 在二进制层面关掉它，顺带关掉 `NODE_OPTIONS` 注入与 `--inspect` 附加调试。`启动.bat` 里的 `set "ELECTRON_RUN_AS_NODE="` 只是双保险 —— cmd 的 `set "VAR="` 是删除变量，但那只对 bat 生效，用户直接双击 exe 就绕过去了。
- **缓存与数据分家**：缓存（封面缩略图、远程首页图）占空间但可再生，丢了只是重新抽一遍。它住在独立的、可配置的缓存目录里，用户不必连着书库一起搬。换位置走「复制 → 统计 → 切设置」而不是移动：移动中途失败会丢缓存，复制失败最多是下次重新生成。
