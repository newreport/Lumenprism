# 前端视觉与排版优化规格（v1.0）

> 唯一设计输入。旧的分期规格与可点击原型已完成使命并删除，需要追溯看 git 历史。
> 范围：**只改视觉与排版**（令牌、组件外观、页面骨架、动效、无障碍）。不改功能、不改架构、不改数据。
> 硬约束以 [../AGENTS.md](../AGENTS.md) 为准；本文与代码冲突时以本文为准，并回来改本文。

## 0. 怎么用

1. 先读 `AGENTS.md`（边界与分层）、`docs/architecture.md`（分层职责）、`docs/TESTING.md`（测试策略），再读本文。
2. 按 §8 的批次做，**一次只做一批**，每批单独提交、单独验收，不跳批、不并行改同一文件。
3. 每批完成判定 = §8 该批的「完成判定」+ §9 的验收命令全绿 + 截图人工看过。
4. 改令牌必须同步改 `tools/verify-design-tokens.ts` 的期望值，**只允许改期望值，不允许删断言或缩小扫描范围**。

三条不可越界：

- 不动 IPC、存储、路由、扫描、阅读链路、虚拟列表、懒加载这些**行为**。
- 不新增依赖，不引入 webfont，不把 three.js 提进首屏。
- 不改用户可见文案的**含义**；改大小写/措辞要走 `src/shared/i18n` 四份语言包并跑 `verify:i18n`。

## 1. 设计基准与裁决

### 1.1 这个产品是什么表面

- **Operate（工具）**：书库 / 续读 / 笔记 / 整理 / 统计 / 设置 —— 用户来把事做完，结构稳定、可扫读、密度可预期优先。
- **Read（阅读）**：小说阅读器 —— 画布零装饰，控件退到画布之外。
- **Experience（体验）**：封面流 / 爆炸视图 —— 作品本身领先，界面退后。

世界（孟菲斯）只借四样：**字体、配色、密度、一个签名动作**。它不提供导航模型、不提供控件造型、不改变页面组织。

**签名动作**：纸白卡 + 2px 墨线 + 硬投影的「贴纸卡」，按下去投影消失。底纹只允许两处（一级栏点阵、主内容区几何形），卡片、面板、弹窗、设置内容、阅读画布一律纯色。

### 1.2 裁决表（冲突时以本表为准）

| 议题 | 裁决 | 理由 |
| --- | --- | --- |
| 硬投影 `4px 4px 0` | **保留**，只两档（2px / 4px），只给贴在纸面上的卡片、按钮、徽章、分段控件 | 孟菲斯是既定世界；「零模糊块状阴影」属类别默认，被这个世界覆盖 |
| 软阴影 L1 / L2 / L3 | L1 **停用**；L2 / L3 只给浮层（菜单 / 气泡 / 对话框 / 抽屉 / Toast / 提示）与阅读器内浮层 | 深度要有偏移和模糊；浮层是另一层，不与页面卡片混用一套 |
| 毛玻璃 `backdrop-filter` | **停用**，唯一例外是阅读器深色蒙层（功能性可读性），且不得挂在滚动容器上 | 装饰性模糊是拒绝项 |
| 渐变文字 / 流光描边 / 光晕 | **删**（`.lp-shiny-text`、`.lp-shimmer-ring`、`MagicCard`） | 强调靠字重与字号，不靠渐变与光晕 |
| 渐变 | 只允许两处：封面缺省占位底、封面流舞台底。UI 表面不用渐变 | — |
| 紫色（色相 270–330°） | 界面自身设计色**禁用**：把 `--lp-c5` 从 `199 125 255` 换成 `255 126 176`（#FF7EB0，≈337°）。**不动**主题色预设 `purple` 与批注色 `purple`（见附录 B） | 紫/薰衣草是模板感来源；预设与批注色是用户可选的功能数据 |
| 大写 + 字距的小标题（eyebrow） | **禁**。改成句首大写、13px / 500 / 字距 0 | 小标题靠自身字重成立，不靠标签 |
| 字号下限 | 任何文字 ≥ 12px；除角标（徽章 / 图表刻度）外 ≥ 13px | 密集桌面工具的例外只给角标 |
| 字重 | 700 / 800 只给两个角色：页标题、卡片主数字。其余只用 400 / 500 / 600 | 层级靠字号 + 字重 + 颜色共同承担 |
| 倾斜 | 只允许「计数徽章」每屏 ≤ 1 处、-3°；禁止倾斜卡片、文本块、图片 | 倾斜是签名点缀，不是布局手法 |
| 字体 | 桌面应用不引入 webfont，但**必须只有一套字体栈**（见 §3.2），禁止 body 与 Tailwind 各写一套 | 现在两套并存且 Tailwind 那套零引用 |
| 滚动淡入 / 逐个入场 | **禁**（删 `BlurFade`）；入场只允许浮层与视图切换 | 内容不该因为滚动而出现 |
| hover 倾斜 / 3D | **禁**。hover 只有：位移 ≤ 2px + 投影变化；封面图在框内放大 1.02 | — |
| 图标 | 唯一出口 `ui/icons.tsx`（24 网格 / 线宽 1.5 / 16·20·24 三档）；`components/icons.tsx` 逐步并入；禁止 emoji 与 unicode 充当图标 | 两套图标是当前最明显的「拼装感」来源 |

## 2. 现状问题清单（证据）

> 这些是实测结果，不是推测。括号里是文件与计数，改完逐条核销。

**A. 两套设计系统并存（iOS 遗留 × 孟菲斯）**

- `styles.css` 同时定义 iOS 语义色、0.5px hairline、软阴影三档、厚玻璃材质、`linear()` 弹簧缓动、全局 `corner-shape: squircle`，与孟菲斯的 2px 墨线 + 硬投影并行。
- 软阴影仍在用：`shadow-l1` 23 文件 35 处、`shadow-l2` 4 文件 6 处、`shadow-l3` 17 文件 21 处。
- 死 CSS（零引用）：`.lp-reader-canvas` `.lp-reader-surface` `.lp-toolbar-scrolling` `.lp-frosted` `.lp-shiny-text` `.lp-hairline-b` `.lp-hairline-t` `.lp-material-scrim` `.lp-coverflow-card` `.lp-coverflow-stage` `.lp-type-large-title` `.lp-type-body` `.lp-type-callout` `.lp-type-footnote` `.lp-type-headline` `.lp-type-caption`。
- 死代码：`components/TitleBar.tsx` 零引用（壳层用的是 `features/shell/AppTitleBar.tsx`）。

**B. 排版**

- 字号阶梯断裂：`large-title 34 / title-1 28 / title-2 17 / title-3 15 / headline 15 / body 14 / callout 13 / footnote 12 / caption 11`，相邻档差 1–2px 却承担不同角色。
- `caption` = 11px + `uppercase` + `0.06em`，在 59 个文件里用了 235 处；全仓 `uppercase` 62 处，典型写法 `text-[11px] font-semibold uppercase tracking-[0.12em]`（`components/*Section.tsx` 几乎每个都有）。
- 任意字号泛滥：`text-[10.5px]` `text-[11px]` `text-[11.5px]` `text-[12px]` `text-[12.5px]` 分布在 `ReaderTextRulesSection` `PdfWorkflowDialog` `CatalogDialog` `DataSection` `BackupSection` `AppLockSection` `PluginSettingsSection` `PdfReader` 等。
- 任意圆角：`rounded-[2px]` `rounded-[3px]` `rounded-[4px]` `rounded-[5px]` `rounded-[6px]` `rounded-[14px]` 零散分布；旧别名 `rounded-lg` 30 文件 109 处、`rounded-md` 12 文件 59 处，与语义圆角（control / card / sub / pill）冲突。
- 字重滥用：`font-medium` 174、`font-semibold` 126、`font-bold` 111、`font-extrabold` 47，层级靠「再加粗一点」堆出来。
- 字体栈冲突：`styles.css` 的 `body` 用 `-apple-system / SF Pro Text / Segoe UI Variable`，`tailwind.config.js` 的 `fontFamily.sans` 用 `MiSans / HarmonyOS Sans SC / …`，而 `font-sans` **零引用** —— 配置里的那套从来没生效。

**C. 颜色**

- `--lp-c5: 199 125 255` 是紫，用在 `ui/Token.tsx`（筛选条件胶囊）、`AppRail` 笔记图标、`PageKit.KpiTile` 的 `lilac`、`NotesScreen` / `ReaderShell` / `NovelAnnotationsPanel` 的颜色标签、`LibrarySub` 的 WebDAV 标识、`ShelfTreemap` 瓦片。
- 选中态不统一：`Chip` 选中用 `bg-c3`（薄荷），`SegmentedControl` 与 `IconButton` 选中用 `bg-accent`。契约是「主题色管选中态」。
- 焦点环是墨黑：`:focus-visible { outline: 2px solid rgb(var(--ink-900)) !important }`，与「主题色管焦点环」相悖，且 `!important` 会压掉组件自己的环。
- `Button` 的 `danger` 与 `r` 两个变体完全相同（`bg-c1 text-paper-100`）。

**D. 深度与材质**

- 软阴影与硬投影同时出现在同一屏（书架卡片硬投影、气泡软阴影、设置卡片软阴影）。
- `backdrop-blur` 7 文件 15 处、`lp-material-thick` 3 文件 12 处。
- `components/magic/` 三件套与孟菲斯无关且仍在用：`MagicCard`（`BookCard` 鼠标光晕）、`ShimmerButton`（`CacheSection` / `DataSection` / `EmptyState`）、`BlurFade`（`EmptyState` 滚动淡入）。

**E. 组件**

- `Button` 有 8 个变体：`primary / secondary / quiet / danger / y / m / b / r`。后四个是糖果色按钮，破坏「一屏一个主按钮、次按钮一种样式」。
- 点击目标偏小：`Button sm` 高 28px、`IconButton sm` 28×28。
- 按下反馈叠加：`Button` 的 `active:translate-x-0` 与 `.lp-pressable` 的 `scale(0.96)` 同时作用。
- 图标两套：`ui/icons.tsx` 1 套映射 vs `components/icons.tsx` 56 个导出。

**F. 页面骨架**

- 页边距不一致：`PageScaffold` 用 `px-page`（30px），`LibraryHeader` 用 `px-5`（20px）。
- 书库页头标题字号用内联 `style` 随滚动连续插值（28 → 20px），并按标题长度再降 8px —— 字号脱离阶梯（`verify-design-tokens.ts` 为它开了唯一豁免）。
- 设置叶子仍然渲染旧视觉：`features/settings/*Leaves.tsx` 继续引用 `components/` 下的 `AiDictionarySection` `AppLockSection` `BackupSection` `CacheSection` `DataSection` `FontLibrarySection` `InteropSettingsSection` `LanguageSection` `LogSection` `PluginSettingsSection` `ReaderTextRulesSection` `SyncSection` `ImageEnhanceSettings`，这些文件里是大写 11px 小标题 + `ShimmerButton` + framer-motion。
- `tools/verify-design-tokens.ts` 虽然把 `components/` 与 `features/settings/` 放进了 `SCAN_ROOTS`（`LEGACY_ROOTS`），但这两层**只查颜色字面量与旧视觉别名，不查任意字号与任意圆角**；`COLOR_LITERAL_EXEMPT` 还整体豁免了 `components/EmptyState.tsx`、`components/icons.tsx`、`components/ImageEnhanceSettings.tsx`、`components/magic/MagicCard.tsx`、`features/settings/AppearanceLeaves.tsx` 与三个 shelf-scene 文件的颜色与内联样式检查。所以上面这批残留基本没有断言兜底。

**G. 阅读器**

- 15 处写死深色底 `#0e0e12` / `#1b1b22`（`PdfReader` `ComicScrollReader` `ComicPagerReader` `PdfWorkflowDialog` `PdfOrganizeDialog`），而 `.lp-reader-canvas` / `.lp-reader-surface` 两个类零引用。

## 3. 目标令牌（唯一数值来源：`apps/desktop/src/renderer/src/styles.css`）

Tailwind 只做同名映射，不存第二份数值。改数值只改 `styles.css`，并同步 `tools/verify-design-tokens.ts`。

### 3.1 颜色

| 角色 | 令牌 | 值 | 用途 |
| --- | --- | --- | --- |
| 墨黑 | `--ink-900` | `20 20 20` | 文字、2px 描边、硬投影。**禁止 `#000`** |
| 次级文字 | `--ink-700` / `--ink-500` | `63 60 56` / `85 82 77` | 正文次级、说明、元信息 |
| 弱文字 | `--ink-400` / `--ink-300` | `140 135 126` / `184 176 162` | **只允许 ≥18px 文字与非文字（描边、图标）**，小字不许用 |
| 纸面 | `--paper-50/100/200` | `251 245 233` / `255 255 255` / `243 234 216` | 页面底 / 卡片 / 凹槽 |
| 主题色 | `--accent*` | 用户预设 | 主按钮、选中态、进度、焦点环、链接 |
| 糖果六色 | `--lp-c1…c6` | `#FF6B6B` `#FFD23F` `#3BCEAC` `#4D96FF` **`#FF7EB0`** `#FF9F1C` | 只做装饰、分类标识、图表序列。**禁止做按钮底色** |
| 语义色 | `--rose` `--amber` `--green` | 保持 | 错误 / 警告 / 成功，不与糖果色混用同一语义 |

对比度门槛（逐条用取色器核）：正文 ≥ 4.5:1；≥18px 或 ≥14px/700 的文字 ≥ 3:1；墨线对底 ≥ 3:1；`--accent` 上的文字（`--accent-contrast`）≥ 4.5:1。

### 3.2 字体与字号阶梯

**字体栈只有一套**，写在 `styles.css` 的 `body` 上，Tailwind 的 `fontFamily.sans` 指向同一个 CSS 变量（`var(--lp-font-sans)`），`font-sans` 用不用都行，但不许再出现第二份列表。中文 / 日文 / 繁体按 `html[lang]` 覆盖的现有规则保留。

| 令牌（Tailwind 类） | 字号 / 行高 | 字重 | 字距 | 角色 |
| --- | --- | --- | --- | --- |
| `large-title` | 28 / 34 | 800 | -0.02em | 页头 h1，**每屏只 1 个** |
| `title-1` | 22 / 28 | 700 | -0.01em | 大区块标题（设置组、统计大区） |
| `title-2` | 18 / 24 | 700 | 0 | 区块 h2、面板标题 |
| `title-3` | 15 / 21 | 700 | 0 | 卡片标题、列表主行 |
| `headline` | 15 / 21 | 600 | 0 | 列表主行强调（与 `title-3` 同号不同重） |
| `body` | 14 / 21 | 400 | 0 | 正文、说明 |
| `callout` | 13 / 19 | 400 | 0 | 次要说明 |
| `footnote` | 13 / 18 | 500 | 0 | 控件文字、标签、元信息 |
| `caption` | 12 / 16 | 600 | 0 | **仅**徽章 / 角标 / 图表刻度；取消 `uppercase` 与 `0.06em` |

规则：

- 相邻角色必须**字号不同或字重不同**，不许只靠颜色区分层级。
- 禁止 `text-[Npx]` 任意字号；旧层（`components/`、`features/settings/`）本轮清零。
- 数字列、计数、进度、时长用 `tabular-nums`（全局已开，保留）。
- 代码 / 路径 / 哈希才用等宽（`lp-mono`），不许拿等宽当「技术感」装饰。
- 标题与短块加 `text-wrap: balance`，正文加 `text-wrap: pretty`（渐进增强，不支持时无副作用）。

### 3.3 间距

4pt 刻度保留：`2 / 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48`。语义间距：

| 令牌 | 现值 | 目标 |
| --- | --- | --- |
| `--lp-page-gutter` | 30px | **24px**（`PageScaffold` 与 `LibraryHeader` 统一用它，不再写 `px-5`） |
| `--lp-card-padding` | 18px | **20px** |
| `--lp-group-gap` | 16px | 16px |
| `--lp-group-title-gap` | 8px | 8px |
| `--lp-row-height` | 44px | 44px |
| `--lp-toolbar-height` | 48px | 48px |
| `--lp-rail-width` / `--lp-sidebar-width` | 78 / 236 | 不变 |

节奏规则：标题上方留白 ≥ 下方的 2 倍；同组元素 ≤ 8px；跨组 ≥ 16px；区块之间 ≥ 24px；页面底部留白 ≥ 40px。禁止 `p-[Npx]` `gap-[Npx]` 这类任意值进入基础层。

### 3.4 圆角

五档语义圆角：`control 10` / `sub 12` / `card 18` / `dialog 18` / `sheet 18` / `item 18` / `pill 999`。**删除** `tailwind.config.js` 里的 `sm2 / sm3 / md / lg / xl2 / xl3 / xl4` 旧别名，调用点迁到语义名；禁止 `rounded-[Npx]`。全局 `corner-shape: squircle` 与 `.rounded-full` 例外保持不变。

### 3.5 描边与深度

- **描边唯一 2px `--ink-900`**。删除 `.lp-hairline-b` / `.lp-hairline-t`（0.5px）与 `--lp-separator` 的分隔用法；组内分隔用 `border-dashed` + `--lp-memphis-dash`，或 12% 墨色实线。
- **页面内深度只有两档硬投影**：`hard-sm`（2px 2px 0）与 `hard`（4px 4px 0）。卡片默认 `hard`，按钮 / 徽章 / 分段控件 `hard-sm`。
- **浮层**（Menu / Popover / Dialog / Sheet / Toast / Tooltip）：2px 描边 + 软阴影，气泡类 L2、对话框与抽屉 L3。阅读器内浮层同。
- 停用 `--lp-shadow-l1` 与 `shadow-l1` / `shadow-l1-hover`（卡片不再用软阴影）。

### 3.6 动效

- **hover**：卡片与按钮 `translate(-1px, -1px)` + 投影 `hard-sm → hard`；封面图在 `overflow-hidden` 框内 `scale(1.02)`。禁止 rotate / tilt / 3D / 阴影发光。
- **press**：全应用只有一种 —— 回到原位 + 投影消失。删除 `.lp-pressable` 的 `scale(0.96)`（或删除按钮的 `active:translate`，二选一，**不许叠加**）。
- **时长**：`--lp-dur-fast 120ms` / `--lp-dur 200ms` / `--lp-dur-sheet 280ms` / `--lp-dur-page 320ms`（原 `nav 420` / `page 460` 合并为 320）。
- **缓动**：统一一条 `--lp-ease: cubic-bezier(0.2, 0.8, 0.2, 1)`；删除三条 `linear()` 弹簧（menu / sheet / nav）。
- **入场**：只保留浮层四种（menu / dialog / sheet / toast / tooltip）与视图切换 180ms 淡入。禁止列表、卡片、整页的逐个淡入。
- `prefers-reduced-motion` 全局归零保留，并确认覆盖 framer-motion（`setAppReducedMotion` 已有）。

### 3.7 图标

唯一出口 `ui/icons.tsx`：24 网格、线宽 1.5、圆角端点、尺寸只允许 16 / 20 / 24。`components/icons.tsx` 的 56 个导出按「同名优先」并入，用不到的删除。禁止 emoji / unicode 字符充当图标。

## 4. 组件规格

| 组件 | 允许的变体 | 尺寸 | 状态 | 禁止 |
| --- | --- | --- | --- | --- |
| `Button` | `primary`（accent 填充）/ `secondary`（纸白）/ `quiet`（无描边）/ `danger`（`c1` 填充 + 纸白字）。**删除 `y` `m` `b` `r`** | sm 32 / md 36 / lg 44 | hover 抬起、press 归零、loading 转圈、disabled 40% | 一屏多个 primary；渐变；流光；软阴影 |
| `IconButton` | `quiet` / `solid` / `accent` / `danger` | 32 / 36 / 40 | `active` 用 accent | 小于 32 的点击目标 |
| `Chip` | 筛选胶囊 | 36 | **选中用 accent**（不再用 `c3`） | 糖果色做选中底 |
| `SegmentedControl` | 单选 + roving tabindex（保留） | sm 32 / md 36 | 选中 accent | — |
| `Card` | `paper`（默认）/ `cream`（凹槽，无投影） | — | — | 卡内再套描边卡（用虚线分隔） |
| `Dialog` / `Sheet` | — | — | 入场 280ms | 硬投影 |
| `Menu` / `Popover` / `Tooltip` / `Toast` | — | — | 入场 200ms / 120ms | 硬投影 |
| `TextField` / `SearchField` / `Select` | — | 36 | focus 用主题色环 | 任意高度 |
| `Slider` / `Toggle` | — | — | 轨道 2px、拇指 16px、描边 2px | 软阴影拇指 |
| `EmptyState` | 静态插画 + 标题 + 一句说明 + 一个 primary 按钮 | — | — | framer-motion 淡入、`ShimmerButton` |
| `ProgressRing` | 数据用途 | — | — | 当装饰用 |
| 焦点环 | 全局 `:focus-visible`：`2px solid rgb(var(--accent))`、`outline-offset: 2px`；accent 底控件用墨黑环 | — | 不做动画 | `!important` 压组件环 |

## 5. 页面级排版

**通用骨架（`PageScaffold`）**：内容区 `max-width 1180px`、左右 `px-page`（24px）、顶部 24px；页头 = h1（`large-title`）+ 一句说明（`callout`）+ ≤ 5 个控件，页头下 2px 墨线；区块间距 24px；卡片间距 16px；底部留白 40px。**页内不出现「返回」按钮**（一级栏已是导航）。

- **书库**：页头允许 96 → 64px 收缩，但标题字号只能落在 `large-title`(28) 或 `title-1`(22) 两档，**不再连续插值**（同时删掉 `verify-design-tokens.ts` 里为它开的内联字号豁免）。计数徽章允许 -3° 倾斜，每屏 ≤ 1 处。六格式切换器、搜索、排序、「⋯」保持现有位置。
- **续读 / 笔记 / 整理 / 统计**：卡片栅格最小卡宽 160px、间距 16px；统计页 `KpiTile` 每屏 ≤ 4 个，label 用 `footnote`（不放大写），数值用 `title-2` + `tabular-nums`。
- **设置**：dock + 瀑布流结构不变；叶子内容里的旧 `components/*Section.tsx` 必须换成 `src/ui` 组件与新排版（这是本轮最大的工作量，见 D4）。
- **阅读器**：画布零装饰不变（无底纹、无贴纸、无硬投影）；顶栏 / 底栏 / 320px 停靠面板用新令牌；面板浮层用软阴影；15 处写死深色底改成 `--lp-reader-canvas-bg` / `--lp-reader-chrome-bg` 两个令牌，并接上或删除 `.lp-reader-canvas` / `.lp-reader-surface`。
- **标题栏**：只留 logo + 窗口按钮（现状已符合），删除死代码 `components/TitleBar.tsx`。

## 6. 无障碍与键盘

- 每个控件有可读名称；图标按钮必须有 `aria-label`。
- 标题层级逐级下降，不跳级；`tabindex` 不大于 0；Tab 顺序 = 视觉顺序。
- 焦点环立即出现、不做动画、不被 sticky 头部遮住。
- 对比度按 §3.1 逐条核；弱文字（`ink-400` / `ink-300`）不许用在 13–14px 正文上。
- 文本缩放 125% / 150% 不破版、不截断关键信息；窗口 1024 / 820 宽不出现横向滚动。
- `prefers-reduced-motion` 下所有过渡与动画归零，且不留下隐藏内容。

## 7. 性能与实现约束

- 不动虚拟列表、分页、封面懒加载、扫描增量、three.js lazy。
- 滚动容器上不许出现 `backdrop-filter` / `filter`；`will-change` 只留在封面流卡片上。
- 删除 `MagicCard` 后，`BookCard` 的 hover 改纯 CSS（位移 + 投影），不引入新的 JS 监听。
- 图片继续 `loading="lazy"` + `decoding="async"`；封面占位用纯色或既有几何底，不加新动画。
- 不新增依赖；`framer-motion` 本轮只删使用点，**不卸载依赖**。

## 8. 分批任务

每批单独提交，提交信息用 Conventional Commits + 中文。

### D0 令牌与清理

范围：`styles.css`、`tailwind.config.js`、`tools/verify-design-tokens.ts`。
内容：落地 §3 的全部令牌；删除 §2-A 列出的死 CSS 与 `components/TitleBar.tsx`；删除旧圆角别名与 `shadow-l1`；`--lp-c5` 换值；焦点环改 accent；同步 verify 期望值。
完成判定：`typecheck` + `verify:design-tokens` + `verify:theme` + `verify:ui-kit` 全绿；`grep` 断言（§9）里 D0 相关项为 0。
不要做：这一批不碰任何页面与业务组件。

### D1 排版

范围：全渲染层（`ui/`、`features/`、`components/`、`screens/`、`reader/`）。
内容：§3.2 阶梯落地；清掉 `uppercase` 小标题与 `text-[Npx]` / `rounded-[Npx]` 任意值；字重收敛到 400/500/600（页标题与卡片主数字除外）；字体栈统一。
完成判定：把 `components/` 与 `features/settings/` 从 `LEGACY_ROOTS` 升格为与基础层同一套规则（任意字号、任意圆角也必须为 0），并同步收缩 `COLOR_LITERAL_EXEMPT`（`MagicCard.tsx` 已在 D2 删除，条目一并去掉）；**扩范围与清干净必须同一次提交**，否则断言必红。`verify:design-tokens` 绿。
不要做：不改组件结构、不改交互。

### D2 组件

范围：`src/ui/*`、`components/magic/*`、`components/icons.tsx`。
内容：`Button` 删四个糖果变体并统一尺寸；`Chip` 选中改 accent；浮层改软阴影、卡片改硬投影；press 反馈二选一；删除 `MagicCard` / `ShimmerButton` / `BlurFade` 及其使用点；图标并入 `ui/icons.tsx`。
完成判定：`verify:ui-kit` 绿；`grep -r "MagicCard\|ShimmerButton\|BlurFade" apps/desktop/src` 为 0；`verify:design-tokens` 绿。

### D3 页面骨架与五个一级页

范围：`features/pages/*`、`features/library/*`、`features/shell/*`、`screens/*`。
内容：页边距统一 `px-page`；书库页头字号落档；统计 `KpiTile` 排版；空状态去动效；底纹仍只在一级栏与主内容区。
完成判定：六个一级页在 1440 / 1024 / 820 三档窗口下截图人工看过；`verify:shelf-scale`、`verify:v6`、`verify:ui-kit` 绿。

### D4 设置叶子与阅读器

范围：`features/settings/*`、`components/*Section.tsx`、`reader/*`、`features/reader-shell/*`。
内容：设置叶子里的旧 Section 全部换成 `src/ui` 组件与新排版；阅读器 15 处硬编码深色改令牌；接上或删除两个死类。
完成判定：`verify:design-tokens`（含新扫描范围）绿；设置 28 叶子逐叶截图看过；阅读器三态（沉浸 / 工具 / 面板）三种格式各看一眼。

### D5 验收与截图

内容：重拍 `docs/screenshots/` 里的 8 张图并更新根 `README.md` 的图注；把改动写进 `CHANGELOG.md`；跑 `npm run dist:dir` 给出 `dist\win-unpacked\Lumenprism.exe`。
完成判定：§9 全部通过。

## 9. 验收

**命令**（逐条跑，复合 `npm run verify` 会被拦）：

```
npm run typecheck
npm run verify:design-tokens
npm run verify:theme
npm run verify:ui-kit
npm run verify:i18n          # 只有改了文案才需要
npm run verify:shelf-scale   # 改了书库才需要
```

**grep 断言**（在仓库根跑，每条应为 0 命中）：

```bash
# 死组件与装饰动效
grep -rn "MagicCard\|ShimmerButton\|BlurFade" apps/desktop/src --include=*.tsx
# 旧圆角别名与旧阴影别名
grep -rn "rounded-sm2\|rounded-sm3\|rounded-md\b\|rounded-lg\b\|rounded-xl2\|rounded-xl3\|rounded-xl4\|shadow-l1\b\|shadow-lift\|shadow-card\|shadow-popover\|shadow-hairline" apps/desktop/src --include=*.tsx
# 大写小标题与任意字号
grep -rn "uppercase" apps/desktop/src --include=*.tsx
grep -rn "text-\[[0-9.]*px\]" apps/desktop/src --include=*.tsx
# 渐变文字 / 流光 / 毛玻璃
grep -rn "lp-shiny-text\|lp-shimmer-ring\|backdrop-blur" apps/desktop/src --include=*.tsx
# 紫色设计色
grep -rn "199 125 255" apps/desktop/src
# 阅读器硬编码深色
grep -rn "#0e0e12\|#1b1b22" apps/desktop/src --include=*.tsx
```

**截图检查**（Windows 桌面 2，窗口放 `Lumenprism-Test`）：1440×900 / 1024×768 / 820×1180 三档 × 浅色 / 深色；每页看首屏；阅读器看三态。逐张核：

- 一屏只有一个主按钮；页头控件 ≤ 5。
- 卡片是 2px 墨线 + 硬投影；浮层是 2px 墨线 + 软阴影；没有模糊玻璃、没有渐变文字。
- 没有大写追踪小标题；没有 11px 文字；标题字号落在阶梯上。
- 选中态与焦点环是主题色。
- 弱文字没有用在正文上；正文对比度达标。
- 底纹只出现在一级栏与主内容区；阅读画布干净。

## 10. 明确不要做

- 不改功能、交互流程、路由、IPC、存储、扫描、阅读链路。
- 不新增依赖、不引入 webfont、不把 three.js 提进首屏。
- 不为了过检查而删断言、缩小扫描范围或改弱 `verify:*`。
- 不做「顺便重构」：一批只动一个方向，超大文件拆分不在本轮范围。
- 不动 `data/`、不删用户文件；不 push、不发 Release。
- 不在滚动容器上加 `backdrop-filter` / `filter`。

## 附录 A：规则来源

| 本文条款 | 来源 |
| --- | --- |
| 一套系统：一种按钮、一种卡片、一套圆角、一种描边、一种链接 | design-taste-frontend `system.md` |
| 字号下限、字重克制、句首大写、标签不追踪、每档 ≥1.3× 级差 | design-taste-frontend `layout-v4.md` §5 |
| 对比度门槛、焦点环、控件命名、tabindex、标题层级 | design-taste-frontend `system.md` Access |
| hover 抬起 2px、按下反馈、封面框内放大 1.02、禁止 tilt | design-taste-frontend `SKILL.md` 规则 5 |
| 禁止紫 / 薰衣草、禁止渐变文字、禁止装饰性玻璃、禁止滚动淡入 | design-taste-frontend `SKILL.md` §6 + impeccable `craft-floor.md` |
| 深度要有偏移与模糊；间距上紧下松；状态齐全；浏览器默认表面也要主题化 | impeccable `craft-floor.md` |
| 世界只借字体 / 配色 / 密度 / 一个签名动作；控件用平台标准件 | impeccable `mode-operate.md` |
| 字号阶梯、字重、度量、换行 | impeccable `typeset.md` |
| 分组靠邻近、节奏靠松紧对比、4 单位基准刻度 | impeccable `layout.md` |
| 硬投影、糖果色、奶油底、底纹两处、阅读画布零装饰 | 用户指定的孟菲斯世界（brief 优先） |

## 附录 B：已知偏离（有意保留）

1. **主题色预设 `purple`（`#af52de` / `#c77dff`）** 色相落在 270–330° 禁带内。它是 `packages/core/src/theme.ts` 的 10 套预设之一，被 `verify:theme` 断言数量、且 `accentColor` 已持久化在用户设置里；删改属于功能变更，不在本轮范围。**保持不动**，在此记录。
2. **批注五色含 `purple`**（`packages/core/src/annotations.ts` 的 `ANNOTATION_COLORS`）是用户可选的批注颜色，属于内容数据而非界面设计色，**不动**。注意 `ui/Token.tsx` 等处的 `bg-c5` 是界面色，随 `--lp-c5` 换值；颜色 **id**（`'purple'`）保持不变，避免动持久化数据。
3. **12px 角标**（`caption`）低于 13px 通用下限，仅限徽章 / 图表刻度，属于密集桌面工具的显式例外。
4. **framer-motion** 本轮只删使用点，不卸载依赖，避免牵连 `ReaderShell` 等仍在使用的模块。
