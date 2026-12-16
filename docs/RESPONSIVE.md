# RESPONSIVE —— 三棵独立界面树（desktop / tablet / mobile）

> 第十八批口径（2026-12-16）。**当前有效结论**：
> 1. 界面不是「一套 DOM + 三档覆盖」，而是三棵互斥挂载的独立树：`desktop`（≥1200）、`tablet`（640–1199）、`mobile`（≤639）。跨断点 = 卸载旧树、挂载新树；禁止 `display:none` / `invisible` 隐藏旧树。
> 2. `<html>` 是唯一带 `data-lp-tree` 的元素（值 `desktop|tablet|mobile`）；`data-lp-tier` 保留 `compact|medium|expanded` 三档；`data-lp-density`：mobile 写 `compact`，tablet 写 `portrait|landscape`，desktop 不写。壳层根用 `data-lp-tree-root`。
> 3. 三棵目录互不复用屏组件：`features/shell + features/pages`（桌面，像素不变）、`features/tablet/{shell,screens}`、`features/mobile/{shell,screens}`。状态跨档靠 store（路由 / 会话 / 滚动记忆 / 设置组 / 阅读镜像）。
> 4. 样式唯一入口：手机 `styles/mobile/v17-*.css` 九份；平板 `styles/tablet/v18-*.css`；都只挂各自的 `html[data-lp-tree='…']`，`!important` 0 处、禁止 `vh/dvh`（用 `--lp-vh` 实测链）。历史批次细节见 git 历史与 [../CHANGELOG.md](../CHANGELOG.md)。

## 1. 断点与树映射（唯一真值）

| 档位 | 宽度 | 树 | 壳层 | 样式前缀 |
| --- | --- | --- | --- | --- |
| `compact` | ≤639 | `mobile` | `features/mobile/shell/MobileShell.tsx`（底部 dock 4 项） | `html[data-lp-tree='mobile']`（`v17-*.css`） |
| `medium` | 640–1199 | `tablet` | `features/tablet/shell/TabletShell.tsx`（左侧常驻导轨 6 项） | `html[data-lp-tree='tablet']`（`v18-*.css`） |
| `expanded` | ≥1200 | `desktop` | `features/shell/AppShell.tsx`（左图标栏 78px + 二级栏） | 桌面样式（不挂树前缀） |

- 真值在 `apps/desktop/src/shared/responsive.ts`（`BREAKPOINT_COMPACT_MAX = 639`、`BREAKPOINT_MEDIUM_MAX = 1199`、`layoutTierFor`）与 `apps/desktop/src/renderer/src/lib/appTree.ts`（`AppTree`、`treeForTier`、`applyTreeAttributes`）。组件里禁止硬编码 639/1199 或 `innerWidth <` 判档，运行时只走 `useLayoutTier()` / `useAppTree()` / `useTouchLayout()`（`useTouchLayout` 对 mobile + tablet 为 true）。
- `AppRoot.tsx`：desktop 静态 `AppShell`；tablet `lazy(() => import('@/features/tablet/shell/TabletShell'))`；mobile `lazy(() => import('@/features/mobile/shell/MobileShell'))`；**不做跨树空闲预取**，tablet/mobile 各自按需加载自己的 chunk 与壳层 CSS；各自 Suspense 骨架 `tablet-shell-skeleton` / `mobile-shell-skeleton`（骨架不带 `data-lp-tree`，壳根用 `data-lp-tree-root`）。
- 闸门：`verify:responsive`（静态：三档/三树/目录/lazy/互斥/样式前缀/`!important`=0/无 vh）；`qa:matrix`（运行时：`[data-lp-tree]` 仅 1 个、`[data-lp-screen]` 去重仅 1 个、切档后旧树独有 testid 为 0）；`qa-tier-handoff`（切档状态交接）。

## 2. 平板树（第十八批新增）

- 目录：`features/tablet/shell/{TabletShell,TabletRail,TabletPageHeader,...}.tsx` + `features/tablet/screens/{library,continue,notes,organize,stats,settings}/`；每屏独立组件，**不复用** `features/mobile/**` 的壳/屏，也不用 `features/pages/**` 桌面屏；允许共享 store / lib / `src/ui` / 非屏幕通用组件 / `features/settings` 业务 hook。
- 形态：左侧常驻导轨（6 项：书库 / 续读 / 笔记 / 整理 / 统计 / 设置，带图标+文字，热区 ≥44）；内容区按宽度多列（768 宽 ≥3 列，1180 宽 ≥5–6 列）；设置 QQ 两级并双栏（左 260px 组列常驻 + 右详情）；阅读器沿用 `features/reader-shell` 触控 HUD，平板样式在 `styles/tablet/v18-reader.css` 补齐。
- 视口验收：`768×1024`（竖）、`820×1180`、`1024×768`、`1180×820`；`1024×768` / `1180×820` 因 ≥640 且 <1200 归平板，桌面从 1280 起。
- DOM 契约：壳根 `.lp-t-shell[data-lp-tree-root='tablet']`；导轨 `data-testid="tablet-rail"`，按钮 `tablet-rail-{library,continue,notes,organize,stats,settings}`；屏根 `data-lp-screen="<key>"`、宿主 `data-lp-screen-host`；整理入口 `tablet-organize-{health,tags,collections}`；统计子页 `tablet-stats-tabs` + `[data-subtab]`；笔记子页 `tablet-notes-tabs`；设置组 `settings-groups` / `[data-settings-group-id]`；屏内目标记号与手机同名（`library-scroller` / `continue-page` / `notes-page` / `organize-landing-page` / `organize-health-page` / `organize-tags-page` / `organize-collections-page` / `stats-page` / `settings-page` / `settings-intro`）。
- 同一时刻只挂当前屏（if/else 唯一分支），无隐藏层。

## 3. 手机树（第十七批重建，持续生效）

- 目录：`features/mobile/shell/`（`MobileShell` / `MobileDock` / `MobilePageHeader` / `MobileSubTabs` / `WorkbenchTabs` / `MobileRowAction` / `mobileRoutes` / `scrollMemory`）+ `features/mobile/screens/{library,continue,notes,organize,stats,settings}/`；旧 `features/mobile/pages/*` 与旧十份 `styles/mobile-*.css` 已物理删除。
- 15 个验收屏：library / continue / notes / organize / organize-checkup / organize-tags / organize-collections / stats / stats-goals / stats-achievements / stats-records / settings / settings-about / comic-menu / novel-menu。
- 形态：底部 dock 固定 4 项（书库 / 续读 / 三合一笔记·整理·统计 / 设置，设置页不隐藏）；页头「返回 / 小字标题 + 计数 / 右槽 1 个主操作 + 回到顶部（`visibility` 占位）」；三合一与子页胶囊全部 `flex:1 1 0` 严格等分横滑；手机按「行」排（label 行 / value 行完整不截断 / 整宽按钮行）。
- 样式：`styles/mobile/v17-{shell,library,continue,notes,stats,workbench,settings,reader,ui}.css` 九份，全部 `html[data-lp-tree='mobile']`，`!important`=0，无 vh/dvh；通用基座（`--lp-m-page-gutter`、`.lp-tap`、`lp-m-row*` 等）在 `v17-shell.css`，共享浮层在 `v17-ui.css`，旧 `mobile-settings.css` 的 `[data-settings-leaf]` 规则在 `v17-settings.css`。
- 手机树 44×44 图标钮（阅读器页头 / 步进钮 / 抽屉）去掉 `.lp-tap::after` 冗余外扩，避免 2px 描边外多算 2px 判横向溢出。
- 屏键与目标记号：`data-lp-screen` 去重仅 1 个（阅读器为 `reader`），切换后旧屏组件整棵卸载；`tools/qa-mobile-cards.cjs` 双档 15 屏断言（每档 163 条）与截图 `docs/screenshots/mobile-v17/`（30 张）。

## 4. 触控与视口硬规则（跨手机 / 平板）

- **不猜浏览器高度**：`--lp-vh` 由 `lib/viewportMetrics.ts` 用 `visualViewport.height`（回退 `innerHeight`）首帧前写入；高度链 `html/body(var(--lp-vh,100%)) → #root(100%) → 壳层(100%)`；手机 / 平板 CSS 与 TSX 禁止 `vh` / `dvh`。安全区只在 `standalone|fullscreen|visualViewport.offsetTop>0` 时采信，否则 0；页头 `padding-top` 只吃 `var(--lp-safe-top)` 一份；`?diag=1` 浮层用于真机取证。
- **按钮四档**：`styles/button-scale.css`（一级 48/15/20、二级 44/14/16、三级 44×44、胶囊 36/13/12）；手机/平板树不写散装尺寸；`verify:mobile-buttons` 静态扫，`qa:reader-geometry` / `qa:matrix` 运行时量。
- **触控手势**：热区 ≥44、间距 ≥8、长按 500ms；range 44 高 + `touch-action: pan-y`，横向位移 >8px 才接管拖滑块（`qa-touch-gestures`）。
- **分段条平分**：`MobileSubTabs` 与 `SegmentedControl.lp-m-segmented-even` 都是 `flex:1 1 0` + `min-width:max-content` + 容器 `overflow-x:auto`。
- **手机按行**：`lp-m-row-label` / `lp-m-row-value`（不 truncate）/ `lp-m-row-button`（44 高整宽）；桌面 `DataSection` / `CacheSection` 分支像素不变。
- **阅读器触控面板**：手机为底部全宽 sheet（`position:absolute; left/right/bottom:0; z-index:60; width:100%; padding-bottom:var(--lp-safe-bottom)`，高度 60% `--lp-vh`）；把手 `.lp-panel-handle` 桌面隐藏 / 触控 flex 居中 44 高 + 40×4 横条；标题与页签行 46px（44 图标钮 + 2 描边）；目录摘要与页项 44px；小说抽屉把手 44px；`…` 抽屉 `[data-lp-reader-drawer]` / 小说 `[data-lp-novel-drawer]`，几何闸门两者都认（旧 `[data-lp-reader-tool-sheet]` 保留兼容）。

## 5. 布局「自己测」：三树矩阵

- 脚本：`tools/qa-matrix-v18.cjs`（`npm run qa:matrix`）。视口：
  - 手机：`390×606 / 390×844 / 360×800 / 412×915`（4 视口 × 15 屏）；
  - 平板：`768×1024 / 820×1180 / 1024×768 / 1180×820 / 844×390`（5 视口 × 15 屏；按宽度断点 844×390 属 medium→tablet 的横屏矮窗）；
  - 桌面：`1280×800 / 1440×900 / 1920×1080`（关键屏）；
  - 每档 × 4 语言（zh-Hans / zh-Hant / en / ja）。
- 断言：可点 × 文字重叠 >4px²、命中 `elementFromPoint`、横向溢出（白名单横滑容器除外）、tofu / 原始 key 泄漏、同名标题撞胶囊、空 section、页头结构、按钮同档等高、同一时刻只挂当前屏、三树互斥、切档卸载后旧树独有 testid 为 0、**DOM 最大深度上限**与**多余 wrapper 计数上限**（每屏登记，防 div 套 div）。
- 截图：`docs/screenshots/v18-matrix/`，文件名 `<tree>-<w>x<h>-<screen>-<locale>.png`；每个工作包完成时看真实截图自检（拥挤 / 被裁 / 文字压按钮），修完再拍。
- 旧 `qa-layout-overflow.cjs` 第十八批起已改为**委托统一矩阵**的兼容入口（映射 `LP_OVF_VIEWPORT/LOCALES/TREE/SHOTS` 到 `LP_MATRIX_*`）：medium 视口跑平板树 15 屏、compact 跑手机树 15 屏、expanded 跑桌面树 7 关键屏。
- 视口由 Electron CDP `Emulation.setDeviceMetricsOverride` 模拟、截图由 `Page.captureScreenshot` 输出：真实窗口会被测试机屏幕/工作区尺寸夹紧（如 412×915、1180 高、1920 宽），不能拿来充当多设备矩阵。

## 6. 验收记录

### 22.1 第十七批（手机树重建，2026-12-16）

- `qa:cards` 390×606 + 390×844：双档 15 屏 0 失败（每档 163 条断言）；截图 30 张（`docs/screenshots/mobile-v17/`）。
- `qa-layout-overflow`（11 视口 × 4 语言 × 8 屏）：363 PASS / 0 FAIL，`totals` 全 0。
- `qa-reader-geometry`（390×844 / 360×800 / 844×390 / 412×915 × 漫画 / 小说 × 5 态）：308 条断言全绿。
- 静态回归：`verify:i18n` 54/0、`verify:i18n-keys` K1–K5 0 失败、`verify:mobile-buttons` 0 散装、`verify:control-coverage` 172/172 格 208 断言、`verify:ui-kit` 全绿、`verify:responsive`（旧双树口径）113/0。

### 22.2 第十八批（三棵树 + 矩阵，2026-12-16）

- `npm run typecheck`：0；`npm run build`：0（最终 CSS：`index-BGstNjWt.css` 234,541 B、`MobileShell-SkBJRick.css` 169,434 B、`TabletShell-DfmVq5i9.css` 187,001 B）。
- 静态闸门：`verify:responsive` 三树口径 12/12 通过（含 AppRoot 无跨树预取、触控 CSS 随各自 lazy 壳层、`data-lp-tree` 只在 html）；`verify:i18n` 54/0（1 提示）；`verify:i18n-keys` 388 源文件 / 3011 键、K1–K5 0 失败；`verify:mobile-buttons` 20 个 TSX、0 散装；`verify:control-coverage` 180 规则 / 208 断言全绿；`verify:ui-kit` 全绿；`verify:theme` 256/0。
- **`npm run qa:matrix`（最终构建全量）**：12 视口（手机 4 × 15 屏：390×606 / 390×844 / 360×800 / 412×915；平板 5 × 15 屏：768×1024 / 820×1180 / 1024×768 / 1180×820 / 844×390；桌面 3 × 7 关键屏：1280×800 / 1440×900 / 1920×1080）× 4 语言 = **624 组合、9375 条断言、0 失败**。三树互斥切档（desktop→tablet→mobile→desktop）：旧树独有节点 `old=0`、`[data-lp-tree]` 始终 1 个，耗时 987 / 742 / 802 ms（含重载后切树等待）。截图 **624 张**（`docs/screenshots/v18-matrix/`，72,701,504 B），像素尺寸由 `Page.captureScreenshot` 与目标视口一致。
- **实测 DOM / 规则上限**（每视口重载、按需加载）：手机最大深度 18、多余 wrapper 26、节点 64–456、rules 2244；平板 20 / 27 / 74–758 / rules 2298；桌面 24 / 211 / 113–1259 / rules 1567。脚本登记上限：深度 28 / 28 / 30，wrapper 40 / 40 / 220。
- `npm run qa:cards`：390×606 + 390×844 双档 15 屏各 163 条断言、0 失败。`npm run qa:reader-geometry`：390×844 / 360×800 / 639×360 / 412×915 × 漫画、小说全绿（0 失败；844×390 按新宽度断点归平板，由 `qa:matrix` 的 comic-menu / novel-menu 覆盖；脚本改为 CDP 视口模拟）。
- **未跑 / 已知项**：`qa:layout-overflow` 已改为委托 `qa:matrix`，本轮不重复跑全套（其结果即矩阵报告 `.tmp/v18-matrix/report.json`）；`qa:tier-handoff` / `qa:touch-gestures` 仍是旧双树口径脚本，本批未改未跑；`qa:perf` 见 `docs/PERF.md` §5（57 ok / 1 失败 / 1 跳过，另触控 `reader.flip.next` 3.22 s 疑点待查）。