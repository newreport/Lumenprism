# Lumenprism「棱光 · 阅读」 v6 增量 PRD

> 版本：v6.0-draft（**架构对齐版 rev.2**）
> 撰写：许清楚（产品经理）
> 日期：2025-11-20（rev.2：与 `docs/v6-ARCHITECTURE.md` 全面对齐）
> 范围：仅覆盖 v6 的 12 条增量需求。**不重述** S0–S5 已交付能力（前五期能力见 `README.md` / `docs/BUILD.md` / `docs/STORAGE.md`）。
> 面向读者：架构师（Bob）、前端与主程实现者、测试。

---

## 0. 本文档定位与读法

- 本文是**增量** PRD。第 1 章给产品目标，第 2 章给"代码事实基线"，第 3 章给用户故事，第 4 章给需求池（带可自动化断言的验收标准），第 5 章给交互线框，第 6 章给插件体系契约，第 7 章给数据模型变更，第 8 章给 i18n 方案，第 9 章列待确认问题与推荐默认值，第 10 章列非目标，第 11 章给里程碑，第 12 章给风险，第 13 章给验收脚本落点。
- 第 2 章的每一条都标注了**文件:行号**，是本次设计的事实依据。请架构师在拆任务时以该章为准，不要凭记忆重读代码。
- 本文已与主理人《v6 前置调研结论》（`docs/v6-PRE-FINDINGS.md`）**对齐**：其发现的「远程 provider 不支持递归删目录」「`evidence` 落库文案」「core 被内联」「自动合集恒为空」四条已并入 §2.3 / §2.8 / §6.5 / §8.1.1 与 REQ-01.8 / REQ-13 / REQ-15。冲突处以架构师结论为准。
- **rev.2：本文已与架构师《v6 技术架构方案》（`docs/v6-ARCHITECTURE.md`）全面对齐**——
  架构师用 Electron 33 真实进程做的 CSP 变体矩阵与沙箱实测，推翻了 rev.1 的三处写法：
  ① **插件代码不进渲染层**（渲染层 `import('file://')` 在开发态**恒 FAIL**，加 `file:` 白名单也救不回）；
  ② **D1 插件入口必须是 CommonJS**（Electron 33 无 `vm.SourceTextModule`）；
  ③ **插件 UI 只能声明式**（插件不得注入 JSX / DOM）。
  → 受影响章节：**§4.11 / §4.12 / §4.13 / §5.3 / §6 全章 / §7.3 / §8.1.1 / §9（Q3~Q5 + 新增 Q14~Q17）/ §10 / §13 / 附录 A、B**。
- **§9 顶部列出了本轮已拍板的结论**（不再需要讨论），请先扫一眼再读需求池。
- **优先级口径**：`P0` 本期必做（v6 主体交付）；`P1` 应该做（v6.1 或本期次段交付）；`P2` 可以延后（v7+）。
- 若某条待确认问题的答案与本文"推荐默认值"不一致，以用户答复为准；**未答复的一律按推荐默认值执行**，不阻塞开工。

---

## 1. 产品目标

> **一句话**：v6 把"能扫能读"的 Lumenprism，从一个**平铺瀑布流**升级为一个**有目录感、能连读、可扩展、多语言**的本地阅读中枢。

拆成四层痛点（对应用户原话的四个抱怨）：

| 痛点 | 现象（用户视角） | 根因（代码事实） | v6 对策 |
|---|---|---|---|
| **A. 书架信息架构失控** | "一个文件夹几十上百部漫画，平铺完全看不到头" | `ShelfGrid` 只有一种网格样式；`groupKeyOf` 在 directory 视图下只取 `groupPath` 的**第一层**，多级目录被压平；分组标题不可折叠 | REQ-02 多样式 + REQ-03 目录统计 + REQ-04 分组折叠 |
| **B. 阅读连续性断裂** | "读完一本漫画后，在最后一页继续下拉，可以翻到下一本" | `ReaderShell` 只持有单本书；`ComicScrollReader` 的 `ReaderHandle` 只有页内 next/prev/goTo，无跨书概念 | REQ-05 跨书连续 + REQ-06 阅读方向 |
| **C. 缺乏扩展性** | "开发一个插件模块，暴露核心功能的 API" | 无插件位；画质优化、查重只能改主仓代码 | REQ-11 插件框架 + REQ-12 两个示例插件 + REQ-13 写操作授权 |
| **D. 未全球化 + 若干基础件坏掉** | "把本项目的所有语言相关的外显模块做 i18n"；"删除书的功能需要可用"；"标签和合集相互多次点击不能互相串" | 全站硬编码简体中文（渲染层 1109 处中文 / 29 文件）；远程 provider 不能递归删目录；`shelfView` 与 `panel` 双状态源 + `activeTag` 跨视图残留 | REQ-08 i18n + REQ-01 删除 + REQ-09 串状态修复 + REQ-10 缩放控件 + REQ-14 偏好统一 |
| **E. 「合集」的自动那一半是死的** | "合集可以自动或者手动批量选择书籍" —— 自动的那条路，选出来永远是空的 | `libraryStore.ts:1087` 的 `refreshAutoCollections()` **零调用点**；`scanner.ts:503` 只调 `upsertBooks` | REQ-15 自动合集重算 |

**产品目标（3 条，正交）**

1. **可导航**：任何规模的库，用户都能在 3 次点击内定位到任意一本书，并一眼知道"这一堆有多少本、多大、读到哪了"。
2. **可连读**：从打开第一本到最后一本之间，用户不需要回到书架；阅读方向、字号、缩放由用户掌控且可记忆。
3. **可扩展与可全球**：核心能力以稳定 API 暴露给第三方插件；全部外显文案可通过 4 种语言呈现。

> **注**：痛点 D 与 E 是"坏了"而非"少了"。它们的用户可见度最高、成本最低，**必须排在 M1**（见 §11）。

---

## 2. 现状基线（代码事实）

> 架构师请以此章为改造起点。以下每条都已核对源码。

### 2.1 分层与硬约束

- 三包结构实际只有 **两个**：`packages/core`（纯 TS 内核）与 `apps/desktop`。
  **修正**：任务简报提到的 `packages/ui` **目前不存在**（`ls packages` → 只有 `core`）。若 v6 需要共享 UI 组件，应新建 `packages/ui` 并从 `packages/core` 依赖它，而不是把新包塞进 `apps/desktop`。
- `packages/core` 铁律：**零 DOM / 零 Node / 零 Electron**（见 `packages/core/src/types.ts:1-7`）。`@reader/core` 的出口见 `packages/core/src/index.ts`，已导出 `types / provider / util / archive / sources / classify / viewer / novel`。
- `apps/desktop` 主进程产物为 CommonJS；纯 ESM 包必须用动态 `import()`（`packages/core/package.json` 的 `"type": "module"` + `main: ./src/index.ts`）。
- Electron 窗口安全配置：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`（`apps/desktop/src/main/index.ts:203-210`）。**这是插件沙箱策略的基础事实。**

### 2.2 书架与分组

| 事实 | 位置 | 对 v6 的影响 |
|---|---|---|
| 视图模式只有 4 种：`flat \| directory \| tags \| collections` | `packages/core/src/types.ts:97` | 需要**新增一个正交维度**（显示样式），不能塞进 `ShelfViewMode` |
| directory 视图只取 `groupPath.split('/')[0]`，**多级目录被压成一级** | `apps/desktop/src/renderer/src/App.tsx:209-212` | REQ-02 必须支持多级目录 |
| `ShelfGrid` 只有一套网格 CSS（`minmax(158px,1fr)`，窄屏 `minmax(116px,1fr)`） | `ShelfGrid.tsx:36-53` | 需要新增 list / folder-card 两套布局 |
| 分组标题**不可折叠**，`SectionHeader` 只有文字 + "N 本" + "已显示 X" | `ShelfGrid.tsx:114-135` | REQ-04（**只需加点击交互**，"N 本"与"已显示 N"文案都已存在） |
| 分批渲染 `PAGE_SIZE = 120`，靠滚动到底 `+120` | `ShelfGrid.tsx:55,163-183` | 折叠态应**卸载**而非隐藏，否则省不了内存；**「部分显示」的现成落点就是这套 limit 机制** |
| 组内总数必须按全量 `books` 统计（不能用已渲染数） | `ShelfGrid.tsx:185-197` | ⚠️ 注意**两种口径并存**：标签/合集分组标题沿用这里的 `books`（= `visibleBooks`，随筛选变化）；**目录统计另用 `sourceBooks`**（不受筛选影响），见 REQ-03.5 / REQ-03.8 |
| 排序比较器在 core：`sortBooks(books, sortKey, sortDir, groupKeyOf)` | `packages/core/src/util/shelfSort.ts` | REQ-05 的"书库排序"就是这个函数的结果，直接复用 |

### 2.3 删除书（REQ-01）

链路是**通的**：`BookMenu` → `FileOpsDialog`(mode='delete') → `appStore.deleteBook` → IPC `library:delete-book` → `FileOpsService.deleteBook` → `provider.delete(uri)` + `removeCover` + `store.removeBooks([id])`。

**已确认的 6 个真实缺陷**（按严重度排序）：

1. ⭐ **远程源的「目录型漫画」根本删不掉 —— 这是「删除书不可用」的第一根因**。
   | 协议 | 删文件 | 删目录（图片型漫画） | 位置 |
   |---|---|---|---|
   | 本地 | ✅ | ✅ `fsp.rm(recursive: true)` | `localProvider.ts:203-212` |
   | SMB | ✅ `unlink` | ⚠️ 回退 `rmdir`，**非递归** → 目录非空必失败 | `remote/smbProvider.ts:234-241` |
   | FTP | ✅ `remove()` | ❌ **完全不支持** | `remote/ftpProvider.ts:223` |
   | WebDAV | ✅ `deleteFile()` | ❌ **完全不支持** | `remote/webdavProvider.ts:181-186` |
   契约层 `FileSystemProvider.delete` 存在，但**实现只覆盖文件** —— 契约与实现之间有洞。
   真实书库画像（抽样 `G:\sync` 4338 条目）：80 个目录条目，含图片型漫画目录。
   → **在远程源上删除目录型漫画必然失败。**
2. **确认门槛过重**：`confirmText === book.title` 才放行（`FileOpsDialog.tsx:84`）。长书名 / 含 `《》·` 等字符时极易输错。
3. **`progress.json` 残留**：`LibraryStore.removeBooks` 只清 `books / overrides / meta` 和合集引用，**不清 `progress.json`**（`libraryStore.ts:811-828`，进度是独立文件 `PROGRESS_VERSION`）。删书后进度条目成为孤儿。
4. **目录型漫画的删除后果未告知**：本地 provider 用 `fsp.rm(absolute, { recursive: true })`（`localProvider.ts:203-212`），即**连目录内图片一起删**；但确认框文案只说"删除磁盘上的原文件"，没说"这是一整个目录"。
5. **无"仅从书架移除"选项**：用户想清书架但保留文件时只能走"移除源"，粒度太粗。
6. **入口单一**：仅右键菜单可达，无列表批量删除。

> 已实证**排除**的猜测（不必再查）：只读文件删不掉（`fs.rm` 会先 chmod）、文件被占用删不掉（持有 fd 仍可删）、路径超 260、目录名含 `[` `]`、`removeBooks` 没落盘（`libraryStore.ts:811` 完整且带 `scheduleSave()`）、`provider.delete` 不存在、UI 链路缺失。

### 2.4 阅读器

| 事实 | 位置 | 对 v6 的影响 |
|---|---|---|
| 漫画阅读器名为 `ComicScrollReader`，实际是**垂直滚动**（从上到下） | `ComicScrollReader.tsx` | 已满足"从上到下"，缺 LTR/RTL 分页 |
| `ReaderHandle` 只有 `next/prev/goTo`（页内） | `reader/types.ts:2-6` | 跨书连续需要扩展会话模型 |
| `ReaderShell` 只持有单本 `session.book` | `ReaderView.tsx:44-59` | 需要注入"阅读队列" |
| 点击分区：左 1/3 → prev，右 1/3 → next | `ReaderView.tsx:175-197` | RTL 下必须反转 |
| 缩放：`MIN_ZOOM=0.6 / MAX_ZOOM=2 / ZOOM_STEP=0.1`，百分比按钮点击复位 100% | `ReaderView.tsx:11-18,332-359` | 需改成整数百分比 + 滚轮 + 拖动 + 输入 |
| 小说字号：4 档预设 `NOVEL_FONT_SIZES = [17,19,21,23]`，存 `localStorage` | `reader/novelTheme.ts:71-94` | 缺自由输入；且不在 `settings.json` |
| 小说设置面板（字号 / 主题）已是弹出式 | `NovelReader.tsx:838-921` | 阅读方向选项挂这里 |
| 小说字号档位在渲染时通过 `fontSize` 传入 `NovelChapterBody` | `NovelReader.tsx:691-696` | 改为自由值不破坏此接口 |

### 2.5 标签 / 合集 串状态（REQ-09）

**已定位到 4 个具体根因**，不是玄学：

1. **双状态源决定同一视觉**。`SourceSidebar` 的高亮条件是 `panel === 'tags' || shelfView === 'tags'`（`SourceSidebar.tsx:214-241`）。`panel` 与 `shelfView` 是两个独立 state，`setPanel` 不动 `shelfView`，`setShelfView` 不动 `panel` → 点"合集"打开合集面板后，`shelfView` 仍是 `'tags'`，**两个入口同时高亮**。
2. **切换是"翻转"而非"计算"**。`onClick={() => setPanel(panel === 'tags' ? 'none' : 'tags')}`。当 `shelfView==='tags'` 而 `panel==='none'` 时，点"标签"→ `panel='tags'`（面板开了），再点"标签"→ `panel='none'`（面板关了），但按钮**始终高亮**（因为 `shelfView==='tags'`）→ 用户看到"点了没反应"。
3. **`activeTag` 跨视图不重置**。`activeTag` 是 `App.tsx:112` 的局部 state，切换 `shelfView` 时**不清空**。从"标签"视图（已选某标签筛选）切到"合集"视图，标签筛选仍在生效 → 书"莫名少了" → 这就是用户说的"串"。
4. **面板内"按…浏览书架"按钮只改视图不改筛选**。`TagPanel.tsx:226-229` / `CollectionPanel.tsx:300-303` 调 `setShelfView(...)` + `onClose()`，`activeTag` 依旧残留。

### 2.6 设置与存储

| 事实 | 位置 | 对 v6 的影响 |
|---|---|---|
| `settings.json` `SETTINGS_VERSION = 1`，字段：`cacheDir / viewMode / sortKey / sortDir / sidebarCollapsed` | `main/store/settingsStore.ts:26-59` | v6 新增字段必须同步加进 `sanitizeSettings` 的白名单，否则**旧版读新档会丢字段** |
| 设置写盘防抖 150ms，退出前 `flush()` | `settingsStore.ts:113-142` | 新增字段沿用此模式 |
| `library.json` `SNAPSHOT_VERSION`（加法式 schema） | `main/store/libraryStore.ts` | v6 只做加法，不升大版本 |
| 扫描器 `CLASSIFIER_VERSION = 4`，改判定规则需 +1 并触发旧库自动补扫 | `main/library/scanner.ts:46-55` | 目录统计已定为**渲染时实时聚合**（Q11），**不落库 → 不涉及 classifier 版本**，也不需要"缺失即补算" |
| 扫描已在算 `BookItem.sizeBytes`（目录型漫画 = 内部图片字节和） | `scanner.ts:400-405` | 目录总大小可直接由 sizeBytes 聚合，口径一致 |
| 扫描目前**不计算任何文件哈希** | `scanner.ts` | REQ-12a 的 MD5 需新增 → 走**独立 `hashes.json`**（§7.3），**不进扫描流程、不进 `library.json`** |

### 2.7 i18n 现状

- **零 i18n 基础设施**：`package.json` 无 `i18next` / `react-intl` / `lingui`。
- 文案全部硬编码，实测规模：

  | 位置 | 中文字符串条数 | 涉及文件数 |
  |---|---|---|
  | 渲染层 `renderer/src/**/*.tsx` | **1109** | 29 |
  | 主进程 `main/**/*.ts` | — | 23 |
  | 内核 `packages/core/src/**/*.ts` | — | 23 |

  （补充口径：若只统计**带引号的字符串字面量**，全仓约 **581 处** —— 差额主要来自 JSX 文本节点。两者都要清零。）
- 现成的常量表（可直接转成 catalog 的分组）：`KIND_LABELS`(`App.tsx:29`)、`SORT_LABELS`(`Toolbar.tsx:20`)、`RULE_LABELS`(`CollectionPanel.tsx:14`)、`MOUNT_LABEL`(`SettingsView.tsx:31`)、`THEME_OPTIONS`(`NovelReader.tsx:34`)、`NOVEL_FONT_SIZES`(`novelTheme.ts:71`)。
- 日期/体积格式化在 `renderer/src/lib/format.ts`（21 处中文），当前用 `toLocaleString('zh-CN')` 硬编码 locale → 必须改为跟随设置。

### 2.8 缺陷 E：自动合集是死代码（P0）

> 这是本轮发现的**第 5 个真实缺陷**，也是 v6 必须修的"合集"主线问题。

| 事实 | 位置 | 后果 |
|---|---|---|
| `refreshAutoCollections(books)` —— 按规则重算自动合集成员的实现 | `main/store/libraryStore.ts:1087` | 实现是有的 |
| **该函数零调用点** | 全仓 grep 无调用 | **从不执行** |
| 扫描结束只调 `upsertBooks(books)` | `main/library/scanner.ts:503` | 扫描**不**触发重算 |
| 直跑实测 | — | 创建后 `bookIds = []`；手动调一次 `refreshAutoCollections` → `["c1","c2"]` |

→ **用户建的「自动收集」合集永远是空的**。命中用户原话「合集可以自动或者手动批量选择书籍」——
**「自动」那条路是坏的，「手动」是好的**。

**给架构师的依据**：本条要求设计**统一的「书库变更 → 重算自动合集」入口**，
覆盖 扫描完成 / 改判 / 删除 / 手动改元数据 / 规则变更 五条路径，
而不是"在 `scanner.ts:503` 后面补一行调用"—— 那样改判和删除两条路径仍会漏（详见 REQ-15.5）。

> ⚠️ **架构师补充的实测（rev.2 追加，比原缺陷更隐蔽）**：
> `refreshAutoCollections(books)` 的 `books` 参数是"要参与匹配的书列表"，方法内部会**整体替换** `collection.bookIds`。
> 因此 **"在 `scanner.ts` 之后立刻调 `refreshAutoCollections(books)`"是错的** ——
> `scanner.ts` 传的只是**本次扫描的那一个源**的书，**多源用户会看到其它源的合集成员被抹掉**。
> 实测：源 A + 源 B 各 2 本，期望 4 本，传子集只得 2 本。
> → 裁决：统一入口放 `LibraryStore` 内部，**改签名去掉 `books` 参数**（REQ-15.6）。
>
> ⚠️ **附带发现的第 6 个缺陷（架构师实测）**：`removeSource`（`:596-607`）删了源和它的书、
> 清了 `overrides` / `meta`，**但没清 `collections[].bookIds`** → 移除挂载源后合集里留下**悬空 id**。
> 对比 `removeBooks`（`:820-823`）是清了的 → 这是 `removeSource` 的**遗漏**（REQ-15.9）。

**QA 盲区**：现有 `tools/qa-harness5.cjs` 的断言「自动规则可创建合集」**只验了"能创建"（对话框出现），没验"成员非空"** → 见 §13。

### 2.9 插件系统现状（架构师 Electron 33 实测 · rev.2 新增）

> 以下是架构方案 §2.10 的**实测矩阵**，是 PRD 改写插件章节的**事实依据**（不是推测）。

| # | 场景（Electron 33.4.11 真实进程） | `import('file://…')` | `fetch('file://…')` |
|---|---|---|---|
| A | **`file://` 页面**（打包态）+ `script-src 'self'` | ✅ OK | ✅ 200 |
| B | **`http://` 页面**（开发态）+ `script-src 'self'` | ❌ FAIL | ❌ FAIL |
| C | `http://` 页面 + `script-src 'self' file:` | ❌ FAIL | ❌ FAIL |
| D | `http://` 页面 + `script-src 'self' file:` + `connect-src … file:` | ❌ FAIL | ❌ FAIL |

| 事实 | 后果 |
|---|---|
| **加 `file:` 白名单救不回来**（C/D 仍 FAIL） | 根因不是 CSP 指令写错，而是 Chromium 对"`http://` 页面发起 `file://` 子资源请求"的**硬性限制** |
| **开发模式必然失败**（`main/index.ts:276,301-305` 的 `ELECTRON_RENDERER_URL` → `http://localhost:5173`） | 任何"渲染层动态 import 本地插件"的方案，**开发者本地永远调不通，只有打包后才炸** —— 最坏的调试体验 |
| `img-src` 加 `file:` 在 `http://` 页面下图片仍加载失败（`natural=0x0`） | 插件图标在开发态也显示不出来 |
| **Electron 33 的 `vm.SourceTextModule` 是 `undefined`**；`vm.Script` 遇 `import` 直接报 `Cannot use import statement outside a module` | → **D1 插件入口必须是 CommonJS**（`index.cjs`） |
| `node:vm` 沙箱实测：`typeof require === 'undefined'`、`typeof process === 'undefined'`、`typeof fetch === 'undefined'`、`eval` 抛 `EvalError`、`({}).constructor.constructor('return process')()` 抛错 | 沙箱基础可用，但**不是真沙箱**（同信任域）→ 必须告知用户（REQ-11.19） |
| `node_modules` 中**无任何 wasm 运行时** | waifu2 的 wasm 必须**插件自带**（REQ-12.18） |
| 现有 `lpcover://` 协议实现（`main/index.ts:62` 的 `registerSchemesAsPrivileged` + `:160` 的 `protocol.handle`） | 可直接照抄为 `lpplugin://`（REQ-11.16） |

→ **由此确定的三条架构裁决**（已并入 REQ-11.4 / 11.6 / 11.16 / 11.17）：
① **插件代码一律不进渲染层**；② **插件资源走自建协议，不走 `file://`**；③ **渲染层与插件只有两条通道**（声明式 UI 推送 + 命令回传）。

---

## 3. 用户故事

> 格式：`As a … / I want … / So that …`，附优先级与关联 REQ。

### REQ-01 · 删除书（P0）

- **US-01**（P0）*As a* 库管理员，*I want* 在书架上直接删掉一本书（并明确知道它会删掉磁盘文件还是只清索引），*so that* 我能定期清理不再需要的资源而不用去资源管理器里手动删。
  - US-01.1（P0）*As a* 谨慎的用户，*I want* 删除前能看清"这本书是目录型漫画，将连同目录内 42 张图片一起删除"，*so that* 我不会误删一整个文件夹。
  - US-01.2（P1）*As a* 只想整理书架的用户，*I want* 一个"仅从书架移除、保留磁盘文件"的动作，*so that* 我可以在不动原文件的前提下重排我的库。
  - **US-01.3（P0）** *As a* 把漫画存在 NAS 上的人，*I want* 能把 NAS 上的一整个图片型漫画目录删掉（而不只是单个压缩包），*so that* 我不用登录 NAS 用文件管理器手动清理。
    > 现状：SMB 的 `rmdir` 非递归、FTP / WebDAV 完全不支持 → **远程源上删目录型漫画 100% 失败**（REQ-01.8）。

### REQ-02 · 原始目录多显示样式（P0）

- **US-02**（P0）*As a* 有几百部漫画分在十几个目录里的收藏者，*I want* 目录视图既能按"平铺 / 列表 / 目录卡"三种样式浏览，且能逐层展开真实目录树，*so that* 我能还原磁盘上的组织方式，而不是面对一条没有尽头的瀑布流。
  - US-02.1（P1）*As a* 只关心"最近在读什么"的用户，*I want* 一个紧凑列表样式，一屏看到更多条目，*so that* 我能像刷歌单一样刷书架。

### REQ-03 · 目录显示数量与总大小（P0）

- **US-03**（P0）*As a* 在挑下一本读的用户，*I want* 在进入某个目录前就看到"这个目录有 128 本 · 4.7 GB"，*so that* 我能判断这是不是一个值得翻的大坑。
  - US-03.1（P0）*As a* 库很大的人，*I want* 这些数字在**书库载入内存后一次聚合**就能出来（不额外扫磁盘、不需要额外落库字段），*so that* 打开书架不需要为了看统计而再遍历一遍磁盘上的整库。
  - US-03.2（P0）*As a* 只关心当前类型的人，*I want* 目录上的数字是**这个目录自身的大小**（不因"只看漫画"的筛选而缩水），*so that* 我能拿它跟"这个目录总共多大"作比较，而不是跟筛选后的残余比较。

### REQ-04 · 分组折叠与一键展开（P0）

- **US-04**（P0）*As a* 在几十个分组里找书的人，*I want* 每个分组能单独折叠、也能一键"全部展开 / 部分显示"，*so that* 我可以先看目录骨架，再决定钻进哪个分组。
  - US-04.1（P0）*As a* 只想要骨架的人，*I want* 每组默认只露出前 12 本并标注"共 248 本"，*so that* 一屏就能掌握全局又不丢信息。

### REQ-05 · 跨书连续阅读（P0）

- **US-05**（P0）*As a* 追一部长篇漫画的人，*I want* 读完一本后在最后一页继续下拉就进入下一本（顺序按书库当前排序），*so that* 我不用每读完一本就退回书架重新找。
  - US-05.1（P0）*As a* 想回看上一本的人，*I want* 在第一页继续往上拉能回到上一本的最后一页，*so that* 漏看的那本随时能接上。

### REQ-06 · 阅读方向（P0）

- **US-06**（P0）*As a* 读日漫（右开）的用户，*I want* 阅读器支持"从左到右 / 从上到下 / 从右到左"三种方向，*so that* 我不用再被强制用左开的方式读。
  - US-06.1（P0）*As a* 习惯连滚的用户，*I want* "从上到下"保持现在的无极滚动，*so that* 现有的阅读习惯不被打破。

### REQ-07 · 小说字号（P1）

- **US-07**（P1）*As a* 视力不佳或在手机上看小说的用户，*I want* 能自己输入任意字号（不只 4 档预设），*so that* 我可以把字调到 32px 也能调到 14px。

### REQ-08 · i18n（P0 框架 + P1 全量）

- **US-08**（P0）*As a* 英文或日文用户，*I want* 界面语言能切成 English / 简体中文 / 繁體中文 / 日本語，*so that* 我能用自己的语言使用这个应用。
  - US-08.1（P0）*As a* 开发者，*I want* 所有外显文案集中在可校验的文案表里，而不是散落在 50 个文件里，*so that* 之后加语言是加一个文件，而不是改 50 个文件。
  - US-08.2（P1）*As a* 繁体用户，*I want* 繁体不是简体的字形变体而是真正翻译过的用词，*so that* 读起来不是"机器繁体"。

### REQ-09 · 修复标签/合集串状态（P0）

> **复现步骤（QA 可直接照做）**：
> 1. 书架切到**标签**视图（工具栏点标签图标）；
> 2. 在工具栏的标签胶囊里点中任意一个标签（`activeTag` 被置为 `tag:<id>`）；
> 3. 切到**合集**视图（工具栏点合集图标），**不做任何其他操作**；
> 4. **预期（正确行为）**：合集视图显示该合集的全部书，工具栏不再出现「清除标签筛选」胶囊。
>    **实际（当前 bug）**：`activeTag` 仍是 `tag:<id>` → 合集视图里的书**仍被标签筛过** → 书"莫名少了"（用户观感＝"标签和合集串了"）。
>
> **第二个复现步骤（侧栏高亮）**：
> 1. 点侧栏「标签」→ 标签面板打开，侧栏「标签」高亮；
> 2. 点侧栏「合集」→ 合集面板打开；
> 3. **预期**：只有「合集」高亮。
>    **实际**：`shelfView` 仍是 `'tags'`（`setPanel` 不动它），而高亮条件是 `panel === 'tags' || shelfView === 'tags'` → **两个入口同时高亮**。
>
> **第三个复现步骤（点了像没反应）**：
> 在标签视图下点侧栏「标签」→ 面板开；再点 → 面板关；但按钮**始终高亮**（因为 `shelfView === 'tags'` 恒真）→ 用户以为按钮坏了。

- **US-09**（P0）*As a* 用标签和合集整理库的人，*I want* 在标签视图和合集视图之间来回切换时状态互不污染，*so that* 我不会因为"上次的筛选还挂着"而以为书丢了。

### REQ-13 · 插件写操作授权与兜底（P0）

- **US-13**（P0）*As a* 装了第三方插件的人，*I want* 插件在删除或改名之前**先告诉我它要做什么、我再确认**，*so that* 就算插件的判断算法有误，我也不会一次性丢掉几百本书。

### REQ-14 · 阅读偏好统一管理（P0）

- **US-14**（P0）*As a* 换语言的用户，*I want* 切换界面语言不会重置我的字号与阅读设置，*so that* 我可以随时换语言而不重新调偏好。

### REQ-15 · 自动合集成员重算（P0）

- **US-15**（P0）*As a* 用「自动收集」规则整理库的人，*I want* 自动合集在扫描后真的装满了符合条件的书，*so that* 我建一次规则就能一直用，而不用一本本手动挑。

### REQ-10 · 缩放百分比控件（P1）

- **US-10**（P1）*As a* 读细节很密的漫画的用户，*I want* 在百分比控件上滚轮微调、按住左键左右拖动、或直接输入一个整数百分比，*so that* 我能精确地把某一块字放大到 137% 这种程度。

### REQ-11 · 插件模块（P0 框架 / P1 实例）

- **US-11**（P0）*As a* 想扩展 Lumenprism 的开发者，*I want* 有一份可查的 API 文档和一套能加载插件的机制，把插件丢进目录就能用，*so that* 我不用 fork 主仓就能做自己的功能。
  - US-11.1（P0）*As a* 担心安全的主人，*I want* 插件只能通过白名单 API 访问我的书库，拿不到任意系统能力，*so that* 我敢装第三方插件。
  - US-11.2（P0）*As a* 装了两个插件的用户，*I want* 插件分"漫画插件 / 小说插件"两类分开陈列，*so that* 我能一眼看出哪个是给漫画用的。
  - US-11.3（P0）*As a* 装插件前有点忐忑的用户，*I want* 安装时明确看到"这个插件能读我的书库 / 能删书"以及可撤销的授权入口，*so that* 我知道它到底能做什么，而不是装完才发现。
  - US-11.4（P1）*As a* 想做复杂界面的插件作者，*I want* 用声明式的方式描述面板、按钮与设置项（而不是自己画 DOM），*so that* 我既能把 UI 做出来，又不用担心宿主崩溃。

### REQ-12 · 两个示例插件（P1）

- **US-12**（P1）*As a* 下载了一堆来源不明的漫画的用户，*I want* 一个查重插件按 MD5、名称相似度、P 数重叠、作者名重叠识别同一本漫画的不同副本，*so that* 我能清理重复占用磁盘的收藏。
  - US-12.1（P1）*As a* 扫描线稿质量不高的用户，*I want* 一个画质插件在阅读时用 waifu2 放大并降噪，*so that* 老图看起来更清爽。

---

## 4. 需求池

> 验收标准一律写成**可直接转成自动化断言**的形态（Given/When/Then 或可测条件）。测试同学可直接据此写 e2e / 单测。

### 4.1 REQ-01 删除书功能可用（P0）

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-01.1 | 书架右键菜单提供"删除"入口 | P0 | 右键任意书 → 菜单项存在且可点；点击后确认框出现 | `BookMenu.tsx` |
| REQ-01.2 | 确认框信息完整 | P0 | 确认框 DOM 含书名、格式徽标、体积、相对路径四项文本 | `FileOpsDialog.tsx` |
| REQ-01.3 | 确认放行条件二选一 | P0 | 未满足任一条件时删除按钮 `disabled=true`；①输入框内容 `=== book.title` 或 ②勾选"我已知悉" → 按钮 `disabled=false` | `FileOpsDialog.tsx` |
| REQ-01.4 | 目录型漫画的后果告知 | P0 | `book.format==='folder'` 时确认框含红色提示，且文本中出现内部图片数量 N | `FileOpsDialog.tsx` |
| REQ-01.5 | 磁盘删除真实生效（本地 · zip） | P0 | 本地源删除 zip 漫画 → `fs.existsSync(book.uri)` === false；条目移除；**再次扫描该书不复活**（`library.json` 中无此 `bookId`，且扫描后书架仍无此卡） | `main/library/fileOps.ts` / `scanner.ts` |
| REQ-01.6 | 磁盘删除真实生效（本地 · 目录型） | P0 | 本地源删除目录型漫画 → 该目录及其**全部子项**消失（逐个 `existsSync` 断言为 false）；条目移除；**再次扫描不复活** | 同上 |
| REQ-01.7 | 磁盘删除真实生效（远程 · zip） | P0 | SMB / FTP / WebDAV 源删除 zip 漫画 → 远端该路径不存在；条目移除；**再次扫描不复活** | 三个远程 provider |
| REQ-01.8 | **磁盘删除真实生效（远程 · 目录型）** ⭐ | P0 | SMB / FTP / WebDAV 源删除目录型漫画 → 目录及其全部子项消失；条目移除；**再次扫描不复活**。**这是当前 100% 失败的场景**（SMB 的 `rmdir` 非递归；FTP / WebDAV 完全不支持），是"删除书需要可用"的根因 | `remote/smbProvider.ts` / `remote/ftpProvider.ts` / `remote/webdavProvider.ts` |
| REQ-01.9 | 拒绝删除挂载根 | P0 | 对任一源尝试删除其根路径 → 抛错「不能删除挂载根目录」；根目录下文件一个不少 | 三 provider 已有，回归断言 |
| REQ-01.10 | 错误信息区分失败原因 | P0 | 删**文件**失败 → 错误文案为「删除文件失败：<原因>」；删**目录**失败 → 「删除目录失败：<原因>」；两者不混用同一句 | `fileOps.ts` / provider |
| REQ-01.11 | 书库条目清理 | P0 | 删除后 `library.json` 中该 `bookId` 不存在；`progress.json` 中该 `bookId` **不存在**（当前实现遗漏，必须补） | `libraryStore.ts` |
| REQ-01.12 | 合集引用清理 | P0 | 含该书的合集 `bookIds` 中不再有该 `bookId`；合集 `bookIds.length` 减 1 | `libraryStore.ts` |
| REQ-01.13 | UI 同步 | P0 | 删除后书架 DOM 中该书卡片数 === 0；顶部"共 N 本"计数 === 删除前 - 1 | `App.tsx` |
| REQ-01.14 | 失败不留半状态 | P0 | 权限不足 / 协议不支持时：抛 toast 错误；磁盘文件仍在；`library.json` 中条目仍在（**不出现"内存没了但文件还在"或反之**） | `fileOps.ts` / `appStore.ts` |
| REQ-01.15 | 删除正在读的书 | P0 | 阅读器内触发的删除完成后，`view === 'shelf'` 且 `session === null` | `appStore.ts` |
| REQ-01.16 | **远程源递归删除目录** | P0 | provider 层实现 `list` → 自底向上删（先文件后空目录）；三个 provider 行为一致 | 三个远程 provider |
| REQ-01.17 | **递归删除安全护栏** | P0 | ① 拒绝删除挂载根；② 递归深度上限 ≤ 8；③ 单次删除条目数上限 ≤ 5000；超限抛错并提示"目录过大，未删除"；④ 执行前在确认框显示"将删除 N 个文件 / M 个目录 / 共 X GB" | 递归删除实现 |
| REQ-01.18 | **共享递归删除逻辑** | P1 | 三个远程 provider 的递归删除抽成**同一份**基于 `FileSystemProvider` 契约的实现（放 `packages/core`，零 Node 依赖可行），不允许三份各写一遍 | `packages/core` |
| REQ-01.19 | 远程源不支持删除时明确报错 | P0 | provider 无删除能力时，菜单项置灰 + tooltip 说明"该挂载协议暂不支持删除"，而不是点了才报错 | `BookMenu.tsx` |
| REQ-01.20 | 新增"仅从书架移除" | P1 | 动作后磁盘文件仍存在；`library.json` 中条目消失；再次扫描后该书**重新出现**（证明只是清索引） | `fileOps.ts` |

> **关于"重扫不复活"**：这是本次最关键的一条验收。现有 `tools/qa-harness5.cjs` 的"删除同时清了磁盘文件和书架条目"断言**只验了内存态**，因此漏掉了"远程目录型删除必失败"这个真正的根因。删除类断言**必须**包含"重新扫描后断言不复活"这一步。

### 4.2 REQ-02 原始目录多显示样式（P0）

> **概念澄清（重要）**：「平铺 / 列表」指的是**同一分组内卡片的排布样式**，不是视图模式的变体。
> 视图模式（`flat / directory / tags / collections`）决定"按什么分组"，显示样式决定"组内卡片长什么样"。
> 两者正交 → 新增 `settings.directoryLayout`，`ShelfViewMode` **保持 4 值不变**（塞进去会破坏已有持久化值）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-02.1 | 新增正交的"显示样式"维度 | P0 | `settings.json` 新增 `directoryLayout: 'grid' \| 'list'`；`ShelfViewMode` 保持 4 值不变 | `core/types.ts` / `settingsStore.ts` |
| REQ-02.2 | 样式切换 UI | P0 | 工具栏出现样式切换控件，至少含 平铺 / 列表 两项；选中项 `aria-pressed="true"`；切换后容器 class 变化 | `Toolbar.tsx` |
| REQ-02.3 | 样式持久化 | P0 | 切换样式 → `settings.json.directoryLayout` 更新；重启应用后保持 | `settingsStore.ts` |
| REQ-02.4 | 多级目录支持 | P0 | `groupPath === 'a/b/c'` 的书，在目录树展开到第 3 级时可见；默认只展开第 1 级（断言渲染出的组标题不含 `b`） | `App.tsx` / `ShelfGrid.tsx` |
| REQ-02.5 | **列表模式字段清单** | P0 | 列表行 DOM 依次含：**缩略图(28×38) · 标题 · 页数 · 大小 · 作者**，5 项齐全且顺序固定；作者为 `null` 时显示占位符「—」；窄屏（< 560px）允许隐藏"页数 / 大小 / 作者"三列，但每列的 `title` 属性必须保留原值 | 新增 `ShelfList.tsx` |
| REQ-02.6 | **列表模式保留分批渲染** | P0 | 列表模式**必须**复用 `PAGE_SIZE = 120` 的分批机制，不得一次性渲染全量；断言：3000 本的库在列表模式下首批渲染卡片数 ≤ 120，滚动到底后逐步增加 | `ShelfGrid.tsx` / `ShelfList.tsx` |
| REQ-02.7 | 目录卡不渲染书籍缩略图 | P0 | 目录层 DOM 中 `<img>` 数量 === 0（只有目录图标，允许 SVG 但不含书籍封面 URL） | 新增 `ShelfFolderCards.tsx` |
| REQ-02.8 | 窄窗可用 | P0 | 窗口宽 420px 时列表样式不产生横向滚动（`scrollWidth <= clientWidth`） | `useViewport.ts` |
| REQ-02.9 | 列表样式支持右键菜单 | P1 | 列表行右键 → 出现与卡片一致的 `BookMenu` | `ShelfList.tsx` |
| REQ-02.10 | 列表样式支持点击打开 | P0 | 双击 / 单击列表行 → 打开该书（与卡片行为一致） | `ShelfList.tsx` |

### 4.3 REQ-03 目录显示漫画数量与总大小（P0）

> **数据已有 vs 要新增的聚合**（这一条必须分清，否则会做无用功）：
>
> | 层 | 状态 | 位置 |
> |---|---|---|
> | 原始数据 `groupPath`（目录路径） | ✅ **扫描时已落库** | `scanner.ts:334` / `:345` |
> | 原始数据 `sizeBytes`（单本体积） | ✅ **扫描时已落库**（目录型漫画 = 内部图片字节和） | `scanner.ts:400-405` |
> | 原始数据 `pageCount` | ✅ **扫描时已落库** | `scanner.ts:400` |
> | **按目录聚合**（N 本 / 总大小） | ❌ **要新增** | — |
>
> 用户原话"**扫描时获取这些信息**"的实质 = **聚合所需的原始数据必须在扫描阶段拿到并落库**。这一前提**已满足**。
> 因此本条需求**只写目标形态**；**技术选型已定：渲染时实时聚合**（架构师与主理人一致）—— 不落库、不改 schema、老库零改造。
>
> ⚠️ **聚合源必须区分两种口径**（这是本条最容易做错的地方，架构师请注意）：
>
> | 口径 | 聚合源 | 是否随筛选变化 | 用在哪 |
> |---|---|---|---|
> | **目录口径** | **`sourceBooks`**（`App.tsx:121-124`，当前源全量，不受 kind / activeTag / 关键词筛选影响） | **不变** | 目录卡片 · 目录树节点 · **目录视图下的目录分组标题** |
> | **分组口径** | **`visibleBooks`**（`App.tsx:278-293`，经 kind + activeTag + 关键词筛选后排序） | **随筛选变化** | **标签 / 合集**视图下的分组标题（保持现状，不引入回归） |
>
> **为什么目录口径要用 `sourceBooks`**：「这个目录里有 128 本 · 4.7 GB」是**目录自身的属性**，
> 不该因为用户点了个"只看漫画"的筛选胶囊就缩水。而标签/合集的分组标题是**当前视图的状态**，
> 筛选后减少是符合直觉的（现状即如此）。
> → **实现提示**：`ShelfGrid` 现在只从 `books` prop（即 `visibleBooks`）算 `groupTotals`（`ShelfGrid.tsx:190-197`），
> 要同时支持两种口径，需要**额外传一个稳定的目录统计**（如 `statsByGroupKey` prop），
> 而不是把 `books` 换成 `sourceBooks`（那会让筛选失效）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-03.1 | 分组标题显示数量 | P0 | 每个分组标题旁显示该组书数 `N 本`（**现状已有**：`ShelfGrid.tsx:127` 的 `count`，本条为回归断言） | `ShelfGrid.tsx` |
| REQ-03.2 | 分组标题显示总大小 | P0 | 每个分组标题旁显示该组 `sizeBytes` 之和（人可读格式，如 `4.7 GB`） | `App.tsx` / `ShelfGrid.tsx` |
| REQ-03.3 | 目录卡显示数量与大小 | P0 | 目录卡片上同时出现 `N 本` 与 `X GB`；数值与**该目录在当前源下的全部书**（口径 = `sourceBooks`，**不受类型 / 标签 / 关键词筛选影响**）之实际书数 / `sizeBytes` 之和精确一致（字节级相等，显示值按 `formatBytes` 取整） | 新增 `ShelfFolderCards.tsx` |
| REQ-03.4 | 聚合口径正确 | P0 | 对 fixture：断言某目录的 `bookCount` === **该目录在当前源下的全部书数**（口径 = `sourceBooks`，不受筛选影响）；`totalBytes` === 该目录下所有书 `sizeBytes` 之和（**含目录型漫画的内部图片字节和**，不按 0 算） | 聚合实现 |
| REQ-03.5 | **目录口径：统计不随筛选缩水** | P0 | 切类型筛选（全部 / 漫画 / 小说）→ **目录卡片与目录分组标题上的 `N 本` / `X GB` 保持不变**（聚合源 = `sourceBooks`，`App.tsx:121-124`）；断言：切到"只看漫画"后，某个含 3 本书的目录仍显示 `3 本`，其总字节数与切换前**完全相等** | `App.tsx` |
| REQ-03.6 | **老库零改造可用** | P0 | 一个没有 `directoryStats` 的旧库：首屏不阻塞（< 2s 出画面）；**实时聚合方案下无需任何迁移**即可显示目录统计（旧库 `library.json` 结构不变） | `libraryStore.ts` |
| REQ-03.7 | 体积格式化随 locale | P1 | 体积单位（KB/MB/GB/TB）走 `Intl.NumberFormat` 且 locale 跟随设置；数字千分位分隔符随之变化 | `lib/format.ts` |
| REQ-03.8 | **分组口径：标签 / 合集分组标题随筛选变化** | P0 | 切类型筛选 → **标签视图 / 合集视图**下的分组标题数量与大小**同步变化**（口径 = `visibleBooks`，`App.tsx:278-293`，保持现状不引入回归）；断言：切到"只看漫画"后，某个混合类型分组的 `N 本` 减少，且**目录视图下的目录分组标题不受此影响**（两种口径互不污染） | `App.tsx` / `ShelfGrid.tsx` |

> **给架构师的一句话**：选型已定 = **渲染时实时聚合**，且**两种口径并存**：
> - **目录口径** → 聚合源用 `sourceBooks`（`App.tsx:121-124`，当前源全量）：在其上加一次 `reduce` 即得目录统计，**不随筛选变化**（REQ-03.5）。
> - **分组口径** → 沿用 `visibleBooks`（`App.tsx:278-293`）现成的 `groupTotals`（`ShelfGrid.tsx:190-197`）：**随筛选变化**（REQ-03.8）。
> - `library.json` **完全不需要改动**（老库零改造可用，见 REQ-03.6）。
>
> ⚠️ **实现落点提醒**：`ShelfGrid` 的 `books` prop 就是 `visibleBooks`，`groupTotals` 也从它算。
> 若想让**目录视图下的分组标题**用 `sourceBooks` 口径，**不要**把 `books` 换成 `sourceBooks`（那会让筛选整体失效），
> 而应**额外传入**一个独立的目录统计（形如 `statsByGroupKey` prop），让两种口径在同一组件里各取所需。

### 4.4 REQ-04 分组折叠与一键展开（P0）

> **现状落点（架构师直接可用）**：
> - `ShelfGrid.tsx:114-135` 的 `SectionHeader` **已渲染** 标题 + `N 本` + `已显示 N` + 分隔线 → **只需加点击交互即可折叠**。
> - `ShelfGrid.tsx:152` 的 `limit` state 与 `PAGE_SIZE = 120`（`:55`）+ `:163-179` 的"距底 600px 加载下一批" → **这就是"部分显示"的现成落点**：**折叠的组不占渲染配额，展开的组才计入**。
> - 「已显示 N」文案已存在 → 折叠后应改写为折叠态提示（见 REQ-04.2）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-04.1 | 单组折叠 | P0 | **断言 1（合集视图）**：合集视图下每个分组标题可点击，点击后该组书卡片 DOM 数 === 0（**卸载**，非 `display:none`）；`aria-expanded` 由 `true`→`false`<br>**断言 2（目录视图）**：目录视图同理，断言方式相同 | `ShelfGrid.tsx` |
| REQ-04.2 | **折叠态 / 展开态的组标题文案** | P0 | **展开态**：标题 + `N 本 · X GB` + （分批未完时）`已显示 120 / 共 248`<br>**折叠态**：标题 + `N 本 · X GB` + `已折叠 · 点击展开`（**不再显示"已显示 N"**）<br>断言：切换折叠态时，组标题文本按上述两套模板精确变化 | `ShelfGrid.tsx` |
| REQ-04.3 | **断言 4：折叠状态跨视图保持** | P0 | **产品拍板：保持（不重置）**。折叠某组 → 切到别的视图 → 切回 → 该组仍为折叠。记忆键为 `${viewMode}::${groupKey}`，各视图各记各的 | `settingsStore.ts` / `App.tsx` |
| REQ-04.4 | 一键全部展开 | P0 | **断言 3**：存在「全部展开 / 全部收起」两个全局按钮；点「全部展开」→ 所有可见分组 `aria-expanded="true"`；滚到底后渲染总书数 === 可见书总数 | `ShelfGrid.tsx` / `Toolbar.tsx` |
| REQ-04.5 | 一键全部折叠 | P0 | 点「全部收起」→ 渲染的书卡片总数 === 0，组标题全部可见 | 同上 |
| REQ-04.6 | **断言 5：折叠组不占分批配额** | P0 | 折叠一个组后，滚动加载的下一批**不包含**该折叠组的卡片；断言：折叠组 A 后，`limit` 增加 N 时渲染总数增量 === 未折叠组的剩余数量 | `ShelfGrid.tsx` |
| REQ-04.7 | 部分显示模式 | P0 | "部分显示"下每组默认渲染 12 本；标题显示 `已显示 12 / 共 248`；存在"展开全部"按钮，点击后该组全部渲染 | `ShelfGrid.tsx` |
| REQ-04.8 | 折叠不破坏其他状态 | P0 | 折叠操作前后：搜索词、类型筛选、标签筛选、排序口径、排序方向**均不变**（折叠态不进 `resetKey`） | `App.tsx` |
| REQ-04.9 | 折叠态与分批加载兼容 | P1 | 折叠→展开某组时，不一次性渲染上万张卡，仍受 `PAGE_SIZE` 语义约束 | `ShelfGrid.tsx` |

### 4.5 REQ-05 跨书连续阅读（P0）

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-05.1 | 阅读会话持有队列 | P0 | `ReadingSession` 新增 `queue: string[]` 与 `queueIndex: number`；`queue.length === visibleBooks.length` | `core/types.ts` / `appStore.ts` |
| REQ-05.2 | 队列顺序 = 书库排序 | P0 | `queue` 的 bookId 序列 === `sortBooks(visibleBooks, sortKey, sortDir, groupKeyOf)` 的 bookId 序列（全等断言） | `App.tsx` / `core/util/shelfSort.ts` |
| REQ-05.3 | 末尾下拉进入下一本 | P0 | 在最后一页继续下拉超过 200px → 当前书切换为队列下一本，且新书从第 1 页开始（`pageIndex === 0`） | `ComicScrollReader.tsx` / `ReaderView.tsx` |
| REQ-05.4 | 首部上拉回到上一本 | P0 | 在第 1 页继续上拉超过 200px → 切换为队列上一本，且新书停在**最后一页**（`pageIndex === pageCount - 1`） | 同上 |
| REQ-05.5 | 边界不越界 | P0 | 当前书为队列末项时继续下拉 → 不切书，底部出现"已是最后一本"提示；队首同理 | `ReaderView.tsx` |
| REQ-05.6 | 进度正确交接 | P0 | 切书前旧书进度已写入（`progress.json` 中 `pageIndex` === 离开时页码）；新书读取其已有进度（`pageIndex` === 存储值，缺省 0） | `appStore.ts` / `libraryStore.ts` |
| REQ-05.7 | 空/单本队列 | P0 | `queue.length <= 1` 时，下拉/上拉均不触发切书，无报错 | `ReaderView.tsx` |
| REQ-05.8 | **跨组策略可配** | P1 | 设置项「跨本连续阅读范围」：`group`（**仅同分组，默认**）/ `queue`（整个队列）；切换后行为立即生效。<br>**默认值裁决（2026 架构对齐）**：默认 `group` —— v6 目录视图已改成**文件夹浏览器**，用户的心智是"我在这个文件夹里"，读完跳到另一个目录会打断沉浸；到本组末尾时提示「**本目录已读完**」并给出「切换到整个队列继续」的一次性入口（不改变用户已做的设置） | `settingsStore.ts` |
| REQ-05.9 | **读完判定带停留时间** | P0 | 判定「读完一本」= 到达末页（漫画：最后一页进入视口；小说：最后一章正文末尾）**且停留 ≥ 800 ms**；断言：快速划过末页（< 800ms）**不触发**切书；停留满 800ms 后触发一次（不重复触发） | `ComicScrollReader.tsx` / `NovelReader.tsx` |
| REQ-05.10 | **上一本与书内回插不混淆** | P0 | 小说「书内上滑回插上一章」与「书边界跳上一本」**判据不重叠**：回插只在当前窗口首章 `index > 0` 时发生；跳上一本只在 `index === 0` 且已到顶部时发生；断言：书内上滑**不**触发切书 | `NovelReader.tsx` |
| REQ-05.11 | **队列口径 = 当前视图排序结果** | P0 | 队列 = `sortBooks(visibleBooks, sortKey, sortDir, groupKeyOf)` 的输出；切排序（名称/作者/大小/最近阅读…）后连续阅读顺序**自动跟随**，无需额外配置 | `core/util/shelfSort.ts` / `appStore.ts` |

### 4.6 REQ-06 阅读方向（P0）

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-06.1 | 三选项 UI | P0 | 漫画与小说的阅读设置里都有且仅有三个选项：左→右 / 上→下 / 右→左；当前项 `aria-checked="true"`；**漫画项标题为"翻页方向"，小说项标题为"排版方向"**（避免用户误以为是同一个开关） | `ReaderView.tsx` / `NovelReader.tsx` |
| REQ-06.2 | 方向持久化且分媒介 | P0 | `settings.json` 新增 `reading: { comicDirection, novelDirection }`；漫画切到 RTL 不影响小说的设置 | `settingsStore.ts` |
| REQ-06.3 | 默认值不破坏现状 | P0 | 升级后默认 `comicDirection === 'ttb'`（等价于现有垂直滚动），`novelDirection === 'ltr'`（等价于现有常规左对齐纵向排版 = 小说"左→右"项；注意小说的 `'ttb'` 语义是"左对齐 + 章节标题吸顶"，**不是**默认） | `settingsStore.ts` |
| REQ-06.4 | LTR 键鼠语义 | P0 | LTR：`←` / 点击左侧 1/3 → 上一页；`→` / 点击右侧 1/3 → 下一页 | `ReaderView.tsx` |
| REQ-06.5 | RTL 键鼠语义反转 | P0 | RTL：`→` / 点击左侧 1/3 → **下一页**；`←` / 点击右侧 1/3 → **上一页** | `ReaderView.tsx` |
| REQ-06.6 | 垂直模式保持无极滚动 | P0 | `ttb`：滚动条可连续滚过多页；页码随视口中心更新（`onPageChange` 触发） | `ComicScrollReader.tsx` |
| REQ-06.7 | 切方向不丢页码 | P0 | 切方向前后 `pageIndex` 不变；`progress.json` 不被改写 | `ReaderView.tsx` |
| REQ-06.8 | 垂直模式与跨书连续联动 | P0 | `ttb` 模式滚到底继续下拉 → 触发 REQ-05.3（跨书）；LTR/RTL 翻过末页继续翻 → 同样触发 | `ComicScrollReader.tsx` |
| REQ-06.9 | 小说方向生效 | P0 | 小说 `novelDirection === 'rtl'` 时正文容器 `direction: rtl`；`ltr` 时为 `ltr` | `NovelReader.tsx` |
| REQ-06.10 | **小说三选项的产品语义（✅ 已裁决 · 定稿）** | P0 | **裁决结论：小说保留三个选项，语义是「排版方向」，不是「翻页方向」。**<br>理由 ①：用户原话明确「读小说和漫画…三个选项功能」，若小说只给字号/主题，就漏掉了用户点名的一半需求；<br>理由 ②：长文本做横向翻页不可读，因此「左→右 / 右→左」在小说里只能是**文字块方向**。<br>映射（**定稿，架构师按此实现**）：<br>① **左→右**：常规左对齐纵向排版（= 现状，默认）<br>② **上→下**：同左→右，**额外开启章节标题吸顶**（长章节滚动时当前章名常驻可见，强化"从上到下连读"的体验）<br>③ **右→左**：正文容器 `direction: rtl`，段落右对齐、首行缩进镜像<br>断言：三项均可选中且互斥；选中②时章节标题元素 `position: sticky` 生效；选中③时正文容器计算样式 `direction === 'rtl'`。<br>**设置项命名要求**：小说的选项名须与漫画**区分**（如"排版方向" vs "翻页方向"），二者是**两套独立设置**，互不影响 | `NovelReader.tsx` |
| REQ-06.11 | 小说行距可调 | P1 | 小说设置含行距选项（紧凑 / 标准 / 宽松 三档），实时生效并持久化（并入 REQ-14 的阅读偏好统一管理） | `NovelReader.tsx` |
| REQ-06.12 | **小说方向不改动滚动模型**（回应架构关切） | P0 | 三个小说选项**均不改变**现有的「无极滚动接章 + 上滑回插的视口补偿 + 窗口裁剪」三个机制：<br>① `ltr` = 现状，**零改动**（逐字节等价现状渲染）；<br>② `ttb` = `ltr` + 章节标题 `position: sticky`（**纯 CSS 叠加**）；<br>③ `rtl` = 正文容器 `direction: rtl`（**纯 CSS 方向**）。<br>断言：三种选项下 `pageIndex` / 进度千分比 / 章节接续 / 视口补偿行为**完全一致**；滚轮滚动方向仍为纵向（`scrollTop` 变化，**`scrollLeft` 恒为 0**） | `NovelReader.tsx` |
| REQ-06.13 | **漫画横向模式的边界（架构关切）** | P0 | 漫画的 `ltr` / `rtl` 是**新渲染路径**（横向虚拟列表），与小说的 `rtl`（仅文字方向）**不是同一回事**；断言：漫画 RTL 下**页序反转**（第 0 页在最右）且键盘 `→` = 上一页（CSS `direction` 不改页序，页序必须在数据层反转） | `ComicScrollReader.tsx` / `core/types.ts` |

### 4.7 REQ-07 小说字号 —— ✅ 现有已实现，本期做回归验证与偏好统一

> **现状核查（已确认已实现，不按新开发对待）**：
> - `renderer/src/reader/novelTheme.ts:75-90`：字号持久化在 `localStorage['lp.novel.fontSize']`
> - `renderer/src/reader/NovelReader.tsx:150`：`useState(loadNovelFontSize)`
> - `renderer/src/reader/NovelReader.tsx:859-873`：**已有字号选择面板**（多档按钮，高亮当前值）
>
> → 用户原话「小说字号大小可以自己设置」的**预设选择部分已满足**。真正剩下的缺口有二：
> ① 只能选预设档（`NOVEL_FONT_SIZES = [17,19,21,23]`），不能输入任意值；
> ② **偏好散落两处**（字号在 localStorage，其他在 settings.json）—— 这是真需求，已拆为 **REQ-14**。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-07.1 | **已有字号选择器回归验证** | P0 | 打开小说 → 设置面板出现字号选择区；点任一档位 → 正文 `font-size` 计算样式 === 对应 px；**重开应用后仍是该值** | `NovelReader.tsx` |
| REQ-07.2 | 预设档位保持 | P0 | `NOVEL_FONT_SIZES` 的 4 档（17/19/21/23）全部保留；当前值对应按钮高亮 | `novelTheme.ts` |
| REQ-07.3 | 补充自由输入 | P1 | 字号区增加可编辑输入框：输入 `28` → 正文 `font-size === '28px'`；合法区间 12–40；输入 `41`/`8`/`abc` → 回退到上一个有效值 + toast 提示，**不崩溃** | `NovelReader.tsx` |
| REQ-07.4 | 键盘微调 | P1 | 输入框聚焦时 `↑`/`↓` → ±1px；`Shift+↑`/`Shift+↓` → ±5px | `NovelReader.tsx` |
| REQ-07.5 | 字号纳入阅读偏好统一管理 | P0 | 字号**不再只存 localStorage**；写入 `settings.json.reading.novelFontSize`（见 REQ-14） | `settingsStore.ts` / `novelTheme.ts` |

### 4.8 REQ-08 i18n（P0 框架 + P1 全量）

> **规模实测（主理人统计）**：渲染层 `renderer/src/**/*.tsx` 共 **1109 处中文字符串**，涉及 **29 个文件**；
> 主进程 `main/**/*.ts` 23 个文件、内核 `packages/core/src/**/*.ts` 23 个文件。
> 1109 处手工改写工作量巨大且**极易漏** → 因此**验收标准必须能自动防止漏翻**（REQ-08.2 / REQ-08.6 / REQ-08.7）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-08.1 | i18n 运行时 | P0 | 新增 `packages/i18n`（纯 TS，无 DOM 依赖）；导出 `t(key, params?)`、`setLocale(locale)`、`getLocale()`、`useT()`；key 缺失时回退 en → zh-Hans 并在 dev 控制台报缺失 key | 新增包 |
| REQ-08.2 | **四语言包 key 集合全等（独立验收项）** | P0 | `en / zh-Hans / zh-Hant / ja` 四份资源文件存在，且**四份的 key 集合完全一致**（`Set` 全等断言）；任一份少一个 key → **FAIL**<br>此条为**独立验收项**，不得与"界面文案已国际化"这类没法测的说法混在一起 | `packages/i18n` + CI |
| REQ-08.3 | **自动化 key 覆盖校验脚本** | P0 | 新增 `tools/verify-i18n.ts`：① 扫描源码里所有 `t('...')` 调用的 key，与四份资源文件比对，**源码用到但资源里没有 → FAIL**；② 反向校验：资源里有但源码从未引用 → **WARN**（不 FAIL，允许预置）；③ 输出缺失清单。脚本必须能在 CI 里跑，退出码非 0 即失败 | `tools/verify-i18n.ts` |
| REQ-08.4 | 语言切换 UI | P0 | 设置 → 外观与语言 → 语言 提供四个选项（English / 简体中文 / 繁體中文 / 日本語）；切换后**立即生效，不重启** | `SettingsView.tsx` |
| REQ-08.5 | 语言持久化 | P0 | `settings.json.locale` 写入；`sanitizeSettings` 白名单校验；非法值回退 `zh-Hans` | `settingsStore.ts` |
| REQ-08.6 | **首次启动按系统语言自动检测**（已拍板） | P0 | 首次启动（`settings.json` 无 `locale` 字段）时按系统 locale 选：<br>`zh-CN`/`zh-SG`/`zh-Hans*` → `zh-Hans`；`zh-TW`/`zh-HK`/`zh-MO`/`zh-Hant*` → `zh-Hant`；`ja*` → `ja`；**其他一切 → `en`**<br>断言：模拟 4 种系统 locale 各启动一次，`settings.json.locale` 落为预期值；用户手动改过一次后，重启**不再被系统检测覆盖** | `settingsStore.ts` |
| REQ-08.7 | **繁体中文：独立翻译**（已拍板） | P0 | `zh-Hant` 为**独立撰写**的译文，**不得**由 zh-Hans 机械转换生成；断言：① CI 检查 zh-Hant 与 zh-Hans 的文本差异率 > 30%；② zh-Hant 中不含简体独有字（如「阅」「设」「复」「线」「这」）；③ **不引入任何机器转换工具依赖** | `packages/i18n` + CI |
| REQ-08.8 | 渲染层零硬编码中文 | P0 | CI 脚本扫描 `apps/desktop/src/renderer/src/**`（排除 i18n 目录与 `*.test.*`）：出现中文字符即失败。当前基线 **1109 处**必须清零 | CI 脚本 |
| REQ-08.9 | 关键界面全覆盖 | P0 | 书架顶栏 / 工具栏 / 分组标题 / 卡片角标 / 空态 / 右键菜单 / 三个对话框 / 设置 / 阅读器 / 插件面板 的可见文本 **全部**来自 catalog（切换语言后不得残留中文） | 全部渲染组件 |
| REQ-08.10 | 主进程错误消息 i18n | P1 | 主进程抛出的用户可见错误经 IPC 返回**错误码 + 参数**，由渲染层翻译；断言：切换到 English 后"删除失败"等提示为英文 | `shared/ipc.ts` / `main/**` |
| REQ-08.11 | locale 敏感格式化 | P1 | 日期 / 相对时间 / 数字 / 体积使用 `Intl.DateTimeFormat` / `Intl.RelativeTimeFormat` / `Intl.NumberFormat` 且 locale 跟随设置 | `lib/format.ts` |
| REQ-08.12 | 日语为真翻译 | P1 | `ja` 不得是 zh-Hans 的机械转换；CI 断言：ja 中不含简体独有字；且含假名（`ぁ-ん` / `ァ-ヶ`）的条目占比 > 20% | CI 脚本 |
| REQ-08.13 | 插件语言 | P1 | 插件 manifest 可声明 `locales`；插件面板文案通过 `api.i18n.t()` 取值，locale 跟随宿主 | 插件 SDK |

> **三个子决策已拍板**（不再作为待确认问题）：
> ① **落库文案不国际化** —— 见 §8.1.1，固定为语言无关的技术描述。
> ② **繁体独立翻译** —— 见 REQ-08.7，不引入转换工具。
> ③ **首次启动按系统语言检测** —— 见 REQ-08.6，用户改过后不再被覆盖。

### 4.9 REQ-09 修复标签/合集串状态（P0）

> **根因已由架构师用 jsdom + 真实 `App.tsx` 实测定位**（不是猜测，也不是"React 状态复用"）：
> **根因 = `activeTag` 跨视图残留**。`App.tsx:112` 的 `activeTag` 是唯一的标签筛选状态；
> `App.tsx:195-197` 只在"该标签从 `tagChips` 消失"时清它，**切换 `shelfView` 时从不清**；
> 而 `App.tsx:278-293` 的 `visibleBooks` **无条件**应用 `activeTag` 过滤，**与 `shelfView` 无关**。
>
> **已排除**：① 面板本地 `useState` 互串（面板关闭 → 卸载 → DOM 重建，实测节点 `identical === false`）；
> ② 标签/合集 id 碰撞（`labelOf` 按 `shelfView` 分支查表，碰撞不会跨视图串）。
>
> **渲染级实测复现（可直接交给 QA 照抄）**：
>
> ```
> 场景 A：直接进「合集」视图        → 组标题 ['未归入合集 1 本', '我的合集 2 本']  ✅
> 场景 B：标签视图 → 点「热血」→ 切回合集
>                                   → 组标题 ['我的合集 1 本']  ❌ 应为 2 本
>                                   → 可见书 []              ❌ 应为 b1, b2
> 场景 C：标签→合集→标签→合集 往返 → 仍是 1 本             ❌ 状态不自愈
> 场景 D：清除标签筛选后          → 恢复 2 本              ✅ 唯一变量就是 activeTag
> ```
>
> **用户视角**：标签视图点一个标签 → 切到合集视图 → **合集里的书少了一半，合集显示「1 本」而不是「2 本」，「未归入合集」整组消失**。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-09.1 | 单一真相源 | P0 | 侧栏"标签/合集"按钮的高亮**只**由 `panel` 决定；工具条视图分段**只**由 `shelfView` 决定。二者互不派生 | `SourceSidebar.tsx` / `Toolbar.tsx` |
| REQ-09.2 | 同一时刻至多一个高亮 | P0 | 任意时刻"标签"与"合集"两个按钮中，`aria-pressed="true"` 的数量 ≤ 1 | `SourceSidebar.tsx` |
| REQ-09.3 | **切视图清筛选**（主因修复） | P0 | 在 tags 视图选中标签筛选 → 切到 collections 视图 → 工具条不再出现"清除标签筛选"胶囊，`activeTag === null`；断言：**§3 的场景 B 复现后，合集视图组标题 === ['未归入合集 1 本', '我的合集 2 本']** | `App.tsx` |
| REQ-09.4 | 幂等切视图 | P0 | 重复设置同一个 `shelfView`（值未变）**不**清空 `activeTag` | `App.tsx` |
| REQ-09.5 | 反复点击不串 | P0 | 连续点击"标签"10 次 + "合集"10 次后：最终 `panel` 与最后一次点击一致；书架 DOM 中不同时出现两组标题；**并覆盖场景 C（往返后仍正确）** | `SourceSidebar.tsx` |
| REQ-09.6 | 面板内部状态隔离 | P1 | 合集面板"手动挑选"的已选集合在关闭再打开后保持；标签面板的"新建标签"输入草稿在关闭后清空 | `CollectionPanel.tsx` / `TagPanel.tsx` |
| REQ-09.7 | 面板底部按钮语义正确 | P1 | TagPanel 底部"按标签浏览书架"点击后：`shelfView === 'tags'` 且 `panel === 'none'` 且 `activeTag === null`；CollectionPanel 同理 | 两个面板 |
| REQ-09.8 | **合集视图隐藏标签筛选胶囊** | P0 | `shelfView === 'collections'` 时工具条**不渲染**"清除标签筛选"胶囊（标签筛选对合集视图无语义，合集自带成员关系）；断言：合集视图下工具条中标签筛选相关的 DOM 节点数 === 0 | `Toolbar.tsx` |
| REQ-09.9 | **标签 id / 合集 id 加前缀**（纵深防御） | P2 | 标签 id 前缀 `tag_`、合集 id 前缀 `coll_`；断言：视图切换时分组标题解析用的是**当前视图**的命名空间，不得把标签 id 解析成合集名（或反之） | `core/types.ts` |
| REQ-09.10 | **与自动合集修复同批交付** | P0 | 标签/合集修复与 REQ-15（自动合集重算）**必须在同一版本一起上线** —— 否则用户会看到"合集数字还是不对"两个症状叠加，分不清是哪个 bug | 里程碑 M1 |

### 4.10 REQ-10 缩放百分比控件（P1）

> **现状核查**：
> - 缩放控件**已存在**：`ReaderView.tsx:332-359` 的 `-` / `100%` / `+` 三件套。
> - 滚轮缩放**已存在但只覆盖整个漫画区**：`ReaderView.tsx:162-172`（`Ctrl + 滚轮`）。
> - `ZOOM_STEP = 0.1`（`ReaderView.tsx:13`）= 10% 步长；`clampZoom`（`:16-18`）已支持两位小数，范围 **60%–200%**（`MIN_ZOOM=0.6` / `MAX_ZOOM=2`）。
> - `zoom` 是 `useState(1)`（`ReaderView.tsx:62`）→ **不持久化，刷新就没**。
>
> → 真正缺的正是下面 4 条（主理人已核对）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-10.1 | **① 悬停百分比控件滚轮可调** | P1 | 指针悬停在百分比控件上滚动滚轮 → `zoom` 变化**恰好 0.01（1%）**；事件被 `preventDefault()`，**页面不滚动**（断言 `scrollTop` 不变） | `ReaderView.tsx` |
| REQ-10.2 | **② 按住百分比左右拖动** | P1 | 在控件上 `pointerdown` + 水平移动 → 缩放**连续变化**，松手定值；映射固定：横向 **4px = 1%**；拖动中显示 tooltip（显示当前百分比）；可复用同工具条已有的页码 scrubber 交互模式（`ReaderView.tsx:300-330`） | `ReaderView.tsx` |
| REQ-10.3 | **③ 输入精确到 1%** | P1 | 单击百分比 → 变为可编辑 input 并全选；输入 `137` 回车 → `zoom === 1.37`，**不被 `clampZoom` 截断**（137% 在 60%–200% 区间内）；`Enter` 提交、`Esc` 取消并还原 | `ReaderView.tsx` |
| REQ-10.4 | **④ 缩放值持久化** | P1 | 缩放值写入 `settings.json.reading.comicZoom`；**重开应用后仍是上次那个值**（断言重启后 `zoom` 一致） | `settingsStore.ts` |
| REQ-10.5 | 步长降到 1% | P1 | `ZOOM_STEP` 由 `0.1` 改为 `0.01`；`±` 按钮单次点击变化 1%；断言：任意路径调节后 `Number.isInteger(zoom * 100)` === true | `ReaderView.tsx` |
| REQ-10.6 | 范围钳制 | P1 | 保持 `clampZoom` 现状 **60%–200%**；超出自动钳制，不出现负数或超大值 | `ReaderView.tsx` |
| REQ-10.7 | 无障碍 | P1 | 控件具备 `role="slider"`、`aria-valuenow/min/max`、`aria-label="缩放"`；`←`/`→` 键 ±1% | `ReaderView.tsx` |
| REQ-10.8 | 缩放锚点稳定 | P1 | 缩放前后，当前页在视口中的相对位置变化 ≤ 2%（复用 `useZoomAnchor`，`reader/hooks.ts:27-58`） | `reader/hooks.ts` |
| REQ-10.9 | 上下限扩展 | P2 | 可选：把上限从 200% 提到 300%（看细节）；下限从 60% 降到 50%（配合左右并排）；**不影响本条其他验收** | `ReaderView.tsx` |

### 4.11 REQ-11 插件模块（P0 框架 / P1 实例）

> ⚠️ **本节已按架构文档 `docs/v6-ARCHITECTURE.md` §2 的实测结论整体改写**（2026 架构对齐）。
> **关键变化**：插件代码**一律不在渲染层执行**（原"渲染层 `import(url)` 加载 ESM"的路已被实测证伪 —— 见 REQ-11.4）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-11.1 | **插件目录约定** | P0 | 插件位于 `<数据目录>/plugins/<pluginId>/`，**目录名 === `plugin.json` 的 `id`**；含 `plugin.json` 与入口文件；设置 → 插件能列出全部已安装插件；断言：目录名与 `id` 不一致 → **拒绝加载** | 新增 `main/plugins/` |
| REQ-11.2 | **manifest 校验** | P0 | 加载前必过 6 条：① `id` 匹配 `/^[a-z0-9][a-z0-9.-]{1,63}$/` 且目录名 === `id`；② `apiVersion` 在宿主支持区间内；③ `type ∈ {comic, novel}`；④ `main` 必须是相对路径且解析后落在插件目录内（**拒绝 `../` 穿越**）；⑤ `permissions` 必须在宿主白名单内，**未知权限 → 拒绝加载**（不是忽略）；⑥ `contributes.*.id` 全局唯一。断言：任一条不满足 → 拒绝加载 + 给出**具体原因** + **不抛异常、不崩溃** | 插件宿主 |
| REQ-11.3 | **API 版本校验** | P0 | `manifest.apiVersion > 宿主支持版本` → 拒绝加载并提示"需要插件 API vN，当前应用支持 vM"；`apiVersion < 宿主最低支持版本` → 同样拒绝（向后兼容窗口） | 插件宿主 |
| REQ-11.4 | **插件代码不进渲染层**（架构实测改写） | P0 | 渲染层**不执行任何插件代码**：断言 ① 渲染层源码中**不存在**对插件入口的 `import()`；② 插件目录下的 `.js` / `.cjs` **不会**出现在渲染层的 `<script>` 或模块图里；③ 开发态（`http://localhost:5173`）与打包态（`file://`）行为**完全一致** —— **不再有 dev/prod 差异** | 插件宿主 |
| REQ-11.5 | **两级加载机制** | P0 | **D1 轻插件**：主进程 `node:vm` 沙箱内执行（零依赖、无 `require`/`process`/`fetch`、有超时）；**D2 重插件**：主进程 `utilityProcess` 子进程执行（可用 npm 依赖 / ESM / wasm）。断言：D1 插件里 `typeof require === 'undefined'`、`typeof process === 'undefined'`、`typeof fetch === 'undefined'`、`eval('1+1')` 抛 `EvalError`；`({}).constructor.constructor('return process')()` 必须抛错 | 新增 `main/plugins/` |
| REQ-11.6 | **D1 入口必须是 CommonJS**（架构实测改写） | P0 | Electron 33 的 `vm.SourceTextModule` 是 `undefined`，`vm.Script` 跑不了 `import` 语句 → **D1 插件入口必须是 CJS**（`index.cjs`，`module.exports = (api) => ({ activate, deactivate })`）；断言：`.cjs` / `.mjs` / `.js` 三种扩展名的模块类型解析符合预期（防 `type: module` 误配导致启动即崩） | 插件宿主 |
| REQ-11.7 | **API 白名单** | P0 | ① 插件拿到的 `api` 对象**只包含白名单方法**（`api.plugin` / `api.log` / `api.i18n.t` / `api.core` / `api.library.*` / `api.tags.*` / `api.collections.*` / `api.hashes.*` / `api.fs.*` / `api.image.*` / `api.settings.*` / `api.ui.*`）；<br>② 宿主在**调用链路上**只转发已授权的调用，**未授权的调用一律不生效**；<br>③ 未授权的**写操作**在执行前被拦截，并提示用户确认（见 REQ-13）；<br>④ **本条不要求"技术上不可达"**：插件在主进程沙箱内，不与渲染层共享 `window`，因此 `window.reader` 路径**已不适用**；但仍要求"调用链路上拦截"。<br>**注**：`contextIsolation: true` 保护的是"页面 JS 拿不到 preload 的内部对象"，**不是**"页面里的第三方代码拿不到 `window.reader`" —— REQ-11.4 的结论才是真正的解法 | 插件 bridge |
| REQ-11.8 | **隔离与容错** | P0 | ① 插件抛异常 → 该插件标 `failed`，**其他插件仍正常加载**，主界面可正常操作；② 插件死循环 → **超时生效**，宿主不卡死；③ 插件面板显示错误信息；④ 断言：宿主 `api` 的每个方法名与 `shared/pluginApi` 声明**完全一致**（防文档漂移） | 插件宿主 |
| REQ-11.9 | **声明式 UI 契约** | P0 | 插件**只能表达"要显示什么"，不能表达"要执行什么代码"**：<br>① 渲染层用**内置控件集**渲染插件的 `WidgetSchema`（`text` / `heading` / `button` / `input` / `checkbox` / `progress` / `list` / `table` / `separator` / `spacer`）；<br>② 插件**不得**注入 JSX / 任意 DOM / 任意脚本 —— 断言：插件返回的任何非 `WidgetSchema` 内容**不被渲染**；<br>③ 所有交互一律通过 `command` **回传到沙箱**执行（渲染层不执行插件提供的函数）；<br>④ 插件可贡献的 UI 位置：**书架右侧面板** / **阅读器工具条按钮** / **阅读器面板** / **设置项** | 插件 bridge / 面板宿主 |
| REQ-11.10 | **分类陈列** | P0 | 设置 → 插件 分"漫画插件 / 小说插件"两栏；`plugin.json` 的 `type` 决定归属；每栏可单独启用/禁用 | `SettingsView.tsx` |
| REQ-11.11 | **启停即时生效** | P0 | 禁用 → 其注册的面板与工具条按钮从界面消失；启用 → 出现；**无需重启** | 插件宿主 |
| REQ-11.12 | **内置文档页** | P0 | 设置 → 插件 → 文档：① **API 参考**（每个接口的名称、参数、返回值、示例代码）来自与 `apiVersion` 绑定的静态文档；② 插件自带的 **Markdown 文档**可渲染；③ **Markdown 渲染器为极简白名单实现**（标题 / 列表 / 代码块 / 表格 / 链接 / 粗体），**不解析原始 HTML** —— 断言：`<script>` 被转义为文本 | `SettingsView.tsx` |
| REQ-11.13 | **插件重载** | P1 | 提供"重新加载插件"动作；重载后已装插件重新初始化，书架状态不丢 | 插件宿主 |
| REQ-11.14 | **插件私有设置** | P1 | `api.settings.get/set` 写入**插件自己目录下的 `config.json`**，不污染宿主 `settings.json`、也不污染其他插件；断言：插件 A 的设置对插件 B 不可见 | 新增 `main/plugins/` |
| REQ-11.15 | **插件网络能力** | P1 | 沙箱内**不存在** `fetch` / `XMLHttpRequest`；宿主提供 `api.net.fetch(url, opts)`，**仅在 manifest 声明 `net.fetch` 权限**时可用，且**由主进程用 Node `fetch` 实现**（主进程不受页面 CSP 约束）；未声明 → 抛可识别错误 | 插件 bridge |
| REQ-11.16 | **插件资源走独立协议** | P0 | 插件的图标 / 图片通过 `lpplugin://<pluginId>/<path>` 提供（**照抄现有 `lpcover://` 的实现**）；断言：① 开发态（`http://`）下插件图标**能正常加载**（`naturalWidth > 0`）；② `lpplugin://` 请求 `../` 路径 → **拒绝** | `main/index.ts` |
| REQ-11.17 | **CSP 只放行 `lpplugin:`** | P0 | `index.html:8` 的 CSP **只**在 `img-src` 增加 `lpplugin:`；**不改 `script-src`**（不加 `file:`）、**不改 `connect-src`**。理由：渲染层不加载插件代码，放开 `file:` 只扩大攻击面却不带来功能 | `index.html:8` |
| REQ-11.18 | **依赖分级与降级提示** | P0 | **D1 插件只允许零依赖 CJS**；需要 npm 依赖 / ESM / wasm 的插件**必须走 D2 `utilityProcess`**（manifest 声明 `worker.spawn` 权限）；断言：D1 插件携带 `node_modules` → 加载时给出明确提示并**拒绝按 D1 运行**（引导改用 D2） | 插件宿主 |
| REQ-11.19 | **信任边界告知用户** | P0 | **D1 插件与用户数据同信任域**（`node:vm` 不是真沙箱）；安装 / 首次启用时弹一次说明：「本插件可读写你的书库与插件目录；请只安装可信来源的插件」；断言：说明文案出现在首次启用流程中，且用户可"永久记住" | 插件宿主 |

### 4.12 REQ-12 示例插件（P1）

**12a · 重复漫画识别（type: `comic`）**

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-12.1 | 四维判定 | P1 | 判定维度为：MD5 完全相同、名称相似度、P 数重叠、作者名重叠；四项均在面板中可见且可单独开关 | 插件 `dedupe` |
| REQ-12.2 | 阈值可调 | P1 | 名称相似度阈值滑块 0–100%（默认 85%）；P 数容差滑块 0–50%（默认 10%）；作者名严格模式开关（默认关） | 插件 `dedupe` |
| REQ-12.3 | MD5 走主进程 + 独立缓存 | P1 | MD5 由主进程计算（`api.hashes.of/ensure`），**渲染层不直接读文件**；结果按 `(size, mtime)` 缓存到**独立文件 `hashes.json`**（**不进 `library.json`**）；断言：`hashes.json` 损坏 → **不导致启动失败**，重建即可 | 新增 `main/store/hashStore.ts` |
| REQ-12.4 | 增量不重算 | P1 | 第二次扫描后，`hashes.json` 中已有 `(size, mtime)` 命中的书**不重复计算**（断言 hash 计算调用次数 === 0）；文件被改动（size/mtime 变化）→ 重算 | `hashStore.ts` |
| REQ-12.5 | 结果分组展示 | P1 | 结果按"疑似同一本"分组；每组标注命中的依据（如 `MD5 相同` / `名称 92%` / `P 数差 2` / `作者相同`） | 插件 `dedupe` |
| REQ-12.6 | 可调阈值后重算 | P1 | 调整阈值后立即重算（**纯计算，不触发磁盘 IO** —— 名称/P 数/作者三个维度都是元数据运算；MD5 命中缓存），结果数量随之变化 | 插件 `dedupe` |
| REQ-12.7 | 忽略决策 | P1 | 用户可"忽略这一对"；被忽略的对不再出现在结果中；决策持久化 | 插件 `dedupe` |
| REQ-12.8 | 性能与响应性 | P1 | 1000 本的库，MD5 阶段显示进度条（`WidgetSchema.progress`）；**主界面不冻结**（心跳事件在 500ms 内被处理 ≥ 1 次）；断言：MD5 阶段宿主主进程仍能响应 IPC | 插件 `dedupe` |
| REQ-12.9 | 辅助动作 | P2 | 支持"复制路径"（声明式按钮 → `command` → 写入剪贴板）；"在文件管理器中定位"由**宿主**提供（插件沙箱无法调 `explorer`） | 插件 `dedupe` |
| REQ-12.10 | **结果表字段（插件贡献声明式 UI）** | P1 | 插件注册一个书架面板（`PanelSchema`，`placement: 'shelf-right'`），扫描后列出「疑似重复」的书对；每行显示：**标题 · 页数 · 作者 · MD5**（四项齐全）；相同 MD5 的两行 MD5 列必须显示相同值，便于肉眼核对 | 插件 `dedupe` |
| REQ-12.11 | **行内动作走对话框**（声明式约束下的产品形态） | P1 | `WidgetSchema` 的 `table` / `list` **没有行内动作按钮**，因此"对某一对执行动作"采用**两级形态**：① 结果行**可点击** → 插件调 `api.ui.openDialog(schema)`，由**宿主渲染**一个对话框，列出这一对的**两本书**（标题 / 页数 / 作者 / MD5 / 体积 / 路径）与两个按钮：「**删掉其中一本**」「**忽略这一对**」；② 按钮的 `command` **回传沙箱**执行。<br>**为什么这样设计**：不扩展 `WidgetSchema`（架构已定稿），且删除决策发生在**宿主渲染的对话框**里 —— 插件只能提供 schema，不能自己画 UI，更不能绕过确认 | 插件 `dedupe` / 插件宿主 |
| REQ-12.12 | **干跑是硬要求** | P1 | 批量删除类动作必须先走宿主删除链路的**干跑**（`api.library.previewRemove`），由宿主返回「将要删除的清单」并等用户确认；**不得**提供"一键全删"且无清单的路径。<br>理由：插件的匹配算法可能有误，无清单的一键删除可能一次性删掉几百本书。**该要求由宿主强制，不依赖插件自觉** | 插件 `dedupe` / 插件宿主 |
| REQ-12.13 | **忽略一对** | P1 | 对话框提供「忽略这一对」；忽略后该对不再出现在结果中，且**重扫后仍被忽略**（决策持久化到插件私有设置 `config.json`） | 插件 `dedupe` |

**12b · 画质优化 waifu2（type: `comic`）**

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-12.14 | 阅读时可选开启 | P1 | 漫画阅读器设置中出现该插件的开关与参数（倍率 1x/2x、降噪强度）；关闭时渲染的是原图 | 插件 `waifu2` |
| REQ-12.15 | **在阅读器里实时可调** | P1 | 插件提供"处理某一页"的命令（`waifu2.process`）；用户改动倍率 / 降噪强度后，**当前页立即按新参数重渲染**（无需重开书）；断言：调整参数后重新渲染的页与新参数一致。**形态约束**（架构已定：插件代码不进渲染层）：算图在 **D2 `utilityProcess`** 中完成，处理结果落**插件自己的缓存目录**，渲染层以 `lpplugin://` URL 取图 | 插件 `waifu2` |
| REQ-12.16 | WASM 运行时 | P1 | 使用 WASM 版（waifu2x-ncnn-wasm 等），在 **D2 `utilityProcess` 子进程**中运行；**主进程不得直接跑 wasm**（阻塞事件循环 → 整个 IPC 卡死）；断言：算图期间宿主主进程仍能响应其它 IPC | 插件 `waifu2` |
| REQ-12.17 | 结果缓存 | P1 | 处理结果按 `(原图 MD5, scale, denoise)` 缓存到**插件私有目录 `<插件目录>/cache/`**；二次打开同一页不重复处理（断言处理函数调用次数）；断言：**处理结果不落原文件**（用户文件不可再生） | 插件 `waifu2` |
| REQ-12.18 | **wasm 随插件分发，模型按需下载** | P1 | **wasm 运行时随插件目录分发**（宿主不内置 wasm，`node_modules` 里也没有现成运行时）；**模型文件**不随安装包分发 → 首次开启时下载并提示进度；下载失败 → 插件禁用该功能并给出原因 | 插件 `waifu2` |
| REQ-12.19 | 原图保底 | P1 | 任何失败路径下都能回落到原图；原图缓存不被覆盖 | 插件 `waifu2` |
| REQ-12.20 | 可中断 | P2 | 处理中切换书 / 关闭阅读器 → 任务取消，不产生僵尸 `utilityProcess` | 插件 `waifu2` |
| REQ-12.21 | **插件入口形态** | P0 | 查重插件的入口是 **CommonJS 工厂**：`module.exports = (api) => ({ activate, deactivate })`；**不使用** `export default`；断言：插件入口文件用 ESM 语法 → 加载失败并给出可读原因 | 插件 `dedupe` / `waifu2` |
| REQ-12.22 | **插件算法可被直接断言** | P1 | 名称相似度 / P 数重叠 / 作者重叠三个纯算法经 `api.core` 由宿主转发（算法下沉到 `packages/core` 的**纯函数**）→ 可被 `tools/verify-v6.ts` **直接断言**，不必跑 UI；断言：5 组已知样本的判定结果全部正确 | `core/util/dedupe.ts` |

### 4.13 REQ-13 插件写操作授权与兜底（P0）

> **为什么必须单列一条**：REQ-12 的查重插件有「删掉其中一本」的动作。插件的匹配算法可能有误，
> 用户一次误点就可能删掉几百本书。**授权 + 干跑 + 确认**三件套是插件体系的安全底线。
> 本条与 REQ-11 同批交付。
>
> ⚠️ **本条已按架构方案 §2.6 的 API 清单对齐**（`api.library.remove` / `api.library.update`），
> 并**新增**一条宿主侧强制的干跑要求（架构原方案没有 `previewRemove` —— 见 REQ-13.4）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-13.1 | **清单权限声明** | P0 | `plugin.json` 的 `permissions: string[]`，取值域（宿主白名单，未知值 → **拒绝加载**）：<br>`library.read`（默认）· `library.write`（改标签/作者/系列 + **删除书**）· `hash.read`（算/读 MD5）· `fs.read:self` · `fs.write:self` · `image.decode` · `image.encode` · `net.fetch` · `worker.spawn`（起 D2 进程）<br>未声明 `permissions` 视为仅 `library.read` | 插件清单 |
| REQ-13.2 | **未授权写操作被拒绝** | P0 | 未声明 `library.write` 的插件调用 `api.library.remove` / `api.library.update` → **被拒绝并抛出可识别错误**（如 `PluginPermissionError`），**不静默失败**（不返回 undefined、不假装成功）；断言：**书确实没被删** | 插件 bridge |
| REQ-13.3 | **写操作首次使用需用户确认** | P0 | 首次使用某写操作时，宿主弹一次确认（如「插件『重复漫画识别』请求删除书籍」），用户可**本次允许**或**永久拒绝**；永久拒绝后该插件此权限被记住并持久化 | 插件宿主 |
| REQ-13.4 | **干跑模式（dry-run）—— 宿主强制** | P0 | 批量删除类操作必须先返回「将要删除的清单」（条数 / 每条的标题与路径 / 总体积），用户确认后才真正执行。<br>**新增 API**：`api.library.previewRemove(ids)` → 清单；`api.library.remove(bookId)` / `api.library.removeMany(ids)` → 真正执行。<br>**关键**：宿主**必须**在执行路径上拦截"未经 preview 的批量删除" —— 即使插件不调用 preview 直接调 `removeMany`，宿主也**先内部跑一次 preview 并弹确认**。**不依赖插件自觉** | 插件 bridge |
| REQ-13.5 | **写操作留痕** | P1 | 每次写操作记录一条日志（插件 id / 操作类型 / 目标数 / 结果 / 是否经 dry-run）；设置 → 插件 → 某插件 → 「日志」可查看 | 插件宿主 |
| REQ-13.6 | **插件不可自行扩大权限** | P0 | 插件运行期调用未声明权限的能力 → 与 REQ-13.2 同样拒绝；宿主**不接受**插件在运行期修改自身 `permissions` | 插件 bridge |
| REQ-13.7 | **删除走宿主既有链路** | P0 | 插件触发的删除**必须复用**宿主既有删除链路（含 **REQ-01 的远程递归删除修复**），不得另起一套删除实现；断言：远程源上的目录型漫画经插件删除也能成功递归删除 | 插件 bridge / `fileOps.ts` |
| REQ-13.8 | **用户可见的权限面板** | P0 | 设置 → 插件 → 某插件 → 「权限」：逐条列出该插件声明的权限、**用途说明**、当前是否已授权（已授权 / 待确认 / 已永久拒绝），并提供**撤销授权**入口 | `SettingsView.tsx` |

### 4.14 REQ-14 阅读偏好统一管理（P0）

> **来源**：REQ-07 的核查发现「阅读偏好散落两处」—— 小说字号在 `localStorage['lp.novel.fontSize']`，其他设置在 `settings.json`。
> 本条是真需求，也是**设置界面二级化的载体**（二级页里正好有「阅读偏好」这一项）。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-14.1 | 偏好统一落 `settings.json` | P0 | 字号 / 行距 / 主题 / 阅读方向（漫画·小说）/ 缩放默认值 全部归入 `settings.json.reading.*`；`sanitizeSettings` 白名单同步补齐 | `settingsStore.ts` |
| REQ-14.2 | **localStorage 存量迁移** | P0 | 首次启动读到 `localStorage['lp.novel.fontSize']` → 写入 `settings.json.reading.novelFontSize`；**迁移完成后 localStorage 里不再有 `lp.novel.fontSize`**（`removeItem`） | `novelTheme.ts` / `settingsStore.ts` |
| REQ-14.3 | **迁移不丢值** | P0 | 断言：切到日语 → 重开应用 → 小说字号**仍是原来那个值**（locale 切换与偏好迁移互不干扰） | `novelTheme.ts` |
| REQ-14.4 | 读取优先级 | P0 | `settings.json` 有值 → 用 settings；无值且 localStorage 有值 → 用 localStorage 并触发迁移；两处都无 → 用默认值（字号 19 / 主题 light） | `novelTheme.ts` |
| REQ-14.5 | 二级页承载 | P0 | 设置 → 阅读 二级页集中展示以上偏好项，改动即时生效并持久化 | `SettingsView.tsx` |
| REQ-14.6 | 旧版兜底 | P1 | 设置文件损坏时按现有策略退回默认值，不让应用起不来 | `settingsStore.ts` |

### 4.15 REQ-15 自动合集成员重算（P0 · 缺陷修复）

> **缺陷 E（已实证）**：用户建的「自动收集」合集**成员永远是空的**。
> `libraryStore.ts:1087` 的 `refreshAutoCollections(books)` **零调用点**；
> `scanner.ts:503` 扫描结束只调 `upsertBooks`，从不调它。
> 直跑实测：创建后 `bookIds = []`；手动调一次 `refreshAutoCollections` → `["c1","c2"]`。
>
> → 直接命中用户原话「合集可以自动或者手动批量选择书籍」—— **「自动」那条路是坏的，「手动」是好的**。
> 本条要求架构师设计**统一的「书库变更 → 重算自动合集」入口**（不只是在扫描后补一刀调用）。
>
> ⚠️ **架构师已实测出一个更隐蔽的坑，本条据此加强**：`refreshAutoCollections(books)` 的参数
> `books` 是"要参与匹配的书列表"，方法内部会**整体替换** `collection.bookIds`。
> 因此 **"在 `scanner.ts` 的 `upsertBooks` 之后立刻调 `refreshAutoCollections(books)`"是错的** ——
> `scanner.ts` 传的只是**本次扫描的那一个源**的书，多源用户会看到**其它源的合集成员被抹掉**。
> 实测：源 A + 源 B 各 2 本，期望 4 本，传子集只得 2 本。
> → **裁决（架构师已定）**：统一入口放在 `LibraryStore` 内部，**改签名去掉 `books` 参数**
> （方法内部用全库 `this.state.books`）→ 从根上杜绝"传错子集"。

| ID | 需求 | 优先级 | 验收标准 | 涉及模块 |
|---|---|---|---|---|
| REQ-15.1 | 扫描后自动合集有成员 | P0 | 建一个「按类型 = 漫画」的自动合集 → **扫描完成后 `bookIds.length` === 库中漫画书数**（不是 0） | `scanner.ts` / `libraryStore.ts` |
| REQ-15.2 | 改判后立即重算 | P0 | 把一本书的 `kind` 从漫画改为小说 → **自动合集成员立即变化**（该书被移出）；断言成员数 === 漫画书数 - 1 | `appStore.ts` / `libraryStore.ts` |
| REQ-15.3 | 删除后重算 | P0 | 删除一本书 → 自动合集重算后成员不含该书；断言 `bookIds` 中无该 `bookId` | 同上 |
| REQ-15.4 | 规则变更后重算 | P0 | 修改规则（切换维度或值，如 漫画→系列）→ 成员按新规则重算；断言成员与新规则一致 | `libraryStore.ts` |
| REQ-15.5 | **统一重算入口** | P0 | 存在**单一**的「书库变更 → 重算自动合集」入口，覆盖：扫描入库 / 改判 / 撤销改判 / 删除 / 手动改元数据（标签·作者·系列）/ 删标签 / **移除挂载源** / 新建合集 / 改规则；断言：走任意一条路径后，自动合集成员均正确（**不依赖"某个调用点恰好被加上"**） | `libraryStore.ts` |
| REQ-15.6 | **重算方法不得接收"书的子集"** | P0 | `refreshAutoCollections()` **不带 `books` 参数**，内部固定取全库 `this.state.books`；断言：**多源回归** —— 源 A 扫描后源 B 扫描 → 自动合集**同时含 A 和 B 的书**（防"子集抹除"回归） | `libraryStore.ts` |
| REQ-15.7 | **写侧只置标志、读侧统一重算** | P0 | 写侧（9 个变更点）只调 `markAutoCollectionsDirty()`，**不立即算**；读侧（`listCollections` / `getCollection` / `saveNow` / 建合集返回值）统一触发重算；断言：扫描 4214 本时**重算次数 === 1**（不是 N 次） | `libraryStore.ts` |
| REQ-15.8 | **手动合集与自动合集语义分离** | P0 | 重算只作用于 `rule !== null` 的自动合集；手动合集（`rule === null`）的 `bookIds` **不被自动重算改写**，但**删书时仍会收缩**（用户挑的快照，删了就该少一本） | `libraryStore.ts` |
| REQ-15.9 | **移除挂载源不留悬空 id** | P0 | 移除一个挂载源 → 该源的书从**所有合集**（自动 + 手动）消失，**无指向不存在书的悬空 id**；断言：移除后所有合集的 `bookIds` 中不存在已删除源的 bookId | `libraryStore.ts` |
| REQ-15.10 | **落盘前保证一致** | P0 | `saveNow()` 前触发重算 → 写入 `library.json` 的自动合集成员与书库**一致**；断言：落盘文件中的 `bookIds` 与重算结果全等 | `libraryStore.ts` |
| REQ-15.11 | 悬空规则不炸 | P1 | 规则为 `tag` 的自动合集，其目标标签被删除 → 合集成员按"规则失效 → 空"处理，不抛错；面板显示"规则已失效" | `CollectionPanel.tsx` |
| REQ-15.12 | **性能可接受** | P1 | 4214 本 × 10 个自动合集 → 单次重算 **< 5 ms**（架构师实测 1.4 ms）；读侧每次 `listCollections` 的额外开销 < 5 ms | `libraryStore.ts` |

---

## 5. 交互设计稿（文字版线框）

### 5.1 (a) 目录视图 · 文件夹浏览器 + 多种样式

> **已拍板（Q1 结论）**：目录视图 = **文件夹浏览器**。第一层只显示**目录卡片**（名称 + 漫画数量 + 总大小），
> **书卡片不出现**；点进目录后才看到该目录下的书。目录卡片**同时也不渲染书缩略图**（两种解读合并）。
> `flat`（平铺）视图作为"我要看全部书"的逃生舱保留。

**A1. 工具栏新增"显示样式"分段控件**（分组视图下可见）

```
┌───────────────────────────────────────────────────────────────────────────┐
│ [🔍 搜索书名、作者、系列      ] [⊞][🗂][🏷][📚] [排序▾][⇅] [↻ 重新扫描]  │
│  全部  漫画(3,569)  小说(128) 未识别(12)                                  │
│  ┌ 组内样式 ────────────┐                                               │
│  │ [▦ 平铺] [☰ 列表]     │  ← 平铺=封面网格 / 列表=紧凑行              │
│  └──────────────────────┘                                               │
└───────────────────────────────────────────────────────────────────────────┘
```

**A2. 目录视图的第一层 —— 目录卡片（书不可见）**

```
┌───────────────────────────────────────────────────────────────────────────┐
│ 书架 / 漫画库                                          共 3,697 本        │
│ [🔍…] [▦平铺][☰列表] [最近阅读▾][⇅] [↻重新扫描]                           │
├───────────────────────────────────────────────────────────────────────────┤
│                                                                           │
│   ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌────────────┐  │
│   │  🗀           │  │  🗀           │  │  🗀           │  │  🗀        │  │
│   │              │  │              │  │              │  │            │  │
│   │  benzi       │  │  少年漫      │  │  成年漫      │  │  单行本    │  │
│   │              │  │              │  │              │  │            │  │
│   │  128 本      │  │  2,431 本    │  │  1,024 本    │  │  12 本     │  │
│   │  4.7 GB      │  │  86.2 GB     │  │  41.9 GB     │  │  320 MB    │  │
│   └──────────────┘  └──────────────┘  └──────────────┘  └────────────┘  │
│                                                                           │
│   ┌──────────────┐  ┌──────────────┐                                   │
│   │  🗀 同人志     │  │  🗀 未分类    │                                   │
│   │  96 本 · 3.1 GB│  │  4 本 · 12 MB │                                   │
│   └──────────────┘  └──────────────┘                                   │
│                                                                           │
│   ▸ 根目录直接放着的书 (14 本 · 88 MB)   ← 顶层书也聚成一张卡，不丢书      │
└───────────────────────────────────────────────────────────────────────────┘
```

要点：
- 目录卡片**不渲染任何书籍缩略图**（只有目录图标 + 名称 + 数量 + 体积）。
- 卡片是网格，列数随宽度自适应（≥ 2 列 @420px）。
- 点击目录卡 → 进入该目录（面包屑），此时才看到书。
- 顶层"没有目录的书"聚成一张卡（"根目录直接放着的书"），不丢书。
- ⚠️ **口径**：卡片上的 `N 本` / `X GB` = **该目录在当前源下的全部书**（聚合源 = `sourceBooks`，`App.tsx:121-124`），
  **不随类型 / 标签 / 关键词筛选缩水**（REQ-03.5）；而标签/合集视图的分组标题用 `visibleBooks`，**随筛选变化**（REQ-03.8）。两者互不污染。

**A3. 进入目录后的第二层 —— 书（此时可见）**

```
┌───────────────────────────────────────────────────────────────────────────┐
│ 漫画库 / benzi / 100 / 60 / cos        ← 面包屑，可点击任一级回退        │
│ [▦平铺][☰列表]                                        当前层 12 本 · 380 MB│
├───────────────────────────────────────────────────────────────────────────┤
│  ▾ cos (1)                              4 本 · 1.2 GB                     │
│    ┌────┐ ┌────┐ ┌────┐ ┌────┐                                           │
│    │ ▤  │ │ ▤  │ │ ▤  │ │ ▤  │                                           │
│    └────┘ └────┘ └────┘ └────┘                                           │
│  ▸ cos (2)                              6 本 · 2.1 GB                     │
└───────────────────────────────────────────────────────────────────────────┘
```

**A4. 「列表」样式（list）—— 同一分组内卡片的紧凑行**

```
┌───────────────────────────────────────────────────────────────────────────┐
│ ┌────┬──────────────────┬──────┬────────┬────────┐                      │
│ │ ▤  │ 标题             │ 页数 │  大小  │ 作者   │                      │
│ ├────┼──────────────────┼──────┼────────┼────────┤                      │
│ │ ▤  │ 恋× Nen × ××     │ 156  │ 82 MB  │ 佐藤   │                      │
│ │ ▤  │ 恋× Nen × ×× 完结 │ 208  │ 104MB  │ 佐藤   │                      │
│ │ ▤  │ 【同人】夏日祭    │ 42   │ 1.2GB  │ —      │                      │
│ └────┴──────────────────┴──────┴────────┴────────┘                      │
└───────────────────────────────────────────────────────────────────────────┘
```

要点：
- **字段固定 5 项**：缩略图(28×38) · 标题 · 页数 · 大小 · 作者（顺序固定）。
- 作者为 `null` 时显示占位符「—」。
- 窄窗（< 560px）允许隐藏"页数 / 大小 / 作者"三列，但每列的 `title` 属性必须保留原值。
- **必须保留分批渲染**（`PAGE_SIZE = 120`）：几千本全渲染列表会卡，断言首批渲染卡片数 ≤ 120。
- 行高 44px；点击打开该书；右键 → 与卡片一致的 `BookMenu`。

**A5. 「平铺」样式（grid）—— 现状**

保留现有 `GRID_STYLE`（`minmax(158px,1fr)`，窄屏 `minmax(116px,1fr)`）。
在 directory 视图下，平铺的是**当前层级的书**（进入某个目录后）。

**A6. 目录层级与面包屑**

```
┌───────────────────────────────────────────────────────────────────────────┐
│ 漫画库 / benzi / 100 / 60 / cos        ← 面包屑，可点击任一级回退        │
│ [▦平铺][☰列表]   深度 4 层（默认只展开第 1 级）                          │
├───────────────────────────────────────────────────────────────────────────┤
│  当前层：12 本 · 380 MB                                                    │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐                   │
│  │  cos (1) │ │  cos (2) │ │  其他    │ │  书…     │  ← 进入当前层后    │
│  │  4 本    │ │  6 本    │ │  2 本    │ │  平铺     │                   │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘                   │
└───────────────────────────────────────────────────────────────────────────┘
```

### 5.2 (b) 分组折叠（全部展开 / 部分显示）

**B1. 目录 / 标签 / 合集视图下的组标题**

```
┌───────────────────────────────────────────────────────────────────────────┐
│ 书架 / 漫画库                                          共 3,697 本        │
│ [展开方式: 全部显示 ▾]  [全部展开] [全部收起]      ← 工具条新增           │
├───────────────────────────────────────────────────────────────────────────┤
│                                                                           │
│ ▸ benzi                                  128 本 · 4.7 GB    已折叠 · 点击展开 │  ← 折叠态
│ ▸ 少年漫                                2,431 本 · 86.2 GB   已折叠 · 点击展开 │  ← 折叠态
│ ▾ 成年漫                                1,024 本 · 41.9 GB                     │  ← 展开态
│   ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐      │
│   │ ▤  │ │ ▤  │ │ ▤  │ │ ▤  │ │ ▤  │ │ ▤  │ │ ▤  │ │ ▤  │ │ ▤  │      │
│   └────┘ └────┘ └────┘ └────┘ └────┘ └────┘ └────┘ └────┘ └────┘      │
│   …                                                                           │
│   已显示 120 / 共 1,024   [展开全部]      ← 分批 + 部分显示模式          │
│                                                                           │
│ ▸ 单行本                                                12 本 · 320 MB   │
└───────────────────────────────────────────────────────────────────────────┘
```

**组标题两套文案（已拍板）**

| 状态 | 文案模板 | 说明 |
|---|---|---|
| **展开态** | `标题` + `N 本 · X GB` + （分批未完时）`已显示 120 / 共 248` | 沿用现状 `SectionHeader` 的三段式，只是把数量与体积合并 |
| **折叠态** | `标题` + `N 本 · X GB` + `已折叠 · 点击展开` | **不再显示"已显示 N"**（折叠了就没有"已显示"的概念）；chevron 变为 ▸ |

> 实现落点：`ShelfGrid.tsx:114-135` 的 `SectionHeader` **只需加点击交互 + 一个折叠分支**，
> 现有 `count` 与 `rendered` 两个变量已经够用（`rendered` 在折叠态不渲染）。

**B2. 「展开方式」分段（工具条）**

```
┌────────────────────────────────────┐
│  展开方式                           │
│  ┌──────────┬──────────┬────────┐ │
│  │ 全部显示 │ 部分显示 │ 全折叠 │ │   ← 三选一
│  └──────────┴──────────┴────────┘ │
│  部分显示：每组先露 12 本            │  ← 说明文案
└────────────────────────────────────┘
```

**B3. 组标题的"合集按钮"（用户原话"手动点击该合集按钮一键全部显示"）**

组标题右侧除 chevron 外，提供一个 **⊞ 图标按钮**：

```
   ▾ 成年漫                                    1,024 本 · 41.9 GB
     [▤][▤][▤][▤][▤][▤][▤][▤][▤][▤][▤][▤]  …  已显示 120 / 共 1,024
     └────────────────────────────────────────────────────────────┘
     组标题右侧：  [⊞ 全部显示]   ← 点击 = 该组立即展开全部（跳过 12 本限制）
```

交互规则：

| 操作 | 结果 |
|---|---|
| 点击组标题文字 / chevron | 该组折叠 ⇄ 展开（展开 = 遵守"展开方式"设置） |
| 点击组标题的 `⊞` | 该组**强制全部显示**（不受"部分显示"限制），图标变为 `⊟`（= 收起为部分显示） |
| 工具条「全部展开」 | 所有可见组 `aria-expanded=true` 且全部内容渲染 |
| 工具条「全部收起」 | 所有组 `aria-expanded=false`，书卡片数 === 0 |
| 工具条「展开方式」 | 改变所有组的默认展开形态（不影响被 `⊞` 强制全开的组） |

**B4. 状态持久化**

- 折叠态记忆键：`${viewMode}::${groupKey}` → 存 `settings.json.groupCollapse`（`Record<string, boolean>`）。
- 「展开方式」记忆键：`settings.json.expandMode`（`all | partial | collapsed`）。
- 两者都**不进** `ShelfGrid` 的 `resetKey`（切换它们不得重置搜索/筛选/排序）。

### 5.3 (c) 设置界面二级化信息架构

**一级页（左侧竖排导航）**：

```
┌──────────────────────────────────────────────────────────────────────┐
│  ‹ 书架                                            [全部重新扫描]   │
│ ┌──────────────┬───────────────────────────────────────────────────┐ │
│ │  挂载源       │                                                   │ │
│ │ ▸ 库与扫描   │            （二级页内容区）                        │ │
│ │   外观与语言 │                                                   │ │
│ │   阅读       │                                                   │ │
│ │   插件       │                                                   │ │
│ │   数据与缓存 │                                                   │ │
│ │   关于       │                                                   │ │
│ └──────────────┴───────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

**二级页结构表**：

| 一级页 | 二级内容 | 涉及需求 |
|---|---|---|
| **库与扫描** | 挂载源列表（保留现状）· 重新扫描 · 分类器版本 · 目录统计概况（**实时聚合，只读展示**） | 现状 + REQ-03 |
| **外观与语言** | 主题（跟随系统/浅/深，v6.1）· **语言**（English / 简体中文 / 繁體中文 / 日本語，首次启动按系统语言自动检测）· **组内样式**（平铺 / 列表）· 展开方式（全部显示 / 部分显示 / 全折叠） | REQ-02 / REQ-04 / REQ-08 |
| **阅读偏好** ⭐ | 漫画：**翻页方向**（左→右 / 上→下 / 右→左）· 默认缩放（60%–200%，可输入到 1%）· 翻页热区宽度（v6.1）<br>小说：**排版方向**（左→右 / 上→下 / 右→左，语义 = 文字块怎么排，见 REQ-06.10）· 默认字号（12–40px）· 主题（浅/米黄/深）· 行距（紧凑/标准/宽松）<br>跨本连续阅读范围（整个队列 / 仅同分组） | REQ-05 / REQ-06 / REQ-07 / REQ-10 / **REQ-14** |
| **插件** | **漫画插件**（列表：名称/版本/启用开关/设置按钮）· **小说插件**（同）· 「安装插件」说明（放入 `<数据目录>/plugins/<id>/`，目录名 === 清单 `id`，须带 `plugin.json`）· **「API 文档」**入口 · 某插件的**权限**与**日志** | REQ-11 / REQ-12 / **REQ-13** |
| **数据与缓存** | 数据位置 · 迁移 · 缓存目录 · 清理缓存（现状 `DataSection` / `CacheSection`） | 现状 |
| **关于** | 版本 · 技术栈 · 许可证 · 插件 API 版本（v6.1） | 现状 |

> **「阅读偏好」是 REQ-14 的载体**：字号 / 行距 / 主题 / 方向 / 缩放默认值**全部收口到这一页**，
> 且全部存 `settings.json.reading.*`（原字号散落在 `localStorage`，v6 迁移并清除）。

**插件二级页（`设置 → 插件`）**

```
┌───────────────────────────────────────────────────────────────────────────┐
│  ‹ 书架 / 插件                                        [重新加载插件]     │
├───────────────────────────────────────────────────────────────────────────┤
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │ 漫画插件                                                              │ │
│  ├─────────────────────────────────────────────────────────────────────┤ │
│  │ ▣ 重复漫画识别          v1.0.0   [权限] [设置] [卸载]                │ │
│  │   识别同一本漫画的重复副本：MD5 / 名称相似度 / P 数重叠 / 作者名重叠   │ │
│  │   ⚠ 已授权：读取书库 · 计算 MD5 · 删除书籍                            │ │
│  │                                                                     │ │
│  │ ▣ 画质优化 (waifu2)      v1.0.0   [权限] [设置] [卸载]              │ │
│  │   阅读时放大并降噪，提升线稿清晰度                                   │ │
│  ├─────────────────────────────────────────────────────────────────────┤ │
│  │ 小说插件                                                              │ │
│  ├─────────────────────────────────────────────────────────────────────┤ │
│  │ ○ （暂无已安装的小说插件）                                            │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
│                                                                           │
│  [ 查看插件 API 文档 → ]        [ 插件安装说明 ]                         │
└───────────────────────────────────────────────────────────────────────────┘
```

**插件权限页（`设置 → 插件 → 某插件 → 权限`）** —— REQ-13.8

```
┌───────────────────────────────────────────────────────────────────────────┐
│  ‹ 插件 / 重复漫画识别 / 权限                                            │
├───────────────────────────────────────────────────────────────────────────┤
│  ⚠ 本插件可读取你的书库并删除书籍。请只安装可信来源的插件。               │
│                                                                           │
│  权限                用途                     状态        操作          │
│  ─────────────────────────────────────────────────────────────────────   │
│  library.read        读取书库书目             ✅ 已授权   [撤销]        │
│  hash.read           计算文件 MD5             ✅ 已授权   [撤销]        │
│  library.write       删除书籍 / 改元数据      ⏸ 待确认    [允许一次]    │
│                                                                           │
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │ 批量删除需先展示清单并由你确认，插件无法跳过这一步。                 │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
│                                                                           │
│  [ 查看操作日志 → ]                                                       │
└───────────────────────────────────────────────────────────────────────────┘
```

**插件 API 文档页（`设置 → 插件 → API 文档`）**

```
┌───────────────────────────────────────────────────────────────────────────┐
│  ‹ 插件 / API 文档                          API 版本 v1 · 共 14 个接口    │
├───────────────────────────────────────────────────────────────────────────┤
│  ┌──────────────┬───────────────────────────────────────────────────┐   │
│  │ 目录          │  api.library.list()                                   │   │
│  │  基础信息     │  ─────────────────────────────────────────────      │   │
│  │  库           │  列出书库中的书。                                    │   │
│  │   read        │                                                   │   │
│  │   hash        │  参数: { sourceId?, kind?, limit?, offset? }         │   │
│  │  设置         │  返回: Promise<BookItem[]>                          │   │
│  │  界面         │                                                   │   │
│  │  阅读器       │  示例:                                              │   │
│  │  国际化       │  const books = await api.library.list({              │   │
│  │               │    kind: 'comic'                                    │   │
│  │               │  })                                                │   │
│  └──────────────┴───────────────────────────────────────────────────┘   │
└───────────────────────────────────────────────────────────────────────────┘
```

### 5.4 阅读方向三选项示意

**C1. 漫画阅读设置浮层**

```
┌─────────────────────────────────────┐
│  阅读设置                           │
├─────────────────────────────────────┤
│  阅读方向                           │
│  ┌──────────┬──────────┬────────┐   │
│  │ ← 左→右  │ ↑ 上→下  │ 右→左 →│   │   ← 三选一分段
│  └──────────┴──────────┴────────┘   │
│   分页横向   无极滚动   分页横向      │   ← 说明
│                                     │
│  缩放                                 │
│  [-]  [ 137 % ]  [+]                 │
│        ↑ 滚轮/拖动/输入可调            │
└─────────────────────────────────────┘
```

**C2. 三种方向的视觉与操作差异**

```
① 左→右 (LTR)                    ② 上→下 (VERTICAL)              ③ 右→左 (RTL)
┌──┬──┬──┬──┐                 ┌──────────────┐                 ┌──┬──┬──┬──┐
│01│02│03│04│                 │              │                 │04│03│02│01│
└──┴──┴──┴──┘                 │     第 1 页   │                 └──┴──┴──┴──┘
← 上一页      下一页 →         ├──────────────┤
                              │     第 2 页   │                 ← 下一页      上一页 →
                              ├──────────────┤
点击左 1/3 = 上一页             │     第 3 页   │                 点击左 1/3 = 下一页
点击右 1/3 = 下一页             └──────────────┘                 点击右 1/3 = 上一页
                              连续滚动；越过末页 → 下一本
```

**C3. 小说方向（已拍板：语义是「排版方向」，不是「翻页方向」）**

```
① 左→右：常规左对齐纵向排版（= 现状，默认）
② 上→下：同左→右 + 章节标题吸顶（长章节滚动时当前章名常驻可见）
③ 右→左：正文容器 direction: rtl；段落整体右对齐，首行缩进镜像

※ 小说不做横向翻页 —— 长文本横向滚动不可读
```

### 5.5 缩放百分比控件（REQ-10）

> 控件**已存在**（`ReaderView.tsx:332-359` 的 `-` / `100%` / `+`），缺的是下面 4 条能力。

**D1. 控件形态与三种操作**

```
                    ┌──────────────────────────┐
                    │  ⊖   [ 137 % ]   ⊕       │   ← role="slider"，范围 60%–200%
                    └──────────────────────────┘
                            ▲
                            │ 三种操作：
                            │ ① 指针悬停 + 滚轮 → ±1%（且页面不滚动）
                            │ ② 按住左键水平拖动 → 4px = 1%
                            │ ③ 单击 → 变为输入框
                            │
                            │ ④ 值持久化到 settings.json → 重开应用仍保持
```

**D2. 输入态**

```
   ┌──────────────┐
   │  137      ▏ │   ← 全选，Enter 提交 / Esc 取消 / ↑↓ ±1 / Shift+↑↓ ±5
   └──────────────┘
```

**D3. 拖动态**

```
   指针按下 ──┬─────────────────────────▶ 松开
              │  tooltip: 「 137% 」
              └─ 位移每 4px → ±1%
```

---

## 6. 插件体系设计（契约级）

> ⚠️ **本节已按架构文档 `docs/v6-ARCHITECTURE.md` §2 实测结论整体改写**（架构对齐版）。
> **三处根本性变化**：
> ① **插件代码一律不进渲染层** —— 渲染层不执行任何插件代码，插件 UI 用**声明式描述**；
> ② **D1 插件入口必须是 CommonJS**（`index.cjs`）—— Electron 33 无 `vm.SourceTextModule`；
> ③ **CSP 不再放行 `file:`** —— 实测证明加了也救不回（开发态 `http://` 页面必然失败），
>    改用自建协议 `lpplugin://` 供插件资源使用（`img-src` 一处）。
>
> **产品侧的观感差异很小**：插件仍然能提供**面板 / 工具条按钮 / 设置项**，
> 差别只是「插件自己画 UI」变成「插件描述 UI，宿主渲染」—— 这换来了可接受的安全边界。

### 6.1 插件清单 `plugin.json`

```jsonc
{
  "id": "lumenprism.dedupe",      // 全局唯一，反向域名式；目录名必须 === id
  "name": { "zh-Hans": "查重", "en": "Duplicate Finder" },  // 多语言名
  "version": "1.0.0",              // semver
  "apiVersion": 1,                 // 与宿主 API 版本对齐
  "type": "comic",                 // "comic" | "novel" —— 决定 UI 挂载点
  "description": { "zh-Hans": "找出重复漫画" },
  "author": "community",
  "icon": "icon.svg",              // 可选，相对插件目录（经 lpplugin:// 提供）
  "main": "index.cjs",             // 主进程逻辑入口（CommonJS 工厂）
  "ui": "ui.json",                 // 可选：声明式 UI 描述
  "docs": "docs",                  // 可选：文档目录（Markdown）
  "permissions": ["library.read", "hash.read", "library.write"],  // 见 REQ-13.1
  "contributes": {                 // 声明式 UI 贡献点，见 §6.3
    "readerTools": [{ "id": "dedupe.scan", "title": { "zh-Hans": "查重" },
                      "icon": "scan", "command": "dedupe.scan", "placement": "footer" }],
    "panels": [{ "id": "dedupe.panel", "title": { "zh-Hans": "查重结果" },
                 "placement": "shelf-right", "command": "dedupe.panelData" }],
    "settings": [{ "id": "dedupe.threshold", "type": "number", "default": 0.9,
                   "min": 0.5, "max": 1, "step": 0.01,
                   "title": { "zh-Hans": "相似度阈值" } }]
  }
}
```

校验规则（缺一即拒绝加载，详见 REQ-11.2）：`id` 合法且 === 目录名 · `apiVersion` 在支持区间 ·
`type ∈ {comic, novel}` · `main` 相对路径且不越界 · `permissions` 全在白名单内 · `contributes.*.id` 全局唯一。

**插件目录约定**

```
<数据目录>/plugins/
  lumenprism.dedupe/        ← 目录名必须 === plugin.json 的 id
    plugin.json             ← 必需（清单）
    index.cjs               ← main 指向的文件（CommonJS 工厂）
    ui.json                 ← 可选（声明式 UI）
    icon.svg                ← 可选（资源，经 lpplugin:// 提供）
    docs/                   ← 可选（Markdown 文档）
    config.json             ← 运行时生成（插件私有设置）
    cache/                  ← 运行时生成（如 waifu2 的处理结果缓存）
```

| 约定 | 原因 |
|---|---|
| **清单文件名 = `plugin.json`**（不是 `manifest.json`） | 与架构方案 §2.4 一致；避免与"未来的 Electron 自身 manifest"混淆 |
| **入口为 CommonJS（`index.cjs`）** | 实测：Electron 33 的 `vm.SourceTextModule` 是 `undefined`，`vm.Script` 跑不了 `import` 语句 → D1 沙箱只能跑 CJS。**需要 ESM / npm 依赖 / wasm 的插件走 D2 `utilityProcess`** |
| **不再要求 `package.json` + `"type":"module"`** | 该要求来自"渲染层用 `import()` 加载 ESM"的旧方案，**已作废**。新方案下 D1 入口是 `.cjs`（Node 恒定按 CJS 解析），D2 入口 CJS/ESM 均可 → **不再有 `MODULE_TYPELESS_PACKAGE_JSON` 问题** |
| **不装 `node_modules`**（D1） | D1 沙箱无 `require`；需要依赖 → 走 D2（REQ-11.18） |

### 6.2 插件语言：**TypeScript**（已拍板）

> **结论：TypeScript 是一等公民。**
>
> - 插件用 **TypeScript 编写**，编译产物为 **CommonJS**（`dist/index.cjs`）——
>   与 D1 沙箱的能力对齐（Electron 33 无 `vm.SourceTextModule`）；
> - **也接受纯 JavaScript** 插件 —— 宿主不检查类型；
> - **类型定义由本项目提供**：宿主发布 `@lumenprism/plugin-sdk` 类型包（纯 `.d.ts`，无运行时依赖），
>   插件 `tsconfig` 里 `"types": ["@lumenprism/plugin-sdk"]` 即可获得 `api` 全量类型提示与补全；
> - 理由：与项目本身一致（Electron + React + TS）、第三方开发者上手快（编辑器直接有类型提示）、
>   宿主 API 迭代时类型包能第一时间暴露不兼容。
>
> **⚠️ 与架构方案的一处配套要求**：`tsconfig` 的 `module` 必须是 `commonjs`，
> `outDir` 产物重命名为 `index.cjs`（脚手架负责）。
>
> **对架构师的含义**：需要一个 `packages/plugin-sdk`（只放 `.d.ts` + 常量，**不含任何 Node/DOM 依赖的运行时逻辑**），
> 以及一个插件脚手架模板 `plugin-template/`（`plugin.json` + `tsconfig.json` + `src/index.ts` → `dist/index.cjs`）。

### 6.3 插件入口契约（CommonJS 工厂 + 声明式 UI）

```ts
// src/index.ts —— 编译产物 dist/index.cjs（CommonJS）
import type { PluginEntry } from '@lumenprism/plugin-sdk'

const plugin: PluginEntry = (api) => ({
  async activate() {
    // ── 声明式 UI：插件描述"要显示什么"，宿主用内置控件渲染 ──
    api.ui.registerCommand(
      { id: 'dedupe.scan', title: { 'zh-Hans': '查重' }, scope: 'reader' },
      async () => {
        const books = await api.library.list({ kind: 'comic' })
        const hashes = await api.hashes.ensure(books.map(b => b.id), (done, total) => {
          api.ui.pushToPanel('dedupe.panel', {
            type: 'progress', id: 'dedupe.progress', value: done, max: total,
            label: { 'zh-Hans': '正在计算 MD5' }
          })
        })
        const groups = groupBySimilarity(books, hashes)   // 算法经 api.core 转发
        api.ui.pushToPanel('dedupe.panel', {
          type: 'table', id: 'dedupe.result',
          columns: [
            { key: 'title', label: { 'zh-Hans': '标题' } },
            { key: 'pages', label: { 'zh-Hans': '页数' } },
            { key: 'author', label: { 'zh-Hans': '作者' } },
            { key: 'md5', label: { 'zh-Hans': 'MD5' } }
          ],
          rows: groups.flatMap(g => g.pairs.flatMap(p => p.books.map(b => ({ ...b }))))
        })
      }
    )

    // ── 行内动作 → 宿主渲染的对话框（插件不画 UI）──
    api.ui.registerCommand(
      { id: 'dedupe.pairDetail', title: { 'zh-Hans': '这一对' }, scope: 'shelf' },
      async (payload) => {
        const choice = await api.ui.openDialog({
          id: 'dedupe.pairDialog',
          widgets: [
            { type: 'text', id: 'd.text', value: describePair(payload) },
            { type: 'button', id: 'd.delete', label: { 'zh-Hans': '删掉其中一本' },
              command: 'dedupe.deleteOne', variant: 'danger' },
            { type: 'button', id: 'd.ignore', label: { 'zh-Hans': '忽略这一对' },
              command: 'dedupe.ignore', variant: 'ghost' }
          ]
        })
        // …
      }
    )
  },
  deactivate() {}
})

export = plugin        // ← 编译为 CJS：module.exports = plugin
```

> **为什么插件不能自己画 UI**：让插件返回 React 组件 = 把 `React` 交给第三方代码 = 任意代码执行
> （能读 `window.reader`、能改 DOM、能把任何东西发出去）。声明式 UI 让插件**只能表达"要显示什么"**，
> 不能表达"要执行什么代码"—— 交互一律通过 `command` **回传到沙箱**里执行。

**声明式控件集（宿主内置，插件只能从中选）**

| 控件 | 用途 |
|---|---|
| `text` / `heading` / `separator` / `spacer` | 静态内容 |
| `button` | 动作（`command` 回传沙箱） |
| `input`（text / number / select） | 用户输入 |
| `checkbox` | 开关 |
| `progress` | 进度（大库 MD5 必需） |
| `list` | 简单列表项（primary / secondary / meta） |
| `table` | 结构化表格（`columns` + `rows`） |

> ⚠️ **`table` / `list` 没有行内动作按钮** —— 这是 REQ-12.11 采用"**行可点击 → 宿主对话框**"两级形态的原因。
> 若后续要给行内按钮，需扩展 schema（本期不做）。

### 6.4 宿主 API（v1 白名单，已按架构方案 §2.6 对齐）

> **命名空间与接口名以架构方案 §2.6 为准**（本表是产品视角的"插件能做什么"清单，
> 与 `apps/desktop/src/shared/pluginApi/types.ts` 的签名一一对应，**断言：方法名集合完全一致**）。

| 命名空间 | 接口 | 说明 | 所需权限 |
|---|---|---|---|
| `api.plugin` | `id` / `version` / `type` / `dataDir` | 插件自身身份与私有目录 | — |
| `api.log` | `info` / `warn` / `error` | 日志转发到主进程 stdout（带插件 id 前缀） | — |
| `api.i18n` | `t(key, vars?)` | 取插件文案（与宿主同一套 locale；缺 key 回退 key 本身） | — |
| `api.core` | `dedupe.*` 等 | **宿主转发**的核心纯算法（插件无需 import core） | — |
| `api.library` | `list(query?)` | 列出书（支持 `sourceId` / `kind` / `groupPathPrefix` / `tagIds` / `series` / 分页） | `library.read` |
| | `get(bookId)` | 取单本 | `library.read` |
| | `update(bookId, patch)` | 改标签 / 作者 / 系列（写进 meta 覆盖表，重扫不冲掉） | `library.write` |
| | **`previewRemove(ids)`** | **干跑**：返回将要删除的清单（条数 / 标题 / 路径 / 体积），**不执行** | `library.write` |
| | `remove(bookId)` / `removeMany(ids)` | 删除书（**走宿主既有删除链路**，含远程递归删除修复）；**批量删除强制先内部 preview + 用户确认** | `library.write` |
| `api.tags` | `list()` / `create(name, parentId?)` | 标签 | `library.write` |
| `api.collections` | `list()` / `create()` / `update()` / `remove()` | 合集 | `library.write` |
| `api.hashes` | `of(bookId)` / `ensure(bookIds, onProgress?)` / `invalidate(bookId)` | MD5（走 `hashes.json` 缓存，命中即返回） | `hash.read` |
| `api.fs` | `read(rel)` / `write(rel, data)` / `list(rel)` | **只能访问插件自己目录** | `fs.read:self` / `fs.write:self` |
| `api.image` | `size(bytes)` / `toJpeg(bytes, quality?)` | 复用宿主的 `nativeImage` 能力 | `image.decode` / `image.encode` |
| `api.settings` | `get(key)` / `set(key, value)` | 插件私有设置（存**插件目录下的 `config.json`**） | — |
| `api.ui` | `registerCommand(spec, handler)` | 注册命令 → 渲染为**工具条按钮 / 右键菜单项** | — |
| | `pushToPanel(panelId, widgetSchema)` | 主动推送声明式 UI 数据到面板 | — |
| | `openDialog(schema)` | 请求宿主渲染对话框（插件只提供 schema），返回用户选择 | — |
| `api.net` | `fetch(url, opts)` | **由主进程用 Node `fetch` 实现**；沙箱内**不存在** `fetch` / `XMLHttpRequest` | `net.fetch` |

**已从旧版移除的接口**（架构实测后作废，PRD 不再要求）：

| 旧接口 | 作废原因 |
|---|---|
| `api.ui.registerPanel({ render(container) {...} })` | 插件不得自行构建 DOM → 改为 `registerCommand` + `pushToPanel` + 声明式 schema |
| `api.reader.onPage(spec)` | 插件代码不进渲染层，无法拦截页数据 → 改为"宿主调插件命令 + 插件缓存 + `lpplugin://` 取图"（REQ-12.15） |
| `api.library.getDirectoryStats(path?)` | 目录统计是宿主内部的实时聚合（REQ-03），插件无需也不应直接访问原始聚合口径 |
| `api.library.hash(bookId, algo?)` / `library:hash` 权限 | 统一为 `api.hashes.*` + `hash.read` 权限 |
| `api.ui.notify(text, tone?)` | 改为 `api.ui.pushToPanel` + `WidgetSchema`（轻提示由宿主控件承载） |
| `api.ui.registerSettings(spec)` | 改为清单里的 `contributes.settings`（**声明式**，无需运行时注册） |
| `api.ui.openBook(bookId)` | 打开一本书由**宿主**在用户点击时执行（插件不直接控制导航） |

**隔离保障**

- 插件拿到的 `api` 对象只含白名单方法；宿主在**调用链路上**只转发已授权的调用。
- **隔离方案已定（Q3）**：插件逻辑**全部在主进程** —— D1 `node:vm` / D2 `utilityProcess`；
  渲染层**不执行任何插件代码**。因此"插件绕过 api 直呼 `window.reader`"这条路径**已不成立**。
- **CSP 改动只有一处**：`index.html:8` 的 `img-src` 增加 `lpplugin:`。
  **不改 `script-src`（不加 `file:`）**、**不改 `connect-src`**。
  > **实测依据**：把 `file:` 加进 `script-src` **救不回**渲染层加载本地插件的路 ——
  > 变体矩阵（Electron 33.4.11）显示 `http://` 页面（**开发态**）下 `import('file://…')` **恒 FAIL**，
  > 加不加 `file:` 白名单都一样；根因是 Chromium 对"`http://` 页面发起 `file://` 子资源请求"的硬性限制，
  > **不是** CSP 指令写错。只有 `file://` 页面（打包态）能过 —— 也就是"**开发时永远调不通，只有打包后才正常**"，
  > 是最坏的调试体验。→ 架构裁决：**插件代码不进渲染层**，从根上消灭这个问题。

### 6.5 宿主侧改造点

| 位置 | 改动 |
|---|---|
| `apps/desktop/src/main/plugins/` | 新增：清单校验、插件目录枚举、**D1 `node:vm` 沙箱**、**D2 `utilityProcess` 管理**、权限与干跑拦截 |
| `apps/desktop/src/renderer/src/plugins/` | 新增：**声明式 UI 渲染器**（控件集）、面板宿主、命令桥（**不含 `import()` 加载器**） |
| `packages/plugin-sdk/` | **新增**：纯 `.d.ts` 类型包 + 常量（无运行时 Node/DOM 依赖），含 `PluginEntry` / `PluginHostApi` / `WidgetSchema` / `PanelSchema` |
| `plugin-template/` | **新增**：插件脚手架（`plugin.json` + `tsconfig.json`(CJS) + `src/index.ts` → `dist/index.cjs`） |
| `apps/desktop/src/renderer/index.html:8` | CSP **只**在 `img-src` 加 `lpplugin:`（**不加 `file:`**） |
| `apps/desktop/src/main/index.ts` | 新增 `lpplugin://` 协议（照抄 `lpcover://`：`registerSchemesAsPrivileged` + `protocol.handle`） |
| `apps/desktop/src/shared/ipc.ts` | 新增 `plugins:*` 通道（list / install / uninstall / enable / disable / reload / docs / command / event / settings） |
| `apps/desktop/src/main/store/hashStore.ts` | **新增**：`hashes.json` 独立哈希缓存（REQ-12.3） |
| `apps/desktop/src/renderer/src/SettingsView.tsx` | 拆为二级导航 + 插件页 + API 文档页 + 权限页（REQ-13.8） |
| `packages/core/src/types.ts` | 新增 `PluginManifest`、`ReaderDirection`（`'ltr'｜'ttb'｜'rtl'`）、`AppSettings` 扩展字段类型（**不需要** `DirectoryStat` —— REQ-03 已定为实时聚合） |

> **`packages/core` 已被 electron-vite 内联进 `out/main/index.js`**（`docs/BUILD.md` 有记录），所以插件**在技术上无法** `import '@reader/core'` —— 它不是一个可被外部解析的独立产物。这印证了 Q3 的结论：插件只能走白名单 API，核心算法由宿主经 `api.core` 转发。
> **另一个坑**：主进程产物是 CommonJS，而 `webdav@5` 已因 ESM 问题改用动态 `import()`（`main/providers/remote/webdavProvider.ts`）。**D2 插件**若要依赖 ESM 第三方包（如 wasm 运行时），在 `utilityProcess` 里可正常 `import()`（实测 ESM/CJS 入口都能跑）；**D1 插件**则完全无 `require`、无 npm 依赖。

---

## 7. 数据模型与存储变更

> 原则：**只做加法**。`library.json` **不升版本、不改结构**；`settings.json` 升 `SETTINGS_VERSION` 1 → 2，
> 并在 `sanitizeSettings` 中补齐白名单（漏一个字段 = 静默丢失一个开关）；`hashes.json` 是**全新独立文件**（v1）。

### 7.1 `library.json`（`SNAPSHOT_VERSION` 不变，**一个字节都不改**）

> ✅ **结论已定（架构对齐）**：
> - **REQ-03 目录统计** → 渲染时实时聚合 → **不需要** `DirectoryStats` 字段，老库零改造可用（REQ-03.6）；
> - **MD5 哈希** → 落**独立文件 `hashes.json`**（见 §7.3）→ **不进 `library.json`**（避免每次扫描全量重写 4.2MB 快照）；
> - **阅读偏好** → 进 `settings.json`。
>
> → **`library.json` 保持 v5，零数据迁移风险，用户升级即用。**

~~选落库方案时，快照顶层另加 `directoryStats: DirectoryStat[]`~~ —— **❌ 本方案已否决**（Q11 已定 A：实时聚合），
以下结构**不实现**，仅留作决策记录，避免后人误加：

```ts
// ❌ 不实现 —— Q11 已定为实时聚合，library.json 不引入派生统计字段
export interface DirectoryStat {
  path: string        // 相对挂载根的目录路径（'/' 分隔，根为 ''）
  sourceId: string
  bookCount: number
  comicCount: number
  novelCount: number
  totalBytes: number
  updatedAt: number
}
```

> **为什么否决落库**：① 要改 schema + 迁移；② **聚合与筛选不同步**（落库是全量聚合，UI 却要显示筛选后的聚合）——
> 这正是实时聚合方案的成本优势来源；③ 实时性差（书改了要等下次扫描）。
> 实时聚合的边际成本 = `App.tsx` 里一次 `reduce`（几千本可忽略），且**天然满足 REQ-03.5（目录口径不缩水）**。

### 7.2 `settings.json`（`SETTINGS_VERSION` 1 → 2）

```ts
export interface AppSettings {
  // 现有
  cacheDir: string | null
  viewMode: ShelfViewMode
  sortKey: ShelfSortKey
  sortDir: SortDirection
  sidebarCollapsed: boolean

  // ── v6 新增 ──
  /** 界面语言；白名单 en | zh-Hans | zh-Hant | ja，非法回退 zh-Hans */
  locale: 'en' | 'zh-Hans' | 'zh-Hant' | 'ja'
  /** 分组内卡片的排布样式：封面网格 / 紧凑行 */
  directoryLayout: 'grid' | 'list'
  /** 分组展开方式 */
  expandMode: 'all' | 'partial' | 'collapsed'
  /** 折叠状态：key = `${viewMode}::${groupKey}` */
  groupCollapse: Record<string, boolean>
  /**
   * 阅读偏好统一入口（REQ-14）。
   * 原先小说字号散落在 localStorage['lp.novel.fontSize']，v6 全部收拢到这里。
   */
  reading: {
    comicDirection: 'ltr' | 'ttb' | 'rtl'
    /** 小说 = 排版方向（不是翻页方向）：ltr = 左对齐纵向排版（默认）· ttb = 同 ltr + 章节标题吸顶 · rtl = 文字块 RTL */
    novelDirection: 'ltr' | 'ttb' | 'rtl'
    /** 漫画默认缩放，0.6–2.0 */
    comicZoom: number
    /** 小说默认字号，12–40 */
    novelFontSize: number
    /** 小说行距：compact / normal / relaxed */
    novelLineHeight: 'compact' | 'normal' | 'relaxed'
    /** 小说主题：light / sepia / dark */
    novelTheme: 'light' | 'sepia' | 'dark'
  }
  /** 跨本连续阅读范围（默认 group：仅同分组；可切 queue：整个队列） */
  continuousScope: 'queue' | 'group'
}
```

⚠️ **`sanitizeSettings` 必须同步更新**，否则以下情形会静默丢字段：
- 老版本（v1）应用读新档 → 白名单外的字段被丢弃（可接受，属降级）。
- 新版本读老档 → 新字段走 `defaultSettings()`（可接受）。
- **同版本内**：`patch()` 走 `sanitizeSettings({...state, ...patch})`，若白名单缺字段则该字段**永远写不进磁盘**。这是最容易踩的坑。

> **⚠️ 不再有 `plugins.<pluginId>` 命名空间** —— 插件私有设置改存**插件自己目录下的 `config.json`**（REQ-11.14），
> 不进 `settings.json`（理由：插件可能被卸载，配置跟着走；且不污染宿主的设置备份/同步）。

### 7.3 `hashes.json` —— 新增独立文件（v1）

```ts
export interface HashEntry {
  /** 文件内容的 MD5（hex，小写） */
  md5: string
  /** 计算时的文件大小 —— 失效判据之一 */
  size: number
  /** 计算时的 mtime（epoch ms）—— 失效判据之一 */
  mtime: number
  /** 计算时间 */
  at: number
}
export interface HashSnapshot {
  version: 1
  /** bookId → 哈希条目 */
  entries: Record<string, HashEntry>
}
```

| 为什么要独立文件 | 说明 |
|---|---|
| `library.json` 已 ~4.2MB 且每次扫描**全量重写** | 哈希表跟着重写是纯浪费 |
| 哈希是**按需、渐进填充**的（只有用户点「查重」才算） | 不该常驻扫描路径 |
| 损坏时只需重建哈希 | **不导致启动失败**，也不影响书库 |
| **失效判定** | `(size, mtime)` 与书库 `BookItem.sizeBytes / mtime` 比对，一致则复用，不一致则重算（与现有 `classifierVersion` 增量机制同构） |

> **与目录统计不耦合**：目录统计用 `BookItem.sizeBytes`（扫描时已有），哈希用独立的 `hashes.json`。
> **两套数据、两个生命周期。**

### 7.4 `progress.json`

- 删除书时**必须**同步清除对应条目（当前 `removeBooks` 未做，见 REQ-01.11）。
- 不新增字段；`BookProgress` 保持 4 字段。

### 7.5 `localStorage` 的收敛

| key | 现状 | v6 处置 |
|---|---|---|
| `lp.novel.fontSize` | 小说字号（`novelTheme.ts:75`） | **迁移到 `settings.json.reading.novelFontSize`**，迁移后 `removeItem`（REQ-14.2） |
| `lp.novel.theme` | 小说主题（`novelTheme.ts:76`） | 同上，迁到 `settings.json.reading.novelTheme` |
| — | 其余无 | v6 结束后 `localStorage` 中**不应再有**阅读偏好类 key |

---

## 8. i18n 方案

### 8.1 架构

```
packages/i18n/                      ← 纯 TS，可被 renderer / main 共用
  src/
    index.ts        t / setLocale / getLocale / useT
    catalog/en.ts
    catalog/zh-Hans.ts
    catalog/zh-Hant.ts
    catalog/ja.ts
    types.ts        type Locale = 'en' | 'zh-Hans' | 'zh-Hant' | 'ja'
```

- `packages/core` **不得**依赖 i18n 包（core 铁律：零 DOM / 零 Node / 零 Electron；i18n 若是纯 TS 无 DOM 则技术上可行，但会污染内核职责）→ **i18n 放在 `packages/i18n`，只被 `apps/desktop` 依赖**。若架构师希望放 core，需先确认它不引入任何 DOM 依赖。
- 主进程**不翻译**，只产出**错误码 + 参数**：`{ code: 'DELETE_FAILED', params: { path } }`，由渲染层 `t()` 翻译。这样避免了跨进程传译文（切换语言后旧译文残留）。

### 8.1.1 ⚠️ 必须区分「UI 文案」与「落库文案」—— **已拍板：落库文案不国际化**

这是 i18n 最容易翻车的地方。**决策（正式结论，不再是待确认项）**：

| 类别 | 例子 | 处理方式（已拍板） |
|---|---|---|
| **UI 文案**（运行时渲染） | 按钮、菜单、Toast、空态、面板标题 | **全部进 catalog**，随语言切换 |
| **落库文案**（写进 `library.json`） | `BookItem.evidence`（如"ZIP 容器，含 42 张图片"）、`Classification.evidence` | **落库时存中文原文**（**不改数据结构、不升 schema**）；**显示时经渲染层反查表翻译** |
| **判定依据文案** | `Classification.evidence`（`core/types.ts:213` 注释："必须是人能读懂的中文短语"） | **不改**。落库仍是中文短语；渲染层用 `evidence.ts` 反查表映射到 i18n key |
| **插件文案** | 插件面板标题、按钮 | 插件自带 `locales`，经 `api.i18n.t()` |

**为什么这么定（拍板理由）**

1. **零 schema 变更、零迁移**：`evidence` 仍是 `string[]`，落库行为**一字不改** → 旧数据立刻可翻译，新数据也能翻译（只要短语在表里）。
2. **一致性**：落库**永远是中文原文** → 同一书库内不会两种语言的证据并存；反查表按中文原文匹配，与语言无关。
3. **插件也能消费**：`evidence` 原始字符串未被破坏，插件拿到的仍是原文。

**代价与缓解（明确承认）**
- **代价**：反查表依赖 core 产出的**中文原文**。若 core 改了某个短语的措辞 → 该条反查失配 → **回退显示原文**（**不会崩、不会显示空**）。
  → **硬约束**：`core` 改 `evidence` 措辞时**必须同步更新反查表**（写进共享知识纪律）。
- **反查表未命中**（插件写入的、自定义的）→ 显示原文，**永不显示空串**。

**为什么不用"改成结构化 code 存库"**：那要升 schema v6 + 写迁移 + 破坏所有插件与 verify 脚本对 `evidence` 的断言，而收益仅是"省一张反查表"。**反查表是 30 行的静态映射，代价与收益差两个数量级。**

**如果将来要改**：需要把 `evidence` 改成 `{ code, params }` 码对象 + 渲染期翻译，并对历史 `library.json` 做降级展示 —— 成本已评估，留到 v7 再议。

### 8.2 Key 命名规范

```
<域>.<组件>.<语义>            例：shelf.toolbar.sortBy.title
                              例：reader.comic.direction.rtl
                              例：settings.plugins.section.comic
```

域：`common / shelf / reader / settings / plugin / error / scan`。

### 8.3 插值与复数

- 插值：`t('shelf.count', { n: 128 })` → `{n} 本` / `{n} books`。
- 复数：日语/英语有复数规则 → 用 `t('shelf.count', { n, count: n })`，catalog 内以 ICU 风格 key 区分（`zero/one/other`）。日语只有 `other`。

### 8.4 渐进式落地（对应 Q2）

| 期 | 范围 | 出口标准 |
|---|---|---|
| **P0（本期）** | i18n 框架 + 4 语言包 + **书架 / 阅读器 / 设置** 三个主界面全量 + 语言切换 UI | CI 断言：渲染层（排除 i18n 目录）中文字面量 === 0；四份 catalog key 集合全等；切换语言后书架/阅读器/设置界面无残留中文 |
| **P1（次段）** | 主进程错误消息码化 + 全部对话框 / Toast / 扫描进度 / 空态 / 插件 UI | CI 断言：主进程 `throw` 的错误全部为码对象；全站中文字面量 === 0 |
| **P2** | 插件生态文案、帮助中心、社区链接 | — |

**风险提示**：1109 处中文字符串（渲染层）× 4 语言 ≈ 4,400 条译文。若跳过 P0 的"CI 断言"环节，很容易出现"漏翻 → 露出中文"的半成品状态，那比"只支持简体中文"更糟。**`tools/verify-i18n.ts`（REQ-08.3）是防止漏翻的唯一机制，不可省略。**

---

## 9. 待确认问题与推荐默认值

> **本轮已拍板、不再是问题的条目**（正式结论已写进正文）：
> **Q1** 目录视图 = 文件夹浏览器（书不可见 = 目录层折叠 + 目录卡不渲染缩略图，两种解读合并）→ §5.1
> **Q2** i18n 渐进式两期 → §8.4
> **Q6** 缩放范围沿用 60%–200%，步长降到 1% → REQ-10.5 / REQ-10.6
> **Q7** 目录展开深度：默认第 1 级，可逐级到任意深度（对齐 `MAX_DEPTH=8`）→ REQ-02.4
> **Q8** 提供"仅从书架移除"作为次要动作 → REQ-01.20
> **Q9** 插件面板：漫画→书架右侧（与标签/合集互斥）；小说→设置内 → REQ-11.9
> **Q10** 总大小：1024 进制，1 位小数，跟随 locale → REQ-03.7
> **Q11** 目录统计 = 渲染时实时聚合，**两种口径并存**（目录用 `sourceBooks` / 分组用 `visibleBooks`）→ §4.3 / Q11
> **Q13** 小说三选项 = **排版方向**（REQ-06.10 定稿，主理人已撤回早期建议）→ §5.4
> **Q3** 插件逻辑**全部在主进程**（D1 `node:vm` / D2 `utilityProcess`），渲染层不执行插件代码，UI 声明式 → §6.3
> **Q4** waifu2 = WASM + D2 `utilityProcess`；wasm 随插件分发、模型按需下载 → REQ-12.14~12.20
> **Q5** 跨本连续阅读默认**不跨组**（`group`），可切 `queue` → REQ-05.8
> **新增拍板**：落库文案存中文原文 + 渲染层反查表翻译（§8.1.1）· 繁体独立翻译（REQ-08.7）· 首次启动按系统语言检测（REQ-08.6）· 插件语言 = TypeScript（§6.2）· 折叠状态跨视图保持（REQ-04.5）· **插件依赖分级：D1 零依赖 CJS / D2 utilityProcess（REQ-11.18）** · **插件资源走 `lpplugin://`，CSP 只加 `img-src`（REQ-11.16 / 11.17）** · **插件信任边界须告知用户（REQ-11.19）** · **插件文档 Markdown 用极简白名单渲染器，不解析 HTML（REQ-11.12）** · **自动合集重算 = 写侧置脏标志 + 读边界统一重算（REQ-15.7）**
>
> 以下是**仍需架构师 / 用户拍板**的条目。未获答复的，一律按"推荐默认"执行，并在实现说明中标注。

### Q1 ✅ 已拍板（见上方）

### Q2 ✅ 已拍板（见上方）

### Q3 ✅ 已定（架构对齐）：插件逻辑**全部在主进程**，渲染层不执行任何插件代码

| 维度 | 结论 | 状态 |
|---|---|---|
| 语言 | **TypeScript 是一等公民**；插件用 TS 编写，**编译产物为 CommonJS**（`dist/index.cjs`）；**也接受纯 JS**；类型定义由项目提供（`@lumenprism/plugin-sdk` 纯 `.d.ts` 包） | ✅ **已拍板**（§6.2） |
| 能否 import `@reader/core` | **不允许**；只能走白名单 API，核心算法由宿主经 `api.core` 转发 | ✅ **已拍板**（core 已被内联，外部无法解析） |
| **隔离方案** | **插件逻辑全部在主进程**：D1 `node:vm`（轻，零依赖 CJS）/ D2 `utilityProcess`（重，可用 npm 依赖 / ESM / wasm）；**渲染层不执行任何插件代码**，插件 UI 用**声明式描述**，宿主用内置控件渲染 | ✅ **已定**（架构实测，§6.3 / REQ-11.4~11.9） |
| **插件入口格式** | **D1 必须是 CommonJS**（`index.cjs`）—— 实测 Electron 33 的 `vm.SourceTextModule` 是 `undefined`；需 ESM / 依赖 → D2 | ✅ **已定**（REQ-11.6） |
| 签名校验 | **v6 不做**；只做清单校验 + apiVersion 校验 | ✅ **已拍板** |
| 安装方式 | 手动放入 `<数据目录>/plugins/<id>/`（**目录名 === `plugin.json` 的 `id`**），设置里"重新加载插件" | ✅ **已拍板**（§6.1） |
| 插件语言（i18n） | 插件自带 `locales`（至少 zh-Hans + en），`api.i18n.t()` 取值，跟随宿主 locale 回退 | ✅ **已拍板** |
| 允许的网络 | 沙箱内**无** `fetch` / `XMLHttpRequest`；宿主提供 `api.net.fetch`，**仅在声明 `net.fetch` 权限**时可用，由**主进程**实现（不受页面 CSP 约束） | ✅ **已拍板**（REQ-11.15） |
| **CSP 改动** | **只在 `img-src` 加 `lpplugin:`**；**不加 `file:`**、不改 `connect-src` | ✅ **已定**（REQ-11.16 / 11.17） |
| **插件资源** | 走自建协议 `lpplugin://<pluginId>/<path>`（照抄 `lpcover://`），**不用 `file://`** | ✅ **已定**（REQ-11.16） |
| **插件依赖** | D1 **零依赖**；需要 npm 依赖 / ESM → D2 `utilityProcess` | ✅ **已定**（REQ-11.18） |
| **信任边界** | D1 与用户数据**同信任域**（`node:vm` 不是真沙箱）；安装/首次启用时**必须告知用户** | ✅ **已定**（REQ-11.19） |

### Q4 ✅ 已定（架构对齐）：waifu2 = **WASM + D2 `utilityProcess`**，**wasm 随插件分发**，模型按需下载

**推荐默认（按推荐默认执行）**：WASM 版（`waifu2x-ncnn-wasm` 优先），跑在 **D2 `utilityProcess` 子进程**里。

| 维度 | WASM（D2 子进程） | 原生（napi/EXE） |
|---|---|---|
| 打包体积 | 运行时小（几百 KB–数 MB） | 需带二进制 + 平台差异 |
| 安装包 | **wasm 随插件目录分发**；**模型**不随安装包（首次使用下载） | 同 |
| 性能 | 比原生慢 1.5–3×，但**跑在独立进程**里不阻塞宿主 IPC | 最快 |
| 跨平台 | 一份 wasm 通用 | 需 per-platform 构建 |
| 风险 | WASM SIMD 在老 CPU 上可能不可用 → 需降级路径 | 杀软误报、签名问题 |

**关键工程约束（架构实测）**：`node_modules` 里**无任何 wasm 运行时** → wasm 必须**插件自带**；
**主进程不得直接跑 wasm**（阻塞事件循环 → 整个 IPC 卡死）→ 必须 D2。
**建议**：单页处理 > 2s 时提示"处理中"；不可用时优雅降级为"本机不支持硬件加速，已使用兼容模式"。
对漫画这个场景，2× 放大的收益本身就大于速度收益。

### Q5 ✅ 已裁决（架构对齐）：跨本连续阅读**默认不跨组**（`group`），可切 `queue`

**裁决：默认 `group`（仅同分组），到本组末尾提示「本目录已读完」并给出一次性入口切到整个队列。**
理由：v6 目录视图已改成**文件夹浏览器**，用户的心智是"我在这个文件夹里"；
读完一本直接跳到**另一个目录**会打断沉浸（架构师同此判断）。
设置项 `continuousScope: 'queue' | 'group'` 保留，用户可改（REQ-05.8）。
> 队列口径 = 当前视图排序结果（`sortBooks(visibleBooks, ...)`），切排序后自动跟随（REQ-05.11）。

### Q6 ✅ 已拍板：缩放范围沿用 **60% – 200%**，步长降到 **1%**（REQ-10.5 / REQ-10.6）
> 扩展到 50%–300% 列为 P2（REQ-10.9），不阻塞。

### Q7 ✅ 已拍板：默认只展开第 1 级，可逐级展开到任意深度（对齐扫描 `MAX_DEPTH = 8`）（REQ-02.4）

### Q8 ✅ 已拍板：提供"仅从书架移除"，作为次要动作（REQ-01.20）
> 主按钮 = "删除文件"（破坏性，红）；次按钮 = "仅从书架移除"（保留磁盘文件）。

### Q9 ✅ 已拍板：漫画插件面板在书架右侧（与标签/合集面板同级、同一时刻互斥）；小说插件面板在设置内（REQ-11.9 / 11.10）
> **修正一处**：为避免与 REQ-09 的"标签/合集互斥"逻辑打架，插件面板应**复用同一套互斥机制**，不新开平行 state。

### Q10 ✅ 已拍板：总大小显示为 `4.7 GB`（1024 进制，1 位小数），跟随 locale（REQ-03.7）；< 1 MB 显示 KB。

### Q11 ✅ 已定：目录统计 = **渲染时实时聚合**，且**两种口径并存**（架构师已表态，与推荐一致）

| 口径 | 聚合源 | 是否随筛选变化 | 用在哪 | 对应 REQ |
|---|---|---|---|---|
| **目录口径** | **`sourceBooks`**（`App.tsx:121-124`，当前源全量） | **不变** | 目录卡片 · 目录树节点 · 目录视图下的目录分组标题 | REQ-03.3 / 03.4 / 03.5 |
| **分组口径** | **`visibleBooks`**（`App.tsx:278-293`） | **随筛选变化** | 标签 / 合集视图下的分组标题（保持现状） | REQ-03.8 |

| 方案 | 优点 | 代价 |
|---|---|---|
| **A. 渲染时实时聚合**（✅ **已采纳**） | 不落库、不改 schema、老库零改造；`library.json` 完全不动 | 每次渲染多一次 `reduce`（几千本可忽略） |
| B. 扫描时落库 `directoryStats` | 聚合值可持久、可被插件读取 | 需改 schema + 迁移；**聚合与筛选不同步**需额外处理；实时性差（书改了要等下次扫描） |

> **⚠️ 两种口径不要互相污染** —— 这是本条最容易做错的地方：
> 「这个目录里有 128 本 · 4.7 GB」是**目录自身的属性**，不该因为用户点了个"只看漫画"的筛选胶囊就缩水；
> 而标签/合集的分组标题是**当前视图的状态**，筛选后减少符合直觉（现状即如此）。
> **实现落点**：`ShelfGrid` 的 `groupTotals` 现在从 `books` prop（即 `visibleBooks`）算（`ShelfGrid.tsx:190-197`）。
> 要让目录分组标题用 `sourceBooks` 口径，**不要**把 `books` 换成 `sourceBooks`（那会让筛选整体失效），
> 而应**额外传入**一个独立的目录统计（形如 `statsByGroupKey` prop）。
> 本条**不影响任何验收标准**（REQ-03 的 AC 已按双口径分别写死）。

### Q12 ⭐ 「缩放到百分比控件可以滚轮调」的歧义（第一轮提出，现已澄清）

主理人第一轮提出的歧义：原话可以读成 ①「滚轮在漫画上滚动时，控件实时显示百分比，且**在控件上**滚轮可调」，也可以读成 ②别的意思（如"用滚轮把百分比控件滚出来"）。

**已澄清（第二轮核查后拍板）**：现有实现里**滚轮缩放早已存在**（`ReaderView.tsx:162-172`，`Ctrl + 滚轮` 覆盖整个漫画区），而**百分比控件也已存在**（`:332-359` 的 `-` / `100%` / `+`）。
所以用户真正要的是**这 4 条**（REQ-10.1 ~ REQ-10.4）：
① 悬停百分比控件滚轮可调（**且页面不滚动**）② 按住百分比左右拖动 ③ 输入精确到 1% ④ 缩放值持久化。
→ **按 REQ-10.1 ~ REQ-10.4 实现即可，无需额外解释。**

### Q13 ✅ 已裁决：小说三选项 = **排版方向**（REQ-06.10 定稿，主理人已撤回其早期建议）

主理人最终裁决：**采纳「小说保留三选项，但映射为排版方向（垂直流）」的方案**，架构师按此版本实现。

**裁决理由（主理人复盘后的判断）**：
1. **用户原话明确点了两个对象**：「读**小说**和漫画，点击设置时，需要有选项…三个选项功能」——
   砍需求属于对用户明确表述的**收窄**，需用户确认；而"映射为排版方向"不需要收窄任何需求。
2. **长文本横向翻页不可读** —— 小说只能是**文字块**方向，不存在"左右翻页"这种可用形态；
   所以三选项必须落在排版方向上，而非翻页方式上。
3. 早期"语义不明"的顾虑，已被三选项的**定义**消解（见 §5.4 交互稿）。

> **实现要点（给架构师）**：REQ-06.10 定义的小说的三选项（与 §5.4 的 C3 线框一致）是
> **① 左→右**（常规左对齐纵向排版，默认 = 现状）· **② 上→下**（同左→右 + 章节标题吸顶）· **③ 右→左**（正文容器 `direction: rtl`）。
> 三者**仅影响小说排版**，与漫画的**翻页方向**（左→右 / 上→下 / 右→左，语义是"怎么翻页"）**是两套独立设置**，互不干扰：
> 小说 = "文字块怎么排"，漫画 = "页面怎么翻"。**设置项名称需区分**，避免用户以为是同一个开关。
> 目录视图与合集视图不涉及此设置。
>
> **⚠️ 与架构方案 §7 第 3 项的差异澄清（重要，不是冲突）**：架构方案把小说的三选项理解为
> 「① 横向翻页（像 PDF 那样左右翻）② 日文纵排 `writing-mode: vertical-rl`」，并据此建议"本期不做"。
> **本 PRD 的定稿两者都不是**：① 是**左对齐纵向排版**（= 现状，零改动），
> ② 是**同 ① + 章节标题吸顶**（纯 CSS `position: sticky`），
> ③ 是**正文容器 `direction: rtl`**（纯 CSS 方向）。
> → **因此架构方案担心的"破坏无极滚动接章 / 上滑回插的视口补偿 / 窗口裁剪"三个机制，逐一都不会被触发**
> （详见 REQ-06.12 的验收：三种选项下 `pageIndex` / 进度千分比 / 章节接续 / 视口补偿行为完全一致，滚轮仍只改 `scrollTop`）。

---

### 9.x 架构对齐后新增的 4 条（已裁决 3 条 + 需架构师回复 1 条）

> 架构方案 §7 列出 15 项待拍板。**产品侧已逐条裁决**，汇总如下（详细落点见对应 REQ）：

| 架构 §7 # | 事项 | 产品裁决 | 落点 |
|---|---|---|---|
| 1 | 目录统计口径 | ✅ **全部**（`sourceBooks`，与筛选解耦） | REQ-03.5 / 03.8 |
| 2 | 部分展开的语义 | ✅ **记住上次状态** + 「全部展开」按钮 | REQ-04.5 |
| 3 | 小说三选项 | ✅ **按主理人裁决 = 排版方向**（**不触发**架构担心的三个滚动机制） | REQ-06.10 / 06.12 |
| 4 | 跨书是否跨组 | ✅ **默认不跨组**（`group`），可切 `queue` | REQ-05.8 |
| 5 | 读完一本的判定 | ✅ **末页 + 停留 ≥ 800ms** | REQ-05.9 |
| 6 | 插件信任边界 | ✅ **明确告知用户**（D1 与用户数据同信任域） | REQ-11.19 |
| 7 | 插件能否删书 | ✅ **允许**，`library.write` 显式声明 + 设置页可见 + 逐本确认 + 干跑清单 | REQ-13.1~13.8 |
| 8 | waifu2 的 wasm 来源 | ✅ **插件自带 wasm**，宿主不内置；**模型**按需下载 | REQ-12.18 |
| 9 | i18n 落库文案口径 | ✅ **存中文原文 + 渲染层反查表翻译**（零 schema 变更） | §8.1.1 |
| 10 | 插件文档 Markdown 强度 | ✅ **极简白名单渲染器**，不解析 HTML | REQ-11.12 |
| 11 | 小说「上一本」的行为 | ✅ **书内上滑回插章；书边界才跳上一本**（判据不重叠） | REQ-05.10 |
| 12 | 繁体是否需要 | ✅ **四语全做**（已拍板 REQ-08.7） | REQ-08.7 |
| 13 | 插件能否自带 npm 依赖 | ✅ **D1 零依赖 CJS；需要依赖走 D2 `utilityProcess`** | REQ-11.18 |
| 14 | 自动合集重算时机 | ✅ **写侧置脏标志 + 读边界统一重算** | REQ-15.5~15.10 |
| 15 | 插件资源协议 | ✅ **`lpplugin://`，CSP 只加 `img-src`** | REQ-11.16 / 11.17 |

### Q14 ⭐ 干跑 API 的最终签名（**需架构师回复**）

**问题**：架构方案 §2.6 的 `PluginHostApi.library` 只有 `remove(bookId)`，**没有干跑接口** ——
但 REQ-13.4 是**产品硬要求**（主理人 R9 明确"REQ-13.4 对查重插件是硬要求"：插件的匹配算法可能有误，
一次误点可能删几百本书）。

**产品主张（已写进 PRD，架构师确认即可）**：
1. `api.library.previewRemove(ids)` → 返回「条数 / 每条标题 / 路径 / 体积」的清单，**不执行**；
2. **宿主在执行路径上强制**：即使插件不调 preview 直接调 `removeMany`，宿主也**先内部跑一次 preview 并弹确认** ——
   **不依赖插件自觉**（这是"产品底线"与"插件善意"的区别）；
3. 清单对话框由**宿主渲染**（插件只提供 schema）。

**请架构师回复**：确认 `previewRemove` 的签名，或给出等价的"宿主强制"实现路径。**在此之前 REQ-13.4 保持 P0。**

### Q15 ✅ 已裁决：查重插件的行内动作形态 = **行可点击 → 宿主渲染对话框**

架构方案的 `WidgetSchema` 中 `table` / `list` **没有行内动作按钮**。
**产品裁决**：采用**两级形态**（REQ-12.11）—— ① 结果行可点击 → 插件调 `api.ui.openDialog(schema)`，
宿主渲染对话框（列出两本书 + 「删掉其中一本」「忽略这一对」两个按钮）；② 按钮的 `command` 回传沙箱。
**理由**：① 不扩展 schema（架构已定稿）；② 删除决策发生在**宿主渲染的对话框**里，插件无法绕过确认。
**若架构师愿意扩展 `table` 支持行内 `actions`**，体验会更好，但**本期按上述方案实现即可**，不阻塞。

### Q16 ⭐ 小说 `rtl` 是否影响视口补偿 / 进度千分比（**需架构师回复**）

小说"右→左"只改**正文容器的 `direction`**。请架构师确认：正文容器 `direction: rtl`
**不会**影响以下四项（REQ-06.12 的验收前提）——
① `scrollTop` 纵向滚动模型 ② 章节接续 ③ 上滑回插的视口补偿 ④ 进度千分比计算。
（预期：均不受影响 —— `direction` 只改变行内排版方向与滚动条外观。）

### Q17 ✅ 已裁决：自动合集的重算入口 = **写侧置脏标志 + 读边界统一重算**

采纳架构方案 §7 第 14 项与 §4.13 专节。**并补一条产品侧硬约束**：
`refreshAutoCollections()` **不得再接收 `books` 参数**（从根上杜绝"传子集抹掉其它源成员"）——
已写进 REQ-15.6，并附**多源回归断言**。

---

## 10. 非目标（v6 明确不做）

**书架与库**
- 不做在线书源 / 追更爬虫 / 云端书库同步。
- 不做账号系统、登录、云端设置同步。
- 不做多窗口 / 多标签页 / 并行下载。
- 不把 `library.json` 换成 SQLite，不做数据库层重构（v6 只做加法）。
- 不做封面编辑器 / 自定义封面批量替换。
- 不做"书架虚拟滚动替换分批加载"（保留 `PAGE_SIZE` 分批 + 折叠卸载即可）。
- **不做**把目录统计落库为 `directoryStats`（Q11 已定 A 实时聚合）—— 反之亦然，不同时做两套。
- **不把 MD5 哈希写进 `library.json`**（走独立 `hashes.json`，§7.3）。

**阅读**
- 不改造 PDF 阅读器（阅读方向仅覆盖漫画与小说；PDF 保持现状）。
- 不做漫画页手绘 / 涂鸦 / 高亮 / 书签 / 笔记 / 截图。
- 不做 EPUB 内嵌图片的画质增强（waifu2 仅作用于漫画页图）。
- 不做 TTS / 朗读 / 翻译。
- 不做"整本合并成一长卷"（跨本连续 ≠ 合并）。
- **不做小说的横向翻页**（长文本横向不可读，见 REQ-06.10）。

**i18n**
- 不做 RTL 界面整体翻转（仅小说正文方向与漫画翻页方向）。
- 不做用户自建语言包 / 社区翻译平台。
- 不做语言包在线热更新。
- **不把落库文案（`evidence`）国际化**（已拍板，见 §8.1.1）。
- **不做繁体机器转换**（已拍板，繁体独立翻译，见 REQ-08.7）。

**插件**
- 不做插件市场 / 在线安装 / 自动更新 / 评分评论。
- 不做插件间依赖与版本冲突解析。
- 不做**代码签名**（v6 只做清单校验 + apiVersion 校验 + 权限白名单）。
- **不做插件自定义前端页面 / 注入 JSX / 注入任意 DOM**（架构实测结论：插件代码不进渲染层，UI 只能声明式）。
- **不放开渲染层的 `script-src` 加 `file:`**（实测救不回来，只会扩大攻击面）。
- **不做 D1 插件的 npm 依赖支持**（需要依赖 → D2 `utilityProcess`）。
- 不做插件访问凭据文件、访问其他挂载源（`api.fs` 只能访问插件自己目录）。
- **不做"插件静默删除"**（批量删除强制宿主 dry-run + 用户确认，REQ-13.4）。

**示例插件**
- 查重插件不做"自动删除重复项"（危险动作，只做报告 + 定位）。
- waifu2 插件不做 4× 超分、不做视频/动图处理、不做去水印。

---

## 11. 里程碑建议（给架构师拆任务用）

| 里程碑 | 内容 | 出口判据 |
|---|---|---|
| **M1 · 修掉坏的**（用户可见度最高、成本最低，排最前） | REQ-15 自动合集重算 · REQ-01 删除（含**远程递归删除**）· REQ-09 串状态修复 · REQ-14 偏好统一 | 五个真实缺陷全部修完；每个都有对应的自动化断言；无回归 |
| **M2 · 书架重构** | REQ-02 多样式 + 多级目录 + 文件夹浏览器 · REQ-03 目录统计 · REQ-04 分组折叠 | 3000+ 本的库下，书架首屏 < 1.5s；折叠态内存占用显著下降 |
| **M3 · 阅读连续性** | REQ-05 跨书连续 · REQ-06 三方向（漫画）· REQ-07 字号回归 · REQ-10 缩放四子项 | 跨书切换 0 次点击；方向切换不丢页码；缩放值重启保持 |
| **M4 · 平台化** | REQ-08a i18n 框架 + 三主界面 + `verify-i18n.ts` · REQ-11a 插件框架（**主进程两级沙箱 + 声明式 UI + `lpplugin://` + TS SDK + 脚手架**）· REQ-13 插件授权与兜底 · 设置二级化 | 切换语言后三主界面零中文残留；四语言包 key 集合全等；示例插件能加载、能推面板数据、并在**渲染层零插件代码**的前提下走通"干跑→确认→执行" |
| **M5 · 增强** | REQ-12a 查重插件 · REQ-12b waifu2 插件（D2 `utilityProcess`）· REQ-08b i18n 全量 | 查重插件在 1000 本 fixture 上准确率与耗时达标；waifu2 在阅读器内实时可调（不阻塞宿主 IPC） |

**依赖提示**：
- M4 的 i18n 必须在 M1–M3 的文案稳定之后做，否则会被后续改动反复打断。
- ~~REQ-03 的聚合方案（Q11）必须在 M2 开工前定~~ → ✅ **已定**：渲染时实时聚合 + 目录/分组双口径并存，`library.json` 不动。
- REQ-11 的隔离方案（Q3）**已定**：插件逻辑全部在主进程（D1 `node:vm` / D2 `utilityProcess`），渲染层不执行插件代码，UI 声明式。
- M5 的 waifu2 依赖 REQ-11 的**命令通道 + `lpplugin://` 资源协议**，**不能早于 M4**。

---

## 12. 风险与约束

| 风险 | 影响 | 缓解 |
|---|---|---|
| **远程递归删除误删整棵树** | 用户几百 GB 被一次操作清空 | 护栏三重：拒绝删挂载根 + 深度上限 ≤ 8 + 条目数上限 ≤ 5000；执行前在确认框显示"将删除 N 个文件 / M 个目录 / 共 X GB"；先删文件后删空目录 |
| i18n 抽文案与功能开发同时进行 | 反复冲突、工期翻倍 | 先冻结功能文案，再做 i18n（M4 排在 M1–M3 后） |
| **落库文案（`evidence`）随语言漂移** | 换语言后旧书仍显中文判定依据，像"漏译" | 落库存**中文原文** + 渲染层**反查表**翻译（零 schema 变更）；反查失配回退显示原文，**永不显示空**（见 §8.1.1） |
| **反查表与 core 文案脱节** | core 改了 evidence 措辞 → 该条失配 | 硬约束：core 改 evidence 措辞**必须**同步更新 `evidence.ts`（写进共享知识纪律） |
| `sanitizeSettings` 漏加白名单 | 新设置静默丢失（最难查的 bug） | 新增字段必须同步改 `sanitizeSettings` + 加一条单测 |
| **插件绕过 API 直呼宿主能力** | 第三方插件可破坏书库 | 插件代码**不进渲染层**（`window.reader` 路径不成立）+ 主进程两级沙箱 + API 白名单 + 权限拦截 + 干跑强制 |
| **D1 插件与用户数据同信任域** | 恶意插件可读全部书库文件 | 安装/首启**明确告知用户**（REQ-11.19）+ 只装可信来源 + 权限可见可撤销 |
| **插件 UI 表达能力受限**（声明式） | 插件做不了复杂交互 | 控件集覆盖 text/heading/button/input/checkbox/progress/list/table；复杂交互走"行可点击 → 宿主对话框"（REQ-12.11） |
| waifu2 性能拖垮阅读 | 用户直接关掉插件 | **D2 `utilityProcess`**（不阻塞宿主 IPC）+ 缓存 + 可中断 + 原图保底 + 失败降级 |
| 跨书连续导致误切书 | 用户正在看别的书被切走 | 需要**明确的越界手势**（末页 + 停留 ≥ 800ms 才触发）+ 顶部提示"即将进入：下一本《…》"+ 可撤销 |
| MD5 计算拖慢扫描 | 大库扫描时间翻倍 | **懒计算**（用户点「查重」才算，不进扫描流程）+ 独立 `hashes.json` 按 `(size,mtime)` 缓存 + 进度条 |
| `groupPath` 只存一层语义的历史包袱 | 多级目录还原困难 | `groupPath` 已是全路径（`scanner.ts:147-151`），只需前端按 `/` 分层展示，**不改数据模型** |
| 渲染层中文清零的 CI 断言误伤 | 误报阻塞构建 | 断言脚本排除 `i18n/` 与 `*.test.*`，并提供 `--fix` 提示清单 |

---

## 13. 验收落点（现有脚本可扩展）

> 本节与主理人《v6 前置调研结论》第四节对齐。**沙箱纪律**：所有破坏性操作只在 `.tmp/qa6-src` 副本上跑，**绝不能碰 `G:\sync` 真实书库**。新增沙箱参照 `tools/qa5-prepare.ts` 建 `.tmp/qa6-src` / `.tmp/qa6-data`。

| 需求 | 落在哪个脚本 | 关键断言 |
|---|---|---|
| 删除真的生效（含重扫后） | 新增 `tools/verify-v6.ts`（store 层）或扩展 `tools/qa-harness5.cjs` | **现有 harness 只验内存态，没验"重扫不复活"** —— 必须补"删除 → 重新扫描 → 断言该书不再出现" |
| 远程递归删除目录 | `tools/verify-v6.ts`（provider 层） | SMB / FTP / WebDAV 三个 mock server 上，目录型漫画删除后**子项全空**；再扫一次不复活 |
| 标签/合集不互串 | `tools/qa-harness5.cjs`（UI 层） | 现有断言只验**单次**切换，必须改为**反复切换 3 次**后逐次断言分组标题与书籍归属；并覆盖 §4.9 的**场景 A/B/C/D**（A 正确 → B 错 → C 不自愈 → D 恢复）：修复后场景 B 的组标题必须 === `['未归入合集 1 本', '我的合集 2 本']`、可见书 === `[b1, b2]`；合集视图下标签筛选胶囊 DOM 数 === 0 |
| 自动合集成员非空 | `tools/verify-v6.ts` | **现有断言只验了"能创建合集"（对话框出现），没验"成员非空"** —— 必须补 8 条：① 建「按类型=漫画」→ 成员立即非空且与规则一致；② 扫描入库后自动更新；③ 改 `kind` → 立即变化；④ 删书 → 收缩；⑤ 删标签 → 变化；⑥ **移除挂载源 → 该源的书从所有合集消失（无悬空 id）**；⑦ **多源回归：源 A 扫后源 B 扫 → 合集同时含 A 和 B（防"传子集抹除"）**；⑧ UI 级：合集视图下自动合集显示正确本数 |
| 目录统计 | `tools/verify-v6.ts` | ① 分组标题的 `N 本` 与 `X GB` 与实际聚合值一致；② **目录口径**：切类型筛选后目录卡 / 目录分组标题的数值**不变**（聚合源 = `sourceBooks`）；③ **分组口径**：切类型筛选后标签/合集分组标题数值**变化**（聚合源 = `visibleBooks`）；④ 两种口径互不污染 |
| 分组折叠 | `tools/qa-harness5.cjs` | 折叠态下书卡片 DOM 数为 0（卸载而非隐藏）；折叠组不占分批配额；跨视图切换后折叠态保持 |
| 跨书连续阅读 | 新增 `tools/qa-harness6.cjs`（UI 冒烟） | 队列 bookId 序列 === `sortBooks` 结果序列（严格全等）；末页**停留 < 800ms 不切书**、≥ 800ms 切一次；默认 `group` 时**不跨目录**、到本组末尾提示"本目录已读完" |
| 阅读方向 / 字号 / 缩放控件 | 新增 `tools/qa-harness6.cjs` | 漫画 RTL 下左 1/3 点击 → 下一页；**小说三选项下 `pageIndex` / 进度千分比 / 章节接续 / 视口补偿行为完全一致，滚轮只改 `scrollTop`（`scrollLeft` 恒为 0）**；缩放值恒为整数百分比；缩放值重启后保持 |
| i18n | 新增 `tools/verify-i18n.ts` | ① 四份资源文件 key 集合**完全一致**；② 源码里的 `t('...')` key 全部在资源文件中存在；③ 渲染层（排除 i18n 目录）中文字符 === 0；④ **evidence 反查表**：落库中文原文经反查表翻译；**未命中的短语回退显示原文且非空串** |
| 插件系统 | 新增 `tools/verify-plugins.ts` | ① 清单校验 6 条（`id` 合法且 === 目录名 / `apiVersion` 区间 / `type` / `main` 不越界 / 未知权限拒绝 / `contributes.id` 唯一）；② 沙箱：`typeof require === 'undefined'`、`typeof process === 'undefined'`、`typeof fetch === 'undefined'`、`eval` 抛 `EvalError`、`({}).constructor.constructor('return process')()` 抛错；③ 死循环 → 超时生效；④ 单插件异常 → 标 `failed` 且**其他插件正常加载**；⑤ 未授权 `library.write` 调 `api.library.remove` → 抛"未授权"且**书没被删**；⑥ `main: "../../evil.cjs"` 拒绝；`lpplugin://` 请求 `../` 拒绝；⑦ API 契约：宿主 `api` 方法名与 `shared/pluginApi` 声明**完全一致**；⑧ **干跑**：未 preview 的批量删除被宿主拦截并弹清单，**不执行删除**；⑨ **`hashes.json`**：同 `(size,mtime)` 复用缓存、文件变了重算、**损坏不导致启动失败**；⑩ 查重算法：5 组已知样本判定结果全部正确；⑪ 文档页 Markdown **不解析原始 HTML**（`<script>` 被转义）；⑫ **入口格式**：`.cjs` / `.mjs` / `.js` 三种扩展名解析符合预期 |
| 插件 UI 声明式 | `tools/verify-plugins.ts` | 插件返回的非 `WidgetSchema` 内容**不被渲染**；插件不提供任何可执行函数给渲染层；`lpplugin://` 图标在**开发态**下 `naturalWidth > 0` |
| 阅读偏好迁移 | `tools/verify-v6.ts` | 写入 localStorage 字号 → 首启后 `settings.json.reading.novelFontSize` 有值且 `localStorage` 中该 key 已消失；切 locale 重启后值不变 |

---

## 附录 A · 需求 → 用户故事 → 里程碑 追溯矩阵

| REQ | 需求 | 故事 | 优先级 | 里程碑 |
|---|---|---|---|---|
| REQ-01 | 删除书可用（含**远程目录型**） | US-01 / US-01.1 / US-01.3 | P0（.15 为 P1） | M1 |
| REQ-02 | 目录多样式 + 文件夹浏览器 | US-02 | P0 | M2 |
| REQ-03 | 目录数量 + 总大小（目录 / 分组双口径） | US-03 / US-03.1 / US-03.2 | P0 | M2 |
| REQ-04 | 分组折叠 / 全部展开 | US-04 | P0 | M2 |
| REQ-05 | 跨书连续阅读（默认不跨组 / 读完判定 / 回插不混淆） | US-05 | P0 | M3 |
| REQ-06 | 三种阅读方向（漫画翻页 + 小说排版） | US-06 / US-06.1 | P0 | M3 |
| REQ-07 | 小说字号（**已实现**，回归 + 自由输入） | US-07 | P0 回归 / P1 增强 | M3 |
| REQ-08 | i18n（框架 + 全量） | US-08 | P0 框架 / P1 全量 | M4 / M5 |
| REQ-09 | 标签/合集串状态修复 | US-09 | P0 | M1 |
| REQ-10 | 缩放百分比控件（四子项） | US-10 | P1 | M3 |
| REQ-11 | 插件框架 + API + 文档 + TS SDK（**主进程两级沙箱 + 声明式 UI**） | US-11 / US-11.1 / US-11.2 | P0 | M4 |
| REQ-12a | 查重插件（声明式 UI + 对话框动作 + 干跑删除） | US-12 | P1 | M5 |
| REQ-12b | waifu2 画质插件（D2 `utilityProcess` + 阅读器内实时可调） | US-12.1 | P1 | M5 |
| **REQ-13** | **插件写操作授权与兜底** | US-13 | **P0** | M4 |
| **REQ-14** | **阅读偏好统一管理** | US-14 | **P0** | M1 |
| **REQ-15** | **自动合集成员重算（统一入口 + 多源不抹除 + 悬空 id 清理）** | US-15 | **P0** | M1 |

## 附录 B · 术语表

| 术语 | 含义 |
|---|---|
| 目录视图 | `ShelfViewMode = 'directory'`。v6 起 = **文件夹浏览器**：第一层只有目录卡片，点进去才看书 |
| 目录卡 | 代表一个目录的卡片，显示名称 + 书数量 + 总大小，**不含书籍缩略图** |
| 组内样式 | 同一分组内卡片的排布：`grid`（封面网格）/ `list`（紧凑行）。**与视图模式正交** |
| 队列 | 当前书架可见列表按书库排序后的 bookId 序列，跨书连续阅读的导航依据 |
| 展开方式 | 全局设置：`all`（全部显示）/ `partial`（每组 12 本）/ `collapsed`（全折叠） |
| `⊞` 按钮 | 组标题右侧的强制全展开开关，覆盖"部分显示"限制 |
| 干跑（dry-run） | 批量写操作先返回"将要执行的清单"，用户确认后才真正执行（REQ-13.4）；**由宿主强制**，不依赖插件自觉 |
| API 版本 | 插件清单 `apiVersion`，与宿主支持的版本对齐，不匹配则拒绝加载 |
| 单一真相源 | 一个视觉状态只由一个 state 决定（REQ-09 的修复原则） |
| `sourceBooks` | 当前源下的**全部书**（`App.tsx:121-124`），**不受**类型 / 标签 / 关键词筛选影响 → 目录统计的聚合源（REQ-03.5） |
| `visibleBooks` | 经类型 + `activeTag` + 关键词筛选后排序的书（`App.tsx:278-293`）→ 标签 / 合集分组标题的聚合源（REQ-03.8） |
| **D1 插件** | 跑在主进程 `node:vm` 沙箱里的**轻插件**：零依赖、CommonJS 入口、无 `require`/`process`/`fetch` |
| **D2 插件** | 跑在主进程 `utilityProcess` 子进程里的**重插件**：可用 npm 依赖 / ESM / wasm；隔离等级降到进程级 |
| **声明式 UI** | 插件只能描述"要显示什么"（`WidgetSchema`），由**宿主用内置控件渲染**；插件**不能**注入 JSX / DOM / 脚本 |
| **`lpplugin://`** | 插件资源协议（照抄 `lpcover://`）→ `lpplugin://<pluginId>/<path>`；CSP 只在 `img-src` 放行 |
| **`hashes.json`** | 独立的 MD5 缓存文件（v1），按 `(size, mtime)` 失效；**不进 `library.json`** |
| **脏标志（dirty flag）** | 自动合集统一重算机制：写侧只置标志，读侧统一重算（REQ-15.7） |
| **反查表** | 落库 `evidence` 中文原文 → i18n key 的静态映射；未命中回退显示原文（§8.1.1） |
