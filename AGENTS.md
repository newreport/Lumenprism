# AGENTS.md — Lumenprism AI 协作指南

> 动代码前读完本页；分层细节见 [docs/architecture.md](docs/architecture.md)，布局/三树见 [docs/RESPONSIVE.md](docs/RESPONSIVE.md)，
> 性能口径见 [docs/PERF.md](docs/PERF.md)。与代码冲突以代码为准并回来改文档。
> 过期批次文档已删除，需要追溯看 git 历史。

## 1. 项目边界

Windows 桌面端本地漫画 / 电子书阅读器：Electron 39 + React 18 + TypeScript。
`packages/core` 是纯 TS 内核（零 DOM / 零 Node / 零 Electron），只服务本桌面宿主。

- 工作区：npm workspaces（`packages/*` + `apps/*`），包名 `@reader/core` / `@lumenprism/desktop`。
- 数据真值：SQLite `<数据目录>/lumenprism.db`；JSON 快照只用于调试镜像。
- 只做 Windows 桌面端。Android / iOS 不在这里规划、写代码或维护构建。
- Schema：[docs/SCHEMA.md](docs/SCHEMA.md) + [docs/schema.sql](docs/schema.sql)，以 `sqliteStore.ts` 为准；改 DDL 必跑 `verify:schema`。

## 2. 硬约束

- 只改本仓库目录之内。项目外（其他磁盘、归档目录、桌面 / 文档、`%APPDATA%`、注册表、服务、驱动、计划任务、系统环境变量、其他仓库目录）不写、不删、不改。
- 依赖只装在项目内（根 `npm install`）；禁止 `npm i -g`，禁止改全局 npm / git 配置。
- 不删除、不改写 `data/` 里的用户书库与进度、挂载源原始文件、用户手放的文件。可删的只有本项目产物：`dist/`、`out/`、`.tmp/`、构建缓存。
- 远程挂载（SMB / FTP / WebDAV）改动要跑 `verify:mount` + `qa:mount`；凭据只走 `credentialStore`，不落明文、不进日志。
- 不伪造验收：测试红就是红；跳过的写明“本次跳过 + 原因”；性能只报实测数字，不写假倍数。
- 密钥、凭据、真实内网 IP、共享名、本机绝对路径、真实书名不写进源码 / 文档 / 测试 / UI 示例。统一用 `192.168.1.x`、`share`、`D:\library`、`books`。
- 未获要求不 push、不发 Release。

## 3. 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | electron-vite 开发模式 |
| `npm run build` | 产出 `out/main` / `out/preload` / `out/renderer` |
| `npm run typecheck` | core + desktop + tools |
| `npm run verify:<name>` | 业务断言，逐条跑；名称见 `package.json` / [docs/TESTING.md](docs/TESTING.md) |
| `npm run qa:cards` | 手机树双档 15 屏卡片闸门 |
| `npm run qa:matrix` | 三树多设备矩阵（布局 + 嵌套深度 + 只挂当前屏 + 截图） |
| `npm run qa:perf` | 三树性能基准（`tools/qa-perf-3tree.cjs`） |
| `npm run qa-tier-handoff` / `qa-touch-gestures` | 切档交接 / 触控手势 |
| `npm run dist:dir` | 免安装包 → `dist\win-unpacked\Lumenprism.exe` |
| `npm run dist` | NSIS 安装包 + 便携单文件 |

复合的 `npm run verify` 会被安全策略拦，永远逐条跑。打包前先 `taskkill /F /IM Lumenprism.exe`，否则 `*.dat` 被锁。

## 4. 分层与契约

```
renderer → window.reader（preload，唯一入口）
  → shared/ipc.ts（通道常量 + 载荷类型）
  → main/ipc.ts（校验 + 服务）→ store / library / covers / providers
      → packages/core（纯函数：解析、判定、分页、排序、方向、进度）
```

- 渲染层不碰 `fs` / `net` / 路径拼接，一切走 `window.reader`。
- 新纯逻辑优先进 `packages/core`，配 `tools/verify-*.ts`；只在桌面端成立的留 `main/`。
- 新增 IPC 四处一起改：`shared/ipc.ts` → preload → main handler → renderer 调用点。
- 新增设置项五处一起改：`AppSettingsPayload` → `ipc.ts` 白名单 → `settingsStore` 清洗 → `appStore` 初值 / `load()` → 设置页控件。
- 新增 UI 文案走 `src/shared/i18n` 四份语言包，再跑 `verify:i18n`；不随语言变化的字符串行尾标 `// i18n:locked`。
- `t()` 的 key 必须静态可见且真实存在（字面量或字面量映射表，禁止模板拼 key，`verify:i18n-keys` K1–K5 守）。
- 跨层只传可序列化数据，不传函数、类实例、DOM、大 Buffer。

### 4.1 三棵树（第十八批起，唯一布局真值）

- `shared/responsive.ts`：`compact ≤639 / medium 640–1199 / expanded ≥1200`。
- `lib/appTree.ts`：`AppTree = 'desktop' | 'tablet' | 'mobile'`；`treeForTier`：expanded → desktop、medium → tablet、compact → mobile。
- `<html>` 是唯一带 `data-lp-tree` 的元素（值三选一）；`data-lp-tier` 保留三档；`data-lp-density`：compact 写 `compact`，tablet 写 `portrait` / `landscape`，desktop 不写。壳层根用 `data-lp-tree-root`，不许重复写 `data-lp-tree`。
- `AppRoot` 按 tree 只渲染一棵：desktop 静态 `features/shell/AppShell`，tablet / mobile 各自 `React.lazy` 动态 import；跨断点必须**卸载旧树**，禁止 `display:none` / `invisible` / 保留旧树 DOM。状态靠 store（路由 / 会话 / 滚动记忆 / 设置组 / 阅读镜像）。
- 三棵界面目录互不复用：`features/shell/ + features/pages/`（桌面，逐像素不动）、`features/tablet/{shell,screens}/`（平板：左导轨 6 项 + 屏内容，宽 ≥768 用多列，设置双栏）、`features/mobile/{shell,screens}/`（手机：底部 4 项 dock，`data-lp-screen` 同一时刻只挂当前屏）。屏组件不得互相 import；共享 store / lib / `src/ui` / 非屏幕组件允许。
- 样式：`styles/mobile/v17-*.css` 只挂 `html[data-lp-tree='mobile']`（九份唯一入口）；`styles/tablet/v18-*.css` 只挂 `html[data-lp-tree='tablet']`。两份都 `!important` 0 处、禁止 `vh`/`dvh`（用 `--lp-vh` 实测链）。`responsive.css` 只留公共底座。
- 每屏屏根带 `data-lp-screen="<key>"`、宿主带 `data-lp-screen-host`、`data-testid` 目标根记号；新增屏必须登记进 `qa-mobile-cards.cjs` / `qa-matrix-v18.cjs` 的屏表与 DOM 上限。
- 闸门：`verify:responsive`（三树静态契约、三档命中真值、旧 mobile 规则不含 medium、tablet 目录与样式）、`qa:matrix`（三树互斥/切档卸载/布局溢出/重叠/命中/DOM 深度与 wrapper 上限/截图）、`qa-tier-handoff`。

### 4.2 阅读与书库契约

- 方向：`ttb` 上下滚动，`ltr` 从左到右，`rtl` 从右到左；rtl 在数据层反转页序，不用 CSS `direction`。
- 自动阅读只有 `ttb` 有“平滑滚页 → 距末尾 ≤3 页预读下一本 → 无缝切书”；横向只按页翻。
- 缩放：阅读器顶栏 `+/−` 10%，方向键 / 滚轮 1%；书架卡片 `+/−` 10%（50–200%）。
- 桌面一级栏 6 项固定顺序：书库 → 续读 → 笔记 → 整理 → 统计 → 设置；桌面设置页隐藏二级栏。手机 dock 固定 4 项：书库 / 续读 / 三合一（笔记·整理·统计）/ 设置（设置页不隐藏）；平板左导轨固定 6 项（与桌面同序）。
- 书库格式固定六档：`flat` 平铺 / `folder` 目录 / `list` 列表 / `spine` 书脊 / `coverflow` 封面流 / `exploded` 爆炸；封面流/爆炸由 `shelf-scene/CoverFlowCanvas` 与 `ExplodedCanvas`（`React.lazy` + three.js）渲染，不进首屏；无 WebGL / 上下文连续丢失两次 / 超帧预算时降级回网格或 `ShelfTreemap`，`data-lp-shelf-scene="ready|fallback|off"` 不许伪造 ready。`three` 只在 lazy chunk。触控树（手机 / 平板）只提供前四档。
- 3D 分区布局纯函数在 `packages/core/src/util/shelfSceneLayout.ts`，分组 / 搜索匹配在 `shelf-scene/explodedGroups.ts`，纹理 LRU 在 `shelf-scene/coverTextures.ts`。
- 设置页 7 组固定顺序：外观 → 阅读 → 插件 → 存储 → 局域网 → 导入与导出 → 关于与更新；组内 26 叶。原「书库 / 挂资源」栏已删（挂载源、扫描、分类、测试连接归「书库 → 管理书源」）；笔记导出/备份恢复/多设备同步在「导入与导出」；OPDS、局域网在「局域网」；运行日志、应用锁、版本检查更新在「关于与更新」。桌面点一级栏把该组全部叶子铺成一条可滚动列，别组叶子不进 DOM，默认落「阅读」。手机 / 平板是 QQ 式两级（7 组根屏 → 组详情 26 叶连续成列），平板双栏左 260px 常驻 + 右详情。更新检查只打 GitHub 公开 Releases；版本号问主进程 `update.version()`。
- 书库范围只有 `{ kind: 'books', sourceId, category }`；分类固定 全部书籍 → 小说 → 漫画 → 收藏 → 已归档；标签 / 合集只做筛选。
- 扫描刷新：`ScanProgress.commit` 带 `changedIds`，渲染层只走 `library:rows` 取变化行投影；扫描期间不得 `library:list` 整库重拉；`library:list` 不投影 `evidence / review / uri / syncKey`，单本详情走 `library:get`。
- 动图页（GIF / 动态 WebP / APNG）永不送图像增强（输出静态 PNG 会冻帧）。
- 存储：改数据根只改指针不删旧目录；`better-sqlite3` 的 Node / Electron 两份 ABI 不能混用。
- 阅读器：三种格式左右面板都由 `features/reader-shell/ReaderPanelHost` 渲染（桌面 320px 停靠列；触控树贴底 sheet 或平板侧栏）；漫画/PDF 左面板「目录 / 缩略图 / 书签 / 标注 / 搜索」，小说左面板只有「目录 / 标注 / 搜索」；漫画右面板「显示 / 识别 / 增强」，小说「显示 / AI / 词典 / 朗读」+「⋯」内「导图 / 翻译」，PDF「显示 / 批注 / 整理 / 工作流」。漫画顶栏不再有「更多」菜单，写页批注是顶栏按钮，「沉浸」由「显示 → 全景」与点画面中间承担。

### 4.3 主题与插件

- 插件目录名 === `plugin.json` 的 `id`；源码必须 IIFE；九项权限；路径穿越先解码再判；AI 未启用不得拿算法结果冒充 AI。`type` 四选一：comic / novel / catalog / theme。
- 主题插件只贡献 `contributes.themes`，不碰 DOM、不塞脚本、不改宿主代码；设置里存 `pluginId::themeId`，指不到回落内置主题。契约见 [docs/THEME-PACKS.md](docs/THEME-PACKS.md)：`tokens`（`THEME_TOKEN_NAMES` CSS 令牌 RGB 三元组）+ `decor:'none'`（纯色底，不许换图）+ `style`（iconSet / 字体栈 / radius / border / shadow / typeScale）+ `layout`（readerMenu / stats）。插件只能点名宿主已实现的白名单档位，写错当没写回落孟菲斯；新增变体 = 宿主实现 + 白名单加名。
- 内置主题插件四套：`theme-cyberpunk`（霓虹夜/霓虹昼）、`theme-clay`（黏土浅/黏土夜）、`theme-y2k`（电镀白昼/电镀夜）、`theme-neo-brutalist`（纸白/夜），各两档明暗、`decor:none`。默认孟菲斯（`themePlugin` 为空串，`round/thick/hard/default`）一根手指都不许动。
- 主题驱动 `src/ui` 全部控件（含 Select 浮层、菜单、弹层、页签、分页）、阅读器外壳与氛围（`styles/reader-ambience.css`）、设置主题卡片；新增控件必须落进 `styles/theme-controls.css` 对应档并跑 `verify:control-coverage`，组件里不写死颜色 / 阴影。
- 内置主题：`src/shared/themePacks` 8 套（`builtin:<id>`），旧 `theme-xxx::yyy` 由 `migrateThemePluginRef` 迁移。主题色默认 `'theme'`；换肤只做 diff 写入 + rAF 合并，不写 `html[data-*] *` 全局冻结规则。`corner-shape` 静态写法不动。换肤过渡用 `html[data-lp-theming='1']` 两帧窗口。
- 主题 accent 必须同时算前景：`--accent-contrast` 按 WCAG 最优派生（平手取深色），按钮文字 / 选中页签 / 输入文字 / 开关边界 ≥4.5、图形 ≥3.0（`qa-theme-plugin` 守）。

### 4.4 触控 / 视口 / 按钮 / 布局硬规则（仍生效）

- **高度链**：`html/body(var(--lp-vh,100%)) → #root(100%) → 壳层(100%)`；`--lp-vh` 由 `lib/viewportMetrics.ts` 用 `visualViewport.height` 首帧前写入。手机/平板 CSS 与 TSX 禁止 `vh`/`dvh`；安全区只在 `standalone|fullscreen|visualViewport.offsetTop>0` 时采信，否则 0，页头 `padding-top` 只吃 `var(--lp-safe-top)`。
- **触控热区 ≥44、间距 ≥8、长按 500ms**；`styles/button-scale.css` 四档 token（一级 48/15/20、二级 44/14/16、三级 44×44、胶囊 36/13/12）；手机/平板树不许散装 `h-9/w-9/h-11` 尺寸；`verify:mobile-buttons`（静态）与 `qa:reader-geometry` / `qa:matrix`（运行时）守。
- 手机页头固定「返回 / 小字标题 + 计数 / 主操作（右槽 1 个 + 回到顶部）」；手机页头不出现桌面品牌行；窗口三键只在本地 Electron 宿主（`isWebMode()` 不渲染）；托盘文案走 i18n 且语言切换 `setContextMenu()` 重建。
- 手机一切按「行」：`label` 行 / `value` 行（完整不截断）/ 整宽按钮行；`DataSection`/`CacheSection` 桌面分支像素不变。
- 横向分段条（`MobileSubTabs` / `SegmentedControl.lp-m-segmented-even`）全部 `flex:1 1 0` 等分，容器 `overflow-x:auto`，禁止 `flex-shrink:0` + 固 padding。
- `range` 统一 44 高 + `touch-action: pan-y`，横向位移 >8px 才接管拖滑块。
- 手机树同一时刻只挂当前屏：`MobileShell` 用 if/else 只渲染当前屏，屏根 `data-lp-screen`、宿主 `data-lp-screen-host`；17 批起旧 `features/mobile/pages/*` 与旧十份 `styles/mobile-*.css` 已物理删除，绝不复活。`styles/mobile/v17-*.css` 九份为唯一入口，由 `MobileShell.tsx` 顶部动态 import（Vite 打进 MobileShell CSS chunk；`main.tsx` 不再静态引入）。
- 手机树 44×44 图标钮一律去掉 `.lp-tap::after` 冗余外扩（阅读器顶栏 / header / 步进钮 / 抽屉内），否则 2px 描边外多算 2px 被卡片矩阵判横向溢出。
- 平板树：`styles/tablet/v18-*.css` 全部挂 `html[data-lp-tree='tablet']`；左导轨常驻；各屏独立组件（不复用 mobile / 桌面 pages）；书库列数随宽度增加；设置双栏；阅读器触控 HUD 由 v18-reader.css 在 tablet 前缀下补齐。
- 第 18 批新增「界面嵌套」硬闸：每屏最大 DOM 深度与 wrapper 数有上限（`tools/qa-matrix-v18.cjs` 实测登记），不靠 div 套 div 解决布局；三树互斥断言：任一时刻 `[data-lp-tree]` 只 1 个（`<html>`）、`[data-lp-screen]` 去重只 1 个、切档后旧树独有 testid 为 0。

## 5. 测试

完整策略见 [docs/TESTING.md](docs/TESTING.md)；性能口径见 [docs/PERF.md](docs/PERF.md)。三条硬规则：

1. **日常默认只测当次改动**：`npm run typecheck` + 相关 `verify:*` / `qa:*`。
2. **会话收尾按 §7 跑完全部测试清单**（用户硬要求）；不把“阶段完成”当跳过测试的理由。
3. **GUI / Electron / QA 一律在 Windows 虚拟桌面 2 跑**（`Win + Ctrl + D` 新建，命名 `Lumenprism-Test`），禁止在用户当前桌面弹窗。

## 6. 子 agent / 多智能体

- 适合下派：批量文件盘点、日志筛选、重复文档校对、测试夹具、独立小范围搜索、互不依赖的模块改造。
- 主 agent 保留：需求判断、跨模块设计、冲突合并、最终验收与对用户汇报。
- 每个子 agent 必须拿到明确输入（路径、目标、验收条件）和独立工作区；不要让两个子 agent 改同一个文件；并发不超过 2 个。
- 回收时主 agent 自己跑 `typecheck` + 相关测试，不把子 agent 的“已完成”当验收结果。

## 7. 交付

- 默认增量验证；每轮改动跑 `npm run dist:dir` 并给出 `dist\win-unpacked\Lumenprism.exe`。
- **会话收尾必做**：每次会话结束前，顺序固定 —— **测试全部跑完 → `npm run dist:dir` 重新打包 → 启动 `dist\win-unpacked\Lumenprism.exe`**（启动前 `taskkill /F /IM Lumenprism.exe`；启动后确认进程有窗口标题、不是只有壳进程）。缺任何一步都不算交付；先包后测、打包没重做、打包了没启动都按未完成算。
- 用户能看见的改动写进 [CHANGELOG.md](CHANGELOG.md)。
- 发版按 [docs/RELEASE.md](docs/RELEASE.md)：两处版本号一致、lock 同步、先跑 `qa:exe`。
- 提交信息用 Conventional Commits，冒号后用中文：`refactor: 拆分小说阅读器设置面板`。
- 不提交 `data/`、`fixtures/`、`dist/`、`out/`、`.tmp/`、`.arch/`、`.workbuddy/`、`node_modules/`；`build/` 必须入库。

## 8. 当前 UI 状态（2026-12-16，第十八批）

- 三棵界面树：桌面（≥1200，`features/shell/AppShell` + `features/pages/*`，逐像素保持）+ 平板（640–1199，`features/tablet/{shell,screens}`，左导轨 6 项 + 多列书库 + 设置双栏 + 阅读器触控布局，样式 `styles/tablet/v18-*.css`）+ 手机（≤639，`features/mobile/{shell,screens}`，底部 dock 4 项 / 15 屏，样式 `styles/mobile/v17-*.css`）。三棵树由 `AppRoot` 互斥挂载，切档卸载旧树。
- 手机树 17 批全量重做：每屏独立组件（library / continue / notes / organize 4 页 / stats 4 视图 / settings 2 页 / 阅读器漫画·小说菜单态），同一时刻只挂当前屏，`qa:cards` 双档 15 屏 + `qa:matrix` 三树矩阵守。
- 阅读器：漫画底栏四项 + `⋯` 抽屉、页码只在顶栏；小说工具行抽屉头 + 自动阅读两行（44×44 开关，36×20 轨道）；左右面板由 `ReaderPanelHost`：桌面 320px 停靠列，手机底部全宽 sheet（绝对定位贴底、`z-index:60`、把手 44、标题/页签行 46、目录行 44），平板侧栏 / sheet。
- 性能：三树基准 `tools/qa-perf-3tree.cjs`（`npm run qa:perf`），数字与优化记录见 [docs/PERF.md](docs/PERF.md) 第十八批表；只报实测，不吹倍数。
- 布局矩阵：`tools/qa-matrix-v18.cjs`（`npm run qa:matrix`），手机 4 视口 15 屏 / 平板 5 视口 15 屏（844×390 按宽度归平板）/ 桌面 3 视口 7 关键屏 × 4 语言，断言重叠/命中/溢出/tofu/页头/DOM 深度与 wrapper/只挂当前屏/三树互斥，并落截图 `docs/screenshots/v18-matrix/`（624 张）；视口用 CDP `Emulation.setDeviceMetricsOverride` 模拟、`Page.captureScreenshot` 精确截图。 `docs/screenshots/v18-matrix/`。
- 更早已落地且仍生效：六档书库格式（桌面 coverflow/exploded 为 lazy three.js）、设置页 7 组 26 叶、主题插件 4 套 + 8 内置主题、`src/ui` 控件矩阵 172 格、按钮四档、vh 清零链、托盘四语、远程挂载、同步/备份/OPDS/PDF 工具。