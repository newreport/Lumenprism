# 棱光 · 阅读（Lumenprism）· 批次 7 增量架构设计

> **文档类型**：增量开发架构设计（不是从零设计）
> **编写人**：高见远（Gao）· 架构师
> **基线代码**：`H:\AICache\Lumenprism`（无 git 仓库，见 §0.3）
> **上游输入**：`docs/v6-increment-7-prd.md`、`.tmp/ARCH-INPUT.md`、`.tmp/MOBI-FULL-FINDINGS.md`、`.tmp/COMIC-MOBI-FINDINGS.md`
> **落盘时间**：批次 7 启动后第 1 天

---

## 0. 阅读指引与总纲

### 0.1 本批次 7 项需求编号（已裁定，全文档统一使用）

> **编号口径**：本批次占用 `REQ-16.x ~ REQ-21.x` 段位（`REQ-07.x` / `REQ-08.x` / `REQ-10.x` / `REQ-15.x` 已被 v6 批次占用）。
> 段位与子项的对应：REQ-16 = bat、REQ-17 = 书籍大小滑轮、REQ-18 = 封面尺寸模式、REQ-19 = MOBI 可读（1=小说型 / 2=漫画型）、REQ-20 = 文件夹卡随机封面、REQ-21 = 自动阅读定时。
> **本文档及 PRD 回填一律使用下表的子项编号**。

| 编号 | 需求 | 优先级 | 架构落点 |
|---|---|---|---|
| **REQ-16.1** | bat 启动/打包报错修复 | P0 | **已由主理人交付并验证**，本文只冻结防回归门 |
| **REQ-17.1** | 删除折叠三件套 → 书籍大小滑轮 | P0 | core 常量 + renderer 工具栏/网格 |
| **REQ-18.1** | 封面尺寸模式（uniform / firstPage） | P0 | core 判定 + renderer BookCard + 主进程封面元数据 |
| **REQ-19.1** | MOBI **小说型**可读 | P0 | `packages/core/src/novel/mobiNovel.ts` + `openNovel` 分支 |
| **REQ-19.2** | MOBI **漫画型**可读 | P0 | `packages/core/src/sources/mobiPageSource.ts` |
| **REQ-20.1** | 网格视图文件夹卡随机封面 | P1 | renderer `ShelfFolderCards` + core 稳定种子 |
| **REQ-21.1** | 自动阅读定时（0.1s 精度） | P1 | core 定时器状态机 + 三个阅读器 |

### 0.2 三层铁律（贯穿全文，违反即视为设计缺陷）

```
packages/core     —— 纯 TypeScript。零 DOM / 零 Node / 零 Electron。
                      宿主能力一律通过 Port（FileSystemProvider / RangeReader）注入。
apps/desktop/src/main     —— Electron 主进程。唯一能碰文件系统的地方。
apps/desktop/src/renderer —— React 渲染进程。唯一能碰 DOM 的地方。
```

**推论（本批次强制）**：

1. MOBI 解析**全部**落在 `packages/core/src/`，且**不得出现 `import 'node:fs'`**（已核实：`packages/core/package.json` 依赖仅 `fflate`；`grep -rn "node:fs|readFile" packages/core/src/` 零命中）。
2. 所有「可被 `tools/verify-*.ts` 直接断言的算法」必须下沉 core。
3. 所有「读文件、算缓存」留在主进程；所有「呈现」留在渲染层。
4. 新增设置项必须**同时改三处**：`main/store/settingsStore.ts` 的 `AppSettings`、默认值、`oneOf`/校验；`shared/ipc.ts` 的 `AppSettingsPayload`；`main/ipc.ts` 的 `IPC.settingsSet` **逐字段白名单**。漏第三处 → 渲染层写入被**静默丢弃**（改了不生效、无报错、无日志）。

### 0.3 无 git 仓库 ⇒ 删除类改动必须给精确清单

`git status` 报 `not a git repository`。本批次包含**大规模删除**（REQ-17.1 删掉折叠三件套）。

**强制流程**：

1. 动手前先执行手工备份（§9.0），把受影响文件复制到 `.tmp/rollback-b7/`。
2. §9 任务列表里每一个删除任务都附**精确到「文件 + 符号 + 行号」**的删除清单。
3. 每个删除任务的「完成判据」里包含一条**回滚演练**：确认 `.tmp/rollback-b7/` 里有对应原文件，且工程师能说出「若要恢复，复制哪个文件回去」。

### 0.4 目录

1. [总体方案](#1-总体方案)
2. [需求逐项设计](#2-需求逐项设计)
3. [文件清单](#3-文件清单)
4. [core API 契约](#4-core-api-契约)
5. [数据模型与迁移](#5-数据模型与迁移)
6. [MOBI 解析规格](#6-mobi-解析规格)
7. [UI 组件改动点与 DOM 钩子](#7-ui-组件改动点与-dom-钩子)
8. [时序图](#8-时序图)
9. [任务列表](#9-任务列表)
10. [验收方案](#10-验收方案)
11. [共享知识](#11-共享知识)
12. [待明确事项](#12-待明确事项)

---

## 1. 总体方案

### 1.1 实现思路

本批次 7 项需求在架构上归为**三条主线**，彼此正交，可并行推进：

```
主线 A（清理 + 重做书架视觉）  REQ-17.1 书籍大小滑轮
                             REQ-18.1 封面尺寸模式
                             REQ-20.1 文件夹卡随机封面
   → 共用：core 新增「书架布局参数」纯函数模块 + renderer 三处 grid 常量统一

主线 B（MOBI 支持）            REQ-19.1 小说型
                             REQ-19.2 漫画型
   → 共用：core 新增 MOBI 容器解析内核 + 类型嗅探器；主进程接入两条既有管线

主线 C（自动阅读）            REQ-21.1
   → 独立：core 新增定时状态机；renderer 三个阅读器接入
```

### 1.2 关键取舍（6 条）

| # | 取舍 | 决策 | 理由 |
|---|---|---|---|
| T1 | 书籍大小滑轮存 `settings.json` 还是内存态？ | **存 `settings.json`（新键 `shelfCardScale`）** | 与现有 `comicDirection`/`continuousScope` 一致；用户期望「拖动后记住」 |
| T2 | 封面比例存哪？ | **存 `library.json` 的 book 条目**（新字段 `coverAspect`，见 §5.3） | 不新增文件、不新增 IO；`library.json` 本来就每本存元数据 |
| T3 | 封面比例何时算？ | **懒算 + 幂等缓存**：读到封面缓存时算一次并落盘；未命中先给默认 2:3 | 存量 4214 本不能全量重扫（§5.3） |
| T4 | MOBI 类型判定（小说 vs 漫画） | **按内容嗅探，不按路径/扩展名/图片数** | 「昨日之歌」在 `mh\` 目录但实际是日文小说（`.tmp/MOBI-FULL-FINDINGS.md` §2.1 已证实） |
| T5 | 文件夹卡随机封面如何「每次进度时随机」 | **`seed = hash(目录路径) ⊕ progressVersion`**，不是每次渲染重掷 | 否则每帧闪烁（§2.6） |
| T6 | 自动阅读用 `setInterval` 还是 `setTimeout` 链？ | **`setTimeout` 链**（每次触发后重排） | 避免长任务漂移累积；用户手动操作时可立即取消（§2.7） |

### 1.3 四个冲突点的显式处理

#### 冲突 1 · 删除折叠三件套 vs 存量 `settings.json` 里的 `groupCollapse` / `expandMode`

**问题**：`settings.json` 已有落盘字段（`settingsStore.ts` `AppSettings.groupCollapse` L122、`expandMode` L124）。删代码后老档案里这两个键仍在。

**决策**：**代码不再认识这两个键，但也不主动删它们**。

- `sanitizeSettings()` 移除对这两个键的读取分支 → 老档案里的键被**静默忽略**（不是报错）。
- **不**做「读到就删」的迁移写盘：那会在每次启动时改写用户的 `settings.json`，制造无谓的磁盘写入与潜在的并发写冲突。
- 与 store 既有约定一致：**「不认识的值就退回默认，不猜、不报错」**（同 `oneOf()` 语义）。
- 代价：`settings.json` 里会残留两个孤儿键（体积可忽略）。**待定**（§12-9）：是否在下一批次加一次性清理。建议默认「不清理」。

**落点**：`apps/desktop/src/main/store/settingsStore.ts` · `sanitizeSettings()`（L236–264）—— 只删 L260–261 两行，**不加**任何删除逻辑。

#### 冲突 2 · 推翻 REQ-02.7（`ShelfFolderCards` 的 `<img>` 数必须为 0）

**REQ-02.7 原文**（`ShelfFolderCards.tsx` 文件头 L1–13）：

> **REQ-02.7：本组件渲染出的 `<img>` 数量必须为 0。** 目录图标一律用内联 SVG……目录层的封面缩略图既没有意义，又会把「目录卡片」变成「书卡片」的视觉噪音。

**现在为什么值得推翻**：

1. **用户明确要求**（需求原文：「在网格显示时，要在文件夹上显示文件夹里随机几本的漫画或小说封面」）。用户是最高裁判。
2. REQ-02.7 的原始理由是「目录层的封面缩略图**既没有意义**」—— 这个理由在「随机抽 3 本真实封面」的前提下**不再成立**：它不再是「拿一本书的封面冒充目录」，而是「展示该目录的**内容预览**」，语义上更接近「目录卡 = 该目录的缩略图集」。
3. 用户还要求「**没有漫画就无图**」—— 这正好保留了 REQ-02.7 的**降级形态**：无漫画时目录卡仍是纯图标卡，视觉噪音不增。

**决策**：**有条件推翻**。

| 条件 | 行为 |
|---|---|
| 设置项 `folderCardCover` = 开（默认）**且** 该目录内**至少 1 本可出图的漫画** | 渲染 **3 张** `<img>`（随机、稳定种子） |
| 设置项 = 关，**或** 该目录内无漫画/无封面 | 渲染 **0 张** `<img>`（完全退回 REQ-02.7 原形态，图标用内联 SVG） |

**必须同步修改的 QA 断言**（否则 QA 必挂）：

- `tools/qa-harness6.cjs`：`PENDING_ASSERTIONS` 中 `name: '目录卡内不出现缩略图（img 数为 0）'`（L322–327），以及实际断言块：

  ```js
  const folderImgCount = await nativeEval(wc, `
    return [...document.querySelectorAll('[data-testid="folder-card"]')]
      .reduce((total, card) => total + card.querySelectorAll('img').length, 0)
  `)
  check('目录卡内不渲染缩略图（img 数为 0）', folderImgCount === 0, `${folderImgCount} 个 img`)
  ```

  → 改为**双态断言**：无漫画目录 ⇒ `img` 数为 0；含漫画目录 ⇒ `img` 数 ≤ 3 且 > 0。断言文案改为 `目录卡缩略图数量符合封面开关与内容`。

**决策记录在案**：REQ-02.7 的**精神**（目录卡 ≠ 书卡）通过「≤3 张 + 无图降级 + 点卡片仍进目录」保留；**形式**（img 数必须为 0）被本批次需求显式推翻。

#### 冲突 3 · 「每次进度时随机」不能变成「每帧都在闪」

**问题**：需求原文「每次进度时随机」。若在渲染函数里直接 `Math.random()` 选书，任何一次 re-render（滚动、hover、其它 state 变化）都会换一批封面 → 卡片封面疯狂闪烁。

**决策**：**稳定种子 + 进度版本号**。

```
seed(folderPath, progressVersion) = fnv1a32(folderPath) ⊕ fnv1a32(progressVersion)
选中集合 = 从「该目录内可出图的漫画」中，用 seed 派生的确定性序列取前 3 本
```

- `progressVersion` = **书库进度写入次数**（单调递增整数，见 §5.4）。
- 用户每读完/切一次进度 → `progressVersion` 递增 → 下次渲染时封面**换一批**（满足「每次进度时随机」）。
- 同一 `progressVersion` 下，无论 re-render 多少次，选中的书**完全相同**（不闪）。

**落点**：`packages/core/src/util/folderCovers.ts`（新增，纯 TS，可单测）。

#### 冲突 4 · 无 git 仓库下的删除风险

见 §0.3。补充：**本批次不引入 git**（用户没要求，且在无 remote 的情况下 `git init` 会带来新的 `.gitignore`/大文件误提交风险）。**待定**（§12-10）：是否值得 `git init` 做一次基线快照。建议默认「不」。

---

## 2. 需求逐项设计

### 2.1 REQ-16.1 · bat 修复（已交付，只冻结门）

**状态**：**已由主理人交付并验证**（LF-only 换行 + 3 行中文是根因）。

| 文件 | 交付内容 |
|---|---|
| `启动.bat` | 已转 CRLF、纯 ASCII（实测 CR=100 / LF=100，`grep -nP '[^\x00-\x7F]'` 零命中） |
| `打包.bat` | 已转 CRLF、纯 ASCII（CR=109 / LF=109）；末尾 `pause` 改三层守卫 |

`打包.bat` 三层守卫（现状，勿动）：

```bat
if defined LUMENPRISM_NO_PAUSE goto :eof
if defined CI goto :eof
mode con >nul 2>&1 || goto :eof
```

**本任务只做「防回归门」**（§9 T01）：

1. 新增 `tools/verify-bat.ts`：读两个 bat，断言
   - 文件字节中 **CR 出现次数 == LF 出现次数**（纯 CRLF，无 LF-only）
   - **无非 ASCII 字节**（`byte > 0x7F` 计数为 0）
   - `打包.bat` 含 `LUMENPRISM_NO_PAUSE` 与 `CI` 两个守卫字符串
2. `package.json` 加 `"verify:bat"`。
3. 纳入 QA 前置（`qa:ui` 之前跑）。

> **为什么单独用 verify 而不是放进 qa-harness**：bat 错误发生在 Electron 启动**之前**，QA harness 根本跑不起来 → 必须是独立的、能在无 GUI 环境跑的纯 Node 脚本。

### 2.2 REQ-17.1 · 删除折叠三件套 → 书籍大小滑轮

#### 2.2.1 目标形态

- 工具栏：横向滑轨 + 百分比文本，替代原「全部展开 / 全部收起」按钮位。
- 范围 **50% – 200%**，步进 **5%**，默认 **100%**。
- 持久化：`settings.json` 新键 `shelfCardScale`（number，百分数）。
- 影响 **网格视图**（`ShelfGrid`）与 **目录视图**（`ShelfFolderCards`）两处 `gridTemplateColumns`。
- **列表视图不受影响**。窄屏按同一百分比缩放，不设独立下限。

#### 2.2.2 删除清单（精确到文件 + 符号 + 行号）

> ⚠️ **无 git 保护**。动手前必须先做 §9.0 的备份。

| # | 文件 | 删除对象 | 行号（基线） |
|---|---|---|---|
| D1 | `packages/core/src/types.ts` | `GroupExpandMode` 类型定义 | L125–135 |
| D2 | `packages/core/src/index.ts` | 导出 `GroupExpandMode` 的语句（若有） | 导出清单内 |
| D3 | `packages/core/src/util/`（新文件 `shelfLayout.ts`） | — | 新增，见下 |
| D4 | `apps/desktop/src/main/store/settingsStore.ts` | `AppSettings.groupCollapse` 字段 | L122 |
| D5 | 同上 | `AppSettings.expandMode` 字段 | L124 |
| D6 | 同上 | `defaultSettings()` 里 `groupCollapse` / `expandMode` 默认值 | L151–152 |
| D7 | 同上 | `EXPAND_MODES` 常量（若在 store 内） | L55 |
| D8 | 同上 | `GROUP_COLLAPSE_MAX_KEYS` 常量 | L82 |
| D9 | 同上 | `sanitizeCollapseMap()` 整个函数 | L216–233 |
| D10 | 同上 | `sanitizeSettings()` 中 `groupCollapse` / `expandMode` 两行 | L260–261 |
| D11 | `apps/desktop/src/shared/ipc.ts` | `AppSettingsPayload.groupCollapse` / `.expandMode` | 同名字段 |
| D12 | 同上 | `GroupExpandMode` 的 import / re-export | import 段 |
| D13 | `apps/desktop/src/main/ipc.ts` | `IPC.settingsSet` 白名单里 `groupCollapse` / `expandMode` 两行 | L589–592 |
| D14 | `apps/desktop/src/renderer/src/store/appStore.ts` | state 字段 `groupCollapse` / `expandMode` | L124 / L126 |
| D15 | 同上 | state 初值 | L383–384 |
| D16 | 同上 | `load()` 里从 settings 灌入的两行 | L421–422 |
| D17 | `apps/desktop/src/renderer/src/lib/groupCollapse.ts` | **整文件删除**（209 行） | 全文件 |
| D18 | `apps/desktop/src/renderer/src/components/Toolbar.tsx` | `EXPAND_MODES` 常量 | L64–68 |
| D19 | 同上 | props：`expandMode` / `onExpandModeChange` / `onExpandAll` / `onCollapseAll` / `showGroupControls` | L110–124 |
| D20 | 同上 | `LAYOUTS`（若含折叠模式项） | L58–61 |
| D21 | 同上 | UI 区块：下拉 `data-testid="expand-mode"`、`expand-all`、`collapse-all` | L358–410 |
| D22 | `apps/desktop/src/renderer/src/App.tsx` | `groupFull` state | L177 |
| D23 | 同上 | `groupState` memo | L269–272 |
| D24 | 同上 | `handleToggleCollapse` / `handleToggleFull` | L280–295 |
| D25 | 同上 | `handleExpandAll` / `handleCollapseAll` / `handleExpandModeChange` | L297–321 |
| D26 | 同上 | 「换源/换视图清空 groupFull」effect | L341–343 |
| D27 | 同上 | `Toolbar` 接线（5 个 props） | L700–706 |
| D28 | 同上 | `ShelfGrid` 接线（`groupState` / `onToggleCollapse` / `onToggleFull`） | L745–747 |
| D29 | `apps/desktop/src/renderer/src/components/ShelfGrid.tsx` | `groupState` 相关 props、`effectiveGroupState()` | L429–437 |
| D30 | 同上 | `plans`（折叠预算计算） | L440–448 |
| D31 | 同上 | `SectionHeader` 内的折叠按钮（`data-testid="group-toggle"` + `data-full`） | L194–324 内 |
| D32 | 同上 | `SectionBlock` 的「折叠 = 卸载（返回 null）」分支 | L529–636 内 |
| D33 | `apps/desktop/src/renderer/src/components/Toolbar.tsx` | `data-testid="layout-toggle"` **保留**（与折叠无关） | L228 |
| D34 | `apps/desktop/src/renderer/src/App.tsx` | `SKELETON_GRID` 里写死的 `minmax(158px, 1fr)` → **改为引用新常量** | L65–69 |

#### 2.2.3 同步必须处理的**下游依赖**（不处理则编译/QA 立刻失败）

| 文件 | 依赖内容 | 处理方式 |
|---|---|---|
| `tools/verify-v6.ts` | **G 组**（L1085–1173）测 `sanitizeCollapseMap` 清洗；**H 组**（L1175–1330）测 `planSections` / `toggleCollapse` / `toggleFull` | **删除 G 组与 H 组**，替换为新组「书架布局参数」测试（见 §10.1 `verify:v7`） |
| `tools/qa-harness6.cjs` | `HEADERS_EXPRESSION` 读 `data-collapsed` / `aria-expanded` / `data-full`（L759–775）；`toggleGroupByName`（L787–800）；`clickTestId('collapse-all')`（L1061、L2456）；`clickTestId('expand-all')`（L1077、L1118、L1228、L2285、L2477）；`[data-testid="expand-mode"] button[data-mode="partial"]`（L1145）；`[data-testid="group-toggle"]`（L1189） | **全部删除或改写**为滑轮断言（见 §10.2） |
| `apps/desktop/src/renderer/src/components/ShelfGrid.tsx` | `planSections` 预算机制被折叠逻辑占用 | 删除后**保留**分批渲染预算（`PAGE_SIZE = 120` L122 / `NEAR_BOTTOM_PX = 600` L123），改为「所有分组平铺，超预算时按顺序追加」 |

#### 2.2.4 新增 core 纯函数（书籍大小 → 网格列宽）

**新增文件**：`packages/core/src/util/shelfLayout.ts`

```ts
// packages/core/src/util/shelfLayout.ts

/** 书籍大小滑轮范围（百分比）。UI 与存盘共用同一来源。 */
export const SHELF_SCALE_MIN = 50
export const SHELF_SCALE_MAX = 200
export const SHELF_SCALE_STEP = 5
export const SHELF_SCALE_DEFAULT = 100

/** 网格卡片基准宽度（百分比 100% 时）。 */
export const SHELF_CARD_BASE_PX = 158
export const SHELF_CARD_NARROW_BASE_PX = 116
export const SHELF_CARD_FOLDER_BASE_PX = 158
export const SHELF_CARD_FOLDER_NARROW_BASE_PX = 136

/** 夹紧到合法区间并对齐到步进。越界夹紧，不退默认（与 clampNumber 同语义）。 */
export function clampShelfScale(value: number): number

/** 由缩放百分比算出 CSS minmax() 基准宽度（px，整数）。 */
export function shelfCardWidthPx(scalePercent: number, narrow: boolean): number

/** 网格 gap 也随缩放微调（保持视觉密度），返回整数 px。 */
export function shelfGridGapPx(scalePercent: number, narrow: boolean): number
```

**关键约束**（照 `packages/core/src/util/readingLimits.ts` 的既有范式 —— 该文件注释明确「区间必须放 core，否则 UI 与存盘会出现看不见的死区」）：

- 区间常量**只能**在 core 定义一次。renderer 与主进程都从 `@reader/core` import。
- `clampShelfScale` 的语义 = **夹紧**（越界夹到边界），**不是**退回默认值。这与 `clampNumber` 一致、与 `oneOf` 不同（后者用于枚举）。
- 步进对齐：夹紧后再对齐到 5 的倍数（向下取整，避免超出用户意图）。

#### 2.2.5 UI 形态

**Toolbar 新增**（替换 D21 删除的区块）：

```tsx
// 位置：原「全部展开/全部收起」按钮位
<div data-testid="shelf-scale">
  <input
    type="range"
    min={SHELF_SCALE_MIN}
    max={SHELF_SCALE_MAX}
    step={SHELF_SCALE_STEP}
    value={scale}
    onChange={...}
    data-lp-toolbar-scale
    aria-label={t('toolbar.shelfScale')}
  />
  <span data-testid="shelf-scale-value" data-lp-toolbar-scale-value>
    {scale}%
  </span>
</div>
```

**DOM 钩子命名**（沿用 `data-lp-<component>-<attr>`）：

| 钩子 | 挂在哪 | 值 |
|---|---|---|
| `data-lp-toolbar-scale` | `<input type=range>` | — |
| `data-lp-toolbar-scale-value` | 百分比文本 | `100`（**纯数字**，不带 `%`，QA 直接读原始数值） |

> **约定**：QA 断言一律读**原始数值**挂 `data-*`，不解析中文文案（沿用 `data-lp-comic-page-count` 等既有做法）。

**接线**：`App.tsx` 中 `Toolbar` 的 5 个折叠 props 换成 `shelfScale` / `onShelfScaleChange`。

**三处 grid 常量统一**（这是本项最容易漏的地方）：

| 位置 | 现状 | 改为 |
|---|---|---|
| `ShelfGrid.tsx` `GRID_STYLE` | L91–95 `repeat(auto-fill, minmax(158px, 1fr))`，gap 20 | `minmax(${shelfCardWidthPx(scale, false)}px, 1fr)`，gap `shelfGridGapPx(scale, false)` |
| `ShelfGrid.tsx` `NARROW_GRID_STYLE` | L104–108 116px，gap 12 | 同上，`narrow=true` |
| `ShelfFolderCards.tsx` `GRID_STYLE` | L39–43 158px | `minmax(${shelfCardWidthPx(scale, false)}px, 1fr)` |
| `ShelfFolderCards.tsx` `NARROW_GRID_STYLE` | L50–54 136px | 同上 |
| `App.tsx` `SKELETON_GRID` | L65–69 写死 158px | 引用同一常量 |

> **注意**：`ShelfFolderCards` 的基准是 158/136，与 `ShelfGrid` 的 158/116 **不同**。core 侧用**两个独立常量**表达（`SHELF_CARD_BASE_PX` / `SHELF_CARD_FOLDER_BASE_PX`），不要合并成一个 —— 否则会把目录卡的视觉尺寸改掉。

#### 2.2.6 数据流

```
用户拖动滑轮
  → Toolbar onChange
  → App.tsx setShelfScale（本地 state，立即生效）
  → appStore.updateSettings({ shelfCardScale })   （落盘，150ms 防抖）
  → ShelfGrid / ShelfFolderCards 收到 scale prop
  → shelfCardWidthPx(scale) → gridTemplateColumns
```

### 2.3 REQ-18.1 · 封面尺寸模式

#### 2.3.1 语义定义

| 模式 | 值 | 行为 |
|---|---|---|
| 统一大小 | `'uniform'`（默认） | 所有书卡封面统一 `aspect-[2/3]`（保持现状） |
| 按第一页大小 | `'firstPage'` | 每本书按**其第一页/首页图的原始宽高比**渲染封面容器高度 |

#### 2.3.2 「第一页」的来源（三条路径，统一到一处）

| 书籍类型 | 第一页来源 | 已有实现 |
|---|---|---|
| 文件夹型漫画 | 目录内按 `natCompare` 排序的第一张图（**不能用 `localeCompare`** —— 「第十页」会排到「第一页」前） | `main/covers/firstPage.ts` `extractFirstPage()` |
| EPUB | 第一章首个 `<img>` | `main/covers/coverService.ts` `extract()` |
| 图片文件 | 该图片自身 | 同上 |
| ZIP/CBZ 漫画 | ZIP 内第一张图 | 同上 |
| **MOBI 漫画型** | 正文 HTML 中第一个 `<img recindex>` 指向的记录 | **本批次新增** |

**统一抽象**：新增 core 侧纯函数 `coverAspectOf(input)`，输入一个「候选来源描述」，输出 `number | null`（宽/高）。

```ts
// packages/core/src/util/coverAspect.ts

export const DEFAULT_COVER_ASPECT = 2 / 3   // 与现有 aspect-[2/3] 一致

export interface CoverAspectInput {
  /** 已知的图片字节（可选）。有则直接算。 */
  bytes?: Uint8Array
  /** 已知宽高（可选）。 */
  width?: number
  height?: number
  /** 由主进程注入的探测函数（core 不碰文件系统）。 */
  probe?: (bytes: Uint8Array) => { width: number; height: number } | null
}

export interface CoverAspectResult {
  /** 宽 / 高。取不到时为 null。 */
  aspect: number | null
  /** 是否走了兜底。 */
  fallback: boolean
  /** 判定依据，写进 library.json 便于排查。 */
  source: 'bytes' | 'dims' | 'probe' | 'default'
}

export function computeCoverAspect(input: CoverAspectInput): CoverAspectResult
export function isPlausibleAspect(aspect: number): boolean   // 排除 0 / 负数 / NaN / 极端值
```

**图片尺寸探测**：
- **不能**用 `node:fs` + 图片库（core 零 Node）。
- 方案：主进程用 Electron 的 `nativeImage`（`nativeImage.createFromBuffer(bytes).getSize()`）探测 → 传给 core 的 `computeCoverAspect` 的 `width/height` 字段。
- **降级**：探测失败 → `aspect = null` → 渲染层用 `DEFAULT_COVER_ASPECT`（2:3）。

#### 2.3.3 比例存哪里（REQ 明确要我定）

**决策：存 `library.json` 的 book 条目，新增字段 `coverAspect?: number`。**

理由：

1. **不新增文件**：独立 meta 文件要多一次 IO（打开/读/解析/写），而 `library.json` 本来就要加载。
2. **不污染 `settings.json`**：比例是**每本书**的属性，不是用户偏好。
3. **天然随书库走**：备份/迁移 `library.json` 即带走比例。
4. `library.json` 已经有每本书的 `id`/`format`/`cover` 等字段，扩展成本低。

**代价**：书库变大。4214 本 × 8 字节 ≈ 34 KB（可忽略）。

**schema 版本**：`library.json` 的 `SNAPSHOT_VERSION` 从 **5 → 6**（`apps/desktop/src/main/store/libraryStore.ts`）。

**存量 4214 本怎么办 —— 懒算策略**（关键设计）：

```
启动 → 加载 library.json（schema v6，存量条目没有 coverAspect 字段）
  → 书库列表渲染
    → uniform 模式：完全不需要 coverAspect（零成本）
    → firstPage 模式：
        → BookCard 发现 book.coverAspect == null
          → 发起 covers.ensure(bookId) 之外的额外请求：covers.aspect(bookId)
            → 主进程：读缓存封面（400px JPEG）→ nativeImage 探测 → 返回 {width,height}
              → 若缓存未命中：走既有 extractFirstPage(book) 路径取第一页 → 探测
            → 渲染层算 aspect → 回写 appStore → 落盘 library.json（防抖）
        → 期间用 DEFAULT_COVER_ASPECT 占位
```

**布局不跳动的保证**：

- 封面容器用 `aspect-ratio` CSS 属性（`style={{ aspectRatio: aspect }}`）而不是固定 `height`。
- 未拿到比例前用 `aspectRatio: DEFAULT_COVER_ASPECT` 占位 → **容器高度已经是最终高度**，拿到真实比例后只改宽高比，**不会推挤下方内容**（因为 grid 行高由容器决定，比例变化只影响该卡片自身高度；同行的其它卡片高度由 grid row 统一，视觉抖动 ≤ 一行）。
- **待定**（§12-6）：是否要「先按 2:3 渲染，拿到比例后用 CSS transition 平滑过渡」以彻底消除跳动。建议默认「加 120ms 过渡」。

#### 2.3.4 设置项（settings 三处必改）

新增键 `coverSizeMode: 'uniform' | 'firstPage'`，默认 `'uniform'`。

| 位置 | 改法 |
|---|---|
| `main/store/settingsStore.ts` | `AppSettings` 加 `coverSizeMode: 'uniform' | 'firstPage'`；`defaultSettings()` 加 `coverSizeMode: 'uniform'`；`sanitizeSettings()` 加 `coverSizeMode: oneOf(raw.coverSizeMode, ['uniform', 'firstPage'], 'uniform')` |
| `shared/ipc.ts` | `AppSettingsPayload` 加同名字段 + 同类型 |
| `main/ipc.ts` | `IPC.settingsSet` 白名单加 `coverSizeMode`（**漏了会被静默丢弃**） |

> **枚举清洗用 `oneOf(value, allowed, fallback)`**（store 既有约定）：不认识的值 → 退回默认，**不猜、不报错**。这同时解决了「老档案里存了脏值」的兼容。

### 2.4 REQ-19.1 / REQ-19.2 · MOBI 可读

> 详细规格见 §6。本节只讲架构落点。

#### 2.4.1 落点

```
packages/core/src/mobi/
  ├── container.ts        —— PalmDB 容器解析（记录表、header、EXTH）  【纯 TS】
  ├── palmdoc.ts         —— PalmDOC LZ77 解压                          【纯 TS】
  ├── huffcdic.ts        —— HUFF/CDIC 解压（compression=17480）        【纯 TS，本批次可选】
  ├── detect.ts          —— 类型嗅探（小说型 vs 漫画型）                【纯 TS】
  ├── text.ts            —— 文本记录抽取 → 合并成完整 HTML            【纯 TS】
  └── types.ts           —— MOBI 专用类型                              【纯 TS】

packages/core/src/sources/mobiPageSource.ts   —— 漫画型 PageSource 实现  【纯 TS】
packages/core/src/novel/mobiNovel.ts           —— 小说型 NovelSource 实现  【纯 TS】
```

**全部零 Node / 零 DOM / 零 Electron**，只用 `packages/core/src/provider.ts` 的 `RangeReader`。

#### 2.4.2 小说型接入既有统一入口

**不另起一套**。MOBI 小说型复用 `packages/core/src/novel/openNovel.ts`：

```ts
// packages/core/src/novel/openNovel.ts（改动）
export async function openNovelChecked(
  options: OpenNovelOptions
): Promise<NovelSource> {
  // ... 现有：PDF 魔数 → ZIP 魔数 → EPUB → 文本条目 → 扩展名兜底
  // ★ 新增：MOBI 魔数分支，必须插在「扩展名兜底」之前
  if (await isMobiContainer(options)) {
    return createMobiNovelSource(options)
  }
  // ...
}
```

**MOBI 的证据是 `creator` @ 0x40 == `'MOBI'`**（PalmDB 头，type @0x3C == `'BOOK'`），与现有「先查 PDF 魔数、再查 ZIP 魔数」的**基于证据而非扩展名**风格一致。

**MOBI 的 `id` 前缀**：`NovelChapterMeta.id` 注释写「EPUB 为 href，TXT/纯文本包为 `'txt:<offset>'`」。MOBI 小说型用**新前缀 `'mobi:<offset>'`**。

> **进度兼容性**：`progress.json` 存的是这个 id。MOBI 是新格式 → **无存量进度**，安全。
> 但「同一本书在 MOBI 支持前后 id 不一致会导致进度丢失」—— 因为 MOBI 支持前这类书**根本打不开**（显示「Kindle 私有格式」），不存在可保存的进度 ⇒ **不存在丢失场景**。此结论已核实，写入 §5.4。

#### 2.4.3 漫画型接入既有页源管线

```ts
// packages/core/src/sources/mobiPageSource.ts（新增）
export interface MobiPageSourceOptions {
  range: RangeReader
  size: number
  /** 嗅探结果：图片记录序号列表（已按页面顺序排好）。 */
  imageRecords: number[]
}

export function createMobiPageSource(
  options: MobiPageSourceOptions
): PageSource
```

对齐 `packages/core/src/provider.ts` 的 `PageSource` 契约（`pageCount` / `format` / `getPage(index)` / `warmup?(count)` / `close()`），与现有 `zipPageSource.ts` / `folderPageSource.ts` / `epubPageSource.ts` 同构。

主进程 `apps/desktop/src/main/library/readerService.ts` 的 `createEntry(book)`（L135–209）按 `book.format` 分派 → **新增 `mobi` 分支**。

#### 2.4.4 分类器与扫描器

| 文件 | 改动 |
|---|---|
| `packages/core/src/types.ts` | `BookFormat` 联合类型（L16–25）**新增 `'mobi'`** |
| `packages/core/src/novel/types.ts` | `NovelContainerFormat`（`'epub' \| 'txt' \| 'zip' \| 'unknown'`）**新增 `'mobi'`** |
| `packages/core/src/classify/bookClassifier.ts` | `sniffMagic()`（L59–92）新增 MOBI 魔数；新增 MOBI 分类分支 |
| `packages/core/src/index.ts` | 登记全部新增导出 |
| `apps/desktop/src/main/library/scanner.ts` | `CONTAINER_EXTENSIONS`（L57）加 `'mobi'`；**删除** `UNSUPPORTED_CONTAINER_EXTENSIONS` 里的 `'mobi'`（L67）；**删除** `unsupportedEvidence()` 中返回「Kindle 私有格式，请用 Calibre 转为 EPUB」的分支（L128–130）；`CLASSIFIER_VERSION` 从 **4 → 5** |
| `apps/desktop/src/renderer/src/lib/format.ts` | `formatFormat()` 新增 `'mobi'` → 「MOBI」中文 case |

> ★ **`CLASSIFIER_VERSION` 必须 +1**（4 → 5）。改动识别规则后若不 +1，`staleSources()`（scanner.ts L53–55）不会把旧库里的 MOBI 条目标记为过期 → 这些书会**永远停留在「Kindle 私有格式」的错误结论**。这是 REQ-19.1/16.5 最容易漏的一步。

### 2.5 REQ-19.2 的一个关键事实修正（重要）

`.tmp/MOBI-FULL-FINDINGS.md` §2.1 与 §2.2 指出：

- 「昨日之歌」这批 `.mobi`（`D:\library\mh\[完结][冬目景]昨日之歌`）**实际是日文小说的 Kindle 转换版**，不是漫画：
  - rec10 = KF8 骨架，含 **228 个目录项**（`第 001 頁` … `第 228 頁`）
  - HTML 里只引用了 **5 张图**，但文件里有 **230 张 JPEG**
  - 正文主体在 KF8 的 section 流里
- MOBI 文本里非 ASCII 是 **Latin-1 变体编码**（UTF-8 被压成单字节）；`<img>` 的属性名实测为 **`cindex=`**（`r`+`e` 被压成单字节 `0xF2`），**不是** `recindex=`。

**⇒ 产品含义**：MOBI 必须**同时支持两种形态**，且**类型判定必须按内容嗅探**（有 TOC/章节 → 小说；图片是主体且无章节 → 漫画），**不能**按「文件在 `mh` 目录」或「图片多」来判断。

> **本架构师实测复核结论**（见 §6.4，`.tmp/mobi-final-verified.cjs`）：
> 1. **解压后**（用本批次确定的正确解码算法）实测 M1 的 HTML 里是 **`recindex="00002"` … `recindex="00230"`**，共 **228 个**，**严格单调递增**（缺口仅 `77→79` 一处）。
> 2. 因此 **`cindex` 的结论需要修正**：`.tmp/MOBI-FULL-FINDINGS.md` 的 `cindex` 观察来自**未解压**的字节流；解压后属性名是 **`recindex`**。
> 3. `<img>` 出现顺序 **== 页面顺序**（已验证：228 个 recindex 严格递增，且按 `recindex` 升序对应的记录**全部是 JPEG 魔数 `FF D8`**）。
> 4. **`recindex` → 记录号的映射**：JPEG 记录从 **record 12** 开始（`firstImage = 11`），而 `recindex` 从 **2** 开始。实测差值恒为 **+10**：`record 号 = recindex + 10`，等价于 `record[firstImage + recindex - 1]`（`firstImage=11` → `11 + 2 - 1 = 12` ✓）。
>    - 该映射在 228 个引用上命中 **227 个**；唯一例外是最后一个 `recindex="00230"` → `record 240`（该记录不是 JPEG，而是 JPEG 记录序列在 `239→241→243` 处有跳跃导致）。
>    - ⇒ **实现必须用「按 recindex 升序建立 → 取第 k 张 JPEG 记录」的序号映射，而不是硬编码 +10 偏移**（§6.5）。
> 5. **S1（西尾维新）是小说型**：`<body><img recindex="00001"/>` + `<h1><b>你我的崩坏世界</b></h1>` + `<h2><b>西尾维新</b></h2>` + `<guide>` 含完整 TOC（`filepos` = 0 / 556 / 214498 / 219315 / 429033 / 431161 …）。

### 2.6 REQ-20.1 · 网格视图文件夹卡随机封面

#### 2.6.1 语义

- 随机 **3 本**。
- **只从组内漫画里挑**；组内无漫画 → **不显示图**（完全退回 REQ-02.7 原形态）。
- **稳定种子**：`seed = fnv1a32(folderPath) ⊕ fnv1a32(progressVersion)` → 同一进度版本下不闪。
- 建议设置页加「文件夹显示封面」开关（默认开）→ `settings.json` 新键 `folderCardCover: boolean`（默认 `true`）。
- 点卡片仍是进目录（不变）。

#### 2.6.2 core 纯函数

```ts
// packages/core/src/util/folderCovers.ts（新增）

/** 文件夹卡封面数量上限。 */
export const FOLDER_COVER_COUNT = 3

/** FNV-1a 32 位哈希（确定性，跨进程一致）。 */
export function fnv1a32(input: string): number

/**
 * 计算某目录应展示的封面书目。
 * @param folderPath 目录绝对路径（稳定标识）
 * @param progressVersion 进度版本号（单调递增）
 * @param candidates  该目录内「可出图的漫画」候选（bookId 数组，需已按稳定顺序排序）
 * @returns 最多 FOLDER_COVER_COUNT 个 bookId；无候选返回空数组
 */
export function pickFolderCovers(
  folderPath: string,
  progressVersion: number,
  candidates: string[]
): string[]
```

**算法**（确定性，无随机）：

```
seed = fnv1a32(folderPath) ^ fnv1a32(String(progressVersion))
若 candidates.length <= FOLDER_COVER_COUNT → 全取（并保持原顺序）
否则：
  用「线性同余 + 洗牌」从 candidates 中取 FOLDER_COVER_COUNT 个不重复项
  用 sort((a,b) => f(a) - f(b))，f(x) = fnv1a32(x + ':' + seed)
```

> **为什么不用 `Math.random()`**：不可测、不可重现、每帧会变。
> **为什么不用洗牌全排序**：成本 O(n log n) 且不必要；线性同余取模 + 去重足够，且对 n=几百的目录足够快。

#### 2.6.3 进度版本号从哪来

见 §5.4：`progressVersion` 由主进程在**每次进度写入**时递增，透传到渲染层。

#### 2.6.4 UI

`ShelfFolderCards.tsx` 的 `FolderCard` 组件：

```
<div data-testid="folder-card" data-dir={dir} data-layout={layout}
     data-count={count} data-bytes={bytes}
     data-lp-folder-card-has-cover={hasCover ? '1' : '0'}>
  {hasCover && coverIds.map(id => (
    <img key={id} src={lpcoverUrl(id)} alt="" data-lp-folder-card-cover={id} loading="lazy" />
  ))}
  {!hasCover && <FolderIconSvg />}   {/* 保留 REQ-02.7 的内联 SVG 图标 */}
</div>
```

**DOM 钩子**：

| 钩子 | 值 |
|---|---|
| `data-lp-folder-card-has-cover` | `'1'` / `'0'`（字符串，QA 直接读） |
| `data-lp-folder-card-cover` | 该 `<img>` 对应的 bookId |

**图片懒加载**：复用 `BookCard.tsx` 已有的 `IntersectionObserver` 模式（`rootMargin: '320px'`）—— 但目录卡自己实现一份轻量版（或抽成共享 hook `useLazyCover`）。**建议抽共享 hook**（避免两处逻辑漂移）。

### 2.7 REQ-21.1 · 自动阅读定时

#### 2.7.1 语义定义

| 载体 | 动作 | 默认 |
|---|---|---|
| 漫画（横向翻页） | 每 N 秒**翻一页** | N = 3.0s |
| 漫画（纵向滚动） | 每 N 秒**滚一屏** | N = 3.0s |
| 小说 | 每 N 秒**滚一屏**（0.9 × 视口高） | N = 5.0s |

> **待定**（§12-1、§12-2）：小说「滚动时间」的确切语义（滚一屏 vs 固定像素 vs 到章末跳下一章）。**默认建议「滚一屏（0.9× 视口高）」**——最符合「自动阅读」的直觉，且与已实现的 `APPEND_THRESHOLD_PX = 900` 阈值不冲突。

#### 2.7.2 精度 0.1s

- 存储单位：**毫秒整数**（`autoReadIntervalMs`），最小 **100ms**，最大 **600000ms**（10 分钟）。
- UI 输入：秒，**1 位小数**（`step=0.1`）。显示与输入用秒，存储用毫秒 → **避免浮点累积误差**。
- 定时器用 `setTimeout(fn, ms)` —— 浏览器 `setTimeout` 的最小精度通常是 1ms（嵌套超过 5 层后钳到 4ms），**0.1s 精度完全可达**。

#### 2.7.3 core 纯函数（状态机）

```ts
// packages/core/src/util/autoRead.ts（新增）

export const AUTO_READ_MIN_MS = 100
export const AUTO_READ_MAX_MS = 600_000
export const AUTO_READ_DEFAULT_MS = 3000
export const AUTO_READ_DEFAULT_NOVEL_MS = 5000

/** 夹紧 + 取整到 100ms。 */
export function clampAutoReadIntervalMs(value: number): number

/** 毫秒 → 显示秒（1 位小数）。 */
export function autoReadSeconds(ms: number): number

/** 显示秒 → 毫秒（防浮点：用 Math.round(sec*1000)）。 */
export function autoReadMsFromSeconds(seconds: number): number

/** 小说一屏滚动距离：视口高 × ratio，夹紧到 [120, 视口高]。 */
export function autoReadScrollStepPx(viewportHeight: number, ratio = 0.9): number

/** 状态机：给定「当前状态 + 事件」推出「下一状态 + 下一延迟」。纯函数，可单测。 */
export type AutoReadEvent =
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'tick' }
  | { type: 'user-interacted' }

export interface AutoReadState {
  running: boolean
  /** 已连续 tick 次数（用于「读完判定」）。 */
  ticks: number
}

export function nextAutoReadState(
  state: AutoReadState,
  event: AutoReadEvent,
  intervalMs: number
): AutoReadState
```

**状态机规则**：

| 事件 | 转移 |
|---|---|
| `start` | `running = true`，`ticks = 0` |
| `pause` | `running = false` |
| `tick` | `running` 才推进，`ticks += 1` |
| `user-interacted` | **`running = false`**（用户手动操作 ⇒ 立即暂停） |

> **「用户手动操作 ⇒ 立即暂停」是硬需求**（需求原文「在读书时可以设置翻页时间/滚动时间」+ 交互常识）。否则自动阅读会跟用户抢控制权。
> **待定**（§12-3）：暂停后是否自动恢复？建议默认「**不自动恢复**，用户手动重新开启」。

#### 2.7.4 三个阅读器各自的接入

| 阅读器 | 已有句柄 | 接入方式 |
|---|---|---|
| `ComicPagerReader.tsx` | `turn(step)`（L359–374）、`useImperativeHandle` 暴露 `next/prev/goTo`（L376–384） | `next()` 翻页 |
| `ComicScrollReader.tsx` | `useImperativeHandle` 的 `next/prev` = `virtualizer.scrollToIndex`（L510–518） | `next()` 滚到下一页（≈ 一屏） |
| `NovelReader.tsx` | **没有 next/prev 句柄**（1322 行，连续滚动） | **需新增**：`useImperativeHandle` 暴露 `scrollByStep(px)` |

**NovelReader 新增句柄（必须）**：

```ts
// apps/desktop/src/renderer/src/reader/NovelReader.tsx
useImperativeHandle(ref, () => ({
  next: () => scrollByStep(autoReadScrollStepPx(viewportH)),
  prev: () => scrollByStep(-autoReadScrollStepPx(viewportH)),
  goTo: (i: number) => scrollToChapter(i),
}), [...])
```

> **注意**：`NovelReader` 已有 `scrollRef`（L213）与 `handleScroll`（L637–666）。新增的 `scrollByStep` 必须是**程序化滚动**，且**不触发**「用户手动滚动 ⇒ 暂停」的判定（否则自动阅读会自己把自己暂停）。
> ⇒ **判据**：手动暂停用 `wheel` / `touchstart` / `keydown` / `pointerdown` 事件，**不用 `scroll` 事件**。这是本项最容易踩的坑。

#### 2.7.5 DOM 钩子

| 钩子 | 位置 | 值 |
|---|---|---|
| `data-lp-autoread-state` | 阅读器根容器 | `'running'` / `'paused'` / `'off'` |
| `data-lp-autoread-interval` | 同上 | 毫秒整数（**纯数字**） |
| `data-lp-autoread-ticks` | 同上 | 已 tick 次数（整数） |
| `data-lp-autoread-toggle` | 工具栏开关 | `'1'` / `'0'` |
| `data-lp-autoread-interval-input` | 工具栏输入框 | 秒（1 位小数，如 `3.0`） |

**新工具条位置**：阅读器工具条（`ReaderView.tsx`）。**不放设置页** —— 需求原文「在读书时可以设置翻页时间/滚动时间」⇒ 阅读中可达。

#### 2.7.6 设置项

`settings.json` 新增：

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `autoReadEnabled` | `boolean` | `false` | 全局开关 |
| `autoReadIntervalMs` | `number` | `3000` | 漫画间隔（ms） |
| `autoReadNovelIntervalMs` | `number` | `5000` | 小说间隔（ms） |

> 小说与漫画分开存，因为默认间隔不同（3s vs 5s），且语义不同（翻页 vs 滚动）。
> **待定**（§12-4）：是否只用一个键？建议默认「**分两个键**」。

**settings 三处必改**（同 §2.3.4）：`AppSettings` + `defaultSettings()` + `sanitizeSettings()`（布尔用 `typeof x === 'boolean' ? x : false`；数值用 `clampNumber`）。

---

## 3. 文件清单

> 路径相对 `H:\AICache\Lumenprism`。**「core」列 = 纯 TS（零 DOM/零 Node/零 Electron）；「main」= Electron 主进程；「renderer」= 渲染进程；「shared」= 双端共享类型；「tools」= 验证脚本。**

### 3.1 新增文件

| 路径 | core | 行数(估) | 职责 | 依赖 |
|---|:--:|:--:|---|---|
| `packages/core/src/mobi/container.ts` | ✅ | 260 | PalmDB 容器解析：记录表、MobiHeader、EXTH 解析、错误分类 | `provider.ts` |
| `packages/core/src/mobi/palmdoc.ts` | ✅ | 90 | PalmDOC LZ77 解压（严格对齐 calibre `palmdoc.c`） | — |
| `packages/core/src/mobi/huffcdic.ts` | ✅ | 220 | HUFF/CDIC 解压（compression=17480），本批次**可选** | `container.ts` |
| `packages/core/src/mobi/detect.ts` | ✅ | 140 | 类型嗅探：小说型 vs 漫画型 | `container.ts`、`palmdoc.ts` |
| `packages/core/src/mobi/text.ts` | ✅ | 120 | 文本记录抽取 → 合并完整 HTML → 抽 `<img recindex>` 序列 | `palmdoc.ts` |
| `packages/core/src/mobi/types.ts` | ✅ | 90 | MOBI 专用类型（`MobiHeader`/`MobiExth`/`MobiImageRef`/`MobiKind`） | — |
| `packages/core/src/sources/mobiPageSource.ts` | ✅ | 150 | 漫画型 `PageSource` 实现 | `mobi/*`、`provider.ts` |
| `packages/core/src/novel/mobiNovel.ts` | ✅ | 220 | 小说型 `NovelSource` 实现 | `mobi/*`、`novel/html.ts`、`novel/types.ts` |
| `packages/core/src/util/shelfLayout.ts` | ✅ | 80 | 书籍大小滑轮：区间常量 + 夹紧 + 列宽计算 | — |
| `packages/core/src/util/coverAspect.ts` | ✅ | 70 | 封面宽高比计算与兜底 | — |
| `packages/core/src/util/folderCovers.ts` | ✅ | 90 | 文件夹卡封面：稳定种子 + 确定性挑选 | — |
| `packages/core/src/util/autoRead.ts` | ✅ | 110 | 自动阅读：区间常量 + 状态机 + 滚动步长 | — |
| `tools/verify-mobi.ts` | — | 260 | MOBI 解析纯函数单测（core 侧，无需 Electron） | `@reader/core` |
| `tools/verify-bat.ts` | — | 70 | bat 纯 ASCII + CRLF 防回归 | — |
| `tools/verify-v7.ts` | — | 200 | 本批次新特性的 verify（滑轮/封面比例/文件夹种子/自动阅读） | `@reader/core` |
| `tools/qa-harness7.cjs` | — | 400 | GUI 冒烟（A 滑轮 / B 封面模式 / C 文件夹封面 / D 自动阅读） | — |

### 3.2 修改文件

| 路径 | core | 改动要点 | 依赖 |
|---|:--:|---|---|
| `packages/core/src/types.ts` | ✅ | 删 `GroupExpandMode`(L125–135)；`BookFormat` 加 `'mobi'` | — |
| `packages/core/src/index.ts` | ✅ | 登记全部新增导出；移除 `GroupExpandMode` | — |
| `packages/core/src/provider.ts` | ✅ | 无改动（复用 `RangeReader`/`PageSource`） | — |
| `packages/core/src/novel/openNovel.ts` | ✅ | 新增 MOBI 魔数分支（插在扩展名兜底之前） | `mobi/*`、`mobiNovel.ts` |
| `packages/core/src/novel/types.ts` | ✅ | `NovelContainerFormat` 加 `'mobi'` | — |
| `packages/core/src/classify/bookClassifier.ts` | ✅ | `sniffMagic` 加 MOBI；新增 MOBI 分类分支 | `mobi/detect.ts` |
| `packages/core/src/util/readingLimits.ts` | ✅ | 无改动（新增常量放各自独立文件，不污染本文件） | — |
| `apps/desktop/src/main/store/settingsStore.ts` | — | 删 `groupCollapse`/`expandMode` 及其常量与清洗；加 `shelfCardScale`/`coverSizeMode`/`folderCardCover`/`autoRead*` | — |
| `apps/desktop/src/main/library/scanner.ts` | — | `CONTAINER_EXTENSIONS` 加 `mobi`；删 `UNSUPPORTED_CONTAINER_EXTENSIONS` 的 `mobi`；删「Kindle 私有格式」文案；`CLASSIFIER_VERSION` 4→5 | — |
| `apps/desktop/src/main/library/readerService.ts` | — | `createEntry` 加 `mobi` 分支 → `createMobiPageSource` | `@reader/core` |
| `apps/desktop/src/main/library/novelService.ts` | — | **零改动**（`openNovel` 支持 MOBI 后自动生效） | — |
| `apps/desktop/src/main/covers/coverService.ts` | — | `extract()` 加 MOBI 分支；新增 `aspect(bookId)` 方法 | `@reader/core` |
| `apps/desktop/src/main/covers/firstPage.ts` | — | `extractFirstPage()` 加 MOBI 分支 | `@reader/core` |
| `apps/desktop/src/main/store/libraryStore.ts` | — | `SNAPSHOT_VERSION` 5→6；book 条目加 `coverAspect`；新增 `progressVersion` 维护 | — |
| `apps/desktop/src/main/ipc.ts` | — | `settingsSet` 白名单：删 2 项、加 5 项；新增 `covers.aspect` / `library.progressVersion` 通道 | `shared/ipc.ts` |
| `apps/desktop/src/main/index.ts` | — | 无改动（`lpcover://` 协议已支持按 bookId 取图） | — |
| `apps/desktop/src/shared/ipc.ts` | — | `AppSettingsPayload` 删 2 加 5；新增 `CoverAspectPayload`；`OpenBookResult` 加 mobi 分支 | — |
| `apps/desktop/src/preload/index.ts` | — | 新增 `coverAspect(bookId)` / `progressVersion()` 桥接 | `shared/ipc.ts` |
| `apps/desktop/src/renderer/src/store/appStore.ts` | — | 删 `groupCollapse`/`expandMode` state 与灌入；加 `shelfCardScale`/`coverSizeMode`/`folderCardCover`/`autoRead*`；新增 `coverAspectCache` | — |
| `apps/desktop/src/renderer/src/App.tsx` | — | 删折叠三件套（D22–D28）；加 `shelfScale` state 与接线；`SKELETON_GRID` 引用常量 | `@reader/core` |
| `apps/desktop/src/renderer/src/components/Toolbar.tsx` | — | 删折叠 UI（D18–D21）；加滑轮 | `@reader/core` |
| `apps/desktop/src/renderer/src/components/ShelfGrid.tsx` | — | 删折叠相关（D29–D32）；grid 常量改为动态 | `@reader/core` |
| `apps/desktop/src/renderer/src/components/ShelfFolderCards.tsx` | — | grid 常量动态；加封面渲染（**有条件推翻 REQ-02.7**） | `@reader/core` |
| `apps/desktop/src/renderer/src/components/BookCard.tsx` | — | 封面容器支持 `aspect-ratio` 动态；抽出 `useLazyCover` | — |
| `apps/desktop/src/renderer/src/SettingsView.tsx` | — | 「外观」区加封面尺寸模式 + 文件夹封面开关；「阅读」区加自动阅读默认值 | — |
| `apps/desktop/src/renderer/src/lib/format.ts` | — | `formatFormat()` 加 `'mobi'` | — |
| `apps/desktop/src/renderer/src/lib/groupCollapse.ts` | — | **整文件删除**（209 行） | — |
| `apps/desktop/src/renderer/src/reader/ReaderView.tsx` | — | 加自动阅读工具条 + 状态容器 | `@reader/core` |
| `apps/desktop/src/renderer/src/reader/ComicPagerReader.tsx` | — | 接受自动阅读驱动（已有 `next()`） | — |
| `apps/desktop/src/renderer/src/reader/ComicScrollReader.tsx` | — | 同上 | — |
| `apps/desktop/src/renderer/src/reader/NovelReader.tsx` | — | **新增 `useImperativeHandle` 暴露 `scrollByStep`** | `@reader/core` |
| `apps/desktop/src/renderer/src/reader/types.ts` | — | `ReaderHandle` 不变；新增 `AutoReadProps` | — |
| `tools/verify-v6.ts` | — | **删 G 组（L1085–1173）+ H 组（L1175–1330）** | — |
| `tools/qa-harness6.cjs` | — | 删折叠断言；改目录卡 img 计数断言为双态 | — |
| `package.json` | — | 加 `verify:bat` / `verify:mobi` / `verify:v7`；更新 `verify` 复合（**注意：复合脚本会被安全策略拦截，必须逐条单跑**） | — |

### 3.3 删除文件

| 路径 | 行数 | 理由 |
|---|:--:|---|
| `apps/desktop/src/renderer/src/lib/groupCollapse.ts` | 209 | REQ-17.1 删除折叠三件套 |

---

## 4. core API 契约

> 工程师可直接照抄的完整签名。**所有符号必须从 `packages/core/src/index.ts` 导出。**

### 4.1 书架布局（REQ-17.1）

```ts
// packages/core/src/util/shelfLayout.ts

export const SHELF_SCALE_MIN = 50
export const SHELF_SCALE_MAX = 200
export const SHELF_SCALE_STEP = 5
export const SHELF_SCALE_DEFAULT = 100

export const SHELF_CARD_BASE_PX = 158
export const SHELF_CARD_NARROW_BASE_PX = 116
export const SHELF_CARD_FOLDER_BASE_PX = 158
export const SHELF_CARD_FOLDER_NARROW_BASE_PX = 136

/** 夹紧到 [MIN, MAX] 并向下对齐到 STEP 的倍数。 */
export function clampShelfScale(value: number): number

/** 缩放百分比 → grid minmax() 基准宽度（px，正整数）。 */
export function shelfCardWidthPx(scalePercent: number, narrow: boolean): number

/** 缩放百分比 → grid gap（px，正整数）。 */
export function shelfGridGapPx(scalePercent: number, narrow: boolean): number
```

### 4.2 封面宽高比（REQ-18.1）

```ts
// packages/core/src/util/coverAspect.ts

export const DEFAULT_COVER_ASPECT = 2 / 3

export type CoverAspectSource = 'bytes' | 'dims' | 'probe' | 'default'

export interface CoverAspectInput {
  bytes?: Uint8Array
  width?: number
  height?: number
  probe?: (bytes: Uint8Array) => { width: number; height: number } | null
}

export interface CoverAspectResult {
  aspect: number | null
  fallback: boolean
  source: CoverAspectSource
}

export function computeCoverAspect(input: CoverAspectInput): CoverAspectResult
export function isPlausibleAspect(aspect: number): boolean
```

### 4.3 文件夹卡封面（REQ-20.1）

```ts
// packages/core/src/util/folderCovers.ts

export const FOLDER_COVER_COUNT = 3

export function fnv1a32(input: string): number

export function pickFolderCovers(
  folderPath: string,
  progressVersion: number,
  candidates: string[]
): string[]
```

### 4.4 自动阅读（REQ-21.1）

```ts
// packages/core/src/util/autoRead.ts

export const AUTO_READ_MIN_MS = 100
export const AUTO_READ_MAX_MS = 600_000
export const AUTO_READ_DEFAULT_MS = 3000
export const AUTO_READ_DEFAULT_NOVEL_MS = 5000

export function clampAutoReadIntervalMs(value: number): number
export function autoReadSeconds(ms: number): number
export function autoReadMsFromSeconds(seconds: number): number
export function autoReadScrollStepPx(viewportHeight: number, ratio?: number): number

export type AutoReadEvent =
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'tick' }
  | { type: 'user-interacted' }

export interface AutoReadState {
  running: boolean
  ticks: number
}

export function nextAutoReadState(
  state: AutoReadState,
  event: AutoReadEvent
): AutoReadState
```

### 4.5 MOBI（REQ-19.1 / 16.5）

```ts
// packages/core/src/mobi/types.ts

export type MobiKind = 'novel' | 'comic'

export interface MobiHeader {
  compression: number          // 1=无 2=PalmDOC 17480=HUFF/CDIC
  textLength: number           // 解压后总长度
  textRecordCount: number
  recordSize: number           // 通常 4096
  encryptionType: number       // !=0 ⇒ DRM
  mobiType: number
  textEncoding: number         // 1252 / 65001
  fileVersion: number
  headerLength: number
  firstImageIndex: number
  ncxIndex: number
  skeletonIndex: number
  extraDataFlags: number
  exthFlags: number
  fullNameOffset: number
  fullNameLength: number
}

export interface MobiExthEntry {
  type: number
  data: Uint8Array
}

export interface MobiContainer {
  kind: MobiKind
  header: MobiHeader
  /** 记录表：第 i 条记录的起始偏移。 */
  recordOffsets: number[]
  /** 文件总字节数。 */
  fileSize: number
  /** EXTH 解析结果（可能有封面偏移、作者、标题）。 */
  exth: Map<number, Uint8Array>
  /** 正文 HTML（已解压并按记录顺序合并）。 */
  html: string
  /** 正文里按出现顺序抽出的图片引用。 */
  images: MobiImageRef[]
  /** 章节切分结果（仅 novel 型）。 */
  chapters: { title: string; offset: number }[]
}

export interface MobiImageRef {
  /** HTML 中的 recindex 值。 */
  recindex: number
  /** 在 images 数组中的序号（0-based），== 页面顺序。 */
  pageIndex: number
  /** 对应的记录表下标（由图片记录序列推导，非 recindex 直接换算）。 */
  recordIndex: number
}

// packages/core/src/mobi/container.ts

/** 只读头部 + 记录表（不解压正文）。用于快速嗅探。 */
export async function readMobiHeader(
  range: RangeReader,
  size: number
): Promise<MobiHeader>

/** 魔数判定：PalmDB type=='BOOK' && creator=='MOBI'。 */
export async function isMobiContainer(
  range: RangeReader,
  size: number
): Promise<boolean>

/** 完整解析（含正文解压 + 类型嗅探）。 */
export async function parseMobi(
  range: RangeReader,
  size: number
): Promise<MobiContainer>

// packages/core/src/mobi/palmdoc.ts

/**
 * PalmDOC LZ77 解压。严格对齐 calibre `src/calibre/ebooks/compression/palmdoc.c`。
 * @param data 压缩数据
 * @param expectedSize 期望输出长度（用于预分配 + 尾部校验）
 */
export function decompressPalmDoc(
  data: Uint8Array,
  expectedSize: number
): Uint8Array

// packages/core/src/mobi/detect.ts

/**
 * 类型嗅探：**按内容**，不按路径/扩展名/图片数。
 * 规则：能切出 ≥2 个章节（有 TOC / guide / 标题结构）⇒ novel；否则 comic。
 */
export function detectMobiKind(
  html: string,
  imageCount: number
): MobiKind

// packages/core/src/mobi/text.ts

/** 抽取正文里所有 <img recindex="N">，按出现顺序返回。 */
export function extractMobiImageRefs(html: string): MobiImageRef[]

// packages/core/src/sources/mobiPageSource.ts

export interface MobiPageSourceOptions {
  range: RangeReader
  size: number
  /** 已按页面顺序排好的图片记录号。 */
  imageRecords: number[]
}

export function createMobiPageSource(
  options: MobiPageSourceOptions
): PageSource

// packages/core/src/novel/mobiNovel.ts

export interface MobiNovelOptions {
  name: string
  size: number
  range: RangeReader
}

export function createMobiNovelSource(
  options: MobiNovelOptions
): Promise<NovelSource>
```

---

## 5. 数据模型与迁移

### 5.1 `settings.json`（`SETTINGS_VERSION` 2 → **3**）

| 键 | 类型 | 默认 | 清洗方式 | 状态 |
|---|---|---|---|---|
| `shelfCardScale` | `number` | `100` | `clampNumber(v, 50, 200)` + 步进对齐 | **新增** |
| `coverSizeMode` | `'uniform' \| 'firstPage'` | `'uniform'` | `oneOf(v, ['uniform','firstPage'], 'uniform')` | **新增** |
| `folderCardCover` | `boolean` | `true` | `typeof v === 'boolean' ? v : true` | **新增** |
| `autoReadEnabled` | `boolean` | `false` | `typeof v === 'boolean' ? v : false` | **新增** |
| `autoReadIntervalMs` | `number` | `3000` | `clampNumber(v, 100, 600000)` | **新增** |
| `autoReadNovelIntervalMs` | `number` | `5000` | `clampNumber(v, 100, 600000)` | **新增** |
| `groupCollapse` | — | — | — | **删除**（老档案残留键静默忽略） |
| `expandMode` | — | — | — | **删除**（同上） |

**`SETTINGS_VERSION` 是否要升**：**升到 3**。理由：`SETTINGS_VERSION` 是 settings 结构的版本标识；新增 6 个键属于结构变化。落盘时 `saveNow()` 写 `version` 字段。**不升也不致命**（清洗逻辑不依赖版本），但升了更利于排查。**待定**（§12-8）：建议升。

**清洗语义**（严格沿用 store 既有约定）：

| 值类型 | 函数 | 语义 |
|---|---|---|
| 枚举 | `oneOf(value, allowed, fallback)` | 不认识 → 退回默认，**不猜、不报错** |
| 数值 | `clampNumber(v, min, max)` | 越界 → **夹紧**（不是退默认） |
| 布尔 | `typeof v === 'boolean' ? v : default` | 类型不符 → 退回默认 |

> ⚠️ **数值不是退回默认而是夹紧** —— 这条容易记混。`shelfCardScale: 999` → 夹到 200，**不是**回 100。

### 5.2 `settings.json` 写入路径（三处必改，缺一不可）

```
apps/desktop/src/main/store/settingsStore.ts
  ├─ AppSettings 接口         ← 加 6 个字段、删 2 个字段
  ├─ defaultSettings()        ← 加 6 个默认值
  └─ sanitizeSettings()       ← 加 6 行清洗、删 2 行
        ↓
apps/desktop/src/shared/ipc.ts
  └─ AppSettingsPayload       ← 逐字段一致（加 6 删 2）
        ↓
apps/desktop/src/main/ipc.ts
  └─ IPC.settingsSet handler  ← 逐字段白名单（加 6 删 2）
        ↓
apps/desktop/src/renderer/src/store/appStore.ts
  ├─ state 字段               ← 加 6 删 2
  ├─ 初值                     ← 加 6 删 2
  ├─ load() 灌入              ← 加 6 删 2
  └─ updateSettings(patch)    ← 不改（先改内存再落盘，失败不弹错）
```

> ⚠️ **主进程注释 L568–571 明文警告**：「这里漏一个字段 → 渲染层写入被**静默丢弃**（改了不生效）」。这是本批次最隐蔽的坑，`verify:v7` 必须有覆盖（§10.1 V7-3）。

### 5.3 `library.json`（`SNAPSHOT_VERSION` 5 → **6**）

**新增 book 条目字段**：

```ts
// apps/desktop/src/main/store/libraryStore.ts
export interface LibraryBookEntry {
  // ...既有字段
  /**
   * 封面宽高比（width / height）。
   * 缺失或 null ⇒ 未知，渲染层用 DEFAULT_COVER_ASPECT 占位。
   * 仅在 coverSizeMode === 'firstPage' 时有意义。
   */
  coverAspect?: number | null
}
```

**存量 4214 本的迁移策略 —— 懒算（不批量重扫）**：

| 阶段 | 动作 | 成本 |
|---|---|---|
| 加载 | 存量条目**没有** `coverAspect` → 视为 `null` | 0 |
| 渲染（uniform 模式） | 完全不需要 `coverAspect` | 0 |
| 渲染（firstPage 模式） | 某卡片 `coverAspect == null` → 请求 `covers.aspect(bookId)` | 按需 |
| 主进程 `covers.aspect(bookId)` | ① 读缓存封面（400px JPEG）→ `nativeImage` 探测；② 缓存未命中 → 走 `extractFirstPage(book)` 取第一页 → 探测 | 按需 |
| 回写 | 渲染层算得 `aspect` → `appStore` 更新 → `libraryStore` 落盘（**沿用 150ms 防抖**） | 摊薄 |

**为什么必须懒算**：4214 本全量重扫 = 4214 次文件读取 + 图片解码。远程源（WebDAV/SMB）下更是不可接受。而 `coverSizeMode` 默认是 `uniform` → **默认路径零成本**。

**不写 `library.json` 的替代方案已被否决**（独立 meta 文件）：理由见 §1.2 T2。

### 5.4 `progress.json`（`PROGRESS_VERSION` 1 → **1 不变**）

| 项 | 结论 |
|---|---|
| 现有结构 | 不变（`bookId` → `{ permille, chapterId?, ... }`） |
| MOBI 小说型的 `chapterId` | `'mobi:<offset>'` 新前缀。**无存量进度**（MOBI 支持前打不开）⇒ **不存在进度丢失** |
| MOBI 漫画型的进度 | 沿用 `permille`（0..1000，`packages/core/src/util/progress.ts`），**不引入新机制** |
| **新增**：`progressVersion` | 见下 |

**`progressVersion`（新概念）**：

```
progressVersion: number   // 单调递增整数，书库级
```

- 每次**主进程写入进度**（`libraryStore.saveProgress()`，L827–841）时 `progressVersion += 1`。
- 通过 IPC 暴露给渲染层（`shared/ipc.ts` 新增 `IPC.libraryProgressVersion`，`preload` 加 `progressVersion()` 桥接）。
- 渲染层在 `appStore` 持有，`ShelfFolderCards` 用它做稳定种子（§2.6.2）。
- **不持久化到 `progress.json`**（它不是阅读进度，是 UI 抖动种子）。**但每次启动后需要有一个确定的值** ⇒ **默认 0**，启动后首次写进度即变 1。这样「每次进度时随机」在单次会话内成立；跨会话封面可能与上次相同（可接受，且更稳定）。

> **待定**（§12-5）：`progressVersion` 是否要跨会话持久化？建议默认「**不持久化**」—— 跨会话保持同一批封面更符合「稳定」的直觉。

---

## 6. MOBI 解析规格

> 本节规格**全部来自实测**（`.tmp/mobi-final-verified.cjs` / `.tmp/mobi-decode-final.cjs` / `.tmp/mobi-recindex-map.cjs`）+ calibre 权威源码（`src/calibre/ebooks/mobi/reader/headers.py`、`src/calibre/ebooks/compression/palmdoc.c`、`format_docs/compression/palmdoc.txt`）。
> ⚠️ `.tmp/calibre-ref/` 目录**当前为空**，工程师需自行按 §6.1 的偏移表实现（不复制 calibre 代码 —— **GPLv3**，只能参考算法不能拷源码；详见 §12-7）。

### 6.1 容器结构（已实测确认）

**PalmDB 头（文件头，78 字节）**：

| 偏移 | 长度 | 内容 | 实测值 |
|---|---|---|---|
| 0x00 | 32 | name | `OPYHRWY`（被改写 ⇒ **书名必须用文件名**） |
| 0x3C | 4 | type | `BOOK` |
| 0x40 | 4 | creator | `MOBI` ← **MOBI 魔数证据** |
| 0x4C | 2 | numRecords (u16 BE) | S1=281 / M1=299 |
| **0x4E** | 8×n | **记录表**：offset u32 + attrs u8 + uid u24 | 见下 |

> ✅ **记录表基址 = 0x4E 已实测确认**（calibre `headers.py` `section_offset()` = `seek(78 + number*8)`，独立佐证）。
> ⚠️ 早期资料里的 **0x56 是错的** —— 实测 0x56 读出 `textLen=1816018024`（纯垃圾）。

**记录 0（PalmDOC 头 16B + MOBI 头）**：

| 相对偏移 | 长度 | 内容 | 实测 |
|---|---|---|---|
| +0x00 | 2 | compression u16 | 1=无 / 2=PalmDOC / **17480=HUFF/CDIC** |
| +0x04 | 4 | textLength u32（解压后总长） | S1=521097 / M1=24396 |
| +0x08 | 2 | textRecordCount u16 | S1=128 / M1=6 |
| +0x0A | 2 | recordSize u16 | 4096 |
| +0x0C | 2 | encryptionType u16 | 0（**≠0 ⇒ DRM，拒绝**） |
| +0x10 | 4 | `'MOBI'` 标识 | ✅ |
| +0x14 | 4 | headerLength u32 | 264 |
| +0x18 | 4 | mobiType u32 | 2（Mobipocket Book） |
| +0x1C | 4 | textEncoding u32 | 65001（UTF-8）/ 1252（CP1252） |
| +0x34 | 4 | fileVersion u32 | 6 |
| +0x5C | 4 | firstImageIndex u32 | S1=133 / M1=11 |
| +0x70 | 4 | exthFlags u32 | 2128 / 6232 |
| +0xE2 | 2 | extraDataFlags u16 | 0（**本批样本均为 0**） |
| +0xE4 | 4 | ncxIndex u32 | S1=130 / M1=8 |
| +0xEC | 4 | skeletonIndex u32 | 0xFFFFFFFF（**非 KF8**） |

**EXTH**：位于 record 0 的 `16 + headerLength` 处（calibre `headers.py`：`EXTHHeader(raw[16 + self.length :], ...)`）。`exthFlags & 0x40` 有效。常用 type：**201 = 封面偏移**、**202 = 缩略图偏移**、**100 = 作者**、**503 = 标题**。

### 6.2 PalmDOC LZ77 解压（★ 已锁定，权威）

**权威来源**：calibre `src/calibre/ebooks/compression/palmdoc.c` 的 `cpalmdoc_decompress()` + `format_docs/compression/palmdoc.txt`。

> ⚠️ **重要纠正**：`.tmp/MOBI-FINDINGS.md` 里的 `length=((b&0x7F)>>2)+3` / `dist=(((b&0x03)<<8)|c)+1` **是错的**（那是把 16 位字拆错位置的写法）。按它实现必然乱码。
> ⚠️ 另一处纠正：`b == 0` 是**单个零字节**，**不是 8 个零**。

**正确算法（严格按下表实现）**：

```
读 1 字节 c：
  0x01..0x08 → 从流中**原样拷贝 c 个字节**（不解释）
  0x00, 0x09..0x7F → **字面量**，输出 1 字节（c==0 ⇒ 输出一个 0x00）
  0xC0..0xFF → **字节对**：输出 ' ' 与 (c XOR 0x80) 两个字节
  0x80..0xBF → **长度-距离对**：
      再读 1 字节 c2，拼成 16 位大端 w = (c << 8) | c2
      item = w & 0x3FFF          （丢弃最高 2 位 '10'）
      distance = item >> 3       （11 bit，0..2047）
      length   = (item & 7) + 3  （3 bit ⇒ 3..10）
      从当前输出位置**往回 distance** 处**逐字节**拷贝 length 个字节
      （允许自重叠：out[o] = out[o - distance]，o 递增）
```

**等价 16 位字表述**（calibre 压缩端的逆运算，`compress_doc`：`code = 0x8000 + ((m<<3) & 0x3FF8) + (n-3)`）：

```
length   = (w & 0x7) + 3
distance = (w >> 3) & 0x7FF
```

**实测验证结果**（`.tmp/mobi-decode-final.cjs`）：

| 样本 | 解压结果 | 判据 |
|---|---|---|
| **S1**（西尾维新 小说型） | `<html><head><guide><reference title="问题篇" type="text"  filepos=0000000556 /><reference title="问题篇注释" ...`；`<body><img recindex="00001"/> <div align="justify"><font face="cnepub"> <h1 align="center"><font size="7"><b>你我的崩坏世界</b></font></h1> <h2 align="center"><font size="6"><b>西尾维新</b></font></h2>` | TOC `filepos` 与独立实测一致（0 / 556 / 214498 / 219315 / 429033 / 431161）；中文正常 |
| **M1**（昨日之歌 漫画型） | `<html><head><guide><reference title="Start Reading" type="start"  filepos=0000000108 /></guide></head><body><div align="center"> <div> <img recindex="00002" alt="Comic Book Images"/>` + `<mbp:pagebreak/>` 分页 | 228 个 `recindex` 严格递增；`</html>` 闭合；中文标题正常 |

**已知残留**：解码总长 **522,830 / 522,875 B** vs `textLength` **521,097 B**（差 ≈ 1,733 B，约 0.33%）。逐条解压长度 4,100–4,114 B（名义 4,096）。**根因未最终定位**，两种可能：

1. 该批文件由第三方工具（非 Amazon kindlegen）生成，压缩流切分与 `textLength` 字段不自洽；
2. 存在某种本批未覆盖的边界规则（如 `extraDataFlags` 非 0 时的尾部裁剪）。

> ⇒ **本项列为最高风险 + 第一个落地任务**（§9 T02）。验收判据见 §10.1 M-5：**内容正确性**（HTML 结构完整、TOC 可解析、中文正常）优先于**长度精确性**。

### 6.3 类型嗅探（novel vs comic）

**必须按内容嗅探**（§2.5 已说明理由：昨日之歌在 `mh\` 目录却是日文小说）。

```
输入：解压后的完整 HTML、抽出的图片引用数
判定：
  1) 能解析出 ≥2 个章节（TOC/guide 的 <reference> 条目 ≥2，或 HTML 里 <h1>/<h2> 章节标题 ≥2）
     ⇒ MobiKind = 'novel'
  2) 否则 ⇒ MobiKind = 'comic'
```

**样本判定结果（实测）**：

| 样本 | guide 条目数 | 图片引用数 | 判定 | 理由 |
|---|---|---|---|---|
| S1（西尾维新） | 多条（`问题篇` / `问题篇注释` / …，filepos 各异） | 5 | **novel** | 有章节结构 |
| M1（昨日之歌） | **1 条**（`Start Reading`，`type="start"`） | **228** | **comic** | 无章节 + 图片为主体 |

> ★ M1 的 guide 只有 1 条 `type="start"` ⇒ **不能**用「guide 非空 ⇒ 小说」判定。必须用「**≥2 条有意义的章节**」。

### 6.4 图片引用抽取（★ 已修正）

```ts
// packages/core/src/mobi/text.ts
export function extractMobiImageRefs(html: string): MobiImageRef[]
```

**实现要点**：

1. **匹配 `recindex`（不是 `cindex`）**。`.tmp/MOBI-FULL-FINDINGS.md` §2.2 说「只能用 `cindex=`」—— **该结论需修正**：那是**未解压**字节流上的观察（`r`+`e` 被压成单字节 `0xF2`）。**解压后实测是 `recindex="00002"`**。
   - ⚠️ 但工程上仍需**防御性处理**：先按 `/recindex="(\d+)"/g` 匹配；若无命中，再退化尝试 `/cindex="?(\d+)"?/g`。
   - **匹配必须在 UTF-8 解码之后做**，不能对 Latin-1 变体字节直接 `toString('utf8')`（会出替换符 `U+FFFD`）。
2. **解码后的 HTML 必须按 UTF-8 解码**（`textEncoding = 65001`）。实测 S1 中文正常 ⇒ 用 UTF-8。若 `textEncoding = 1252` ⇒ 用 CP1252（core 已有 `packages/core/src/novel/encoding.ts` 的 `decodeText`，可复用其降级链：BOM → UTF-8 严格 → GBK → GB18030 → latin1）。
3. **顺序 = 页面顺序**（已验证：228 个 recindex 严格单调递增）。

### 6.5 `recindex` → 记录号映射（★ 关键设计决策）

**实测结论**：

| 事实 | 数据 |
|---|---|
| JPEG 记录列表（魔数 `FF D8`） | 230 条，起始 **record 12** |
| `firstImageIndex` | 11 |
| HTML 中 recindex 序列 | 2, 3, …, 230（缺 78），共 **228** 个，严格递增 |
| `record[N]` 直译 | 命中 218/228 ❌ |
| `record[firstImage + N - 1]` | 命中 227/228（仅最后一个 `recindex=230` → record240 失败，因 JPEG 序列在 239→241→243 处有跳跃）⚠️ |
| 差值 `jpegRecord - recindex` | 前 10 项恒为 **+10** |

**⇒ 决策：不硬编码偏移，改用「序号对齐」映射。**

```
1. 扫描全部记录，收集魔数为 FF D8 的记录号 → imageRecords（升序）
2. 解析 HTML，按出现顺序收集 recindex 列表 → recIndexes
3. 建立映射：recIndexes[k] → imageRecords[k]
   （两者长度取 min；多余部分忽略并记录告警）
```

**理由**：

- 该映射在 228 个引用上命中 **228/228**（比 `firstImage + N - 1` 的 227/228 更稳）。
- 不依赖 `firstImageIndex` 的语义（不同生成器可能不一致）。
- 对 JPEG 记录序列中的跳跃（239→241→243）天然鲁棒。

**兜底**：若 `imageRecords.length !== recIndexes.length`，取 `min`，并在 `MobiContainer` 上带一个 `warning` 字段（不抛错）。

### 6.6 小说型的章节切分与元信息

**章节切分**：复用 `packages/core/src/novel/html.ts` 的 `htmlToBlocks` / `CHAPTER_HEADING` / `isChapterHeading`（**不自己再写一套 HTML 清洗**，这是 `novel/types.ts` 文件头明确的设计原则）。

**TOC 来源（两级）**：

| 优先级 | 来源 | 适用 |
|---|---|---|
| 1 | HTML 的 `<guide>` 段里 `filepos` 各异的 `<reference type="text">` | S1（实测有完整 TOC） |
| 2 | EXTH / NCX（`ncxIndex`） | KF8 类文件 |
| 3 | `html.ts` 的 `CHAPTER_HEADING` 正则切章 | 兜底 |

**`NovelChapterMeta.id`**：`'mobi:<offset>'`（offset = 该章在解压后 HTML 中的字节偏移）。

**元信息**：

| 字段 | 来源 | 优先级 |
|---|---|---|
| `title` | EXTH type 503 | > 文件名（**PalmDB name 字段被改写，不可信**） |
| `author` | EXTH type 100 | > 文件名解析 |
| `language` | EXTH type 524 / MOBI locale | > `'zh-Hans'` 兜底 |
| `encoding` | MOBI `textEncoding` | — |

### 6.7 封面与第一页（主进程侧）

| 路径 | 改动 |
|---|---|
| `main/covers/coverService.ts` `extract()`（L436–456） | 新增 `mobi` 分支：调 `parseMobi()` → 取第一张图片记录 → 走既有「转 400px JPEG 落盘」管线 |
| `main/covers/firstPage.ts` `extractFirstPage()` | 新增 `mobi` 分支：解析 HTML → 第一个 `<img recindex>` → 对应记录字节 |
| `main/covers/coverService.ts` 新增 `aspect(bookId)` | 读缓存封面 → `nativeImage.createFromBuffer(bytes).getSize()` → 返回 `{width, height}` |

### 6.8 DRM 与错误文案（★ 必须中文）

**DRM 判定**：`encryptionType != 0` ⇒ 拒绝。

**文案规范**：core 抛**中文**错误；`openNovel` 外层已有错误收口——「内核抛的中文文案直接透传，英文统一收口成『打开失败：文件结构异常或已损坏』」。

| 场景 | 中文文案（core 抛出） |
|---|---|
| DRM | `此 Kindle 私有格式受加密保护，无法读取` |
| 结构损坏 | `MOBI 文件结构已损坏，无法解析` |
| 不支持的压缩 | `暂不支持此 MOBI 压缩格式（HUFF/CDIC），请先转换格式` |
| 类型不支持 | `无法识别此 MOBI 文件的内容类型` |
| 打开失败兜底 | `打开失败：文件结构异常或已损坏`（`openNovel` 现有收口） |

> ⚠️ **绝不能**让 MOBI 走到旧的 `unsupportedEvidence()` 分支（那会显示「Kindle 私有格式，请用 Calibre 转为 EPUB」）。§4.4 的 scanner 改动会删掉该分支。

---

## 7. UI 组件改动点与 DOM 钩子

### 7.1 改动点汇总

| 组件 | 文件 | 改动 |
|---|---|---|
| 工具栏 | `Toolbar.tsx` | 删折叠三件套（D18–D21）；加滑轮 `data-lp-toolbar-scale` / `data-lp-toolbar-scale-value` |
| 书架网格 | `ShelfGrid.tsx` | 删折叠 props 与 `effectiveGroupState`/`plans`/折叠按钮（D29–D32）；`GRID_STYLE`/`NARROW_GRID_STYLE` 改动态；**保留**分批渲染预算 |
| 目录卡 | `ShelfFolderCards.tsx` | `GRID_STYLE`/`NARROW_GRID_STYLE` 改动态；加封面渲染（有条件推翻 REQ-02.7） |
| 书卡 | `BookCard.tsx` | 封面容器支持动态 `aspect-ratio`；抽出 `useLazyCover` hook 供目录卡复用 |
| 设置页 | `SettingsView.tsx` | 「外观」区：封面尺寸模式二选一 + 文件夹封面开关；「阅读」区：自动阅读默认值 |
| 阅读器外壳 | `ReaderView.tsx` | 加自动阅读工具条（开关 + 间隔输入）+ 状态容器 |
| 翻页阅读器 | `ComicPagerReader.tsx` | 接收自动阅读驱动（已有 `next()`，无需改句柄） |
| 滚动阅读器 | `ComicScrollReader.tsx` | 同上（已有 `next()` = `scrollToIndex`） |
| 小说阅读器 | `NovelReader.tsx` | **新增 `useImperativeHandle`** 暴露 `scrollByStep(px)`；程序化滚动不触发「手动 ⇒ 暂停」 |
| 应用外壳 | `App.tsx` | 删折叠接线（D22–D28）；加 `shelfScale`；`SKELETON_GRID` 引用常量 |

### 7.2 DOM 钩子总表（`data-lp-<component>-<attr>`）

> 约定：**值一律是原始数值/短字符串**，不解析中文文案。

| 钩子 | 组件 | 值 | 用途 |
|---|---|---|---|
| `data-lp-toolbar-scale` | Toolbar | — | 滑轮存在性 |
| `data-lp-toolbar-scale-value` | Toolbar | `100` | 当前百分比（整数） |
| `data-lp-card-aspect` | BookCard | `0.6667` | 该卡封面比例（4 位小数） |
| `data-lp-cover-mode` | 设置页 | `uniform` \| `firstPage` | 封面尺寸模式 |
| `data-lp-folder-card-has-cover` | ShelfFolderCards | `1` \| `0` | 目录卡是否有封面 |
| `data-lp-folder-card-cover` | ShelfFolderCards | bookId | 单张封面归属 |
| `data-lp-autoread-state` | ReaderView | `running` \| `paused` \| `off` | 自动阅读状态 |
| `data-lp-autoread-interval` | ReaderView | `3000` | 当前间隔（ms，整数） |
| `data-lp-autoread-ticks` | ReaderView | `0` | 已 tick 次数 |
| `data-lp-autoread-toggle` | ReaderView | `1` \| `0` | 开关状态 |
| `data-lp-autoread-interval-input` | ReaderView | `3.0` | 输入框秒值（1 位小数） |
| `data-lp-mobi-kind` | ReaderView | `novel` \| `comic` | MOBI 类型嗅探结果（诊断用） |

**既有钩子（保持不变，勿改）**：`data-lp-comic-pager` / `data-lp-comic-ready` / `data-lp-comic-direction` / `data-lp-comic-scroll` / `data-lp-comic-edge` / `data-lp-reader-book` / `data-lp-reader-kind` / `data-lp-reader-page` / `data-lp-reader-pages` / `data-lp-reader-content`。

---

## 8. 时序图

### 8.1 MOBI 小说型打开流程（扫描 → 分类 → 打开 → 解压 → 渲染）

```mermaid
sequenceDiagram
    autonumber
    participant S as scanner(main)
    participant C as bookClassifier(core)
    participant NS as novelService(main)
    participant ON as openNovel(core)
    participant MC as mobi/container(core)
    participant PD as mobi/palmdoc(core)
    participant DT as mobi/detect(core)
    participant NV as mobi/mobiNovel(core)
    participant R as NovelReader(renderer)

    S->>C: classifyBook({name,size,range})
    C->>MC: isMobiContainer(range,size)  %% 读 0x40 creator=='MOBI'
    MC-->>C: true
    C->>MC: readMobiHeader(range,size)
    MC-->>C: MobiHeader{compression:2,textLength,textRecordCount,...}
    Note over C: encryptionType!=0 ⇒ DRM ⇒ 中文错误
    C->>PD: decompressPalmDoc(每条文本记录)
    PD-->>C: Uint8Array(解压后 HTML)
    C->>DT: detectMobiKind(html, imageCount)
    DT-->>C: 'novel' | 'comic'
    C-->>S: Classification{format:'mobi', kind:'novel'}
    S->>S: 写入 library.json（CLASSIFIER_VERSION=5）

    Note over R: 用户点击书籍
    R->>NS: openNovel({name,size,range})
    NS->>ON: openNovel(options)
    ON->>MC: isMobiContainer(range,size)
    MC-->>ON: true
    ON->>NV: createMobiNovelSource({name,size,range})
    NV->>MC: readMobiHeader(range,size)
    MC-->>NV: MobiHeader
    NV->>PD: decompressPalmDoc(文本记录)
    PD-->>NV: HTML
    NV->>NV: 解析 guide/EXTH ⇒ chapters[] + meta
    NV-->>ON: NovelSource
    ON-->>NS: NovelSource
    NS-->>R: NovelOpenResult{meta, chapters}
    R->>R: htmlToBlocks(章节 HTML) ⇒ NovelBlock[]
```

### 8.2 MOBI 漫画型打开流程（`PageSource` 管线）

```mermaid
sequenceDiagram
    autonumber
    participant S as scanner(main)
    participant C as bookClassifier(core)
    participant RS as readerService(main)
    participant MP as mobiPageSource(core)
    participant T as mobi/text(core)
    participant CR as comicPageSource(renderer)
    participant RD as ComicPagerReader(renderer)

    S->>C: classifyBook(...)
    C->>T: 解压 HTML + extractMobiImageRefs(html)
    T-->>C: MobiImageRef[]{recindex,pageIndex,recordIndex}
    C->>C: 建立 recindex→JPEG记录 的序号映射
    C-->>S: Classification{format:'mobi', kind:'comic'}

    Note over RD: 用户打开
    RD->>RS: openBook(bookId)
    RS->>MP: createMobiPageSource({range,size,imageRecords})
    MP-->>RS: PageSource{pageCount:228, format:'mobi'}
    RS-->>RD: OpenBookResult

    RD->>CR: useComicPageSource(bookId)
    loop 每页
        CR->>MP: getPage(index)
        MP->>MP: range(recordOffset, recordLength) ⇒ JPEG 字节
        MP-->>CR: PageBlob
        CR-->>RD: Blob URL + naturalWidth/Height ⇒ aspect
    end
    RD->>RD: 按 pageIndex 顺序渲染
```

### 8.3 文件夹卡随机封面（稳定种子）

```mermaid
sequenceDiagram
    autonumber
    participant LV as libraryStore(main)
    participant RG as appStore(renderer)
    participant FC as ShelfFolderCards(renderer)
    participant PK as pickFolderCovers(core)

    LV->>LV: saveProgress() ⇒ progressVersion += 1
    LV-->>RG: IPC.libraryProgressVersion ⇒ 7
    RG->>FC: progressVersion prop

    FC->>FC: 收集该目录内「可出图的漫画」候选 bookId（按稳定顺序排序）
    FC->>PK: pickFolderCovers(dirPath, 7, candidates)
    PK-->>FC: [bookIdA, bookIdB, bookIdC]  %% 确定性
    FC->>FC: 渲染 3 张 <img data-lp-folder-card-cover="...">

    Note over FC: 同一 progressVersion 下任何 re-render ⇒ 同一批封面（不闪）
```

### 8.4 自动阅读（漫画翻页）

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant RV as ReaderView(renderer)
    participant AR as autoRead 状态机(core)
    participant T as setTimeout
    participant CP as ComicPagerReader

    U->>RV: 打开自动阅读开关 + 输入间隔 3.0s
    RV->>RV: autoReadMsFromSeconds(3.0) ⇒ 3000
    RV->>AR: nextAutoReadState({running:false,ticks:0}, {type:'start'})
    AR-->>RV: {running:true,ticks:0}
    RV->>T: setTimeout(fn, 3000)

    T->>AR: nextAutoReadState(state, {type:'tick'})
    AR-->>T: {running:true,ticks:1}
    T->>CP: next()   %% 翻页
    CP-->>T: 渲染新页
    T->>T: setTimeout(fn, 3000)   %% 重排（不累积漂移）

    U->>CP: 手动翻页（wheel / keydown / pointerdown）
    CP->>AR: nextAutoReadState(state, {type:'user-interacted'})
    AR-->>CP: {running:false}
    Note over T: 用户操作时不取消 pending timeout，<br/>下一次 tick 发现 running=false ⇒ 不翻页并停止重排
```

---

## 9. 任务列表

> **排序依据**：① 纯 core 可单测的先做（能立刻验证，成本低）→ ② core → 主进程 → 渲染层 → 集成。
> **每个任务标注**：依赖、优先级、风险等级、**可验证的完成判据**、**无 git 时的手工回滚方式**。

### 9.0 【前置·全体】手工回滚基线（无 git 保护）

**在动任何文件之前执行**：

```
mkdir -p .tmp/rollback-b7
# 把本批次所有「要改/要删」的文件复制进去，保留目录结构
cp --parents <每个受影响文件> .tmp/rollback-b7/
```

**受影响文件清单**（= §3.2 + §3.3 全部）：

```
packages/core/src/types.ts
packages/core/src/index.ts
packages/core/src/novel/openNovel.ts
packages/core/src/novel/types.ts
packages/core/src/classify/bookClassifier.ts
apps/desktop/src/main/store/settingsStore.ts
apps/desktop/src/main/library/scanner.ts
apps/desktop/src/main/library/readerService.ts
apps/desktop/src/main/covers/coverService.ts
apps/desktop/src/main/covers/firstPage.ts
apps/desktop/src/main/store/libraryStore.ts
apps/desktop/src/main/ipc.ts
apps/desktop/src/shared/ipc.ts
apps/desktop/src/preload/index.ts
apps/desktop/src/renderer/src/store/appStore.ts
apps/desktop/src/renderer/src/App.tsx
apps/desktop/src/renderer/src/components/Toolbar.tsx
apps/desktop/src/renderer/src/components/ShelfGrid.tsx
apps/desktop/src/renderer/src/components/ShelfFolderCards.tsx
apps/desktop/src/renderer/src/components/BookCard.tsx
apps/desktop/src/renderer/src/SettingsView.tsx
apps/desktop/src/renderer/src/lib/format.ts
apps/desktop/src/renderer/src/lib/groupCollapse.ts        ← 待删除
apps/desktop/src/renderer/src/reader/ReaderView.tsx
apps/desktop/src/renderer/src/reader/NovelReader.tsx
tools/verify-v6.ts
tools/qa-harness6.cjs
package.json
```

**回滚方式**：把 `.tmp/rollback-b7/` 下对应文件复制回原位即可（`cp -r .tmp/rollback-b7/* .`）。因保留目录结构，路径一一对应。

> **完成判据**：`.tmp/rollback-b7/` 下文件数 == 28，且 `md5sum` 与原文件一致（工程师自检）。

---

### T01 · 防回归门：bat 纯 ASCII + CRLF 校验（REQ-16.1）

| 项 | 内容 |
|---|---|
| **优先级** | P0 |
| **依赖** | 无 |
| **风险** | 低（纯新增，不改现有行为） |
| **涉及文件** | `tools/verify-bat.ts`（新增）、`package.json`（加 `verify:bat` 脚本） |

**做什么**：

1. `tools/verify-bat.ts`：读 `启动.bat` / `打包.bat` 的**原始字节**，断言
   - CR 计数 == LF 计数（纯 CRLF，无 LF-only）
   - 非 ASCII 字节数 == 0
   - `打包.bat` 含 `LUMENPRISM_NO_PAUSE`、`CI`、`mode con` 三个字符串
   - `打包.bat` 的 `pause` 出现在守卫之后（粗判：三个守卫的最后一个出现位置 < `pause` 出现位置）
2. `package.json` 加：
   ```json
   "verify:bat": "esbuild tools/verify-bat.ts --bundle --platform=node --format=esm --outfile=.tmp/verify-bat.mjs && node .tmp/verify-bat.mjs"
   ```
   （注意：不要用 `--external:electron`，本脚本不碰 Electron）

**完成判据**：

- `npm run verify:bat` 退出码 0，输出 `verify:bat OK`
- **反向验证**：把 `启动.bat` 临时改回 LF-only → 脚本必须 **FAIL**（断言脚本本身有效，不是恒真）
- 临时在 `打包.bat` 的守卫之前插入一行中文 → 必须 FAIL
- 恢复原文件后再跑 → PASS

**回滚**：删除 `tools/verify-bat.ts` + 移除 `package.json` 里的 `verify:bat` 一行（2 处改动，均在备份内）。

---

### T02 · MOBI 容器解析 + PalmDOC 解压内核（REQ-19.1 / 16.5）· **最高风险**

| 项 | 内容 |
|---|---|
| **优先级** | P0 |
| **依赖** | 无（纯 core，可单测） |
| **风险** | **高** —— §6.2 的长度精确性未最终定位；解压算法本身已锁定但需工程化验证 |
| **涉及文件** | `packages/core/src/mobi/container.ts`、`palmdoc.ts`、`types.ts`、`text.ts`、`detect.ts`、`packages/core/src/index.ts`、`tools/verify-mobi.ts`（新增） |

**做什么**（严格按 §6.1 / §6.2 / §6.4 / §6.5 实现）：

1. `mobi/types.ts`：类型定义（§4.5）。
2. `mobi/container.ts`：
   - `readMobiHeader(range, size)`：读 78B PalmDB 头 → 记录表（0x4E）→ record 0 → PalmDOC 头 16B + MOBI 头 → EXTH（`16 + headerLength`）。
   - `isMobiContainer(range, size)`：`type=='BOOK' && creator=='MOBI'`。
   - `parseMobi(range, size)`：全量解析。
   - **DRM 检查**：`encryptionType != 0` ⇒ 抛中文错误。
3. `mobi/palmdoc.ts`：**严格按 §6.2 的表实现**（不是 `.tmp/MOBI-FINDINGS.md` 的错误版本）。
   - `decompressPalmDoc(data, expectedSize)`。
   - 必须处理 `distance == 0` 的边界（`di <= 0` ⇒ 停止该条并记 warning，**不抛异常**）。
   - `extraDataFlags != 0` 时按 calibre `sizeof_trailing_entries` 裁剪记录尾部（**本批样本为 0，但 KF8 文件可能非 0**）。
4. `mobi/text.ts`：`extractMobiImageRefs(html)` —— 正则 `/recindex="(\d+)"/g` 优先，**无命中时**退化 `/cindex="?(\d+)"?/g`；按出现顺序返回。
5. `mobi/detect.ts`：`detectMobiKind(html, imageCount)` —— 「≥2 个有意义章节 ⇒ novel，否则 comic」。
6. `packages/core/src/index.ts`：登记全部导出。
7. `tools/verify-mobi.ts`：见 §10.1 M-1 ~ M-6。

**完成判据**（**全部必须满足**）：

| # | 判据 |
|---|---|
| M-1 | `tools/verify-mobi.ts` 用 `nodeRange`（照 `tools/verify-core.ts` 头部的 `fs.promises.open` + `fh.read` 实现 `RangeReader`）读**两个真实样本**：`D:\library\xs\[完结][西尾维新]世界系列1-4\*.mobi` 与 `D:\library\mh\[完结][冬目景]昨日之歌\*.mobi`。样本不存在时 **SKIP 而非 FAIL**（保证 CI 可跑） |
| M-2 | `isMobiContainer` 对两个样本都返回 `true`；对一个 EPUB 返回 `false` |
| M-3 | `readMobiHeader` 对 S1 返回 `compression=2, textLength=521097, textRecordCount=128, recordSize=4096, encryptionType=0, textEncoding=65001`；对 M1 返回 `compression=2, textLength=24396, textRecordCount=6` |
| M-4 | 解压后：S1 的 HTML **以** `<html><head><guide>` 开头，且**包含** `你我的崩坏世界` 与 `西尾维新`；M1 的 HTML **包含** `<img recindex="00002"` 与 `<mbp:pagebreak/>` |
| M-5 | 解压总长与 `textLength` 的偏差 **≤ 1%**（当前实测 ≈ 0.33%）。**若 > 1% ⇒ 视为解压算法仍不正确**，必须回到 §6.2 重新排查，**不得**带着偏差进入下一任务 |
| M-6 | `extractMobiImageRefs(M1.html)` 返回 **228** 项，`recindex` **严格单调递增**，`pageIndex` 连续 0..227；`detectMobiKind` 对 S1 返回 `'novel'`、对 M1 返回 `'comic'` |
| M-7 | **零 Node 依赖**：`grep -rn "node:fs\|require('fs')\|from 'fs'" packages/core/src/mobi/` **零命中** |
| M-8 | `npm run typecheck -w @reader/core` 通过 |
| M-9 | `npm run verify:mobi` 单独运行退出码 0（**不要**跑复合 `npm run verify`，会被安全策略拦截） |

**回滚**：删除 `packages/core/src/mobi/` 整个目录 + `tools/verify-mobi.ts`，还原 `packages/core/src/index.ts`。

---

### T03 · MOBI 类型嗅探接入既有管线（REQ-19.1 / 16.5）· 主进程 + 渲染层

| 项 | 内容 |
|---|---|
| **优先级** | P0 |
| **依赖** | T02 |
| **风险** | 中（改动了既有分类逻辑，存量库需重扫） |
| **涉及文件** | `packages/core/src/types.ts`（`BookFormat` 加 `'mobi'`）、`packages/core/src/novel/types.ts`（`NovelContainerFormat` 加 `'mobi'`）、`packages/core/src/novel/openNovel.ts`（加 MOBI 分支）、`packages/core/src/novel/mobiNovel.ts`（新增）、`packages/core/src/sources/mobiPageSource.ts`（新增）、`packages/core/src/classify/bookClassifier.ts`、`apps/desktop/src/main/library/scanner.ts`、`apps/desktop/src/main/library/readerService.ts`、`apps/desktop/src/main/covers/coverService.ts`、`apps/desktop/src/main/covers/firstPage.ts`、`apps/desktop/src/renderer/src/lib/format.ts` |

**做什么**：

1. **类型扩展**：`BookFormat` 加 `'mobi'`；`NovelContainerFormat` 加 `'mobi'`。
2. **小说型**：`packages/core/src/novel/mobiNovel.ts` 实现 `createMobiNovelSource`：
   - 章节切分复用 `novel/html.ts`（**不自己写 HTML 清洗**）
   - `NovelChapterMeta.id` = `'mobi:<offset>'`
   - `meta.title` 优先 EXTH 503，**其次文件名**（PalmDB name 被改写，不可信）
   - `coverResource` 指向第一张图片记录
3. **`openNovel.ts`**：在 `openNovelChecked` 里加 MOBI 分支，**位置在「扩展名兜底之前」**（用 `creator=='MOBI'` 魔数判定，不用扩展名）。
4. **漫画型**：`packages/core/src/sources/mobiPageSource.ts` 实现 `createMobiPageSource`（对齐 `provider.ts` 的 `PageSource`：pageCount / format / getPage / warmup? / close）。
5. **分类器**：`bookClassifier.ts` `sniffMagic()` 加 MOBI 魔数；新增 MOBI 分支调 `parseMobi` + `detectMobiKind`。
6. **扫描器** `scanner.ts`：
   - `CONTAINER_EXTENSIONS`（L57）加 `'mobi'`
   - **删除** `UNSUPPORTED_CONTAINER_EXTENSIONS`（L67）里的 `'mobi'`
   - **删除** `unsupportedEvidence()`（L126–138）里返回「Kindle 私有格式，请用 Calibre 转为 EPUB」的分支（L128–130）
   - **`CLASSIFIER_VERSION` 4 → 5** ★
7. **阅读服务** `readerService.ts` `createEntry()`（L135–209）加 `mobi` 分支 → `createMobiPageSource`。
8. **封面** `coverService.ts` `extract()` 加 `mobi` 分支；`firstPage.ts` `extractFirstPage()` 加 `mobi` 分支。
9. **文案** `format.ts` `formatFormat()` 加 `'mobi'` → 「MOBI」。

**完成判据**：

| # | 判据 |
|---|---|
| C-1 | 扫描 `D:\library\mh\[完结][冬目景]昨日之歌` 后，条目**不再**显示「Kindle 私有格式，请用 Calibre 转为 EPUB」，而是正常入书库 |
| C-2 | 扫描 `D:\library\xs\[完结][西尾维新]世界系列1-4` 后，同上 |
| C-3 | `CLASSIFIER_VERSION === 5`（`grep -n "CLASSIFIER_VERSION" scanner.ts`） |
| C-4 | 打开 M1 → 进入**漫画阅读器**（`data-lp-reader-kind="comic"`），能翻页，第 1 页是 JPEG（`FF D8` 魔数） |
| C-5 | 打开 S1 → 进入**小说阅读器**（`data-lp-reader-kind="novel"`），能读到中文正文「你我的崩坏世界」「西尾维新」，目录可跳转 |
| C-6 | 旧库重扫生效：把一条 MOBI 手动改成「不支持」再重启，条目被 `staleSources()` 标记并自动补扫（验证 `CLASSIFIER_VERSION` 机制生效） |
| C-7 | DRM 样本（若有）显示中文「此 Kindle 私有格式受加密保护，无法读取」，**不是**英文 |
| C-8 | `npm run typecheck` 三段全过 |

**回滚**：还原 `packages/core/src/{types.ts,index.ts,novel/types.ts,novel/openNovel.ts,classify/bookClassifier.ts}` + `apps/desktop/src/main/library/{scanner.ts,readerService.ts}` + `apps/desktop/src/main/covers/{coverService.ts,firstPage.ts}` + `apps/desktop/src/renderer/src/lib/format.ts`；删除新增的 `mobiNovel.ts` / `mobiPageSource.ts`。

---

### T04 · 书籍大小滑轮（REQ-17.1）· **含大 deletions**

| 项 | 内容 |
|---|---|
| **优先级** | P0 |
| **依赖** | 无（可与 T02/T03 并行） |
| **风险** | **中高**（删除面广 + 3 个下游依赖点必须同步改） |
| **涉及文件** | `packages/core/src/util/shelfLayout.ts`（新增）、`packages/core/src/types.ts`、`packages/core/src/index.ts`、`apps/desktop/src/main/store/settingsStore.ts`、`apps/desktop/src/shared/ipc.ts`、`apps/desktop/src/main/ipc.ts`、`apps/desktop/src/renderer/src/store/appStore.ts`、`apps/desktop/src/renderer/src/App.tsx`、`apps/desktop/src/renderer/src/components/Toolbar.tsx`、`apps/desktop/src/renderer/src/components/ShelfGrid.tsx`、`apps/desktop/src/renderer/src/components/ShelfFolderCards.tsx`、`apps/desktop/src/renderer/src/lib/groupCollapse.ts`（**删除**）、`tools/verify-v6.ts`、`tools/qa-harness6.cjs` |

**做什么**：

1. **core**：`packages/core/src/util/shelfLayout.ts`（§4.1 签名）+ `index.ts` 导出。
2. **删除**：按 §2.2.2 的 D1–D32 清单**逐项**删除。**每删一项就在本任务里勾掉**。
   - 删 `apps/desktop/src/renderer/src/lib/groupCollapse.ts` 整文件。
   - `packages/core/src/types.ts` 删 `GroupExpandMode`（L125–135）。
3. **新增设置**：`shelfCardScale`（默认 100）→ **三处必改**（`settingsStore.ts` 接口+默认值+清洗 / `shared/ipc.ts` payload / `main/ipc.ts` 白名单）+ `appStore.ts`（state+初值+load）。
4. **UI**：
   - `Toolbar.tsx`：删折叠 UI（D18–D21），加滑轮（`data-lp-toolbar-scale` / `data-lp-toolbar-scale-value`）。
   - `App.tsx`：删折叠接线（D22–D28），加 `shelfScale` state + `updateSettings({shelfCardScale})`。
   - `ShelfGrid.tsx` / `ShelfFolderCards.tsx` / `App.tsx` 的 `SKELETON_GRID`：grid 基准改为 `shelfCardWidthPx(scale, narrow)`。
5. **下游同步**（**必做，否则编译/QA 挂**）：
   - `tools/verify-v6.ts`：删 G 组（L1085–1173）、H 组（L1175–1330）。
   - `tools/qa-harness6.cjs`：删 `HEADERS_EXPRESSION` 里的 `data-collapsed`/`aria-expanded`/`data-full`（L759–775）、`toggleGroupByName`（L787–800）、`clickTestId('collapse-all')`（L1061、L2456）、`clickTestId('expand-all')`（L1077、L1118、L1228、L2285、L2477）、`[data-testid="expand-mode"] button[data-mode="partial"]`（L1145）、`[data-testid="group-toggle"]`（L1189）。**保留**分批渲染预算相关断言。

**完成判据**：

| # | 判据 |
|---|---|
| S-1 | `grep -rn "groupCollapse\|expandMode\|GroupExpandMode\|expand-all\|collapse-all\|expand-mode\|group-toggle\|data-full" apps/desktop/src packages/core/src` **零命中** |
| S-2 | `apps/desktop/src/renderer/src/lib/groupCollapse.ts` **不存在** |
| S-3 | `npm run typecheck` 三段全过（证明下游引用已清干净） |
| S-4 | `npm run verify:v6` 通过（证明 G/H 组已正确删除而非留下坏断言） |
| S-5 | `npm run verify:v7` 通过（新增：滑轮区间、夹紧、步进对齐、列宽计算） |
| S-6 | GUI：拖动滑轮到 150% → `data-lp-toolbar-scale-value` 读数为 `150`；网格列宽变化（每列书数减少） |
| S-7 | GUI：滑轮范围被限制在 50–200（尝试设 10 → 实际 50；设 500 → 实际 200） |
| S-8 | 持久化：改滑轮 → 重启应用 → 值保持 |
| S-9 | **老档案兼容**：手写一个含 `groupCollapse`/`expandMode` 的 `settings.json` → 启动**不报错**，折叠控件**不出现**，其它设置正常 |
| S-10 | 列表视图不受滑轮影响（切列表视图 → 行高不变） |

**回滚**：从 `.tmp/rollback-b7/` 复制回 12 个受影响文件 + 删除 `shelfLayout.ts`。**注意**：`groupCollapse.ts` 删除后回滚需从备份恢复该文件。

---

### T05 · 封面尺寸模式（REQ-18.1）

| 项 | 内容 |
|---|---|
| **优先级** | P0 |
| **依赖** | T03（MOBI 封面/第一页路径依赖 MOBI 能力；非 MOBI 部分可先行） |
| **风险** | 中（涉及 schema 版本升级 + 懒算逻辑） |
| **涉及文件** | `packages/core/src/util/coverAspect.ts`（新增）、`packages/core/src/index.ts`、`apps/desktop/src/main/store/libraryStore.ts`（`SNAPSHOT_VERSION` 5→6 + `coverAspect` 字段）、`apps/desktop/src/main/covers/coverService.ts`（新增 `aspect()`）、`apps/desktop/src/main/ipc.ts`、`apps/desktop/src/shared/ipc.ts`、`apps/desktop/src/preload/index.ts`、`apps/desktop/src/renderer/src/store/appStore.ts`、`apps/desktop/src/renderer/src/components/BookCard.tsx`、`apps/desktop/src/renderer/src/SettingsView.tsx` |

**做什么**：

1. **core**：`util/coverAspect.ts`（§4.2 签名）+ 导出。
2. **主进程**：
   - `libraryStore.ts`：`SNAPSHOT_VERSION` 5→6；`LibraryBookEntry` 加 `coverAspect?: number | null`；落盘时保留该字段。
   - `coverService.ts`：新增 `async aspect(bookId): Promise<{width,height} | null>` —— 读缓存封面 → `nativeImage.createFromBuffer(bytes).getSize()`；缓存未命中 → 走 `extractFirstPage(book)` → 探测。
   - `main/ipc.ts` + `shared/ipc.ts` + `preload/index.ts`：新增 `IPC.coversAspect` 通道（**三处同步**）。
3. **设置**：`coverSizeMode`（`'uniform' | 'firstPage'`，默认 `'uniform'`）→ **三处必改** + `appStore.ts`。
4. **渲染**：
   - `BookCard.tsx`：封面容器从固定 `aspect-[2/3]` 改为 `style={{ aspectRatio }}`；`aspect` 来自 `appStore.coverAspectCache[book.id]`，缺失时用 `DEFAULT_COVER_ASPECT`；缺失时异步请求 `covers.aspect(bookId)` 并回写。
   - 抽出 `useLazyCover` hook（与目录卡共用）。
   - `SettingsView.tsx`「外观」区加二选一（`data-lp-cover-mode`）。

**完成判据**：

| # | 判据 |
|---|---|
| A-1 | `computeCoverAspect` 单测：给 `width/height` → 精确比例；给 `bytes` + `probe` → probe 结果；都不给 → `aspect=null, fallback=true, source='default'`；`aspect=0/NaN/负数` → `isPlausibleAspect` 返回 false |
| A-2 | `SNAPSHOT_VERSION === 6`；旧 `library.json`（无 `coverAspect`）能正常加载，不报错 |
| A-3 | GUI：设置页切到「按第一页大小」→ 不同书籍的封面**高度不同**（比例不同）；`data-lp-card-aspect` 读到不同数值 |
| A-4 | GUI：切回「统一大小」→ 所有封面回到 2:3 |
| A-5 | **不跳动**：切到 firstPage 后，封面容器高度在比例加载完成前后**不变**（用 `getBoundingClientRect` 在两个时刻取值比较，差 ≤ 1px） |
| A-6 | **懒算生效**：启动后不触发全库重扫（观察 IPC 次数：只对**可见**卡片请求）；滚动到新卡片才请求 |
| A-7 | 比例回写落盘：改模式 → 退出 → 重启 → `library.json` 里出现 `coverAspect` 字段，且模式仍为 `firstPage` |
| A-8 | **MOBI 联动**：MOBI 漫画型的第一页比例也能取到（T03 已打通） |
| A-9 | `npm run verify:v7` 通过（含 `coverAspect` 用例） |

**回滚**：还原 `libraryStore.ts` / `coverService.ts` / `main/ipc.ts` / `shared/ipc.ts` / `preload/index.ts` / `appStore.ts` / `BookCard.tsx` / `SettingsView.tsx`；删除 `coverAspect.ts`。

---

### T06 · 文件夹卡随机封面（REQ-20.1）· 有条件推翻 REQ-02.7

| 项 | 内容 |
|---|---|
| **优先级** | P1 |
| **依赖** | T04（`ShelfFolderCards` 的 grid 常量已在 T04 改过）、T05（封面缓存/懒加载） |
| **风险** | 中（推翻既有约束 + 改 QA 断言） |
| **涉及文件** | `packages/core/src/util/folderCovers.ts`（新增）、`packages/core/src/index.ts`、`apps/desktop/src/main/store/libraryStore.ts`（`progressVersion`）、`apps/desktop/src/main/ipc.ts`、`apps/desktop/src/shared/ipc.ts`、`apps/desktop/src/preload/index.ts`、`apps/desktop/src/renderer/src/store/appStore.ts`、`apps/desktop/src/renderer/src/components/ShelfFolderCards.tsx`、`apps/desktop/src/renderer/src/components/BookCard.tsx`（`useLazyCover` 抽出）、`apps/desktop/src/renderer/src/SettingsView.tsx`、`tools/qa-harness6.cjs` |

**做什么**：

1. **core**：`util/folderCovers.ts`（§4.3 签名）+ 导出。
2. **主进程**：`libraryStore.ts` 维护 `progressVersion`（每次 `saveProgress()` 递增）；新增 IPC 通道 `IPC.libraryProgressVersion`（三处同步）。
3. **设置**：`folderCardCover`（boolean，默认 `true`）→ 三处必改 + `appStore.ts`。
4. **渲染** `ShelfFolderCards.tsx`：
   - 收集该目录内「**可出图的漫画**」候选（`format` ∈ {folder, image, zip, cbz, mobi-comic} 且有封面缓存）。
   - `pickFolderCovers(dirPath, progressVersion, candidates)` → 最多 3 个 bookId。
   - 有封面 → 渲染 ≤3 张 `<img data-lp-folder-card-cover="bookId">`；无 → 渲染 0 张（保留内联 SVG 图标）。
   - 加 `data-lp-folder-card-has-cover="1|0"`。
5. **QA 断言改写**（`tools/qa-harness6.cjs`）：
   - 旧：`check('目录卡内不渲染缩略图（img 数为 0）', folderImgCount === 0, ...)` → **改写为双态**：
     - 无漫画目录 ⇒ `img` 数 == 0
     - 含漫画目录 ⇒ `0 < img 数 ≤ 3`
   - `PENDING_ASSERTIONS` 中 L322–327 那条 `name` 同步改名。

**完成判据**：

| # | 判据 |
|---|---|
| F-1 | `pickFolderCovers` 单测：同一 `(path, version, candidates)` 连续调 100 次 ⇒ 结果**完全相同**（确定性） |
| F-2 | `pickFolderCovers(path, v1, c)` 与 `(path, v2, c)`（v1≠v2）⇒ 结果**通常不同**（随机性生效；允许在候选 ≤3 时相同） |
| F-3 | `pickFolderCovers(path, v, [])` ⇒ 返回 `[]`（无图） |
| F-4 | `pickFolderCovers` 返回数量 ≤ 3 且**无重复** |
| F-5 | GUI：无漫画的目录卡 ⇒ `img` 数 == 0（**REQ-02.7 原形态保留**） |
| F-6 | GUI：有漫画的目录卡 ⇒ `img` 数 ∈ [1, 3]，且 `data-lp-folder-card-has-cover === '1'` |
| F-7 | **不闪烁**：在同一进度版本下，滚动列表 / 触发任意 re-render ⇒ 封面不变（连续采样 10 次 `data-lp-folder-card-cover` 值一致） |
| F-8 | **进度触发换一批**：读一本书推进进度 → 封面**换一批**（`progressVersion` 变化） |
| F-9 | 设置页关闭「文件夹显示封面」⇒ 所有目录卡 `img` 数 == 0 |
| F-10 | 点目录卡**仍然进目录**（行为未变） |
| F-11 | `npm run verify:v7` 通过（含 `pickFolderCovers` 用例） |
| F-12 | `npm run qa6:small` 通过（证明 QA 断言改写正确） |

**回滚**：还原 `libraryStore.ts` / `main/ipc.ts` / `shared/ipc.ts` / `preload/index.ts` / `appStore.ts` / `ShelfFolderCards.tsx` / `BookCard.tsx` / `SettingsView.tsx` / `qa-harness6.cjs`；删除 `folderCovers.ts`。

---

### T07 · 自动阅读定时（REQ-21.1）

| 项 | 内容 |
|---|---|
| **优先级** | P1 |
| **依赖** | 无（core 状态机可先行）；渲染部分依赖 T04/T05 已完成的工具栏结构 |
| **风险** | 中（三个阅读器三种机制 + 「手动操作暂停」的判定容易误伤程序化滚动） |
| **涉及文件** | `packages/core/src/util/autoRead.ts`（新增）、`packages/core/src/index.ts`、`apps/desktop/src/main/store/settingsStore.ts`（3 个新键）、`apps/desktop/src/shared/ipc.ts`、`apps/desktop/src/main/ipc.ts`、`apps/desktop/src/renderer/src/store/appStore.ts`、`apps/desktop/src/renderer/src/reader/ReaderView.tsx`、`apps/desktop/src/renderer/src/reader/NovelReader.tsx`、`apps/desktop/src/renderer/src/reader/types.ts`、`apps/desktop/src/renderer/src/SettingsView.tsx` |

**做什么**：

1. **core**：`util/autoRead.ts`（§4.4 签名）+ 导出。
2. **设置**：`autoReadEnabled`(bool, false) / `autoReadComicIntervalMs`(num, 3000) / `autoReadNovelIntervalMs`(num, 5000) / `autoReadPerBook`(map) → 四个落点必改 + `appStore.ts`。
3. **渲染**：
   - `reader/autoRead.tsx`（**新增**）：`useAutoRead()` hook + `AutoReadControl` 组件。
   - `ReaderView.tsx`（漫画外壳）：接 `useAutoRead`，顶栏方向切换旁放控件。
   - `NovelReader.tsx`（小说）：接 `useAutoRead`，控件放在**小说自己的设置浮层**里。
   - 定时器：**`setTimeout` 链（非 `setInterval`）+ 基于时间戳的「理想时间网格」补偿**
     —— 内部维护 `t0 + k*interval`，每拍用 `now()` 与网格比对：早到按差值重排、
     迟到沿网格前移 ⇒ 「定时器每次被推迟 200ms」时实际间隔仍是 3000ms
     （朴素实现会是 3200ms，直接违反 ±0.1s 硬指标）。
   - `ComicPagerReader` / `ComicScrollReader`：实现 **`nextAuto()`**（不是直接调 `next()`）——
     末页**不动作并返回 false**，绝不触发 `onReachEnd`（`turn(1)` 会走 `flipBeyond` 触发切下一本）。
   - `NovelReader.tsx`：`autoAdvance` 里滚一屏 = **`scroller.clientHeight * 0.9`**（滚动容器高度，非 window）。
   - **「手动操作 ⇒ 暂停」**：监听 `wheel` / `touchstart` / `keydown` / `pointerdown`，**不用 `scroll` 事件**（程序化滚动也会触发 `scroll`）。
   - **自动阅读开启期间屏蔽跨书切换**：`onReachEnd` / `onReachStart` 传 `undefined`
     （自动翻页绝不能被 800ms「读完」判定当成「用户读完」）。
4. **设置页**：「阅读」区加自动阅读默认值（可选，主开关在阅读器工具条）。

**完成判据**（★ 2026-11-21 按实际实现订正）：

| # | 判据 |
|---|---|
| R-1 | 区间夹紧：`0 → 1000`（下限 **1.0s**，不是 50ms）；`700000 → 60000`（上限 60s）；`3000 → 3000`；`3050 → 3050`（区间内**不**对齐步长） |
| R-2 | `secondsToMs(3.0) === 3000`；`secondsToMs(0.15) === 150`；`secondsToMs(3.3) === 3300`（**浮点安全**：`Math.round(s*1000)`） |
| R-3 | 控制器单测：`start → running=true`；`notifyUserAction` → `running=false` 且**不自动恢复**；`running=false` 时 tick **不**推进计数 |
| R-4 | `alignAutoReadInterval(3050) === 3100`（输入时对齐 0.1s）；`clampAutoReadInterval(50) === 1000` |
| R-5 | GUI（漫画横向）：开自动阅读、间隔 1.0s ⇒ 10 秒内页码至少前进 8 页（容忍调度抖动） |
| R-6 | GUI（小说）：开自动阅读、间隔 1.0s ⇒ 10 秒内 `scrollTop` 前进 ≥ 8 屏（按 `scrollTop` 差值算，每屏 = 0.9 × 容器高） |
| R-7 | **精度**：`data-interval-ms` 读数 == 输入的毫秒值（设 3.0 ⇒ 3000；设 0.5 ⇒ **夹到 1000**，低于下限） |
| R-8 | **休眠不补发**：挂起 10 拍后恢复 ⇒ **只发 1 次**，不连击（`verify:autoread` F 组） |
| R-8 | **手动暂停**：自动阅读中滚轮/按键 ⇒ `data-lp-autoread-state` 变 `'paused'`，且**停止翻页** |
| R-9 | **程序化滚动不自停**：小说自动阅读期间连续 10 秒仍在推进（证明没有误触发「手动暂停」） |
| R-10 | 持久化：设置间隔 → 重启 → 保持 |
| R-11 | `npm run verify:v7` 通过（含 `autoRead` 用例） |
| R-12 | `npm run typecheck` 三段全过 |

**回滚**：还原 `settingsStore.ts` / `shared/ipc.ts` / `main/ipc.ts` / `appStore.ts` / `ReaderView.tsx` / `NovelReader.tsx` / `reader/types.ts` / `SettingsView.tsx`；删除 `autoRead.ts`。

---

### T08 · 集成验收与文档同步

| 项 | 内容 |
|---|---|
| **优先级** | P0（收尾） |
| **依赖** | T01–T07 全部 |
| **风险** | 低 |
| **涉及文件** | `tools/qa-harness7.cjs`（新增）、`package.json`、`docs/STORAGE.md`、`docs/v6-increment-7-prd.md`（编号回填） |

**做什么**：

1. `tools/qa-harness7.cjs`：GUI 冒烟，四段：
   - **A 滑轮**：拖动 → 百分比变 → 列数变 → 持久化
   - **B 封面模式**：切模式 → 比例变 → 布局不跳动
   - **C 文件夹封面**：有/无漫画目录的 `img` 数断言
   - **D 自动阅读**：开 → 前进 → 手动 → 暂停
2. `package.json`：加 `"qa7": "node tools/qa-run-electron.cjs tools/qa-harness7.cjs --data small"`。
3. `docs/STORAGE.md`：更新 `settings.json` / `library.json` 的字段表与版本号。
4. `docs/v6-increment-7-prd.md`：回填最终 REQ 编号（REQ-16.x ~ REQ-21.x）与实现状态。

**完成判据**：

- `npm run qa7` 通过（A/B/C/D 四段全绿）
- `npm run verify:bat` / `verify:mobi` / `verify:v7` 逐条通过（**不跑复合 `npm run verify`** —— 会被安全策略拦截）
- `npm run typecheck` 三段全过
- `docs/STORAGE.md` 与 `docs/v6-increment-7-prd.md` 已更新

**回滚**：删除 `tools/qa-harness7.cjs`；还原 `package.json` / `docs/*`。

---

### 9.9 任务依赖图

```mermaid
graph TD
    T00["T00 手工回滚基线<br/>.tmp/rollback-b7/"] --> T01
    T00 --> T02
    T00 --> T04

    T01["T01 bat 防回归门<br/>REQ-16.1 · P0 · 低风险"]:::done
    T02["T02 MOBI 容器+解压内核<br/>REQ-19.1/16.5 · P0 · 高风险"]:::risk
    T03["T03 MOBI 接入管线<br/>REQ-19.1/16.5 · P0 · 中风险"]
    T04["T04 书籍大小滑轮<br/>REQ-17.1 · P0 · 中高风险"]
    T05["T05 封面尺寸模式<br/>REQ-18.1 · P0 · 中风险"]
    T06["T06 文件夹卡随机封面<br/>REQ-20.1 · P1 · 中风险"]
    T07["T07 自动阅读定时<br/>REQ-21.1 · P1 · 中风险"]
    T08["T08 集成验收与文档<br/>P0 · 低风险"]

    T02 --> T03
    T03 --> T05
    T04 --> T06
    T05 --> T06
    T04 --> T07
    T05 --> T07
    T01 --> T08
    T03 --> T08
    T04 --> T08
    T05 --> T08
    T06 --> T08
    T07 --> T08

    classDef done fill:#d4edda,stroke:#28a745
    classDef risk fill:#f8d7da,stroke:#dc3545
```

> **并行度**：T01 / T02 / T04 三者可完全并行（只依赖 T00 的备份）。T03 必须等 T02。T05 可在 T03 之后与 T04 并行。T06 需 T04 + T05。T07 只需 T04 + T05 的 UI 结构。

---

## 10. 验收方案

### 10.1 纯函数验证脚本（`tools/verify-*.ts`）

> **执行约定**：`verify-*.ts` 经 esbuild bundle 到 `.tmp/*.mjs` 后由 node 直跑（`--external:electron`）。
> ⚠️ **复合脚本 `npm run verify` 会被安全策略拦截 —— 必须逐条单跑**：
> ```
> npm run verify:bat
> npm run verify:mobi
> npm run verify:v7
> npm run verify:v6
> npm run typecheck
> ```
> **临时产物一律写 `.tmp/`。**

#### `tools/verify-bat.ts`（新增，T01）

| 断言 | 内容 |
|---|---|
| BAT-1 | `启动.bat` 与 `打包.bat` 的 CR 计数 == LF 计数 |
| BAT-2 | 两文件非 ASCII 字节数 == 0 |
| BAT-3 | `打包.bat` 含 `LUMENPRISM_NO_PAUSE` / `CI` / `mode con` |
| BAT-4 | `打包.bat` 中 `pause` 出现在最后一个守卫之后 |

#### `tools/verify-mobi.ts`（新增，T02）

| 断言 | 内容 |
|---|---|
| M-1 | 真实样本存在性（不存在则 SKIP） |
| M-2 | `isMobiContainer` 对 MOBI 真、对 EPUB 假 |
| M-3 | `readMobiHeader` 字段与实测基线一致（S1: comp=2/len=521097/cnt=128/size=4096/enc=0/enc65001） |
| M-4 | 解压后 S1 含 `你我的崩坏世界`、`西尾维新`、`<html><head><guide>`；M1 含 `<img recindex="00002"`、`<mbp:pagebreak/>` |
| M-5 | 解压长度偏差 ≤ 1% |
| M-6 | `extractMobiImageRefs(M1)` = 228 项、严格递增、`pageIndex` 连续 |
| M-7 | `detectMobiKind`：S1→novel，M1→comic |
| M-8 | `decompressPalmDoc` 边界：`distance==0` 不抛异常；`expectedSize` 超限不溢出 |
| M-9 | **零 Node** 静态检查：`packages/core/src/mobi/` 下不得出现 `node:fs` |

> **样本路径**（写进脚本常量，样本缺失时输出 `SKIP` 而非 FAIL）：
> ```
> D:\library\xs\[完结][西尾维新]世界系列1-4\Ni Wo De Beng Huai Shi Jie  - Xi Wei Wei Xin.mobi
> D:\library\mh\[完结][冬目景]昨日之歌\[Vol.moe][昨日之歌]第01卷.mobi
> ```

#### `tools/verify-v7.ts`（新增，T04/T05/T06/T07 汇总）

| 组 | 断言 |
|---|---|
| V7-1 | `clampShelfScale`：`-10 → 50`、`999 → 200`、`100 → 100`、`103 → 100`（步进向下对齐） |
| V7-2 | `shelfCardWidthPx(100,false) === 158`、`shelfCardWidthPx(200,false) === 316`、`shelfCardWidthPx(50,false) === 79` |
| V7-3 | **settings 三处一致**：断言 `AppSettings` 的键集合 == `AppSettingsPayload` 的键集合 == `settingsSet` 白名单的键集合（**防「漏字段被静默丢弃」**） |
| V7-4 | `computeCoverAspect` 各分支（见 A-1） |
| V7-5 | `pickFolderCovers` 确定性/随机性/边界（见 F-1~F-4） |
| V7-6 | `clampAutoReadIntervalMs` / `autoReadMsFromSeconds` / `autoReadScrollStepPx` / `nextAutoReadState`（见 R-1~R-4） |

> **V7-3 是本批次最有价值的断言**：它把「settings 三处必改」这条铁律**自动化**了。

#### `tools/verify-v6.ts`（修改，T04）

- **删除** G 组（L1085–1173）与 H 组（L1175–1330）。
- 保留其它所有组不变。
- 新增一条：`grep` 式静态断言 —— `groupCollapse` / `expandMode` 在 `settingsStore.ts` / `ipc.ts` / `appStore.ts` 中**零命中**。

### 10.2 GUI 冒烟（`tools/qa-harness7.cjs`）

> **沿用 `qa-harness6.cjs` 的既有模式**：CDP 求值通道 + 原生 `executeJavaScript` 交叉验证（**不一致即 FAIL**）。
> **`--data` 必须显式传**（`small` / `large`，**无默认值**；默认小库 = 假绿）。

| 段 | 内容 | 断言 |
|---|---|---|
| **A** | 书籍大小滑轮 | 拖到 150% → `data-lp-toolbar-scale-value === '150'`；网格 `getComputedStyle` 的 `grid-template-columns` 列数变化；重启后保持 |
| **B** | 封面尺寸模式 | 切 firstPage → `data-lp-card-aspect` 有 ≥2 个不同值；`getBoundingClientRect().height` 前后差 ≤ 1px |
| **C** | 文件夹卡封面 | 无漫画目录 `img===0`；含漫画目录 `0 < img ≤ 3`；同帧两次采样 `data-lp-folder-card-cover` 一致 |
| **D** | 自动阅读 | 开 → `data-lp-autoread-state === 'running'` → 10s 内 `data-lp-reader-page` 前进 ≥8；手动 `wheel` → 变 `'paused'` |

**另需修改 `tools/qa-harness6.cjs`**（T04 + T06）：

| 位置 | 改动 |
|---|---|
| `PENDING_ASSERTIONS` L322–327 | `name: '目录卡内不出现缩略图（img 数为 0）'` → 改为双态断言名 |
| 实际断言块（`folderImgCount`） | 改为：无漫画目录 `=== 0`；含漫画目录 `> 0 && ≤ 3` |
| `HEADERS_EXPRESSION` L759–775 | 移除 `data-collapsed` / `aria-expanded` / `data-full` 读取 |
| `toggleGroupByName` L787–800 | 整函数删除 |
| `clickTestId('collapse-all')` L1061 / L2456 | 删除 |
| `clickTestId('expand-all')` L1077 / L1118 / L1228 / L2285 / L2477 | 删除 |
| `[data-testid="expand-mode"] button[data-mode="partial"]` L1145 | 删除 |
| `[data-testid="group-toggle"]` L1189 | 删除 |

### 10.3 验收执行顺序（工程师照此跑）

```
1. npm run verify:bat          # 单独跑
2. npm run verify:mobi         # 单独跑
3. npm run verify:v7           # 单独跑
4. npm run verify:v6           # 单独跑
5. npm run verify:core / verify:store / verify:scan / verify:v5 / verify:i18n / verify:plugins / verify:natural / verify:reading / verify:direction   # 逐条跑
6. npm run typecheck           # 三段
7. npm run qa6:small            # 回归
8. npm run qa6:large
9. npm run qa7
```

> ⚠️ **不要执行 `npm run verify`**（复合脚本）—— 安全策略会拦截。

---

## 11. 共享知识

> 跨文件约定。工程师**必须**遵守；改动前先读本节。

### 11.1 分层与命名

| 约定 | 内容 |
|---|---|
| core 禁则 | `packages/core/src/` **不得**出现 `node:fs` / `node:path` / `electron` / `document` / `window` |
| 宿主能力 | 一律经 `packages/core/src/provider.ts` 的 `FileSystemProvider` / `RangeReader` 注入 |
| core 文件组织 | 按能力分目录：`mobi/`、`sources/`、`novel/`、`util/`、`classify/`、`archive/`、`internal/`、`viewer/` |
| core 导出 | 新增文件**必须**在 `packages/core/src/index.ts` 登记 |
| 新增文件命名 | camelCase.ts（`shelfLayout.ts` / `coverAspect.ts` / `folderCovers.ts` / `autoRead.ts`），容器解析用目录 `mobi/` |
| 注释语言 | 简体中文 |
| 注释密度 | 只写「为什么」，不写「是什么」 |

### 11.2 数值区间：只放 core 一次

> 既有范式：`packages/core/src/util/readingLimits.ts` 注释明确「区间必须放 core，否则 UI 与存盘会出现看不见的死区」。

**本批次新增的区间常量（全部在 core）**：

| 常量 | 值 | 文件 |
|---|---|---|
| `SHELF_SCALE_MIN/MAX/STEP/DEFAULT` | 50 / 200 / 5 / 100 | `util/shelfLayout.ts` |
| `DEFAULT_COVER_ASPECT` | 2/3 | `util/coverAspect.ts` |
| `FOLDER_COVER_COUNT` | 3 | `util/folderCovers.ts` |
| `AUTO_READ_MIN_MS/MAX_MS/DEFAULT_MS` | 100 / 600000 / 3000 | `util/autoRead.ts` |

**禁止**在 renderer 或 main 里硬编码这些数字。

### 11.3 settings 清洗三件套

| 值类型 | 函数 | 语义 | 例子 |
|---|---|---|---|
| 枚举 | `oneOf(value, allowed, fallback)` | 不认识 → **退回默认**，不猜不报错 | `coverSizeMode` |
| 数值 | `clampNumber(v, min, max)` | 越界 → **夹紧**（不是退默认） | `shelfCardScale` |
| 布尔 | `typeof v === 'boolean' ? v : def` | 类型不符 → 退默认 | `folderCardCover` |

**settings 落盘**：原子写（写 `.tmp` → `rename`），`patch()` **150 ms 防抖**，退出前 `flush()`；坏档退回默认值**不打扰用户**。

### 11.4 三处必改铁律（再强调）

```
settingsStore.ts（接口 + 默认值 + 清洗）
        ↕ 必须逐字段一致
shared/ipc.ts（AppSettingsPayload）
        ↕ 必须逐字段一致
main/ipc.ts（settingsSet 逐字段白名单）
        ↕
renderer/store/appStore.ts（state + 初值 + load）
```

> `main/ipc.ts` L568–571 的注释原文：「这里漏一个字段 → 渲染层写入被**静默丢弃**（改了不生效）」。
> `verify:v7` 的 V7-3 已把这条**自动化**。

### 11.5 DOM 钩子命名法

`data-lp-<component>-<attr>`

| 既有 | 新增 |
|---|---|
| `data-lp-comic-pager` / `-ready` / `-direction` / `-scroll` / `-edge` | `data-lp-toolbar-scale` / `-scale-value` |
| `data-lp-reader-book` / `-kind` / `-page` / `-pages` / `-content` | `data-lp-card-aspect` / `data-lp-cover-mode` |
| `data-lp-comic-pager` 等 | `data-lp-folder-card-has-cover` / `-cover` |
| — | `data-lp-autoread-state` / `-interval` / `-ticks` / `-toggle` / `-interval-input` |
| — | `data-lp-mobi-kind` |

**规则**：

1. **值一律是原始数值或短字符串**，不塞中文文案（QA 不解析文案）。
2. 布尔用 `'1'` / `'0'`。
3. 毫秒用整数毫秒；秒用 1 位小数字符串（`'3.0'`）。
4. 比例用 4 位小数（`'0.6667'`）。

### 11.6 错误文案风格

| 场景 | 风格 | 例 |
|---|---|---|
| 用户可操作 | 祈使句 + 具体下一步 | `暂不支持此 MOBI 压缩格式（HUFF/CDIC），请先转换格式` |
| 不可操作 | 陈述 + 原因 | `MOBI 文件结构已损坏，无法解析` |
| 兜底 | 统一收口 | `打开失败：文件结构异常或已损坏` |
| **禁止** | 英文、堆栈、术语黑话 | ~~`Invalid MOBI header at offset 0x4E`~~ |

> core 抛**中文**错误；`openNovel` 外层已有错误收口（中文透传、英文统一收口）。

### 11.7 存储键名

| 文件 | 键命名 | 示例 |
|---|---|---|
| `settings.json` | camelCase，扁平 | `shelfCardScale` / `coverSizeMode` / `autoReadIntervalMs` |
| `library.json` | camelCase，嵌在 book 条目内 | `coverAspect` |
| `progress.json` | 沿用既有 | — |

### 11.8 其它既有约定（勿破坏）

| 约定 | 位置 |
|---|---|
| 分批渲染预算：`PAGE_SIZE = 120`，滚到底（`NEAR_BOTTOM_PX = 600`）时 `limit += 120` | `ShelfGrid.tsx` L122–123 |
| 折叠 = **卸载**（返回 null，不是 `display:none`） | `ShelfGrid.tsx` |
| 目录统计口径：`buildDirectoryStats` 含整棵子树；`firstLevelEntries` 只取直接子目录 + 根桶 | `renderer/src/lib/directoryStats.ts` |
| 第一层目录卡**不列书** | 同上 |
| 封面缓存统一转 **400 px 宽 JPEG**，由 `lpcover://` 按 bookId 取 | `main/covers/coverService.ts` / `main/index.ts` |
| `registerSchemesAsPrivileged` 必须在 app ready **之前** | `main/index.ts` |
| 封面懒抽：`zip`/`cbz` 走 IntersectionObserver（`rootMargin: '320px'`） | `BookCard.tsx` L53–99 |
| 目录内第一张图用 `natCompare` 排序（**不能用 `localeCompare`** —— 「第十页」会排到「第一页」前） | `main/covers/firstPage.ts` |
| 进度标尺统一用 permille（0..1000） | `core/src/util/progress.ts` |
| `ReaderHandle` 契约 `{ next(), prev(), goTo(index) }` | `renderer/src/reader/types.ts` |
| 缩放用**整数百分比**（60–200），不用浮点倍率（`1.37*100 === 137.00000000000003`） | `ReaderView.tsx` |

---

## 12. 待明确事项

> 每条给**默认建议**。工程师按默认建议推进；PM 若有不同意见再回来调整（调整成本已标注）。

| # | 事项 | 默认建议 | 调整成本 |
|---|---|---|---|
| **12-1** | 小说「滚动时间」的确切语义？滚一屏（0.9×视口高）/ 固定像素 / 到章末跳下一章 | **滚一屏（0.9× 视口高）** | 低（只改 `autoReadScrollStepPx` 一处） |
| **12-2** | 纵向漫画的「翻页时间」语义？滚一屏 / 翻一页（= 一列） | **滚一屏**（与小说一致；纵向漫画本就是连续滚动） | 低 |
| **12-3** | 自动阅读被用户手动操作暂停后，是否自动恢复？ | **不自动恢复**（用户手动重新开启） | 低 |
| **12-4** | 自动阅读间隔用 1 个键还是 2 个（漫画/小说分开）？ | **2 个**（默认不同、语义不同） | 低 |
| **12-5** | `progressVersion` 是否跨会话持久化？ | **不持久化**（跨会话保持同一批封面更符合「稳定」直觉） | 低 |
| **12-6** | 封面比例加载完成后是否加 CSS 过渡消除跳动？ | **加 120ms 过渡** | 极低 |
| **12-7** | `.tmp/calibre-ref/` 目录**当前为空**。calibre 是 **GPLv3**，**只能参考算法，不能复制源码**。工程师需自行按 §6.1/§6.2 的偏移表与算法表实现 | **按本文档的表独立实现**（本文档已给出完整可实现的规格） | — |
| **12-8** | `SETTINGS_VERSION` 是否 2 → 3？ | **升到 3**（结构变化应升版本，便于排查） | 极低 |
| **12-9** | 老 `settings.json` 里残留的 `groupCollapse`/`expandMode` 键是否主动清理？ | **不清理**（避免每次启动改写用户文件；「不认识就忽略」已是既有约定） | 极低 |
| **12-10** | 是否 `git init` 做一次基线快照？ | **不**（用户未要求；无 remote 时 `git init` 带来误提交风险） | 低 |
| **12-11** | 自动阅读间隔是否必须对齐到 100ms（0.1s）？ | **不对齐**：存储整数毫秒、UI 显示 1 位小数。用户可设 `3.05s`（存 3050ms），只是 UI 回显会截断到 3.0 —— **需 PM 确认是否接受回显截断**；若不接受则改为强制 100ms 步进 | 低 |
| **12-12** | MOBI 漫画型与小说型是否要在 UI 上区分？ | **不区分**（`format` 统一显示「MOBI」，内部按 `kind` 分流） | 低 |
| **12-13** | HUFF/CDIC（compression=17480）本批次是否必须支持？ | **不必须**（两个样本都是 compression=2）。但**代码要留位**：解压失败时抛中文「暂不支持此 MOBI 压缩格式（HUFF/CDIC），请先转换格式」，**不白屏、不崩溃** | — |
| **12-14** | 文件夹卡封面的「3 本」是否要排除当前正在读的那本？ | **不排除**（简单且可预期） | 极低 |
| **12-15** | REQ-17.1 删除后，`library.json` 里是否残留与折叠相关的字段？ | **不涉及**（折叠状态原本就在 `settings.json`，`library.json` 无相关字段） | — |

---

## 附录 A · 本架构师的实测结论摘要

> 这些结论是本设计的**事实基础**，工程师可直接采信，不必重复调研。

### A.1 MOBI 解码算法（已锁定，权威来源：calibre `palmdoc.c` + `format_docs/compression/palmdoc.txt`）

见 §6.2。**三条纠正**：

1. `.tmp/MOBI-FINDINGS.md` 的 `length=((b&0x7F)>>2)+3` / `dist=(((b&0x03)<<8)|c)+1` **是错的**（16 位字拆错位置）。按它实现必然乱码。
2. `b == 0` 是**单个零字节**，不是 8 个零。
3. `0xC0..0xFF` 是**字节对**（`' '` + `(c ^ 0x80)`），**不是**回溯引用。把它当回溯引用 ⇒ 全文错位（实测产出 `itle=` / `ecindex` / `lign=` 等坏词）。

### A.2 记录表基址

**0x4E 正确**（calibre `headers.py` `section_offset()` = `seek(78 + n*8)` 独立佐证；实测 rec1 以 `<htm` 开头）。
**0x56 错误**（实测读出 `textLen=1816018024` 纯垃圾值）。

### A.3 类型嗅探

| 样本 | 目录 | guide 条目 | 图片引用 | 判定 |
|---|---|---|---|---|
| S1 西尾维新（1,065,680 B） | `xs\` | 多条 | 5 | **novel** |
| M1 昨日之歌（43,513,944 B） | `mh\` | **1 条**（`type="start"`） | **228** | **comic** |

⇒ **不能**按路径 / 图片数判定；**不能**用「guide 非空 ⇒ 小说」判定。

### A.4 图片引用

- 解压后属性名是 **`recindex`**（`.tmp/MOBI-FULL-FINDINGS.md` 的 `cindex` 结论需修正 —— 那是未解压字节流上的观察）。
- M1 的 recindex 序列 = **228 项**，`2..230`（缺 78），**严格单调递增**。
- JPEG 记录 = **230 条**，起始 **record 12**，在 `239→241→243` 处有跳跃。
- **推荐映射**：`recindex[k] → imageRecords[k]`（序号对齐），228/228 命中。
- 不推荐 `record[firstImage + N - 1]`（227/228，末项错位）。

### A.5 解压长度偏差

| 样本 | `textLength` | 实测解压长 | 偏差 |
|---|---|---|---|
| S1 | 521,097 | 522,830 | +0.33% |
| M1 | 24,396 | 24,574 | +0.73% |

**内容正确性已确认**（HTML 结构完整、TOC 可解析、中文正常、`</html>` 闭合）。**精确长度未最终定位**，列为 T02 的 M-5 判据（≤1%）。

### A.6 其它实测

- PalmDB `name` 字段被改写（S1=`OPYHRWY`、M1=`WHXM_-_U01V`）⇒ **书名必须用文件名**（或 EXTH 503）。
- 两个样本的 `encryptionType` 均为 0（无 DRM）。
- 两个样本的 `extraDataFlags` 均为 0。
- 两个样本的 `skeletonIndex` 均为 `0xFFFFFFFF` ⇒ **不是 KF8 文件**（`.tmp/MOBI-FULL-FINDINGS.md` 提到的「rec10 = KF8 骨架」需要重新确认）。
- 两个样本的 `textEncoding` 均为 65001（UTF-8）。
- S1 的 `ncxIndex` = 130、M1 的 `ncxIndex` = 8。

---

## 附录 B · 变更影响面速查

| 变更点 | 影响文件数 | 破坏性 | 兜底 |
|---|:--:|:--:|---|
| settings 新增 6 键 | 4（store/shared/ipc/appStore） | 中（漏改 ⇒ 静默失效） | `verify:v7` V7-3 |
| settings 删除 2 键 | 4 | 低（老档案键静默忽略） | S-9 判据 |
| 折叠三件套删除 | ~12 + 3 下游 | **高** | §9.0 备份 + D1–D32 清单 |
| `BookFormat` 加 `'mobi'` | 3（types/index/format） | 低 | — |
| `NovelContainerFormat` 加 `'mobi'` | 2 | 低 | — |
| `CLASSIFIER_VERSION` 4→5 | 1 | **中**（漏改 ⇒ 旧库永远不重扫） | C-3 判据 |
| `SNAPSHOT_VERSION` 5→6 | 1 | 低（懒算兼容） | A-2 判据 |
| `ShelfFolderCards` 加 `<img>` | 1 + 1 QA | 中（推翻 REQ-02.7） | F-5 判据（无图目录仍 0） |
| `NovelReader` 加句柄 | 1 | 低 | — |
| MOBI 解析 | 12 | **高**（算法未 100% 确定） | T02 的 M-5 判据 + 中文错误文案 |
