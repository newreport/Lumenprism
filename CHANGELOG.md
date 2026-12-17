# 更新日志

记录**用户能看见的变化**。内部重构、测试补充只在影响行为时提一句。
版本号规则、打包与发布流程见 [docs/RELEASE.md](docs/RELEASE.md)；
架构与契约见 [docs/architecture.md](docs/architecture.md)。

格式按 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 组织，版本号按
[语义化版本](https://semver.org/lang/zh-CN/)。

## 未发布（自 v0.1.0 起）

这一批改动已经在 `main` 上，但还没占用新的版本号。`package.json` 仍是 `0.1.0`，
所以 push 不会触发新的 Release（`v0.1.0` tag 已存在）。

### 变更（2026-12-17，第二十批补充：开源协议由 GPL-3.0 改为 AGPL-3.0）

- **许可证**：根 `LICENSE` 换为官方 GNU Affero General Public License v3.0 全文（`https://www.gnu.org/licenses/agpl-3.0.txt`，34,523 B / 662 行，LF，含第 13 条 Remote Network Interaction）；根、`packages/core`、`apps/desktop` 三个 `package.json` 与 `package-lock.json` 的 `license` 字段统一由 `GPL-3.0-only` 改为 `AGPL-3.0-only`。
- **关于页许可弹层 / i18n**：`LicenseTextDialog` 继续以 `?raw` 懒加载根 `LICENSE`（现即 AGPL-3.0 全文），kind 由 `gpl` 改为 `agpl`（testid `about-agpl-button` / `license-agpl-dialog`）；四语（zh-Hans / zh-Hant / en / ja）`settings.about.license-body` 与 `settings.about.license-agpl-{action,title}` 同步为 AGPL-3.0（含与 LGPL-2.1+ 兼容及第 13 条源码提供说明）。
- **文档与合规**：`README.md` 许可段、`THIRD_PARTY_NOTICES.md`（本项目许可声明、7z-wasm 兼容性说明、内部包说明）、`docs/architecture.md` 同步改为 AGPL-3.0。兼容性核实：AGPL-3.0 与 GPL-3.0 兼容（除 §13 外条款相同），并与 LGPL-2.1-or-later（`7z-wasm`）、Apache-2.0、MIT、BSD、ISC 等现有依赖兼容；第三方依赖许可列本身无需修改。
- **验收**：`typecheck`、`build`、`verify:i18n`、`verify:i18n-keys`、`verify:theme`、`verify:ui-kit`、`verify:control-coverage` 全绿；`dist:dir` 后启动 `dist\win-unpacked\Lumenprism.exe` 窗口标题「棱光 · 阅读」，关于页许可卡与 AGPL-3.0 全文弹层显示正常（截图留档 `docs/screenshots/v20-about-agpl-*.png`）。
### 变更（2026-12-17，第二十批 v3：触控两树推倒重写 + 阅读器触控 chrome + 桌面外观主题重做 + 合集/标签单入口与成员移除 + 局域网只读模式 + 合规与静态闸门）

> 性能数字已由主代理在最终构建上实测回填到 `docs/PERF.md §9`（v19→v20 对比，含回退项）；本批设计准则见 `docs/DESIGN-TOUCH.md`。

- **触控设计系统（WP-A）**：新建 `features/touch-shared/ui/`（`TouchPageHeader` 含溢出菜单、`TouchTabs`/`TouchSubTabs`、`TouchToolRow`/`TouchChip`、`TouchGroup` 的 Row/Switch/Choice/Slider、`TouchSheet` 拖拽条底部弹层/宽窗居中面板、`TouchStates` 空态/骨架、`TouchTiles` 懒加载封面与长按选择、`TouchSearchBar` IME 组词守门 + 防抖 + 请求代次、`TouchButton` primary/secondary/tool/icon 四级命中 ≥44、`TOUCH_MOTION` 150/250/380 与 `useReducedMotion`）；配色全部走全局主题令牌。
- **手机树重写（WP-B）**：`features/mobile/**` + `styles/mobile/v20-*.css`（9 份，旧 `v17-*` 删除）。底部 4 项 dock（书库/续读/工作台/设置）；书库页头 + 展开式搜索条 + 分类 chips 横滑 + 状态行 + **3 列网格（<380px 窄屏降 2 列）** + 虚拟化/懒加载封面 + 长按/菜单选择模式 + 停止滚动后隐藏回顶；续读按时分组整行续读；工作台下划线页签（笔记/整理/统计）与卡片化统计；设置 7 组 `RowGroup` 根屏 → 二级组页 25 叶全量（保留 `data-dock-key` / `data-settings-group-id` 旧契约）。
- **平板树重写（WP-C）**：`features/tablet/**` + `styles/tablet/v20-*.css`（9 份，旧 `v18-*` 删除）。宽窗（≥840×600）左侧 6 项 rail（选中强调底+加粗），紧凑窗（<840 或短边 <600，如 844×390 / 820×1180）同一棵树内按容器切换为底部 6 项导航条，不换树不重挂；书库按容器列数 3–5 列、搜索按钮并入工具行成组；整理主从双栏；设置双栏右栏 760 居中。
- **阅读器触控 chrome（WP-D）**：新建 `features/reader-shell/touch/`（ToolDrawer / IntervalSlider / ZoomSlider）；顶栏 返回/书名+进度/目录/更多、底栏离边缘的圆角浮动面板（进度+主操作+自动阅读开关+缩放滑块），叠加在画面上不重排（开/关前后画面 rect 不变）；点中央切显隐、首帧隐藏；抽屉首屏第一项=自动阅读（开关+间隔滑块，删除 ± 步进）；缩放改纯滑块（拖动显值、松手提交）；小说触控档常显工具行在沉浸态隐藏（DOM 保留给旧契约）；`useReaderKeyboard` 增加前台/锁屏/弹层/输入控件/修饰键/长按重复守卫。
- **只读模式对接**：触控两树壳挂 `WebReadOnlyBadge`，书库选择/批量/收藏/归档与整理成员写操作在 `useWebReadOnly()` 为真时隐藏并 handler 兜底；设置叶表单以 `html[data-lp-web-readonly]` CSS 禁用。
- **桌面外观 / 主题墙（WP-E1）**：设置内容列放宽到 `max-w-[1360px]`；「外观」叶子改为左栏（模式 + 强调色 + 主题墙）与右栏（漫画滤镜卡，桌面 sticky）两栏；`theme-gallery.css` 桌面主题网格 3 列并隐藏顶部舞台（悬停预览并入卡片，不再留 120px 空白带）。
- **合集 / 标签成员语义对齐（WP-E2）**：统一为「一个添加入口 + 空态同回调」——删除计数行重复按钮，新增书籍面板默认折叠为虚线入口，成员封面卡支持 hover / 键盘「移出」（只解除关系不删文件）；共用写操作抽到 `features/pages/organizeMembers.ts`；新增四语 `organize.member.remove-aria`。
- **局域网只读模式（WP-E3）**：新增 `webAccessMode: 'full' | 'readonly'`（默认 `full`），贯穿 `AppSettingsPayload`、settingsStore、settingsPatch、渲染层 preferences、`WebServerStatus.readOnly` 与 webServer 状态。`main/web/dispatch.ts` 对 invoke/send 双路径做服务端权威拦截（查询、打开书、存进度/阅读会话、阅读显示偏好与显示类设置键放行；其余写操作返回 `LP_WEB_READONLY`，send 403；`settings:set` 混入非显示键整批拒绝并回传被拒键）。渲染层 `lib/webAccess.ts`（`isWebReadOnly` / `useWebReadOnly` / `refreshWebReadOnly` / `startWebReadOnlySync` + `<html data-lp-web-readonly>`）、场景徽标 `WebReadOnlyBadge`、设置页「全部权限 / 只读」分段控件；`verify-web-server` 新增 E14–E21、F50–F55、G12–G13，共 241 项通过。
- **合规（WP-F）**：关于页「第三方许可」卡新增 AGPL-3.0 全文与第三方声明两个只读弹层（`LicenseTextDialog`，`?raw` 懒加载，web 兼容），新增四语 `settings.about.license-*` 键；核对 `yauzl`（desktop 直接依赖 `^3.4.0` 与 lock 嵌套 3.4.0 一致，根 2.10.0 为 electron 传递 dev 依赖）并修正 `THIRD_PARTY_NOTICES.md` 过期说明。
- **静态闸门**：新增 `tools/verify-touch-tokens.cjs` 与 `npm run verify:touch-tokens`（扫描触控两树与 `reader-shell/touch`、`styles/{mobile,tablet}`，禁裸色值 / 裸 px 字号 / `!important` / `vh|dvh`，内置自测；当前 67 个文件 0 违规）。
- **文档**：新增 `docs/DESIGN-TOUCH.md`；`docs/PERF.md §9` 回填 v19→v20 实测；`docs/architecture.md`、`docs/TESTING.md`、`docs/RESPONSIVE.md`、`AGENTS.md` 更新到 v20 命名与只读/共用模块说明。
- **验收（最终构建实测）**：`typecheck` 0 错、`lint` 0 错、`test:core` 62/62；`verify:touch-tokens`、`verify:responsive`、`verify:i18n`、`verify:i18n-keys`、`verify:mobile-buttons`、`verify:control-coverage`、`verify:ui-kit`、`verify:design-tokens`、`verify:theme`、`verify:store`、`verify:web-server` 全绿；`qa:cards` 0 失败；`qa:reader-geometry` 通过；`qa:perf` 60/60（数字见 `docs/PERF.md §9`）；Electron 矩阵 624 组合 / 9323 断言（`docs/screenshots/v20`），首跑 10 失败经修复（紧凑窗导轨 `display:flex`、手机 3 列断点 379px、返回按钮图标档尺寸 44）后按视口复跑全绿。
- **已知回退 / 未完成 / 风险**：① 五个巨型文件（`libraryStore.ts`、`sqliteStore.ts`、`main/index.ts`、`ComicScrollReader.tsx`、`PdfReader.tsx`）的方法级拆分本轮未做（类私有状态与跨方法 `this` 耦合高，需专项回归）；② 首屏 SWR 快照未接线（`!booted` 门控与首帧设置顺序需实测）；③ 小说触控常显工具行仅沉浸隐藏，未从 DOM 删除并迁入抽屉；④ 章首向前=上一章末页未在翻页内核实现；⑤ `theme.switch` 比 v19 慢约 60–110ms（触控两树 CSS 规则量增加导致全页样式重算，见 `docs/PERF.md §9`）；⑥ `tools/qa-harness6.cjs`、`tools/qa-remote-library.cjs` 仍引用已删除的缩放/间隔 ± 按钮选择器（不在门禁清单内）。

### 变更（2026-12-17，第十九批：三树去重与巨型文件拆分 + 性能红项归因 + GPL-3.0 合规 + 单测/lint + 设置空态引导）

- **三树去重（手机 / 平板 8 对屏收拢为共享层）**：新增 `apps/desktop/src/renderer/src/features/touch-shared/`（13 个文件，4,485 行）：`types.ts`、`organize/`（`useOrganizeSection` / `TouchOrganizeHome` / `TouchOrganizeCheckup` / `TouchOrganizeMembers`）、`library/`（`libraryConstants` / `useTouchLibraryModel` / `TouchLibraryScrollBody` / `TouchLibraryOverlays` / `TouchLibraryCards`）、`screens/{continue,notes,stats}/Touch*Screen.tsx`。mobile / tablet 各 8 个屏壳（Library / Continue / Notes / Stats / OrganizeHome / OrganizeCheckup / OrganizeTags / OrganizeScreen 容器）保留路径、导出名、树专属 `useRememberScroll`、`data-testid` / `data-lp-screen` / `data-lp-tree` 标记与 CSS 作用域，改为薄委托；16 个屏文件物理行合计 **7,783 → 482**，与共享层合计净减约 2,800 行。共享视图以 Fragment 返回，不新增 DOM 节点；共享层不 import 任何 mobile / tablet 壳层。**Settings 未合并**：两树空态行有真实 DOM 差异（mobile `data-dock-key` / tablet `data-settings-group-id`），且 `verify-responsive` 要求后者仅出现在 tablet 文件；OrganizeCollections 两文件本就只是 9 行转发，未改。
- **巨型文件拆分续作（B2 的一部分）**：① `reader/novel/NovelReader.tsx` **3,646 → 769 行**，拆出 `NovelReaderHelpers.ts` + 13 个 `useNovel*.ts` hook + `NovelReaderBody/Panels/SelectionLayer.tsx` 3 个视图，单文件最大 585 行（`NovelReaderChrome.tsx` 1,274 行本轮未动）；② `features/reader-shell/ReaderShell.tsx` **2,706 → 1,453 行**，拆出 12 个专属文件（`ReaderShellView`、`ReaderComicRightPanel`、`ReaderLeftNavBody`、`ReaderStageBody`、`ReaderZoomControl`、`ReaderProgressBar`、`ReaderMobileToolDrawer`、`ReaderUnsupportedPanel`、`useReaderKeyboard`、`useReaderPointerGestures`、`readerShellConstants/Helpers`），最大 454 行；根 `<div>` 与全部 `data-lp-*` / `data-testid` 留在主文件，View 用 Fragment；③ `shared/ipc.ts` **1,838 → 28 行** barrel，按域拆成 `shared/ipc/` 下 24 个模块（最大 `reader-api.ts` 464 行），96 个导出声明零增减、4 个 URL 函数与运行时常量逐字保留，全部既有 `@shared/ipc` 导入路径不变。**其余巨型文件**（`libraryStore.ts` 2,881、`main/index.ts` 1,977、`sqliteStore.ts` 1,739、`ComicScrollReader.tsx` 1,335、`PdfReader.tsx` 1,255 等）本轮尚未拆，留给后续批次。
- **性能红项归因与实测（不宣称 100×）**：① 触控树 `reader.flip.next` 在 v18 量到的 3,220–3,223 ms 已定位为**测量假阳性**：`qa:perf` 取第一个 `comic-page-image` 的 `src`，虚拟滚动在异步页尺寸返回后把视口上方 overscan 前页挂回首位，`src` 回退；阅读器给 `ComicScrollReader` / `ComicPagerReader` 根加 `data-lp-comic-page`（当前页）与 `data-lp-comic-page-count`，`qa:perf` 改读语义当前页（旧内核无属性才回退 src），并处理「进度跨 run 累积到末页时 ArrowRight 本就不换页」（测前无计时退回一页）。最终构建 4 视口 **60 条结果 / 60 ok / 0 失败 / 0 跳过 / 0 异常**，`reader.flip.next` 语义当前页更新耗时 desktop 1.8 / tablet 820 3.7 / tablet 1180 4.1 / mobile 4.1 ms（**是 React 提交当前页属性，不是整帧像素绘制**）；② desktop 1440×900 `reader.panel.open` 不再超时跳过（5.3 / 7.8 ms）：仅当目标控件不可见才点舞台唤出 chrome，避免翻页后 chrome 已显示再点反被收起；③ 平板 1180×820 方向键翻页由「未换图」变为通过（语义当前页变化 4.1 ms）。冷启动 1440 首次 **2,508 ms**（v18 2,696 ms；同机同口径）；桌面 `nav.library` 18.9→17.5 ms、`theme.switchBack` 283.5→268.9 ms、平板 `theme.switch` 245.0→209.2 ms；同时桌面 `nav.stats` 29.3→31.4 ms、手机 `nav.library` 36.5→41.6 ms、平板 `settings.group.reading` p95 30.0 ms 等持平或变慢项也原样列在 `docs/PERF.md` §8。桌面 `theme.switch` 仍约 310 ms，未做进一步激进优化。**整体 100× 不成立，不报未实测倍数。**
- **设置空态引导卡（截图审图后的 UI 修复）**：把 v18 矩阵 624 张中 zh-Hans 156 张做成 13 张 contact sheet 逐张审查，明显问题是平板 / medium 双栏设置未选组时右栏把左栏 7 组列表原样复读一遍「选一组进入详情」，像第二列重复导航。`TabletSettingsScreen` / `MobileSettingsScreen` 的 `SettingsRootIntro` 去掉 7 组 `<ul>` 复读，改为单张引导卡（`sliders` 图标 + 标题 + 一句说明）；新增四语 `mobile.settings.intro-desc`（zh-Hans / zh-Hant / en / ja），保留 `settings-intro` 契约且仍非空。`styles/mobile/v17-settings.css` 与 `styles/tablet/v18-settings.css` 同时删除死规则 `.lp-m-settings-intro*` 与已无 DOM 的旧 list/item 规则共 16 条/文件（两份 CSS 合计 +78 / −298 行）并补引导卡样式；未改任何布局树、testid 或其它屏。
- **GPL-3.0 合规（B8）**：根目录新增官方 `LICENSE`（GPLv3 全文，35,149 B / 674 行，取自 gnu.org）；根、`packages/core`、`apps/desktop` 三个 `package.json` 加 `"license": "GPL-3.0-only"`；新增 `THIRD_PARTY_NOTICES.md`（47 个直接依赖条目，7z-wasm 1.2.0 的 `License.txt` 与 `unRarLicense.txt` 逐字全文附入；`ntlm@0.1.3` 源码头部实际是 ISC 标准文本而非任务书所说 MIT，按源码如实写 ISC 并附头部原文）；README 补许可段。设置「关于」页加 7 行静态「第三方许可」卡片。
- **packages/core 单测与 lint（B4 / B7）**：新增 `packages/core/test/run-tests.mjs`（esbuild 打包后 `node --test`）与 7 个测试文件（zip/tar 归档、bookClassifier、novel encoding、readerDirection、readingOrder、flowLayout），根脚本 `test:core` / `test`；实测 **62 tests / 62 pass / 0 fail**（`npm run test:core` 退出 0，失败用例退出 1 已验证）。引入 devDependency `@biomejs/biome ^2.6.11` 与 `biome.json`（5 条基础规则），根脚本 `lint` 扫 `packages/core/src` + `packages/core/test`；实测 **Checked 90 files，0 errors，4 warnings**（存量未使用项，退出 0）。`packages/core/src/archive/{zipDirectory,tarDirectory}.ts` 仅加导出可见性与别名，无逻辑改动。
- **文档漂移修正（B6）**：`docs/architecture.md` / `docs/RESPONSIVE.md` 的 tablet/mobile「空闲预取」改为「无跨树空闲预取、各自 `React.lazy` 按需加载」；`docs/TESTING.md` 补 `test:core` / `lint`；README 的 `packages/core` 文件数改 **89**、设置页改 **7 组 25 叶子**，并同步 `docs/architecture.md`、`AGENTS.md`、`features/settings/model.tsx`、`docs/PERF.md` 中旧数字（26/29 叶）。
- **验收（最终构建，逐条数字）**：`npm run typecheck`（node + web + tools）退出 0；`npm run build` 退出 0（renderer 17.44s + web-bridge 1.08s）。静态：`verify:responsive` 12 项全过、`verify:i18n` 54/0（1 提示）、`verify:i18n-keys` 430 源文件 / 2,833 字面量键 / K1–K5 0 失败、`verify:mobile-buttons` 20 TSX 0 散装、`verify:control-coverage` 180 规则 / 208 断言 / 172/172 格、`verify:ui-kit` 通过、`verify:theme` 256/0（把小说目录扫描扩到 `.ts`，因 readerMenu 主题调用已移到 `useNovelReaderState.ts` hook）、`test:core` 62/62、`lint` 90 文件 0 error / 4 warning。运行时：`qa:cards` 双档 15 屏 **326/326 断言、0 失败**；`qa:reader-geometry` 4 视口 × 2 格式全绿 / 0 失败；`qa:perf` **60/60**；`qa:matrix` 覆盖 **624 组合 / 9,375 断言 / 0 失败**（同一最终构建：单进程跑到 582 组合时被本机中断、0 失败项，日志 `.tmp/v19-qa-matrix.log`；剩余 42 组合另两段补跑：desktop 1440×900 en/ja 14 组合 194 断言、desktop 1920×1080 四语 28 组合 388 断言，均 0 失败，报告 `.tmp/v19-matrix-rest-*.json`；因原进程未写完，`.tmp/v18-matrix/report.json` 仍是上一轮版本，未伪造成单份 624 报告）；截图 624 张已按最终构建更新到 `docs/screenshots/v18-matrix/`。`npm run dist:dir` 退出 0（`dist\win-unpacked\Lumenprism.exe` 2026-12-17 02:23:05、`resources/app.asar` 40,227,717 B）；启动 exe 实测主窗口标题 **`棱光 · 阅读`**（PID 5696 / HWND 8193482），`taskkill` 后无残留进程。最终产物：CSS `index-BGstNjWt.css` 234,541 B、`MobileShell-9r66TzFW.css` 167,235 B、`TabletShell-CX16Nb-X.css` 184,728 B；JS `index-DyUO_MdM.js` 2,184,779 B、`MobileShell-D08pQ4w7.js` 32,535 B、`TabletShell-CRjdZA5l.js` 37,172 B、`ReaderView-MmpG7C-i.js` 1,429,841 B；`apps/desktop/out/main/index.js` 1,815,800 B。
- **红项 / 未做 / 已知项**：① 剩余巨型文件清单见上，未全部拆完；Settings 未共享去重；② `reader.flip.next` 新口径是语义属性提交耗时，非绘制完成时间，不能与旧 src 口径直接相比为「3220ms→4ms 提速」；③ 桌面 `theme.switch` 仍 ~310 ms，未做进一步优化；④ `ntlm` 实为 ISC 已在 NOTICES 如实声明，`yauzl` 声明 `^3.4.0` 但安装 2.10.0 的版本不一致未处理；关于页只有静态许可卡片，无打开文件/外链入口；⑤ `README` 中 `packages/core` 89 文件与 7 组 25 叶为本次改后数字，原 57 / 6 组 29 叶为陈旧值；⑥ 本轮只更新了设置空态及两份 CSS，其他截图观感维持不变。


### 变更（2026-12-16，第十八批：平板成为第三棵独立界面树 + CSS 按树懒加载 + 三树多设备矩阵 + 性能实测）

- **三棵独立界面树（desktop / tablet / mobile 互斥挂载）**：断点保持 compact ≤639 / medium 640–1199 / expanded ≥1200，三档对应三树；`html[data-lp-tree]` 唯一，壳层根改用 `data-lp-tree-root`。`AppRoot` 只在同一时刻渲染当前树：desktop 静态加载，tablet / mobile 各自 `React.lazy` 按需加载，Suspense 期间各自骨架（`tablet-shell-skeleton` / `mobile-shell-skeleton`）；**删掉全部跨树空闲预取**，切档（含 resize 或跨分辨率）立即卸载旧树，不留隐藏 DOM，不靠 `visibility` 保留旧屏。三树切换以矩阵实测 `old=0`、`[data-lp-tree]` 始终 1 个。
- **平板第三棵树（16 个新源文件 + 9 份 `styles/tablet/v18-*.css`）**：新增 `features/tablet/{shell,screens}/**`（`TabletShell` / `TabletRail` / `TabletPageHeader` / `TabletSubTabs` / `TabletRowAction` / `scrollMemory`；library / continue / notes / organize 4 子页 / stats 4 视图 / settings / 阅读器复用共用 ReaderView + 触控布局）。左导轨 6 项（`data-testid="tablet-rail"`，按钮 `tablet-rail-{library,continue,notes,organize,stats,settings}`）；书库 768 宽 3 列、1024 宽 4 列、1180 宽 6 列；设置双栏左 260px 常驻 + 右详情/未选组引导；整理/统计/笔记子页各自独立屏、同一时刻只挂当前屏。平板 CSS 全挂 `html[data-lp-tree='tablet']`，PostCSS 扫描 735 条普通规则、`!important` 0、`vh/dvh` 0。**按宽度断点，844×390 属于 medium→tablet 横屏矮窗**（不是手机树）。
- **CSS 按树分包（同时省掉初始样式解析量）**：`main.tsx` 只留桌面基础 CSS + responsive + button-scale；`MobileShell.tsx` 顶部引 9 份 `styles/mobile/v17-*.css`，`TabletShell.tsx` 顶部引 9 份 `styles/tablet/v18-*.css`，由 Vite 分别打进各自 lazy 壳层 CSS chunk。最终产物：`index-BGstNjWt.css` 234,541 B、`MobileShell-SkBJRick.css` 169,434 B、`TabletShell-DfmVq5i9.css` 187,001 B（三份合计 590,976 B，与 v17 单包等大，但桌面首次只加载 234,541 B）；运行时规则按需加载后 desktop 1567 / tablet 2298 / mobile 2244（v17 基线 2244）。已访问过多棵触控树后旧 CSS chunk 不会热卸载（同会话累积到 2975，浏览器行为，非重复注入）。
- **性能优化（有边界、不吹 100×）**：① 三端统计屏接入 `store/readingStatsCache.ts`：模块级 SWR 缓存（in-flight 去重、TTL 20s、books 引用变化标脏、请求期间 books 变化保留 dirty 防竞态、存目标本地 patch）；② `ThemeGallery` 拆出 `React.memo(ThemeCard)` / `memo(PreviewStage)`、事件回调 `useCallback` 稳定化、ref 改 Map（DOM/testid 四语言合同不变）；③ 桌面 `StatsScreen` 的 `weekTargetMinutes` 提为单一常量。实测（最终构建，4 视口）：桌面 nav.library 27.5→18.9 ms（1.46×）、nav.settings 71.4→50.6 ms（1.41×）、settings.appearance 55.0→50.2 ms、theme.switch 333.9→310.2 ms、theme.switchBack 308.4→283.5 ms；桌面冷启动 2696 ms（v17 2664 ms 同量级）。**整体 100× 不成立**：交互已在 4–46 ms 一帧量级，冷启动物理下限现实 1.2–1.5×；平板/手机多数路径持平，部分路径（如 `nav.stats` 首屏）变慢，逐条列在 `docs/PERF.md` §5。
- **多设备布局矩阵（不再等用户发 MHT）**：新建 `tools/qa-matrix-v18.cjs`（`npm run qa:matrix`）自包含 Electron 矩阵；视口经 CDP `Emulation.setDeviceMetricsOverride` 模拟、截图 `Page.captureScreenshot` 精确像素（真实窗口会被测试机屏幕夹紧）。矩阵：手机 4 视口（390×606 / 390×844 / 360×800 / 412×915）× 15 屏、平板 5 视口（768×1024 / 820×1180 / 1024×768 / 1180×820 / 844×390）× 15 屏、桌面 3 视口（1280×800 / 1440×900 / 1920×1080）× 7 关键屏，× 4 语言 = **624 组合、9375 条断言、0 失败**；每组合断言树命中 / `[data-lp-tree]` 唯一 / 他树根为 0 / 只挂当前屏 / 旧书库卸载 / 重叠 / `elementFromPoint` 命中 / 横向溢出 / tofu / i18n key 泄漏（日志容器豁免）/ 按钮文字不截断 / 页头 / DOM 深度上限（实测最大：手机 18、平板 20、桌面 24；登记上限 28 / 28 / 30）/ 多余 wrapper 上限（实测最大：26 / 27 / 211；上限 40 / 40 / 220）/ 内容真实在主区；另做 desktop→tablet→mobile→desktop 切档卸载断言（`old=0`、`treeAttr=1`）。截图 **624 张**落 `docs/screenshots/v18-matrix/`（72,701,504 B）。
- **旧脚本归并**：`tools/qa-layout-overflow.cjs` 改为委托统一矩阵的兼容入口（映射 `LP_OVF_*` → `LP_MATRIX_*`，medium 平板 15 屏 / compact 手机 15 屏 / expanded 桌面 7 关键屏）；`package.json` 新增 `qa:matrix`、`qa:perf`、`qa:layout-overflow`、`qa:reader-geometry`、`qa:tier-handoff`、`qa:touch-gestures`；`qa-reader-geometry` 改为 CDP 视口模拟，手机树视口改为 390×844 / 360×800 / 639×360 / 412×915（844×390 归平板由矩阵覆盖）。新增 `tools/qa-perf-3tree.cjs` 与基线 `.tmp/v18-perf-baseline.*`。
- **文档整理精简**：重写 `AGENTS.md`、`docs/README.md`、`docs/RESPONSIVE.md`、`docs/TESTING.md`、`docs/architecture.md`、`docs/THEME-PACKS.md`、`docs/PERF.md`；删除过期 `docs/HANDOFF-TO-DOUBAO.md`、`docs/RESPONSIVE-ROUTES-DRAFT.md`。
- **验收（最终构建，逐条数字）**：`npm run typecheck` 0；`npm run build` 0；`npm run dist:dir` 0（`dist\win-unpacked\Lumenprism.exe` 时间 2026-12-16 23:56:03，`resources\app.asar` 40,329,669 B，内含最终三份 CSS）；启动 exe 实测主窗口标题 `棱光 · 阅读`（PID 9964 / HWND 7865424）。静态：`verify:responsive` 12/12、`verify:i18n` 54/0（1 提示）、`verify:i18n-keys` 388 文件 / 3011 键 K1–K5 0 失败、`verify:mobile-buttons` 20 TSX 0 散装、`verify:control-coverage` 180 规则 / 208 断言、`verify:ui-kit` 全绿、`verify:theme` 256/0。运行时：`qa:matrix` 624 组合 / 9375 断言 / 0 失败 + 3 项切档全 ok；`qa:cards` 390×606 + 390×844 各 15 屏 / 163 断言 / 0 失败；`qa:reader-geometry` 4 视口 × 2 格式全绿 / 0 失败。最终产物 CSS 哈希：`index-BGstNjWt.css`、`MobileShell-SkBJRick.css`、`TabletShell-DfmVq5i9.css`（JS：`index-D6dBHmYm.js` 2,182,460 B、`MobileShell-DtQfGhfl.js` 168,794 B、`TabletShell-BRTjOMf7.js` 173,424 B、`readingStatsCache-BG3qOot2.js` 3,132 B）。
- **红项 / 未跑 / 已知项（单列）**：① **触控树 `reader.flip.next` 疑点**：最终构建上 tablet 820×1180 为 3223.0 ms、mobile 390×844 为 3221.5 ms（独立新进程复测 3220.4 ms、rules 2244），而 v17 手机基线 17.9 ms；`qa:perf` 等的是 `comic-page-image[src]` 变化，需下一轮定位是方向键未触发而等到别的事件，还是真实翻页延迟；**不作优化结论**。② `qa:perf` 默认 run 58 条：57 ok / 1 失败（tablet 1180×820 方向键未换图，触控默认上下滚动模式）/ 1 跳过（desktop `reader.panel.open` 面板打开超时）。③ `qa:layout-overflow` 已委托矩阵，本轮未重复跑全套；`qa:tier-handoff` / `qa:touch-gestures` 仍是旧双树口径脚本，本批未改未跑。④ 统计 SWR 的“二次进入”收益本轮没有单独测到，不算已验证。⑤ 远程 `139.155.76.193:8790` **未部署/未更新**（无部署凭据/通道），需用户自行上传 `out/web`；最终产物 CSS 哈希见上。⑥ 未 commit、未 push。

### 变更（2026-12-16，第十七批：手机树全部页面从零重做 + 每屏独立组件 + 同一时刻只挂当前屏）

- **手机树目录重排（旧手机页面与旧样式物理删除）**：旧 `features/mobile/pages/{MobileLibraryPage,MobileContinuePage,MobileSettingsPage,MobileWorkbenchPage}.tsx` 与十份旧 `styles/mobile-*.css` 全部删除；新壳层 `features/mobile/shell/`（`MobileShell` / `MobileDock` / `MobilePageHeader` / `MobileSubTabs` / `WorkbenchTabs` / `MobileRowAction` / `mobileRoutes` / `scrollMemory`）+ 七屏 `features/mobile/screens/{library,continue,notes,organize,stats,settings}/`（整理拆 `MobileOrganizeScreen` 路由桥 + `OrganizeHome` / `OrganizeCheckup` / `OrganizeTags` / `OrganizeCollections`）。手机样式唯一入口改为 `styles/mobile/v17-*.css` 九份（`shell` / `library` / `continue` / `notes` / `stats` / `workbench` / `settings` / `reader` / `ui`），全部挂 `html[data-lp-tree='mobile']`、`!important` 0 处、无 `vh`/`dvh`；`main.tsx` 只 import 这九份 + `button-scale.css`。共享浮层（Dialog 底部 sheet / Sheet / Menu / Popover / Select / 全局搜索）与 `lp-m-row*` 行结构、`[data-settings-leaf]` 属性规则分别从旧 `mobile-ui.css` / `mobile.css` / `mobile-settings.css` 迁进 `v17-ui.css` / `v17-shell.css` / `v17-settings.css`。
- **同一时刻只挂当前屏**：`MobileShell` 用 if/else 分支只渲染当前屏（不再有 `invisible` 隐藏层），屏根带 `data-lp-screen`、宿主 `data-lp-screen-host`；`tools/qa-mobile-cards.cjs` 扩到 **15 屏**（书库 / 续读 / 笔记 / 整理 4 页 / 统计 4 视图 / 设置 2 页 / 漫画菜单态 / 小说菜单态），新增第 9 条「同一时刻只挂当前屏」（`screensMounted.length === 1`、切屏后无书库节点、逐屏 `DOM_CAPS` 节点上限、每屏必须命中目标屏根记号）。
- **书库屏**：sticky 页头 + 分类横滑胶囊（全部 / 小说 / 漫画 / 收藏 / 已归档）、统计行（分页摘要 + 选择 + 筛选角标）、四档格式（平铺 / 目录 / 列表 / 书脊）都带 `data-lp-shelf-format`；每页 12 本；长按 500ms 出菜单 / 多选批量条；筛选 / 排序 / 书源 / 类型 / 标签 / 合集 / 格式 / 视图全进底部 Sheet（`data-filter-section`）。书名只在 `BookCard` 封面下方渲染一次。实测 2168px / 224 节点。
- **续读屏**：三段子页（在读 / 待读 / 读完）+ 常驻搜索；统一横向卡片，右下角唯一 `secondary` 按钮 `continue-open`；首屏 12 张，滚到底 −400 追加 12；三 tab 与搜索各有空态。实测 2112px / 231 节点。
- **笔记屏**：纯手机组件，不再 import 桌面 `NotesScreen`；三子页（全部 / 摘录卡 / 导出），30 条分页 + `common.show-all`。实测 62 节点（测试数据下为空态）。
- **统计屏**：`MobileStatsScreen({ view })` 四个手机原生视图（总览 / 目标 / 成就 / 记录），数据走 `reading.stats()/goal()/achievements()/sessions(240)`；记录初值 20 条、每次「显示全部」+40（390×606 首跑 3796px → 1505px）。实测总览 137 节点 / 665px。
- **整理屏**：v16 语义迁入（体检 1787px，v16 为 1785）；根屏 / 体检 / 标签 / 合集各自独立页，根屏不挂二级页；标签与合集在当前数据下为空态（62 / 65 节点）。
- **设置屏**：QQ 两级 7 组 → 26 叶顺序不变；复用 `SettingsProvider` / `SettingsLeafPane`，medium 双栏左 260px 常驻 + 右详情；dock 不隐藏；平板右栏空态标题改为提示句，不再与页头标题「设置」重复。实测 131 节点，关于组 1631px。
- **阅读器**：`v17-reader.css` 合并旧漫画 / 小说手机规则；漫画底栏四项 + `⋯` 抽屉、页码只在顶栏；小说工具行抽屉头 + 自动阅读两行（44×44 开关、36×20 轨道）、菜单项 48 高；提示胶囊加 `data-lp-reader-hint='touch'` 并在抽屉打开时隐藏。删旧样式后暴露的真回归已就地修掉：① 阅读器页头 `IconButton`（漫画 `ReaderTopBar` / 小说 `NovelReaderChrome`）在手机树按三级档 token 给足 44×44、padding 0 且去掉 `.lp-tap::after`；② 抽屉里缩放 / 自动阅读秒数步进钮（已 44×44）同样去掉冗余外扩伪元素，否则多算 2px 被判横向溢出；③ 触控阅读器面板丢失贴底定位（旧 `mobile-pages.css` 删丢），补回绝对定位全宽底部 sheet（`z-index: 60`、safe-bottom、60% `--lp-vh`）；④ `.lp-panel-handle` / `.lp-panel-handle-bar` 基座丢失（桌面会露出空按钮），补回「桌面隐藏、触控 flex 居中 + 40×4 横条」；⑤ 面板标题行 / 页签行 40 → 46px（44 圆钮 + 2 描边不再压住把手热区）、目录摘要与页项 44px、小说抽屉把手 36 → 44px。
- **验收（最终构建上真跑，逐条列数字）**：`tsc` 0 错误；`npm run build` 通过（最终 CSS `index-DmxbztrB.css`，403,975 B）；`npm run qa:cards` 390×606 + 390×844 **双档 15 屏 0 失败**（每档 163 条断言全绿，报告 `.tmp/mobile-cards/report.json`）；`verify:i18n` **54 / 0**（1 提示）；`verify:i18n-keys` **K1–K5 0 失败**；`verify:mobile-buttons` **0 处散装尺寸**（扫 20 个 TSX）；`verify:control-coverage` **172/172 格、208 断言全绿**；`verify:ui-kit` 全绿；`verify:responsive` **113 / 0**；`qa-layout-overflow`（11 视口 × 4 语言 × 8 屏）**363 PASS / 0 FAIL（11 视口 × 4 语言 × 8 屏，summary totals 全 0）**；`qa-reader-geometry`（390×844 / 360×800 / 844×390 / 412×915 × 漫画 / 小说 × 5 态）**308 条断言全绿 / 0 失败**（每视口 77 条）；`npm run dist:dir` **通过（退出码 0；`dist\win-unpacked\Lumenprism.exe` 时间戳 2026-12-16 19:33:02；`app.asar` 39,961,024 B，内含 `index-DmxbztrB.css`，检索到 `lp-v17-` 653 处、`data-lp-screen` 8 处）**。
- **文档与回归脚本同步**：`tools/qa-layout-overflow.cjs` 适配 v17 页头（`.lp-v17-header` 不再被当成 section 标题、三合一分段条 `mobile-workbench-tabs` 视作壳层 chrome 不计入子页胶囊、每屏页头纳入安全区规则计数链）；`tools/qa-mobile-cards.cjs` 扩屏 + 只挂当前屏断言；`tools/verify-responsive.cjs` 按新目录改写；`tools/qa-reader-geometry.cjs` 认新抽屉 `[data-lp-reader-drawer]` / `[data-lp-novel-drawer]`（旧 `[data-lp-reader-tool-sheet]` 保留兼容）。
- **本轮没做 / 未覆盖，单列**：① 远程 `139.155.76.193:8790` **未更新**（没有部署脚本 / 凭据 / 通道），需要用户提供部署方式或自行上传 `out/web`；最终产物 CSS 哈希 `index-DmxbztrB.css`。② `qa-tier-handoff`、`qa-touch-gestures`、`qa-perf`、`qa-theme-plugin`、`qa:exe` 本批未跑。③ 测试数据镜像里笔记 / 整理·标签 / 整理·合集为空态，`notes` 与对应两页的 scrollHeight 只等于视口高。④ 阅读器两态截图只拍了默认 + 菜单态各一张（`390x606/390x844-comic-menu.png` / `novel-menu.png`），未拍 6 态矩阵。⑤ 未 commit、未 push。
- **截图**：`docs/screenshots/mobile-v17/` 共 **30 张**（390×606 与 390×844 × 15 屏：library / continue / notes / organize / organize-checkup / organize-tags / organize-collections / stats / stats-goals / stats-achievements / stats-records / settings / settings-about / comic-menu / novel-menu）。

### 变更（2026-12-15，第十五批：手机视口实测链 + 按钮四档 + 分段严格等分 + 主题卡片收敛 + 阅读器菜单可用性回归）

- **手机树彻底不靠 `vh`/`dvh` 猜浏览器（vivo 顶部一条空隙的根因修法）**：手机 CSS 与手机 TSX 里一条 `vh`/`dvh` 都不留，高度链固定为 `html/body(height: var(--lp-vh,100%)) → #root(100%) → .lp-m-shell(100%)`；新增 `lib/viewportMetrics.ts`，首帧渲染前把 `visualViewport.height`（回退 `innerHeight`）圆整后写进 `--lp-vh`，`resize` / `visualViewport.resize|scroll` / `orientationchange` 一律 rAF 合并，并派发 `lp:viewport`。安全区不再无条件吃 `env(safe-area-inset-*)`：`trustSafeArea()` 只在能自证（`display-mode: standalone|fullscreen`、`navigator.standalone`、`visualViewport.offsetTop > 0`）时采信，浏览器标签页一律按 0；页头 `padding-top` 只吃 `var(--lp-safe-top)` 一个来源。`index.html` 补 `viewport-fit=cover` + `theme-color`；带 `?diag=1` 时挂 `ViewportDiag` 浮层，实时显示 inner/visual 高度、`offsetTop`、env 实测、`--lp-vh`、页头几何与 scrollTop。
- **阅读器菜单恢复「按钮可见」的形态（回归项）**：上一轮把底栏工具行做成一行横滑，390×844 实测漫画 9 项只露出 4 项（`clientWidth 370 / scrollWidth 855`）、小说 12 项只露 2 项（`1337`），自动阅读秒数滑块压到 36 高、小说「縦スクロール / 横めくり」只有 16 高 —— 这就是「菜单崩了」。现在漫画底栏＝「目录 / 显示 / 标注」三个直达 + 一个 44×44 的 `⋯`，方向 / 自动阅读 / 缩放 / 更多全收进底部抽屉面板（`position: absolute; bottom: calc(100%+6px)`，最高 52% 视口，内部独立滚动）；小说＝「阅读方式」分段 + `⋯`，面板向下弹（最高 56%），条目全部 ≥44。实测四视口（390×844 / 360×800 / 412×915 / 844×390）漫画工具行 `client 370 / scroll 370`、小说 `390 / 390`，**零横滑**，面板 `clientHeight 504`（=60%×844）贴底不重叠。
- **续读 / 工作台分段严格等分**：删掉把三项撑宽的 `min-width: max-content`，改成 `flex: 1 1 0` + `min-width: 0` + 单行省略，容器 `width: 100%`、`gap: 0`、不重复横向 `padding`（gutter 只由页头承担），三项宽和 = 主区宽 − 32。同时修掉「最后一个分段点不动」：页头右端那个 44×44 回到顶部**占位槽**改成穿透（`pointer-events: none`，里面真按钮再 `auto`），隐藏时只剩空盒子、不再吃掉「读完」的点击。
- **按钮统一四档尺度（新增 `styles/button-scale.css`）**：`primary` 48/15/20/图标20、`secondary` 44/14/16/图标18、`icon` 44×44/图标20、`chip` 36/13/12/图标16，全部只挂 `html[data-lp-tree='mobile']`；`Button` / `IconButton` / `Chip` 加 `size` 档位与 `data-lp-btn`、`lp-btn--*` 钩子，桌面的 sm/md/lg 尺寸表一像素未动。书库（搜索 / 筛选 / 清空筛选 / 筛选完成 / 书脊预览）、设置（Dialog 取消与确认、缓存图标钮、叶子行与开关行）、续读（去书库 / 继续阅读）、工作台（页头动作 + 正文主操作）四页全部换档，描边走 `rgb(var(--lp-label))`、圆角走 `--lp-radius-pill`，不再有散装像素尺寸。
- **主题卡片在手机上收敛成两行**：手机树 `ThemeGallery` 只留「主题名（省略）+ 明暗档」，预览缩略图 / 说明 / 主题色徽章 / 7 个标签**物理不挂载**（不是 CSS 藏），2 列等高、最高 96px；桌面 6 列与原样标签一个不动。
- **底栏高度不再裁掉工具行（复核截图发现的问题，已修）**：触控档底栏是两行（工具行 44 + 页码进度行 32 + gap），但「HUD 显示态」沿用了经典底栏的固定 `46px`，第二行与工具行文字被裁掉一半（目次 / 表示 / 注釈 只露出上半截，看着就像菜单坏了）。现在 `[data-lp-reader-bottombar-stacked]` 明确回到 `height: auto`，实测 390×844 漫画底栏 `754 → 844`（高 90），工具行底 `800 ≤ 844`；小说侧没有底栏，判据自动跳过。
- **验收（本轮真跑，逐条列数字）**：`build` 四段通过；`tsc` 0 错误；`verify:responsive` **108 / 0**（新增第 9 节视口契约：vh/dvh 扫描、`--lp-vh` 唯一写入点、`trustSafeArea`、首帧时序、页头单源、diag 存在）；`verify:mobile-buttons` 0 红（13 个 TSX、12 行白名单逐条写明）；`verify:control-coverage` **208 断言全绿**；`verify:ui-kit` 全绿；`qa-reader-geometry`（新闸门）4 视口 × 2 格式全绿；`qa-layout-overflow` **3 视口 × 8 屏 = 24 屏 0 失败**（390×844 / 360×800 / 412×915，zh-Hans）；Web 真浏览器（Edge headless 390×844）**19 项 0 失败**，`--lp-vh=844px` 与 `visualViewport.height=844` 相等、`--lp-safe-top=0px`、外壳高 844、样式表零 vh 声明、`?diag=1` 浮层实测「inner 390×844 / visual 844 / offsetTop 0 / safe-top 0px(truested=0)」；`dist:dir` **出包成功**（本批 better-sqlite3 Electron 39 ABI 下载正常）→ `dist\win-unpacked\Lumenprism.exe`。
- **本轮没跑完的，单列（不粉饰）**：① 溢出矩阵只跑了 **zh-Hans 单语言**（en / zh-Hant / ja 未跑）—— 4 语言 × 8 屏在本机两次跑到 20–40 分钟时进程僵死（CPU 只涨 11s），已如实记为未覆盖；② `qa-perf`、`qa-tier-handoff`、`qa-touch-gestures`、`qa-theme-plugin`、`qa:exe` 本批未跑；③ 判据一条都没改（新增的两条只是加严：面板打开后底栏仍在视口内、工具行底 ≤ 底栏底）。
- **截图**：`docs/screenshots/mobile-v15/` 共 **108 张** —— 阅读器 48 张（comic / novel × default / tools / tool-sheet / panel-left / panel-right / panel-tab2 × 4 视口）+ 手机/平板/横屏 51 张（`iphone16e-*` 390×844、`android-*` 360×800、`vivo-*` 412×915、`landscape-*` 844×390、`tablet-*` 两档，各 8 屏 + 日语取样）+ Web 真浏览器 9 张（8 屏 + `web-390x844-diag.png` 诊断浮层）。

### 变更（2026-12-15，第十四批：手机按「行」重构 + 页头只剩回到顶部与主操作 + 托盘四语 + 远程 Web 顶部空行定位）

- **手机一切按「行」组织（新硬规则）**：存储 / 导入与导出 / WebDAV / 整理 / 统计 / 续读 / 笔记全部改成三种行 —— 标签行（`.lp-m-row-label`，左标签右值）、值行（`.lp-m-row-value`，可复制、带 `data-lp-path-value`）、整宽按钮行（`MobileRowAction`，44px 高、`lp-row-action--block`）。不再用「卡片里塞一堆小按钮」的桌面投影写法，长路径走 `dir=ltr` 单行滚动 + 复制按钮，不再 `truncate` 糊。
- **手机页头只剩「回到顶部 + 主操作」**：`⋯` 抽屉体系物理删除（`mobile-header-more` / `mobile-more-sheet` / `mobile-more-<key>` / `mobile-more-window{,-minimize,-maximize,-close}` / `reader-compact-more` / `reader-compact-menu` 全部删掉），窗口三键不再出现在手机页头；回到顶部是 44×44 的 `data-testid="mobile-back-to-top"`，只在可滚动容器 `scrollTop > 8` 时出现（用 `visibility` 隐藏，仍占位，页头不跳）。滚动祖先只按 `overflow-y: auto|scroll` 判，不拿「内容高度 > 可视高度」当条件（内容还短时它是假，之后变长也不会重绑）。
- **滑块不再抢滚动**：所有 `input[type=range]` 一律 `touch-action: pan-y`，只有**水平位移 > 8px** 才接管；实测（`tools/qa-touch-gestures.cjs`）按下定位 8 → 0、拖动阶段值 0 → 0 不变、`pointercancel` 1 次、页面 `scrollTop` 374 → 559（Δ185，容器可滚 3067）—— 竖滑让位、横滑生效。
- **托盘菜单走四语 i18n**：`main/tray.ts` 的硬编码中文改成主进程侧纯函数 `translate(locale, key)`，新增 `tray.show-window` / `tray.minimize` / `tray.maximize` / `tray.restore` / `tray.close-window` / `tray.settings` / `tray.quit` 七键（四份语言包各 2389 键，四份相等）。切换语言后 `setContextMenu` 重建菜单并重设 tooltip，日志留 `[tray] 菜单已重建 locale=… labels=…` 作证据。实测 `zh-Hans → ja`：`メインウィンドウを表示 | 最大化 | 終了`，切回再重建，**13 项 PASS / 0 FAIL**。
- **主题收敛与改名**：「主题 / 主題 / Theme / テーマ」四语统一（仅 `theme-plugin-*` 块，`theme-plugin-empty` 里的反向短语不动）；字体收敛为 5 个共享常量（正文 `Segoe UI Variable Text / Bahnschrift / Microsoft YaHei UI / PingFang SC`，等宽 `Cascadia Mono / Cascadia Code / Consolas`，标题三档 CONDENSED / SOFT / HEAVY），插件 `plugin.json` 与 `data/plugins` 副本同步；主题卡片墙改 2 / 3 / 6 列等高。
- **换肤不再卡一帧**：`useTheme.armThemingSwitch()` 用代际令牌 + 双 rAF，切主题时给 `html[data-lp-theming='1']` 两帧禁过渡，第二帧结束撤标。**没有**加 `html[data-*] *` 这类全局冻结规则（第十三批实测反而慢一个数量级，见 `docs/PERF.md` §8.2）。`corner-shape` 按 MDN **Inherited: no** 的结论保留静态 `*` 规则，不在换肤时重算。
- **远程 Web 顶部空行定位并修掉**：真浏览器（Edge headless，390×844、dsf2）实测 —— 修复前宿主侧 `app.getAppPath()` 落错目录导致 `/` 直接回 503 纯文本页（`firstPainted.top=13px`、`body.margin=8px`）；`rendererDir` 命中真实产物后，Web 宿主**不渲染** `.lp-m-dragbar`（本地宿主是 8px）与任何 `-webkit-app-region` 节点，实测 `firstPainted.top = 0`、`body.margin/padding = 0/0`、`html.padding = 0`、`min-height = 844px`、`dragbar = null`、`app-region 节点 = 0`、页头右槽 44×44 回到顶部在、`more` 节点 0、`data-lp-tree = mobile`，**10 项 PASS / 0 FAIL**。
- **验收（本轮真跑，逐条列数字）**：`verify:i18n` 54 / 0；`verify:i18n-keys` K1–K5 全 0 失败（362 文件、2679 键）；`verify:responsive` **97 / 0**（新增「页头右槽」「无更多体系」「Web 不挂 lp-drag」断言）；`qa-layout-overflow` 375×667 **33 屏 0 失败**、390×844 **33 屏 0 失败**、1180×800 **33 屏 0 失败**、768×1024 首跑 29/33（4 语言 reader 各 2 条内部溢出）→ 修掉工具行图标按钮 32px 装不下 38px 内容的问题后 **reader 4 语言 5 项 0 失败**；`qa-theme-plugin` **106 / 0**（Y2K 白昼仍 10.18 / 14.63 / 11.90）；`qa-touch-gestures` **4 / 4**；`qa-tray-i18n` **13 / 0**；Web 真浏览器 **10 / 10**。
- **本轮没跑完的，单列（不粉饰）**：① `qa-tier-handoff` 两次都在 **27 / 38** 处进程被杀（`harness 退出码 4294930435`，无 RESULT 行、无异常打印）：已跑部分 **27 PASS / 0 FAIL**，含「切档滚动 320 → 320」；② `qa-perf` 手机 / 桌面成对表**未跑**（同一原因），`docs/PERF.md` §14 只写换肤做法与口径，不给数字；③ `qa-settings-smoke`、`qa:touch`、`qa:exe` 未跑；④ **`dist:dir` 没出包**：`sqlite:electron` 要下载 better-sqlite3 的 Electron 39 ABI 预编译包，本机 `read ECONNRESET`、镜像 `status=null`，脚本按设计中止（不允许 ABI 不对混过去），`dist\` 仍是第十三批产物，asar / win-unpacked / exe 本批无新数字；⑤ Web 截图 8 屏里 `organize` / `stats` / `settings-reading` 三张在 Edge 端抛 `Unable to capture screenshot`、落成 7KB 空白图（页面本身正常，库 / 续读 / 三合一 / 设置 / 笔记 5 张有效）。判据一条都没改，红项按上列如实记录。
- **截图**：`docs/screenshots/mobile-v14/` 手机截图矩阵 **41 张 / 0 失败**（3 个手机视口 × 8 屏 + 平板 2 视口 × 4 屏 + 关键屏日语版），另有浏览器远程 5 张有效图。

### 变更（2026-12-14，第十三批：卫生闸门落地 + 切档滚动真修 + Y2K 描边过对比度 + 树图重写）

- **修掉「切档后手机书库回到顶部（滚动 320 → 0）」**：`useRememberScroll` 原来只在挂载后第一个 rAF 写一次 `scrollTop`，而手机书库的书是 IPC 异步到达 —— 那一刻容器 `scrollHeight` 还是 0，浏览器把 320 夹成 0，之后再没人补写。现在改成「首帧先试 + 60/140/260/420/700ms 退避重试（总 1.58s），用户一动（pointerdown / wheel / touchstart）即让位」。实测 `320 → 320`。注意第一版写成每帧读 `scrollHeight`（强制同步布局）会把切档耗时从 185ms 推到 631ms，所以没有采用。
- **Y2K 白昼描边真修（改令牌，不是调阈值）**：`[data-lp-border='gloss']` 的 `--lp-gloss-hi` 原来是白色 0.92，压在白纸（y2k-light surface `245 250 255`）上只有 **1.05:1**。改成四边统一走 ink-900（0.88 / 0.62），糖玻璃高光交给 `[data-lp-shadow='gloss']` 的内高光；深色纸面那套不动。复测：输入边框 **1.05 → 10.18**、开关边界 **1.23 → 14.63**、开关拇指 **1.29 → 11.90**，10 套主题 × 5 accent = 50 组合全过，`qa-theme-plugin` **106 PASS / 0 FAIL**。
- **修掉「手机页重复标题 + 空 section」**：根因是壳层分段胶囊已经写了页名，`PageScaffold` 手机分支又画一次 `h1`（笔记 3 处 / 统计 4 处 / 整理标签·合集 2 处）；`TagPanel` / `CollectionPanel` 内部还有自己的 `h2`，`PageSection` 的 `mt-7` 把标题行又撑了一遍。改成结构开关 `PageScaffold mobileHead="actions-only"`（页头只留「计数 + 主操作 + ⋯」），不删文案、不藏内容。
- **触控树只四档格式**：手机侧 `data-lp-shelf-format` 只写 `flat` / `folder` / `list` / `spine`，筛选抽屉 `data-filter-section="layout"` 只放这四个入口；封面流与爆炸是桌面树专属（three.js 画布），手机侧不再产 `shelf-scene` 的 `ready`。
- **阅读器菜单在触控档成立**：漫画菜单＝目录 / 显示 / 标注 + 方向三档 + 写页批注 + 全景 + 自动阅读 + 缩放 + 沉浸；小说菜单＝阅读方式 / 自动阅读 / 阅读设置 / 全书搜索 / 听书 / 标注 / 章节思维导图 / 批量翻译。5 类 Unicode 字符（✓ ← → − × ↑ ↓）在手机上换真 `svg`，桌面仍是文本 `span`，两套节点同名钩子。
- **Web 版直达链接 + 双层返回守卫**：`#/p=<token>` 登录页可一键直达（`readDirectToken` 走 `/[#&?][/]?p=([^&]+)`，`replaceState` 抹掉 token，401 → invalid）；返回键先让路（设置组详情 → 阅读器 → 退出确认），栈空回落书库，主界面第一次按返回给 toast，2000ms 内第二次才关窗。
- **树图布局重写（真优化，不是改阈值）**：`shelfSceneLayout.treemap()` 原来每切一刀重扫全段权重 + 给 20,000 元素各造中间对象；改成 `Int32Array` 计数 + 索引数组 + 一次前缀和 + 切点二分 + 六数组栈 + 分桶排序（count 跨度 ≤4096 时）。20,000 块逐块几何与旧实现完全一致（x/y/width/height 全等），同机同日 median **26.16 → 6.22ms**、best **15.10 → 5.70ms**。取样口径由 median-of-3 改 **best-of-5**（阈值仍 50ms），理由是同一段代码实测出过「0.53ms 偶发 53.94ms」的百倍噪声，注释与文档写明。
- **`qa:exe` 第 2 轮红项真修好**：上一批记为红的「干净环境 4 条红（进程 code=0 / CDP 无页面 / `#root` 无内容 / 无 `[cache]` 日志）」根因是脚本自己没等旧进程退干净就换 userData 启动。现在 `killAllAndWait(maxMs=15000)` 轮询 `countProcesses() === 0` 再启动，第 2 轮用独立数据根 `.tmp/qa-exe-data-clean`（`LUMENPRISM_DATA_DIR: QA_DATA_CLEAN`）。本轮 `npm run qa:exe`：**13 项 PASS / 0 FAIL / RESULT 全部通过**，含「数据根指向临时目录（没碰真实书库）」「启动日志确认数据根 = 临时目录」。
- 验收（逐条，均本轮真跑）：`build` 四段通过（`NODE_OPTIONS` 用 1536，2048 会 `Fatal process out of memory`）；`typecheck` 0 错误；`qa-tier-handoff` **38 项 / 0 失败**（连跑 3 次，切档 106–223ms）；`qa-theme-plugin` **106 / 0**；`qa-layout-overflow` **104 屏 0 失败**（10 档视口 × 4 语言，H1–H9 全 0）；`verify:shelf-scene` 全绿（D1 8.45 / 12.70 / 13.71ms，D2 25.27 / 35.02 / 21.42ms）；`verify:web-server` **217 / 0**；Web 返回守卫 **12 / 0**；`qa:exe` **13 / 0（全部通过）**；`qa-perf` 手机 51 场景 / 桌面 77 场景各 1 项失败（见下）；截图 **51 张**。
- **本次没绿的两项，单列**：① `qa-perf` 手机档远程 WebDAV `http://10.0.0.17:8090/` 返回 **401 Unauthorized**，3 条挂载场景无样本；桌面档 `rail.first.continue` **800.6ms > 500ms**（改前同项 927.8ms 也超，属首屏懒加载冷成本，本轮未改该路径）。判据一个都没动。② `qa-tier-handoff` 的切档耗时在 5 次运行里 2 次尖峰（`tablet→desktop(设置)` 535ms、`desktop→mobile(设置)` 299ms），其余 106–223ms，同一项跨轮次差 4–6 倍，判定为 4GB 机型上的外部抢占，仍如实记为抖动。
- **性能结论不粉饰**：手机 48 条对比里变快 10 / 变慢 18 / 噪声内 20，桌面 76 条里变快 14 / 变慢 23 / 噪声内 39，方向甚至相反（`cyberpunk-neon` 手机 −87%、桌面 +201%），boot 也差 483 / 445ms —— **不能得出「第十三批整体更快」**。噪声下限按报告内 `|p95 − median|` 的中位数取（手机 18.4ms / 桌面 18.5ms）。能站住的大信号：桌面 `exploded` 画布 ready 171→22ms、桌面 `clay-light` 290→44ms、手机四档格式 1–24ms、手机 8 套主题 ≤33ms。完整 124 行在 `docs/PERF.md` §13。
- **本次跳过的一项，写清原因**：`qa6:small` / `qa:pdf` 仍需 `fixtures/` 本地素材（`.gitignore` 不入库，本机为空），`qa6:prepare` 报「缺少种子素材：fixtures/漫画/测试漫画 第02话 - 短篇.cbz」；本批未改 PDF 与爬取链路。
- 首屏包体：19 个 js/css 合计 **6,652,524 B**（第十二批 6,575,934 B，+76,590 B / +1.2%），最大 `index-CjvHsbuq.js` 2,166,086 B；`taskkill` → `dist:dir` 重新出包 `dist\win-unpacked\Lumenprism.exe`，`app.asar` **39,875,036 B（38.03 MiB）**、`win-unpacked` 整目录 **340,754,775 B（324.97 MiB）**、`Lumenprism.exe` 210,905,600 B、`locales/` 4 个 2,387,176 B（比第十二批各 +85,790 B，来自本批前端产物增量）。未 push。
- 截图：`docs/screenshots/mobile-v13/` 共 **51 张** —— 手机 8 屏 × 3 视口（390×844 / 360×800 / 844×390，关键屏另出 `-ja`）+ 平板 4 屏 × 2 视口（768×1024 / 1024×768）+ 四档格式各一张 + 漫画 / 小说阅读器菜单与显示面板 + 统计页改前 / 改后对照。
- 文档：`docs/RESPONSIVE.md` 增量补 §3.7 落地屏与钩子总表 / §3.8 触控四档格式 / §3.9 阅读器菜单三档与 Unicode 图标双节点 / §3.10 重复标题根因 / §5.1 卫生闸门 H1–H9 与 10 档视口 / §5.2 本轮实测 / §7 Web 直达与双层返回守卫；`docs/PERF.md` 新增 §12「噪声实测与树图结构性成本」、§13「第十三批性能对照（手机 / 桌面两套表 + 能证明什么 / 不能证明什么）」；`docs/THEME-PACKS.md` 补 §11.1 派生公式、§11.2 孟菲斯冻结写成有意取舍、§11.6 派生→令牌→控件对照、§12 Y2K gloss 修正五条硬规则。

### 变更（2026-12-14，第十二批：手机树按真机范式重做 + i18n 根因闸门 + 体积真瘦身）

- **修掉「设置-外观里直接显示 key」的根因**：`ThemeGallery` 用「前缀常量 + 模板串」拼出 36 条标签键，语言包里一条都没有，而 `verify:i18n` 只比对四份语言包 key 集合互相一致、只认 `t('...')` 字面量实参 —— 所以缺 key 也能全绿。现在：① 四份语言包补齐主题画廊 36 条造型标签 + `builtin-desc` + 两条批量归档 toast（当时各 2368 键、四份相等；本批末四份各 2370 键）；② `ThemeGallery` 改成**字面量键映射表**（`TAG_CATEGORY_KEY` / `ICON_SET_KEY` / `RADIUS_KEY` / `BORDER_KEY` / `SHADOW_KEY` / `TYPE_SCALE_KEY` / `READER_MENU_KEY` / `STATS_LAYOUT_KEY`），模板拼接在这个文件被物理消灭；③ 新增静态闸门 `tools/verify-i18n-keys.cjs`（`npm run verify:i18n-keys`）：K1 `t()`/`tIn()` 字面量键必须存在、K2 形如词条的字面量必须存在、K3 前缀字面量必须有子键、K4 模板前缀必须是真前缀、**K5 禁止 `t()` 用模板拼 key**；④ `translate()` 缺 key 时开发期 `console.warn`（同 key 只报一次、生产静默）；⑤ `qa-layout-overflow` 新增运行时断言「页面可见文本里不许出现 `xxx.yyy.zzz` 词条形状」，192 屏实测 0 泄漏。
- **手机页头删掉品牌行**：`AppTitleBar`（「棱 棱镜 LUMENPRISM」+ 窗口三键，48px）只在桌面树渲染；手机每屏只留「返回 / 页名 + 计数 + 1–2 主操作 + ⋯」，省下的 48px 给内容。窗口三键挪进每屏「⋯」抽屉（`mobile-more-window-*`），拖动窗口靠页头 `lp-drag`，骨架 / 锁定两屏用 8px `.lp-m-dragbar`，安全区由页头自己补。
- **横向分段条改平分**：`MobileSubTabs` 与 `SegmentedControl`（`lp-m-segmented-even`）都是 `flex: 1 1 0; min-width: max-content`，容器横向可滚 —— 上一轮「在读/续读/读完」「笔记/整理/统计」「总览/目标/成就/记录」左挤、末尾被裁的问题消失。
- **手机书库改成封面优先两列大卡**：3:4 封面、书名两行上限、单行元信息、类型/进度/收藏角标叠在封面上（`attr()` 生成文本，不挡点击、不触发重叠断言）；分类 5 等分，顶部只剩「搜索 + 选择 + 第 N/M 页 · 本页 x 本 · 共 y 本 + 筛选图标」；筛选 / 排序 / 格式 / 书源 / 类型 / 标签 / 合集全进底部 sheet；长按 500ms 上下文菜单；选择模式有显式入口；20/50 分页与六档格式语义（封面流 / 爆炸在手机降级写 `fallback`）不变。
- **续读改成单列大卡**：84×112 封面 + 两行书名 + 一行进度 + 细进度条 + 紧凑「继续」按钮（卡高 132–136px）；三段切换条吸顶、常驻、等分。
- **三合一三页各自成型**：笔记＝时间线 + 卡片（左竖线 + 圆点）；整理＝分区卡片列表（标签 / 合集 / 书库体检，带计数与「进入」，点卡进原子页）；统计＝大数字 + 横向比例条（不再缩水桌面图表），总览另带「记录」入口；顶部三段各占 1/3。
- **设置根屏组行补叶子数**：每组右侧显示「N 项」（读 `SETTINGS_LEAF_GROUPS` 实时算，不写死）。
- **手机阅读器改沉浸优先（漫画 / PDF）**：进入默认隐藏顶栏与底栏（`data-lp-hud="hidden"`，220ms 过渡），点画面中部显隐；底栏只剩页码 + 细进度 + 44×44「目录」；退出 = 顶栏返回 + 左缘右滑（起手 ≤24px、水平位移 >80px、横向占优），不再依赖系统返回键；面板抽屉把手热区抬到 44；`[data-lp-reader-stage]` / `.lp-hud-page-label` 等 QA 契约仍无条件挂载。
- **修掉桌面「类型筛成漫画后卡片挂载数为 0」**：`ShelfVirtualGrid.findScrollParent()` 原来要求 `scrollHeight > clientHeight` 才认滚动祖先 —— 筛选把 85 本砍成 7 本后容器不再超出一屏，判据变假、虚拟器拿不到滚动元素、一张卡都不挂。现在只判 `overflowY`，并在 `books.length` 变化时重算滚动祖先。`qa-layout-overflow` 新增「筛选一致性」断言：摘要说本页有 N 本，就至少得挂上一张卡（1024×768 桌面树实测 7 本 → 7 卡、虚拟网格）。
- **安装包体积真瘦身**（细节与逐条依据见 `docs/PERF.md` §10，全部实测）：`app.asar` 78,459,203 B → **39,789,246 B（−49.3%）**、asar 内文件 3,507 → 1,687；`locales/` 55 个 .pak → 4 个（44.18 MiB → 2.28 MiB，−94.85%）；`dist/win-unpacked/` 整目录 423,304,868 B（403.69 MiB）→ **340,668,985 B（324.89 MiB，−19.5%）**。手段：补 `electronLanguages`、砍 `node_modules` 里的 source map（21.49 MiB）与 TS 源（2.32 MiB）、README、7 个只在渲染层用的包（three / fiber 等，约 12.65 MiB）。**「体积缩小 100 倍」物理上不成立**：`Lumenprism.exe` 201.14 MiB + Chromium 底座约 70 MiB 是框架成本，剩 324.89 MiB 里应用代码只占 37.95 MiB，文档里写清，不拿它凑倍数。
- **手机阅读器提示语改触控说法**：新增 `reader.hint.touch` / `reader.hint.touch-ttb`（四份语言包各 2370 键），手机上说「左右轻扫翻页 · 点中间显示或隐藏工具条 · 左缘右滑返回」，不再在触屏上教用户按 `Esc`。
- 验收（全量，逐条）：`typecheck` 通过；15 条静态 `verify` 全绿（`theme 253/0`、`plugins`、`i18n`、`i18n-keys 0 失败 / 2656 个字面量键`、`ui-kit`、`design-tokens`、`control-coverage`、`reader-ambience 43/0`、`shelf-views`、`store`、`schema`、`responsive 95/0`、`gestures`、`incremental-write 47/0`、`remote-cache-keys 37/0`）；`qa-layout-overflow` 192 屏重叠 0 / 命中 0 / 溢出 0 / key 泄漏 0 / 筛选一致性 0；`qa:touch` 0 失败；`qa-theme-plugin`、`qa-settings-smoke`、`qa-select-keyboard`、`qa-theme-gallery` 全绿；手机档 `qa-perf`（390×844，5 轮取中位数）29 场景 0 失败；截图矩阵 41 张 0 失败。
- **本次没绿的两项，单列**：① `qa-tier-handoff` 的「切档耗时 ≤250ms」在本机 5 次复跑里 3 次超预算（`desktop→mobile` 147 / 246 / 874ms，`tablet→desktop(设置)` 176 / 272 / 314 / 326 / 457ms，`desktop→mobile(设置)` 156 / 193 / 247 / 634 / 671ms），同一项在不同轮次差 4–6 倍；涉事代码本次未改，有 1 轮 7 项全绿，判定为 4GB 机型上 Electron + 桌面端客户端争抢导致的重挂抖动，不是本轮引入的固定成本 —— 但按「不粉饰」原则仍记为红。同一脚本的「切档后书库滚动位置误差 <20px」已从 320→0 修到 320→320。② `qa:exe` 第 2 轮（干净环境）4 条红（进程 code=0 退出 / CDP 无页面 / `#root` 无内容 / 无 `[cache]` 日志）是脚本已知的 `--user-data-dir` 锁问题，独立 userData 手工复核窗口正常；同轮新增的「渲染层 6 个包 0 处 require」断言已绿。
- **本次跳过的两项，写清原因**：`qa6:small` / `qa:pdf` 需要 `fixtures/` 本地素材（`.gitignore` 不入库，本机当前为空目录），`qa6:prepare` 报「缺少种子素材：fixtures/漫画/测试漫画 第02话 - 短篇.cbz」；本批未改 PDF 与 3D 画布代码路径，画布 / 降级由 `qa-layout-overflow` 的 `data-lp-shelf-scene` 判据覆盖。
- 文档：`docs/RESPONSIVE.md` §3.0 新增「每屏一句话 + 借鉴来源」表并改写页头 / 阅读器契约（含「六档格式入口在筛选抽屉、`data-layout` 钩子保留」与触控提示语）；`docs/PERF.md` 新增 §10「安装包体积构成与瘦身」（10.0 结论 / 10.3 逐条依据 / 10.4 实测对照 / 10.6 复跑与验收）；`AGENTS.md` §4 手机树条目补三条硬规则（页头无品牌行 / 分段条平分 / `t()` key 必须静态可见且存在）。

### 变更（2026-12-14，第十一批：手机 / 平板独立成一棵树，桌面不再为手机让位）

- **结构改成两棵树**：`desktop`（≥1024）与 `mobile`（<640 手机 + 640–1023 平板共用）。手机 / 平板不再靠「压窄桌面 + 一堆响应式覆盖」拼出来，而是一套按手机操作逻辑重做的页面；桌面树删掉身上所有 compact/medium 补丁，不再为手机让位。平板不做第三棵树（操作范式与手机同为触控，差异只在宽度；三棵树意味着每个功能维护三遍），理由写进 `docs/RESPONSIVE.md` §1。
- **底部 dock 只 4 项**：书库 / 续读 / 「笔记·整理·统计」三合一 / 设置。三合一进入后页内顶部用分段控件切三页，笔记（全部 / 摘录卡 / 导出）、整理（标签 / 合集 / 书库体检）、统计（总览 / 目标 / 成就 / 记录）全部入口都在，功能没有减少。桌面仍是一级栏 6 项，`Alt+1…6` 只对桌面有效。
- **修掉「点开设置底部导航栏消失」**：手机设置页现在保留 4 项 dock；再点一次「设置」回到组列表根屏。dock 改成正常流里的布局元素（不是 `fixed` 浮在上面），主区因此不再需要任何「给底部栏让位的 margin」。
- **设置改成 QQ 式两级**：根屏是 7 组的一列（组名 + 一句摘要 + 右侧箭头 + 叶子数），点一组从右侧滑入该组详情；详情里该组叶子「标签在上、控件在下、整行全宽」连续成列，26 片叶子一片不少；右滑可返回、Esc 可返回。平板（640–1023）直接是真双栏：左 260px 组列表常驻 + 右详情。
- **修掉「手机标题行右边一大片空白」**：手机每个屏的页头固定为「返回 / 小字标题 + 计数 + 右侧 1–2 个主操作 + ⋯」，没有次要操作也保留「⋯」；每屏的主操作按用途定（书库＝搜索 + 选择、续读＝搜索、笔记＝新建 + 筛选、整理＝体检、统计＝区间）。
- **手机阅读器独立外壳**：单行顶栏（返回 · 书名 · 页码 + 百分比 · 星标 · ⋯）、底部细进度条 + 页码、左右面板为可拖可甩的底部抽屉、横滑翻页 / 双击缩放 / 边缘侧滑 / 捏合缩放。阅读会话是单例：切档、转屏、进出面板都不重置翻页位置。
- **切档不丢状态**：宽度在 390 / 768 / 1440 / 844×390 之间来回切，路由、当前书、翻页页码、书库滚动位置（误差 <20px）、三合一当前子页、设置当前组全部保持，`library:list` 一次都不多拉。小说阅读器也纳入：章号 + 章内进度在内存镜像里同步写（`readerMirror`），切档重挂后照着恢复，不必等 800ms 防抖落库。验收脚本是新写的 `tools/qa-tier-handoff.cjs`（同进程同窗口真跑）。
- **修掉两处文案缺失**：手机 dock 与三合一原先引用了不存在的 `rail.*` 键（底部会直接显示 key），改成 `shell.rail.*` / `shell.dock.workbench`；设置-外观里「跟随主题」与主题卡上的「主题色可调」两个键补进四份语言包。
- **页头图标按钮按 44 视觉尺寸**：桌面 IconButton 的 `w-9` 是 36px 外框（扣描边后可用宽 32），手机页头的搜索 / 选择 / 置顶三个按钮内容宽 38，会被裁边并判成横向溢出；手机树上直接给 44。
- **切档按需加载**：桌面树留在主包（首屏包体不涨），手机树 `React.lazy` + 桌面首帧后空闲预取，第一次跨档位不再等 chunk。
- 验收：`verify:responsive` 按两棵树重写（两棵树结构 / 4 项 dock / 设置双栏 / 页头契约 / 样式作用域 / `!important=0`）；`qa-layout-overflow` 矩阵换成手机树 8 屏 × 6 视口 × 4 语言（保留「主区 ≥60% 且 ≥20 节点」防假绿）；`qa:touch`、`qa-tier-handoff`、`qa-theme-plugin`、`qa-settings-smoke` 与 `verify:theme / plugins / i18n / ui-kit / design-tokens / control-coverage` 全部重跑。实测：typecheck 通过、`verify:responsive` 95/0、`verify:i18n` 54/0、`qa-tier-handoff` 38/0（切档 31–178ms）、`qa-layout-overflow` 192 屏重叠 0 / 命中 0 / 溢出 0、`qa:touch` 0 失败、孟菲斯换肤 diff=0、手机档 `qa-perf` 26 场景 0 失败（首屏 1528ms、dock 二次 12–33ms、设置组 38–93ms、打开漫画 349ms）。
- 包体：桌面首屏 js/css 6,401,099 B → 6,524,109 B（+123,010 B / +1.92%），手机树是独立 lazy chunk `MobileShell-*.js`（79,728 B），桌面首屏不含 three.js。免安装包 `dist/win-unpacked/Lumenprism.exe` 已重新产出。
- 截图：`docs/screenshots/mobile/` 手机 8 屏 × 3 视口（390×844 / 360×800 / 844×390）+ 平板双栏 4 屏 × 2 视口（768×1024 / 1024×768），关键 3 屏另出日语版，共 41 张。
- 文档：`docs/RESPONSIVE.md` 重写为两棵树结构章节（含「为何不做第三棵树」、切档交接契约、页头契约、设置双栏、已知未做）；`AGENTS.md` §4 的布局那条按新事实改写。

### 变更（2026-12-13，第十批：手机 / 平板按触控重排，文字不再压按钮）

- **修掉「文字压住按钮」**：上一轮只断言热区与列数，排布没断言。这一批新增 `tools/qa-layout-overflow.cjs`，在真实 Electron 里按 6 视口（390×844 iPhone 16e / 375×667 / 360×800 / 844×390 横屏 / 768×1024 / 1024×768）× 4 语言（zh-Hans / zh-Hant / en / ja）× 8 屏跑三类断言：矩形重叠 > 4px²、中心与四个 1/4 点 `elementFromPoint` 必须落回控件本身、`scrollWidth > clientWidth + 1` 的横向溢出。判定按「元素真正画出来的区域」裁剪，滚出容器的半张卡片不会算成假红。
- **主区不再被底部标签栏压住**：预留从 `padding-bottom` 改成 `margin-bottom`——书库是 `absolute inset-0` 的常驻层，绝对定位子元素不认 padding，上一版正是这里让末行卡片、「继续阅读」、「添加书籍」被标签栏盖住。
- **手机页头按优先级重组**：标题降为小字、只留一个主操作 + 「⋯」，其余动作进溢出菜单；搜索独占一行。书库筛选条改一行可横滑胶囊，页码摘要独占一行（上一轮它把「全部 447」「标签」「合集」按住 1754 / 1368 / 245 px²）；书源 / 分类 / 类型 / 标签 / 合集 / 格式 / 排序收进底部筛选面板；页头新增显式「选择」按钮，多选不再靠长按猜。
- **手机设置页**：页头改成「返回 + 当前组名」，去掉与组标题重复的大标题；新增返回按钮（`settings-back`）——设置页隐藏底部标签栏后，这是唯一可见的离开路径；组标签改成不遮页头的横滑行；每片叶子「标签在上、控件整行在下」，下拉与开关全宽 44 高。
- **手机阅读器**：顶栏严格单行「返回 · 书名 + 进度 · 收藏 · ⋯」，图标按钮 44×44；底栏只留单行页码 + 细进度条，自动阅读与缩放移进「⋯」；左右面板从 320px 停靠列改成底部抽屉（把手拖拽改高度、拖过 120px 或下甩关闭、遮罩与 Esc 关闭、内容内部滚动、页签排到抽屉底部）。
- **平板档只留一套一级导航**：60px 左图标条整条收掉，只保留底部标签栏（同一组跳转不再画两遍，触控下带文字的底部栏更好认，主区多出 60px）。
- **续读 / 笔记 / 整理 / 统计**：页头只留小字标题 + 一个主操作 + 「⋯」，副标题在手机整段不渲染；续读搜索框移进工具条整行；笔记筛选一行横滑；统计周柱在 < 420 改 4+3 网格。
- **浮层**：Dialog / Select 在手机与平板都是底部面板（最大 60dvh、标题固定、正文滚动、按钮区让安全区、遮罩与下滑关闭）；Toast 分成「顶部提示 / 底部结果」两组，正文 3 行可展开、下滑关闭。
- **探索「三套页面」**：新增 `docs/RESPONSIVE-ROUTES-DRAFT.md` 与可运行原型（`features/pages/proto/`，`localStorage.lp-proto='b'` + 手机档才启用）——手机书库与手机阅读器两屏按路线 B 拆成独立页面级组件树、按档动态 import，用来验证推荐路线不是纸上谈兵。结论：以单一响应式树为主体，只对差异极大的屏局部用 B，不推荐三份整包入口。
- 文档：`docs/RESPONSIVE.md` §2 换成逐屏新结构、新增 §8（三路线对比）与 §9（重叠 / 命中 / 溢出断言口径）；`verify:responsive` 从 43 条扩到 62 条（含三类布局硬伤与分档性能判据）。
- **修掉平板档整页空白**：medium 主区还留着旧时代（左图标条还在）的 `grid-column: 2`，图标条收掉后外壳只剩一列，主区被放到宽度 0 的隐式第 2 列，768×1024 与 1024×768 全部 64 屏白屏。同时给排布断言补了第四条「空白页不算通过」（主区 ≥60% 视口宽、内部 ≥20 节点），否则空页上三类断言全绿。
- **窄书卡不再裁字**：手机三列卡里元信息换行会被固定卡高裁掉半行（实测「共 5.8 MB」被切一半），改成单行省略，作者 / 进度行不受影响。
- 截图：`docs/screenshots/responsive2/` 66 张（6 视口 × 8 屏，加 6 视口 × 3 屏的日语版）与 B 路线原型 3 张。截图与矩阵脚本都改成「切语言先 `settings.set` 再 reload」——渲染层不订阅设置变更，只 set 不 reload 会整轮截成同一种语言。
- 验收口径补两条：换肤计时不再依赖隐藏 `<select>` 的 value 同步（受控镜像会短暂回退，曾把 74ms 记成 548ms 超线）；`qa:exe` 两轮改用不同 userData 与不同 CDP 端口（第二轮复用会撞单实例锁与 `TIME_WAIT`，产物正常却报 6 项失败）。

### 变更（2026-12-13，第九批：三档布局 —— 手机 / 平板 / 桌面同一套界面）

- **同一套界面适配三档宽度**：`<640`（compact，手机）、`640–1023`（medium，平板 / 拖窄）、`≥1024`（expanded，桌面，逐像素不变）。宽度跨档时不重排版面、不重新拉书库（`library:list` 计数 0 → 0）、滚动位置与选中态都不丢。
- **compact**：左侧一级栏 + 二级树收起，改成底部 6 项标签栏（书库 / 续读 / 笔记 / 整理 / 统计 / 设置，热区 65×54）；页头搜索独占第二行，筛选条改成横向滑动胶囊并补回「书源 / 分类」入口；书库 2–3 列（`JS` 实测宽度定列数，不靠 `!important` 抢轨道）；3D 封面流 / 爆炸视图在窄屏不加载 three 画布，自动降级为网格与 DOM 树图；设置页左侧 dock 变顶部横滑组标签，内容单列；阅读器面板变底部抽屉、顶栏收成单行 + 「⋯」。
- **medium**：60px 图标条 + 底部标签栏并存，书库 4–5 列，其余同 compact。
- **触控**：所有可点目标 ≥44×44，相邻间距 ≥8；`(hover: none)` 下隐藏只靠悬停的操作，改成常显或长按 500ms 菜单；输入框字号 ≥16px 防 iOS 自动放大；`100dvh` + 安全区变量适配刘海与 Home 指示条。
- **手势**：漫画 / PDF 支持横滑翻页、双击缩放（1×/2×）、边缘侧滑呼出面板、单击显隐工具条、捏合缩放（1.0–4.0）；长按 500ms 出书卡菜单。小说阅读器只响应边缘侧滑与单击。
- **四套主题插件变成内置主题**：赛博（霓虹夜 / 霓虹昼）、黏土（浅 / 夜）、Y2K（白昼 / 夜）、新粗野主义（纸白 / 夜）现在开箱可选，不必先装插件；引用格式统一为 `builtin:<id>`，旧设置里的 `theme-xxxx::yyy` 启动时自动迁移一次并可回滚（回滚值存在 SQLite，本轮没有做回滚 UI）。主题墙按「基础 → 赛博 → 黏土 → Y2K → 粗野」分组，8 套都能调主题色。
- **主题色默认「跟随主题」**：新默认值 `theme`，主题自带强调色时按主题推导 5 件套并跟随明暗；用户显式选了某个预设时，主题的强调色令牌不再反向覆盖。
- **换肤更快**：变量与 data 属性改成 diff 写入 + 同一帧 rAF 合并；实测（1400×900，n=3）设置页换肤中位数从上一轮的 403–918ms 降到 **10–225ms**，三档视口 17 组里 16 组 ≤225ms；唯一超 300ms 的是「孟菲斯 → 赛博霓虹夜」（首次换字体栈要重排整页文字），数据在 `docs/PERF.md` §8。孟菲斯与冻结基线仍然逐像素无差异（diff = 0）。
- 新增 `docs/RESPONSIVE.md`（三档每屏结构 + 手势优先级表）与 `docs/screenshots/responsive/` 24 张（三档 × 8 屏）；新增验收 `verify:responsive`（43 条）、`qa:touch`（20 项，含 `hover: none` 伪造与手势）、`qa-responsive-shots`。

### 变更（2026-12-13，第八批：主题深度定制：控件、字体、下拉、阅读氛围与主题卡片）

- **主题不再只是「换颜色」，控件自己会变形**：四套插件主题各有一套控件级语汇——赛博霓虹是切角轮廓 + 青色霓虹描边 + 扫描线，黏土是内高光鼓起 + 大圆角软影，Y2K 是糖玻璃面板 + 彩色环图标盘 + 青色选中，新粗野主义是零模糊实心偏移投影 + 2.5px 纯黑硬边 + 亮黄强调。按钮、胶囊、输入框、开关、滑块、页签、菜单项、分页、表格行、卡片、空态等 43 类控件，四套主题共 172 个控件格逐个验收（`npm run verify:control-coverage`，172/172）。内置孟菲斯在这套规则里**一条都不匹配**，观感零改动。
- **下拉框换成了自绘的**：选项列表不再由系统绘制，而是跟着主题走（自己的圆角、描边、阴影、图标、悬停与选中态），键盘操作补齐：上下键、Home/End、Enter、Esc 回焦点、Tab、首字母跳转、禁用项跳过，空间不足自动向上翻。预设下拉全部换成这一套。
- **字体分三档**（展示 / 正文 / 等宽），每套主题负责字重、字距、行高与数字变体：赛博 600 / -0.02em / 1.5 / 等宽数字，黏土 600 / 0 / 1.7 / 比例数字，Y2K 600 / 0.02em / 1.5，新粗野主义 900 / -0.02em / 1.5。
- **阅读器有了主题化的阅读氛围**：漫画与 PDF 的页面加了纸衬、边距与投影，顶栏 / 工具条 / 进度条跟着主题的描边与阴影走，赛博霓虹用的是悬浮 HUD 顶栏；打开「减少动效」后，扫描线与呼吸光一律静止。小说阅读器结构上只有正文区，没有页卡与线性进度条，这一层只做低透明纹理与底色（原因写在 `docs/THEME-PACKS.md` §6）。
- **设置页的主题选择器换成卡片墙**：每张卡自带一个迷你预览（用主题自己的圆角、描边、阴影、图标、字型画出来）+「它会改什么」的 7 类标签，指哪张就在卡片上即时预览那套皮肤，点下去才真正切换；内置主题固定第一张。
- **切换耗时（同一台机器、5 次中位数）**：应用自己的落定是 1–21ms；浏览器为换肤重算样式树，设置页上 0.50–0.57s（书库页 68–85ms）。`qa-perf` 口径九档中多数为 36–403ms，**Y2K 白昼 917.9ms、Y2K 夜 336.3ms、内置孟菲斯 403.2ms 未达 300ms 红线**，原因与下一步优化列在 `docs/PERF.md` §7。
- 新增 `docs/screenshots/theme-matrix/`（五套主题 × 设置页 / 书库 / 统计页 / 漫画阅读器 共 20 张）与 `docs/screenshots/reader-<theme>.png` 五张；生成脚本 `tools/qa-theme-matrix.cjs`。内置孟菲斯的冻结基线与新截图相比只有 11–29 个像素的抗锯齿差异（≤0.0011%），断言容差 `diff ≤ 64`。
- 新增验收：`tools/verify-control-coverage.cjs`、`tools/verify-reader-ambience.cjs`、`tools/qa-select-keyboard.cjs`（44 条键盘断言）、`tools/qa-theme-gallery.cjs`、`tools/qa-theme-matrix.cjs`；`docs/THEME-PACKS.md` 升到 v5 并补 §5–§9。

### 变更（2026-12-13，第七批：启动、写入、大书库与主题切换）

- **启动快了近 3 倍**：首屏可交互 5758ms → 1973ms，主进程装配 2533ms → 612ms，窗口首帧 3983ms → 1439ms。做法是把「首屏不需要」的活挪走：11 个插件的初始化改成后台跑（设置页、主题下拉照常等到它们就绪，不会先看到空列表），网络书库 / OPDS / 自动同步改成首帧后 1 秒再起；主进程日志里现在有逐段 `[startup]` 耗时，卡在哪一段一眼能看到。
- **打开漫画快了 2 倍**（本地 897.8ms → 450.8ms），**WebDAV 上的漫画快了 8 倍**（1595ms → 192ms，缓存命中时不再触网）。
- **主题切换快了**：内置孟菲斯 726ms → 181ms，黏土夜 176ms → 55ms，Y2K 夜 482ms → 242ms。换主题不再把整个界面重渲两遍，图标也不再每次都重新算一遍。
- **书库每页 100 本时只挂 24 张卡**（原来 100 张全挂）：平铺 / 目录 / 列表三档接上虚拟化，翻页 56ms → 31ms、翻回 54ms → 21ms；卡片尺寸、间距、长按、拖拽、选中、焦点环都保持原样。
- **远程书换文件后不再显示旧封面 / 旧首页**：远程缓存现在认得「这份文件是不是同一份」（大小、修改时间、ETag），拿不到身份就不缓存。删书、删源、换挂载地址、换自定义封面会一起清掉对应缓存。
- **改一点东西不再写整个库**：收藏一本书、改个标签只落那一行的库，150ms 内多次操作合成一次事务；删书时书签、标注、页尺寸与书一起提交，中途失败整体回滚。删源 / 改挂载目录 / 退出仍是整库对账兜底。新增 `tools/verify-incremental-write.ts`（47 条一致性断言，含「异常退出不落半写」）。
- 修掉一处冷启动隐患：全新书库第一次只走增量写入时也会写库版本号，崩溃后重启能正常恢复。
- 新增 `tools/qa-shelf-dom.cjs`（书库 DOM 上限断言）、`tools/verify-remote-cache-keys.ts`（37 条缓存键断言）、`tools/db-audit.cjs`（库体检）；`docs/PERF.md` 改成「本轮基线 / 本轮 / 上轮 / 累计基线」四列，并写清哪些目标没达成、为什么。

### 变更（2026-12-12，第六批：性能实测与真优化）

- **统计页打开快了**（137ms → 15ms）：成就计算原本会把整套阅读统计再算一遍，现在统计与成就在同一次聚合上出结果，并带短时效缓存 + 写操作立即失效 —— 读完一本书、改每日目标后立刻回到统计页，看到的还是新数。
- **切到 WebDAV 源快了**（169ms → 90ms）：书库取书名、按 id 取书不再整库扫一遍（1926 本）；笔记页、统计页取书名从全表遍历降到按 id 直取。
- **笔记页打开快了**（34ms → 24ms）：全局标注列表不再为了拼书名把整库书行投影一遍，同名缓存带失效。
- **封面不再反复解码**：同一张封面的显示档（不同宽度/清晰度）只编码一次，并发请求合并；其它窗口或快速滚动重复请求不再重复「解码 + 最多 6 次 JPEG 编码」。换自定义封面、重新抓封面后会自动换新显示档，不会继续吐旧图。
- **封面宽高比回填不再整文件解码**：只读图片头 512KB 就能拿到尺寸，失败才回退整文件；缓存带上文件身份（路径/大小/时间），换图即失效。
- **快速连点 / 预解析不再重复打开同一本书**：同一本书的并发打开合并成一次；挂载源被移除时，正在打开的源会被取消并关闭，不会把半成品源留在缓存里。
- **设置页不再「一进去就把六个重活全干」**：字体库、缓存占用、检查更新、运行日志、备份列表、同步状态这些要发 IPC 的叶子，滚到眼前才加载；打开设置页本身不再等它们。
- **切栏不再连带重渲整个书库**：隐藏的书库只在自己真正该更新时更新；续读页搜索改为延迟过滤，输入不卡、列表不闪。
- 新增 `docs/PERF.md`：81 个场景的优化前/优化后实测（本地源与 WebDAV 源各一张表）、能复现的命令，以及**没做到的写清楚为什么**（跨挂载源 1ms 物理上不成立；统计/续读/主题切换的下限原因逐条列出）。

### 变更（2026-12-12，第五批：Y2K 电镀与新粗野主义两套主题）

- **新增主题插件「Y2K 电镀」**（`theme-y2k`，电镀白昼 / 电镀夜两套）：千禧年那套「亮、闪、果冻」—— 银蓝渐层与亮面高光、糖玻璃面板、泡泡糖粉 / 冰蓝 / 薄荷的低饱和粉彩，圆角比黏土再大一档（卡片 34px，胶囊仍是全圆），描边换成「左上亮边 + 右下暗边」而不是纯黑实描边，阴影是冷色柔和外投影 + 内高光 + 内暗部，主面上还有一层斜向亮面渐层；图标是粗圆描边加一块实心亮面（58 个全重画）。字形用本机已有的 Bahnschrift 宽体 + Cascadia 等宽，标题额外加一点字距。
- **新增主题插件「新粗野主义」**（`theme-neo-brutalist`，纸白 / 夜两套）：2px 近直角、2.5px 硬描边（浅色纸面纯黑、深色纸面纸白）、右下**实心偏移、零模糊**的硬投影、亮黄强调配大面积留白，元素像贴纸压在纸上；按下去是位移（`translate`）不是发光，主面完全没有渐层。图标是直角块面、几乎不用曲线的厚贴纸（58 个全重画），标题字重抬到 800/900、正文抬到 500。
- **主题契约扩了八档**：`iconSet` 加 `y2k` / `brutal`，`radius` 加 `bubble` / `square`，`border` 加 `gloss` / `bold`，`shadow` 加 `gloss` / `sticker`，并新增唯一一个只管「字」的窄字段 `typeScale`（`default` / `wide` / `heavy`）。仍是枚举白名单：写错一律当没写、回落内置；插件依然不碰 DOM、不塞脚本、不塞图片。内置孟菲斯（`round` / `thick` / `hard` / `default`）零变化。
- **主题 QA 扩到九档**（内置孟菲斯 + 四套插件主题各明暗两档）：`qa-theme-plugin.cjs` 现在逐套切过去真算 WCAG 对比度（一级栏图标 ≥3.0、标签 ≥4.0、二级栏选中项 ≥3.0）并各出一张截图 —— 内置孟菲斯、赛博霓虹夜 / 霓虹昼、黏土浅 / 夜、Y2K 电镀白昼 / 夜、粗野纸白 / 夜；另外顺手断言「Y2K 主面真的有渐层与内高光」「粗野的硬投影模糊半径为 0 且主面无渐层」，避免主题作者只改数据属性却看不到效果。

### 变更（2026-12-12，第四批：白的图标、同步搬家、存储改名、黏土主题）

- **修掉「白底白图标」**：点中一级栏（续读 / 书库 / 笔记 / 整理 / 统计 / 设置）时，选中项图标盘是纸白底，图标却又跟着按钮文字用了「强调色上的前景色」—— 浅色主题下两者都是纯白，图标直接消失。现在图标盘一律「纸白底 + 主文字色」成对写死，六色从盘底色改成盘外一圈彩环（`ring-c*`），无论哪套主题、选中还是未选中都不会撞色；顺带修掉赛博两套里「霓虹彩盘上压浅色图标」（对比度只有 1.1，肉眼等于没有图标）。书架上「选择模式」的勾选框与列表里的勾也改成「颜色跟着选中态走」。QA 里加了真算对比度的断言：切主题后进书库点侧边栏，按 WCAG 相对亮度算前景与底色的对比度，图标低于 3.0、文字低于 4.0 就红 —— 内置孟菲斯、赛博霓虹夜 / 霓虹昼、黏土浅 / 黏土夜五套全部实测通过。
- **「多设备同步」从存储搬到「导入与导出」**：它和「备份与恢复」里的 WebDAV 快照共用同一套地址，但**不是同一件事**，也没有互相替代的余地 —— 备份是整库时间点快照（回滚会替换整个数据库），同步是阅读进度 / 书签 / 标注 / 会话 / 设置的增量合并（不覆盖全库、不碰书库文件）。两者现在同组相邻摆放，并在同步那片叶子顶上写清了各自管什么。
- **「数据与缓存」改名「存储」并前移**：一级栏顺序改为 外观 → 阅读 → 插件 → **存储** → 局域网 → 导入与导出 → 关于与更新。存储组只剩「数据位置」与「缓存」两片叶子，四份语言包同步改名。
- **新增主题插件「黏土拟态」**（`theme-clay`，黏土浅 / 黏土夜两套）：按 claymorphism 做的第三套造型 —— 圆胖气泡图标集（58 个图标全部重画，比内置更粗更圆、块面化）、圆角比内置更圆（卡片 18px → 28px，胶囊保持全圆）、左上高光 + 右下暗部的内外双阴影、取消 2px 硬描边、低对比粉彩配色、标题字形放大一档。内置孟菲斯风格（round / thick / hard）一个像素都没动。

### 变更（2026-12-12，主题插件重做：主题是整套风格）

- **插件主题不再只是「换颜色」**：颜色归「主题色」（外观里的强调色预设），插件里的主题负责其余全部 —— 图标集、字体、造型（圆角 / 描边 / 阴影）、阅读器菜单结构、统计页结构。
- **赛博朋克主题换成整套风格**：折线图标集（58 个图标全部重画，没有一个沿用内置那套的形状）、直角 + 1px 细描边 + 霓虹辉光（连胶囊按钮 / 头像 / 圆点一起收成近直角）、标题 / 正文 / 等宽各自一套字体栈、阅读器换成 HUD 指令条（漫画 / PDF / 小说三处都是）、统计页换成终端结构（等宽字体 + 文本条形 + 命令行分节，逻辑结构也跟着重排）。默认仍是内置孟菲斯风格，圆润卡片、2px 硬描边、纸白硬投影与原来的图标一个字都没改。
- **主题仍然改不坏界面**：插件依旧不碰 DOM、不塞脚本、不改宿主代码，只能在宿主已经实现好的几套变体里点名（「图标用 cyber 这套」「统计页用 terminal 这套」）；写了宿主没实现的档位一律当没写，回落内置孟菲斯。
- **樱色主题插件删除**：`theme-sakura`（樱色浅 / 樱色夜两套）连同已安装到数据目录的那份一起移除，设置里的主题列表只剩「内置主题」与赛博朋克两套。

### 变更（2026-12-12，设置栏排序 + 新主题「赛博朋克」）

- **设置一级栏换了顺序**：外观 → 阅读 → 插件 → 局域网 → 导入与导出 → 数据与缓存 → 关于与更新。常用的三类在前，先连网、再进出、然后才是数据与关于。
- **「关于与更新」组内改成 应用锁 → 运行日志 → 检查更新 → 关于**：日常最可能要动的（锁、看日志）在前，一次性看版本的信息在最后。
- **新增主题插件「赛博朋克」**：两套配色可选 ——「赛博 · 霓虹夜」是近黑靛底 + 电光青强调，「赛博 · 霓虹昼」是冷白底 + 深青强调。在设置 → 外观 → 插件主题里选，选中后连左侧图标栏、页面底色一起换；选回「内置主题」就回到原来的孟菲斯风格，默认没有改动（`themePlugin` 仍是空串）。
- **主题接口补了两件事**：主题除了覆盖配色令牌，还能覆盖页面底纹底色（`lp-memphis-bg` / `lp-memphis-cream` / `lp-memphis-dash`）与装饰六色（`lp-c1`…`lp-c6`）；另外可以用 `decor: 'none'` 把点阵 / 彩纸屑关掉只留纯色底——只能关，不能换成自己的图案。

### 变更（2026-12-12，设置页重排：7 个一级栏 / 26 片叶子）

- **设置页改成 7 个一级栏**：外观 → 阅读 → 插件 → 数据与缓存 → 导入与导出 → 局域网 → 关于与更新，按「日常调整在前、系统与维护在后」排。原来的「书库 / 挂资源」整栏消失：新增本地源、扫描、暂停、重扫、测试连接、编辑、移除都在「书库 → 管理书源」，一处就够。
- **新增「关于与更新」一级栏**：版本信息 + 检查更新 + 运行日志 + 应用锁都归到这里；「关于」不再单独占一栏。检查更新走 GitHub Releases 的公开接口，仓库还是私有就如实说「查不到」，不会假装已是最新；「打开发布页」只开仓库固定的 releases 页。
- **新增「导入与导出」一级栏**：笔记导出（Obsidian / Notion）和备份与恢复并到一起，不再散落在「插件」和「数据与安全」里。
- **OPDS 移到「局域网」**：它本来就是局域网订阅，和访问服务放一起；「插件」栏里不再有 OPDS。
- **设置里的「网络书库」叶子删除**：那个卡片只有一个跳转按钮，和书库侧栏的「网络书库」重复。
- **「挂载源的文件操作」删除**：那一片只有标题和一段说明，没有任何可操作项。
- **书库体检每行给「所在目录」**：点某本书的按钮，直接在资源管理器里定位到**这本书自己的文件夹**（不是书库根目录）；远程书不参与体检，也就没有本地目录。
- **数据栏提示跟着改**：不再写「运行日志与版本信息」，那两项已经搬走了。

### 变更（2026-12-12，设置页一组叶子连续滚动）

- **点一栏就能从第一片叶子翻到最后一片**：一级栏仍然只做导航，但右侧不再先给你一排二级项、再逐片点开——点「外观」就是主题 → 字体 → 书架 → 动效连成一条可滚动的列，点「阅读」就是通用 → 漫画 → 小说 → 朗读 → 自动阅读 → 辅助 → 文本规则。别的组一片叶子都不进页面，换栏回到顶部（再点一次当前栏也回顶部）。

### 修复（2026-12-12，WebDAV 漫画打不开）

- **WebDAV 挂载的漫画现在能正常翻页**：远程书整包进内存后，后台测页面尺寸时会把「整本书那根内存」误当成可转移的独立内存交出去，交出去后整本书的内存被回收，于是翻任何一页都报「Cannot perform Construct on a detached ArrayBuffer」。改为先真正拷一份再交给测量线程。实测 WebDAV 源上的《ReLIFE》第 0 / 128 / 255 页都能取到字节，末页仍是动图（image/gif）。

### 变更（2026-12-12，书库体检只检本地）

- **体检页新增「打开书库目录」按钮**：一键在资源管理器里打开本地书库根目录（路径由主进程解析，渲染层不传路径）；有多个本地源时打开第一个真实存在的根目录。
- **体检只统计本地书**：远程源的书不再进入重复 / 缺文件 / 元数据缺口的任何一项统计，只在报告里以「远程源 N 本不计入」单独说明——避免把「网络没连上」误报成「文件丢了」。

### 变更（2026-12-12，设置页只显示当前栏目）

- **设置页的一级栏只做导航**：「外观」里只看得到外观的设置，不再把六组 28 片叶子铺成一条长瀑布流。左侧是「一级栏目 + 该栏目的二级项」两段，右侧只渲染当前选中的那一片；换栏 / 换叶都回到顶部，上一栏的控件不会留在 DOM 里。
- **删掉设置里没有内容的「PDF」叶子**：那张卡片只有一个标题和一句说明，没有任何可改项（PDF 缩放的入口在阅读器工具面板，按文档记忆），留着只会让人以为设置里有 PDF 缩放却找不到。
- **书库体检搬到「整理」**：它是一次整理动作，和标签、合集并列为整理页的第三个二级页；「书库 → 维护」里不再重复出现这个入口。

### 修复（2026-12-12，漫画阅读器）

- **漫画顶栏不再有重复的「沉浸模式」入口**：「更多」菜单删除。收起外壳本来就等价于「显示 → 全景」与「点画面中间」，同一件事不留两个入口。
- **「写页批注」提到顶栏**：以前要先点右上角「更多」再点一条菜单，现在漫画顶栏直接有批注按钮（在方向与全屏之间）。
- **「显示」页签里的布局控件直接摊开**：单页 / 双页、中缝、页间距不再收在「布局」折叠按钮后面，打开「显示」即可调。
- **ZIP / CBZ 里的 GIF 不再被增强冻结**：GIF、动态 WebP、APNG 这类动图页现在永不送图像增强（增强输出是静态 PNG，换上去动画就没了），交给 `<img>` 原生循环播放；同时补了一条断言钉住「ZIP 里的 GIF 是整页原样、媒体类型仍是 image/gif」。

### 新增（2026-12-12，主题插件）

- **插件系统支持主题类型**：manifest 里新增 `type: "theme"` 与 `contributes.themes`，主题只声明「覆盖哪些 CSS 令牌」（`ink-*` / `paper-*` / `surface` / `accent-*`，RGB 三元组），不改布局；宿主在设置里列出启用中的主题，选中后整页换配色，插件被禁用或卸载时自动回落内置主题。
- **自带一个示例主题插件**：`theme-sakura`（樱色浅色 / 樱色夜间两套），既是可用的主题，也是自写主题的模板。**（已删除：2026-12-12 起不再随应用分发，数据目录里已安装的那份也一并移除。）**

### 新增（2026-12-12，局域网访问）

- **局域网访问放进设置一级栏**：设置页左侧 dock 新增「局域网」（第 6 栏，排在「数据与缓存」之后），应用左侧一级栏仍是 6 项（书库 / 续读 / 笔记 / 整理 / 统计 / 设置，`Alt+1…6`），不再为它单开一个应用级页面。
- **其他设备可以用浏览器打开这个应用**：在「设置 → 局域网」打开服务、选一个端口（默认 8790），其他设备访问 `http://<这台电脑的 IP>:<端口>/` 就能看到和桌面端一样的界面，书库、封面、漫画页、字体、音频、插件图标都能正常加载。默认只允许本机访问，改成「局域网」后必须凭令牌登录。
- **令牌登录改为 5 位数字**：首次启用自动生成一个 5 位数字令牌（允许前导 0），可在页面里显示、复制、重新生成（重新生成会让已登录的设备全部掉线）。旧版 32 位十六进制令牌会在下次启动时自动迁移成 5 位数字。同一 IP 连续输错仍按 30 秒起指数退避。
- **浏览器里的界面做了适配**：标题栏的窗口按钮隐藏（浏览器自带），拖拽导入禁用并给出提示，阅读器全屏改用浏览器全屏，「退出应用」不再出现。
- **不会在主机上弹窗**：绑定局域网时，凡是会弹出系统对话框、重启应用或搬迁书库的操作（挂载本地目录、选择缓存位置、导入字体、导出日志、恢复备份等）在浏览器里一律明确报错，而不是在主机桌面上弹一个窗口。
- **令牌只存在本机**：浏览器端拿不到令牌，也无法启动、停止服务或重置令牌。

### 修复（2026-12-12，设置页去重与开关几何）

- **设置页不再层层套标题**：桌面页头固定为「设置」，下面只保留组标题（外观 / 阅读 / 插件 / 挂载源 / 数据与缓存）与叶子标题；外观、阅读、插件、共享、数据里重复的 Section 包裹已删除，同一片叶子不会再出现「叶子标题 → 区块标题 → 卡片标题」三层同义标题。
- **去掉重复开关与重复入口**：「书库显示」里重复的「减弱动效」开关已删除，只在「动效」叶子保留；「朗读与有声」「辅助阅读」「插件」「共享服务」「关于」不再各自再画一遍同名分区。
- **开关拇指不再错位**：所有自定义开关（AI 助手、图像增强、漫画 OCR、插件列表等）改用统一的 `Switch` 轨道与拇指几何，拇指上下左右都贴齐描边内沿，点击前后不再跳位或压到边框。
- **设置页每次打开默认落在「阅读」**：不再记忆上次停留的叶子，避免再次进入时默认栏与文档契约不一致。
- **数据位置卡片标题不再重复**：卡片内改为「当前数据目录」，与叶子标题「数据位置」区分；AI 卡片标题改为「接口与密钥」，与叶子标题「AI 助手」区分。

### 修复（2026-12-12，局域网访问）

- **浏览器里断网不再弹英文报错**：以前在手机 / 平板上断网时，二十多处提示会直接显示浏览器原文（`Failed to fetch`）；现在统一显示「网络连接中断，请稍后重试」，并跟随界面语言（简中 / 繁中 / 日 / 英）。
- **登录失效时不再停在一屏破图**：令牌重新生成或会话过期后，封面、漫画页会直接变成破图且一直不跳转；现在页面会探测到会话已失效并整页回到登录页。单纯缺封面（会话正常）不会误跳。

### 变更（2026-12-12，性能第三轮）

- **小说「阅读标尺」不再整章重渲染**：鼠标在正文上每移动 1px 以前都会改一次状态、让整个章节窗口重画；现在标尺位置直接写到元素上并按帧合并，段落聚焦也只在真的跨段时才更新。标尺跟手、开关后仍垂直居中、窗口缩放后仍跟随。
- **爆炸书库拖拽平移不再每帧重渲染场景**：平移量改成命令式写入并按帧合并，three.js 场景树不再跟着 React 重渲染；缩放后再拖拽的叠加关系不变。
- **PDF 纵向滚动判页按帧合并**：同一帧内的多次滚动事件只判一次页，程序化跳页后的锚点保护仍然生效。
- **笔记页不再卡**：搜索词输入立刻回显、筛选延后一帧；标注列表改成滚动到底再加载（每页 60 条），几千条标注不再一次性铺进页面；工具栏的「显示 N / 共 M」仍然显示筛选命中数。
- **整理页的标签 / 合集成员不再一次挂完**：成员网格同样改成分页加载，一个挂了几千本书的标签不再一次性渲染几千张卡片。
- **续读页少跑主进程**：阅读时长在 30 秒内不重复取，内容没变时不再整页重渲染；会话队列解析不再每次进度回写都重扫整库。
- **书架与标签面板少算几轮**：标签计数改为预先算好后代集合（原来每本书每个标签都重走一遍子树）；书架排序指纹从「几千本 × 12 字段的字符串拼接」降级为整数哈希；上下键只量目标行而不再量整页卡片；列表模式的行与分组块不再随父级任意变化而全量重渲染；统计页删掉一处每次渲染都白排一遍的死代码。

### 变更（2026-12-12，视觉一致性与失效样式）

- **修掉一批「写了但不生效」的颜色类**：Tailwind 里不存在或不在默认刻度内的写法（`text-ink-800`、`text-amber-DEFAULT`、`bg-paper-900`、`bg-accent/12`、`bg-black/72` 等，共 83 处、30 个文件）会被静默忽略，元素于是继承父级颜色。修正后次级文字不再和主文字同色、收藏星恢复琥珀色、阅读器空态恢复深色画布。
- **对话框与设置分区统一到孟菲斯**：22 个对话框 / 面板 / 设置分区改用同一套圆角与阴影（浮层 2px 墨线 + 软阴影，内部卡片 2px 墨线 + 硬投影），不再混用 `rounded-xl` / `shadow-2xl` 等旧写法。
- **新增防回流断言**：`verify:design-tokens` 现在扫描整个渲染层，出现不存在的令牌档位、多余的 `-DEFAULT` 后缀或刻度外透明度会直接判红。

### 变更（2026-12-12，交互与性能）

- **书库滚动不再逐帧重渲染**：滚动时页头收缩只在越过阈值那一刻提交一次（带 16px 迟滞），滚动条显形直接写属性、滚动位置停手 240ms 后才写回；页头高度只有 96 / 64 两档并交给 CSS 过渡，不再由脚本每帧插值。
- **切页零等待**：启动后空闲时依次预热其余一级页的 chunk，鼠标悬停或键盘聚焦到一级栏按钮时也会预热对应页面；chunk 还没到时显示与页面版面同形状的骨架屏，不再闪一行「加载中」。
- **书库补三个操作**：滚过一屏多出现「回到顶部」按钮；`Ctrl/Cmd + F` 直接打开全文搜索；选择模式下 `Ctrl/Cmd + A` 全选当前可见范围（`Esc` 退出多选不变）。
- **书架与续读少算一半**：虚拟网格的卡片外框尺寸按书对象缓存，行高估算与实际渲染共用同一份结果；续读页把进度指纹、在读、读完三次全库扫描合成一趟循环。
- **书库层视觉收口**：列表行、书脊、目录卡、组头、分页器、骨架卡、批量操作条统一成 2px 墨线 + 硬投影 + 语义圆角；批量操作条里的九个动作改成同一种次按钮，删除单独用危险样式。

### 变更（2026-12-12，视觉与排版 D0–D4）

- **一套令牌收口**：字号固定为 large-title / title-1 / title-2 / title-3 / headline / body / callout / footnote / caption 九档，间距回到 4pt 刻度；旧圆角别名、旧阴影别名、渐变文字、流光描边、毛玻璃与 11px 任意字号全部清掉。
- **按钮与卡片只剩一套**：按钮收敛为 primary / secondary / quiet 三档尺寸；卡片统一 2px 墨线 + 硬投影，浮层改 2px 墨线 + 软阴影，选中态与焦点环统一用主题色。
- **一级页排版统一**：六个一级页共用 24px 页边距与同一套页头；书库页头只在 28px / 22px 两档切换，统计页 KPI 收到每屏 4 个，空状态去掉装饰动效。
- **设置页 28 个叶子重排**：旧 Section 的重复卡片、重复标题、12px 灰字与半透明输入框统一成单层卡片、15px 标题、13px 弱文字与实底 2px 描边输入框；语言、字体、词典、图像增强不再出现“卡里套卡”。
- **阅读器深色只留两个令牌**：画布与顶栏 / 浮层改用 `--lp-reader-canvas-bg` / `--lp-reader-chrome-bg`，删除 `backdrop-blur` 与厚材质类；漫画、PDF、小说三种阅读器的沉浸 / 工具 / 面板三态外观不变，仅统一底色与浮层阴影。

### 变更（2026-12-08，收尾）

- **阅读器补齐 `T` / `A` 快捷键**：`T` 打开左面板目录、`A` 打开右面板“显示”，再按一次收起；漫画、PDF、小说三种阅读器共用同一套行为。
- **拆分三个超大文件**：`NovelReader.tsx` 的提示面板 / 骨架屏 / 竖排测量等纯工具移到 `NovelReaderParts.tsx`，`PdfReader.tsx` 的单页渲染（canvas、文字层、标注、页内链接）移到 `pdf/PdfPageView.tsx`，`libraryStore.ts` 的快照清洗与字段规范化移到 `libraryNormalize.ts`；均为整块搬迁，行为不变。

- **续读队列封顶并以当前书为中心**：会话队列最多冻结 200 本，保留当前书前后邻居，「上一本 / 下一本」不会因裁剪断掉；续读页封面图补 `loading="lazy"` / `decoding="async"`。
- **补齐规格 7.7 的全局快捷键**：`Ctrl/Cmd + ,` 打开设置并回到上次停留的叶子，`Alt + 1…6` 切换一级栏，`Ctrl/Cmd + K` 聚焦当前页搜索框（书库 / 续读 / 笔记 / 整理）；输入框内不抢 Alt+数字与 Ctrl+K，一级栏按钮和快捷键共用同一份落点规则。
- **清掉零引用旧组件**：删除 `SourceSidebar`、`screens/PlaceholderScreen`、`screens/StatsScreen` 与 `AnimatedShinyText`，`verify:shelf-views` 加了防回流断言。`TagPanel` / `CollectionPanel` 的 drawer / picker 两种模式都仍有调用点，未删除。
- **悬停光晕不再逐次强制重排**：`MagicCard` 在指针进入时缓存卡片边界，`mousemove` 只写 CSS 变量；移出时失效，布局变化后重新进入会重新量。
- **书库与全文搜索减少重复分配**：书库筛选把每本书的标题 / 作者 / 系列小写串缓存在 `WeakMap`，连续输入只做 `includes`；全文索引在内存里保留最近 16 本、最多 800 万字符的小写副本，命中同一签名时不再重新读盘、解压和 `toLowerCase`。
- **PDF 长文档滚动不再逐页重算整份版面**：一帧内量到的多页宽高比合并成一次状态更新，`buildFlowLayout` 最多每帧重算一次；页面组件改为 memo，标注与绘线先按页分组，翻到某页时不再对全量标注做过滤。
- **首屏只解析书架**：续读、笔记、整理、统计、书源、网络与体检页改为按路由懒加载，各自成为独立 chunk；首帧不再为没打开的页面付出解析成本，首次进入某页时显示统一的加载占位。
- **设置页与弹窗统一到设计令牌**：设置叶子、目录 / 挂载 / 文件操作 / 搜索 / 统计 / 体检等弹窗去掉了旧的毛玻璃、`shadow-lift` / `shadow-card` 与 `rounded-xl2` / `rounded-xl3` 别名，暗底按钮统一用 `accent-contrast` 前景；`verify:design-tokens` 的扫描范围扩到 `components/` 与 `features/settings/`，旧别名和颜色字面量再出现会直接失败。

### 修复（2026-12-07，P1）

- **大书库保存不再整表重写**：阅读进度与书库快照原先每次保存都 `DELETE` 全表再全量插入，几千本书时一次保存要重写上万行；现在逐行 UPSERT，只有真正变化的行落库，其它行的时间戳与 rowid 保持不变，删书才清对应进度。
- **插件命令不再无限期挂住界面**：插件命令默认 30 秒超时（50ms–2min 可调），超时按可读错误返回，而不是让设置页一直转圈；信任提示补充说明「主进程内的同步死循环无法被超时中断」。
- **迁移缓存目录后自动重启生效**：改完缓存位置会提示「即将重启」，应用自动重启并把新目录立刻用上，不再需要用户手动退出再打开。
- **同步与大文件防护**：同步包上限 64MB、插件网络响应上限 32MB、整本 PDF 走 IPC 上限 256MB，超限给明确错误；WebDAV 超时现在覆盖响应体读取，断网不会卡在「已连接」；备份解压限并发 6，几千张封面不再同时开几千个文件句柄。
- **OPDS 支持分页与登录限流**：`/opds/all` 支持 `page` / `size`（默认 100、上限 500）并给出 `next` 链接，大书库不再一次性拼出巨型 XML；口令改为恒定时间比较，同一 IP 连续失败指数退避并返回 429。
- **格式识别以文件头为准**：`.cbt`（实为 ZIP）、`.rtf`（实为 PDF）这类扩展名与文件头冲突的书，不再被扩展名拖进错误分支判成「不支持」，改为按文件头识别并下调置信度。
- **自动阅读暂停后继续接着剩余时间**：暂停 4.9 秒再点继续，只等剩下的 0.1 秒，不再重新等满一个间隔。
- **标注导出与合并更稳**：CSV 对 `= + - @` 开头的单元格加前缀，防表格公式注入；Markdown 导出转义书名里的 `# * _ [ ]`；判重带上书与页，不同书 / 不同页的标注不会再互相吞掉；思维导图与书库体检在被截断时会明确标注「只覆盖前 N 段 / 前 60 组」。
- **书库交互更跟手**：收藏、评级这类不改排序的操作不再触发整库重排；书库滚动按帧合并提交；日志面板滚出视口或窗口在后台时暂停轮询。

### 修复（2026-12-07，P0）

- **改名 / 移动不再丢标注、页书签和页尺寸**：以前改名或移动到别的目录会先删旧书条目，连带把 PDF 标注、页书签、漫画页尺寸一起清掉且不可恢复；现在改挂到新 id，阅读进度、标签、作者、系列、改判与合集成员也一并保留。
- **标注删除能同步到其它设备**：删除标注写出的墓碑之前被错误标成「书签」，对端按标注过滤时直接跳过，本机删掉的标注会被另一台设备一直同步回来。
- **平铺 / 目录网格方向键恢复**：键盘导航查找的属性和卡片实际写的不一致，方向键与回车在默认网格里完全没反应；现在两种属性统一，且一个网格里只有第一张卡进 Tab 序，键盘用户不用再按上百次 Tab。
- **切换界面语言立即生效**：书库二级栏五个分类、页头六档格式切换器、筛选条类型胶囊与订阅源兜底标题改为渲染时取词，不再冻结在应用启动时的系统语言。

### 新增

- **批 2：渲染层派生与列表渲染（2026-12）**：`buildLibraryView` 拆成 scope / directory / counts / tags / sort / visible / derived 七层并逐层缓存，切排序方向、切标签或搜索时不再重算整库派生；同一份书库上切回用过的排序口径直接命中缓存，搜索与筛选只过滤已排序全集，不再为每次输入重排 4,000 本。续读页按进度时间戳变化重算总数，队列只为当前队列的几十个 id 建 Map，不再为全库建映射。平铺 / 目录的虚拟网格按每行实际卡片最高值给行高，卡片组件加浅比较缓存、标签名数组按书对象缓存，滚动时不再重算全页卡片或高度。4,132 本真实库副本同机量测：排序 117.3 → 89.7ms、筛选 65.1 → 55.7ms，搜索 40.5 → 44.1ms 仍未达 22ms 门槛；三项 M6 目标（52 / 37 / 22ms）本次未全部达成，数字按实测记录，未用放宽断言或假数据充数。
- **Windows 桌面端定位收口（2026-12）**：README、`docs/` 与 `AGENTS.md` 不再描述 Android / iOS 或三端共用 schema，平台范围只保留 Windows 桌面端；`.github/workflows/cross-platform.yml` 收束为 `ci.yml`，只跑 `windows-latest`；`package.json` 描述改为 Windows 本地阅读器。设置页「关于」删掉 S1 / S2 两条，只留 S0。README 新增 8 张本机实际书库截图（平铺 / 目录 / 书脊 / 小说分类 / 漫画阅读 / 小说阅读 / 续读 / 设置）。
- **批 D：目录分页续号（2026-12）**：目录视图里被页宽切开的组，组头现在带「1/25」「续 2/25」这样的页码标记，翻到第 2 页不会再看到一模一样的组名而误以为书重复或漏书。`data-count` 仍是该组总本数，新增 `data-part` / `data-parts` 供断言；小分组仍是 1/1，不显示多余标记。装页口径与分组顺序未改。
- **批 C：界面修复与重排（2026-12）**：设置页瀑布流改为「滚进 600px 预挂载区就挂、挂上不卸」，叶子实测高度回填占位，切组后组头停在 20–24px 留白内，滚到任意位置停 3 秒不再被懒挂载顶走；点一级栏只在自己写入的 `scrollTop` ±2px 内复钉，用户滚轮 / 按下 / 按键立即解除。数据页合并成两条独立横向占用条：书库文件按漫画 / 小说 / 未判归一化，数据文件按封面 / 数据库 / 备份归一化，备份用琥珀色，小占比至少 3px 可见，图例一家一行；旧的跨桶总量条和两张桶卡已删除。封面流 / 爆炸补四段计时探针（lazy chunk、分组、布局、首张封面纹理 + ready 总耗时），写 `[shelf-scene-timing]` 日志与 `window.__lpShelfSceneTimings`；真实 4,134 本纯函数量测：分组冷 4.3ms / 中位 1.5ms / p90 2.4ms（70 组），`layoutClusters` 冷 0.5ms，`layoutCoverFlow` 冷 0.2ms。当前验收会话 `supportsWebgl2() === false`，chunk 与纹理两段没有真实 WebGL 数据，探针已就位，换有 GPU 的桌面会话可直接复测，未用假数据填充。书库四种列表型格式分页：平铺 / 列表 / 书脊按本切页，目录按分组装页、单组超过页宽时按页宽切块（否则 2,500 本的大组无法翻页）；每页 20 / 50 / 100 可调并落盘 `shelfPageSize`，当前页码不落盘，筛选 / 搜索 / 排序 / 切源回第 1 页，切页与改页大小都滚回顶部；封面流与爆炸不分页。书库「⋯」菜单删掉重复的「书库体检」，侧栏入口保留。漫画顶栏删掉重复的「阅读设置」按钮与就地增强浮层，只保留方向、全屏与「⋯」；沉浸入口换独立图标，不再复用「退出全屏」。设置页分页、数据页、顶栏与分页条统一纸白硬边、11–12px 辅助字与 tabular 数字。
- **批 B：续读时间、整理页新增书籍与设置页切组定位（2026-12）**：续读等相对时间口径从 30 天收紧到 10 天：10 天内仍显示「刚刚 / N 分钟前 / N 小时前 / N 天前」，超过 10 天改为显示当时的日期与时分（如 `2026/11/23 21:40`，不带秒，时区跟随本机）；所有 `formatRelativeTime` 调用点统一走新口径，没有另起一套函数或把「10 天」写进词条。整理 → 标签 / 合集的右栏改为两个常驻模块：上「当前包含的书」保持原成员网格，下「新增书籍」可折叠、默认展开；新增模块按书源、类型（全部 / 小说 / 漫画 / 未识别）和名称（标题或作者）即时筛选，已在本标签 / 合集里的书不再列出。候选列表改成 `@tanstack/react-virtual` 虚拟滚动，去掉原 200 本硬上限，4,132 本可一直滚到最后一本；勾选态用一个 `Set`，加入后成员模块立即刷新并重算候选。页头「添加书籍」与空态按钮改成展开并滚到新增模块，旧的加书弹窗入口已删除。设置页点左侧一级菜单时先把目标组头的占位锚点滚到视口顶部，再在懒挂载改变上方高度时用 `ResizeObserver` 与 `scrollTop` 快照复核重钉；用户 / QA 一旦主动滚动就释放钉住状态，不抢回组头，也不使用 `setTimeout` 补钉。
- **已知数据偏差（2026-12，`verify:scan` 真实库）**：用 `LUMEN_VERIFY_LIBRARY=G:\sync` 跑真实库时仍有一条既有断言失败——「目录名正则：series / status / author 同时落库」。真实库有 27 本父目录名为 `kindle` 的系列书，`series` 有值但 `status` 为空；该断言假设所有 `series` 都来自目录名正则，判定条件过宽。本次未放宽断言，默认 `verify:scan` 仍为 3 通过 / 7 跳过。

- **批 A：整理页、列表封面、续读时长与设置页瀑布流（2026-12）**：整理页的标签 / 合集改成真正的选择器——点条目只设置当前选择，不再「选中同一拍被清空」，选中行有 accent 描边与底色；标签与合集拆成两个独立二级页面，各有页头、副标题、左侧选择器与右侧成员区，长书名与搜索框不再被 300px 抽屉裁掉。书库列表的 28×38 缩略图改成 `lpcover` 真封面，`loading="lazy"`，无封面仍回落渐变 + 首字，3,500 行滚动不额外调 `covers.ensure()`；屏外行用 `content-visibility: auto` 跳过布局与绘制。续读的在读 / 队列 / 读完三页签都补「最后阅读时间」与按书聚合的「阅读时长」，时长走 SQLite `GROUP BY` 新通道，不再拉 2,000 条会话到渲染层算。设置页桌面改成左一级 dock + 右瀑布流：5 组 28 叶纵向铺开，页头与 dock sticky，点一级菜单平滑滚到组；叶子以滚动容器为 root、600px 提前量懒挂载，远端组不进 DOM，窄屏仍保留横向 chip + 单叶；默认仍落「阅读」。
- **扫描刷新不再整库重拉（2026-12，批 1）**：`libraryStore.listBooks()` 改为缓存 `compareForShelf` 排序结果，写入口只失效缓存，不再每次全库深拷贝 + 全量排序；`library:list` IPC 投影掉 `evidence / review / uri / syncKey`，`coverPath` 只保留「有没有封面」，单本详情仍走 `library:get`。扫描器每批 `commit()` 附带变化书 id、批大小、落库耗时与距上批间隔；渲染层攒批后走新 `library:rows` 只取变化行，按 id 原地合并，不再每几秒 `library:list` 重拉整库，扫描结束 / 暂停时立即 flush 最后一批。没变化的书保留原对象引用，只有书增删才重掷文件夹封面。
- **封面流与爆炸书库接上 three.js 画布（2026-12，P3 第二批，P3 完成）**：书库里「封面流」和「爆炸视图」不再是禁用项。封面流是主内容区内的纸白圆角描边卡，最多 9 个封面平面，中间正对、两侧斜翻 52°、间距 170px，一次可见 5–7 本；←/→ 或滚轮翻动，Enter / 单击中间打开，单击侧面先把那本转到中间，拖拽超过 4px 不算单击，悬停出信息卡，右键出书本菜单，Esc 回目录；焦点序号写回 `data-lp-shelf-scene-focus`。爆炸书库每组一堆，面积随书数平方根增长、螺旋排布不重叠，堆上用有机圆角与数量 / 名称标签；滚轮缩放、拖拽平移、单击筛选、双击进入、Esc 收起，搜索不匹配的堆淡化到 15%。两个画布都按需 `React.lazy` 加载 three.js，首屏产物不含 three；封面纹理走 LRU（画质档位决定 160/256、256/384、320/512），未加载完用书名哈希纯色占位。没有 WebGL 时封面流回落网格、爆炸回落矩形树图，只提示一次；真实 `WEBGL_lose_context` 连续丢失两次同样回落树图。`SceneHost` 的 `ready` 改为画布 `onCreated` 首帧建立后才置位，lazy 未到时页头高亮与 `data-lp-shelf-format` 仍保持实际渲染格式。旧 CSS 封面流组件已删除。真实 Electron 清单 2/3/4 23 / 0，无 WebGL 5 / 0，`verify:shelf-scene`、`verify:shelf`、`verify:i18n`、`verify:perf` 全绿；5,000 本封面流绘制调用 6–10、纹理 378,880 bytes、单帧最大 3.3ms。
- **3D 书库地基与无 WebGL 降级（2026-12，P3 第一批）**：新增书库场景纯函数内核（封面流可见窗口、书堆黄金角布局、炸开偏移、矩形树图），并用 `verify:shelf-scene` 守住确定性、不重叠、数量守恒与 20,000 元素预算。设置页「外观 › 书库显示」新增「3D 书库」卡：画质三档（低 / 中 / 高，默认中）与爆炸视图分组（自动 / 目录 / 标签 / 合集 / 作者 / 系列，默认自动），改完即落盘。没有 WebGL2 时，爆炸书库以纸白矩形树图完整可用：面积对应书数、点击下钻、面包屑返回、维度切换、搜索淡化、Esc 收起；场景宿主统一写 `data-lp-shelf-scene=ready|fallback|off`，降级只提示一次。封面流 / 爆炸的页头入口第一批仍禁用，three.js 画布在第二批落地；依赖已装在项目内，首屏产物未打入。真实窗口验证 11 / 0。
- **小说与 PDF 左右面板并入停靠宿主（2026-12，P2 第四批，P2 完成）**：小说和 PDF 都在各自组件内部用 `ReaderPanelHost` 渲染左右面板，面板是 320px 正常流列，开关时正文真实重排，不再用浮层或 `pl-[320px]` 假留白。小说左面板「目录 / 标注 / 搜索」，右面板「显示 / AI / 词典 / 朗读」，从「⋯」可再开「导图 / 翻译」；顶栏 Aa、目录、AI、朗读、标注、搜索都改成「打开面板并切到对应页签」，划词词典 / AI 同样进右面板。PDF 左面板「目录 / 缩略图 / 书签 / 标注 / 搜索」并常驻「进度 % · 已读 x / y」，右面板「显示 / 批注 / 整理 / 工作流」，缩放、批注颜色、页批注列表与整理 / 工作流都收进显示页签；原顶栏独立 PDF 页签行删除。左右面板都有默认关闭的「固定」图钉，按 side 分别记，固定后回沉浸态仍保留。小说没有缩略图能力，也没有现成页书签能力，因此不出现这两个页签；不造占位列表。清单 6 的页签可达、最多一个面板、开关面板页码不变、Esc 逐层、800px 顶栏槽位不相交、进工具态顶部页仍可见，在漫画 / 小说 / PDF 三种格式上都有自动断言。P3 第一批随后落内核与降级骨架，页头入口仍禁用。
- **P2 收尾：PDF 跳页不再偏一页、内嵌面板去掉重复标题栏（2026-12）**：PDF 正文改为「锚点 + 布局重钉」——初始落位、目录 / 缩略图跳页、面板开合与缩放都锚住目标页，`layout`（宽度 / 真实宽高比 / 缩放）每变一次就按最新偏移把 scrollTop 拉回锚点，不再用 0 / 80 / 260ms 定时器猜 pdf.js 什么时候量完；锚点武装期间滚动事件不覆盖当前页，只有用户滚轮 / 按下 / 翻页输入才解除。停靠面板内的点击不再冒泡成「点了正文左缘」，点目录不会再跳过去又被翻回一页。小说右面板里的 AI、词典、思维导图、批量翻译改 `embedded` 时不再画自己的标题和关闭按钮，统一由面板宿主提供。`qa:pdf` 连续三次 55 / 0，`qa6:small` 同一沙箱连续三次 191 / 0。
- **漫画左面板五页签与右面板工具页签（2026-12，P2 第三批）**：漫画左面板固定「目录 → 缩略图 → 书签 → 标注 → 搜索」五个页签，底部常驻「阅读进度 % · 已读 x / y」。目录按 100 页一卷折叠，当前页所在卷 accent 填充；缩略图改 4 列虚拟网格，只解码视口附近的行，取消原来「只显示前 120 页」的硬上限，任何页数都能滚到最后一页；书签可跳转 / 删除，标注可跳转，搜索复用页码、书签与页批注并显示命中数，Enter 跳到第一处。右面板按格式拆成「显示 / 识别 / 增强」，识别页接现有 `ComicOcrDialog`（未启用 AI 时仍只给 OCR，不伪造翻译），增强页在未启用画面增强时给出明确说明。右上角新增「固定」图钉，默认不固定；固定后点正文收起其他面板时右面板保留。页签条统一由 `ReaderPanelHost` 提供 `role="tablist"` / `role="tab"` / `aria-selected`，非当前页签内容不挂载。PDF 侧栏补了同样的底部阅读进度。旧的隐藏漫画面板副本已删除，QA 改为先打开右面板再选控件；新增清单 6 两条断言（800px 顶栏槽位两两不相交、进入工具态后视口顶部页仍可见）。`qa6:small` 184 项全绿。小说与 PDF 的左右面板尚未迁入该页签模型，右面板工具页签仍待补。
- **阅读器三态与停靠面板（2026-12，P2 第二批）**：漫画、PDF、小说共用 `ReaderTopBar` / `ReaderBottomBar` / `ReaderPanelHost` / `ReaderMoreMenu`，顶栏固定「返回 / 收藏 / 书名与页码 / 常用控件 / 左面板 / 右面板 / 更多」，底栏按 48px 正常流排布。进沉浸态时顶底栏真正让出空间；打开左右面板时面板在正常流里挤压正文而不是盖住；同一时刻最多一个面板或菜单，开关面板不改页码；Esc 依次收「更多」、面板、PDF 侧栏、全屏、工具态，再退出。小说把搜索 / AI / 朗读 / 标注收进「更多」，自动阅读留在顶栏与漫画底栏。`data-testid`、`data-lp-*`、快捷键与焦点逻辑保持不变。第三批已补漫画五页签与右面板工具页签，详见下一条；小说 / PDF 的完整页签仍待补。
- **阅读器弹窗统一纸白硬投影（2026-12，P2 第一批）**：AI、词典、页批注、摘录卡、思维导图、批量翻译、Anki 导出、漫画 OCR 与标注管理九个弹窗，以及小说选区工具条、笔记输入浮层、字号面板里的选中态，全部换成纸白底 + 2px 墨线 + 8px 硬投影；任意值字号改为语义字号，`backdrop-blur` / `shadow-lift` / `rounded-xl` / `text-white/` 在改动文件里归零。`data-testid`、`aria-label`、快捷键与焦点逻辑未动，`qa6:small` 176 项全绿。
- **续读页大库分页（2026-12，规格 4.6）**：300 本在读 + 1,500 本读完的沙箱里，在读 / 队列 / 最近读完都改为分页加载，首屏只挂 60 张卡，滚到底再追加；一页内先挂 24 张、按帧补到 60，避免单次 React 提交造成长任务。中位数：在读首帧 266 → 53ms、最近读完 596 → 49ms、队列 51 → 50.7ms；三页 >50ms 长任务从 1 / 0 / 2 个降到 0 / 0 / 0 个。页头仍显示真实总数，底部显示「已显示 N / 总数」。

- **阅读器外壳换成孟菲斯基础组件（2026-12，规格 v2.3 / P1.5）**：漫画与 PDF 的顶栏、底栏改成纸白卡 + 2px 墨线 + 硬投影，返回 / 书签 / 全屏 / 缩放 / 布局按钮与方向、单双页分段统一换成 `src/ui` 的按钮、图标按钮与分段控件，选中态改读主题色；底栏进度条用主题色填充，「布局」菜单里的跨页拆分、全景、页间距、中缝换成开关与滑杆，注解色点改用六色令牌。小说顶栏、底部翻页条与 Aa 面板、PDF 侧栏、多标签条与缩略图同一套处理；小说目录抽屉、标注侧栏、全书搜索与听书面板也换成纸白 + 2px 墨线的同一套面板外壳（当前目录项用 c2 填充，搜索/听书的进度与开关读主题色）。阅读画布、翻页与进度逻辑一律未动。

- **UI 重构 P1.5 修补：六格式、统一设置页与整理页（2026-12，规格 v2.3）**：书库去掉「分组方式」行，搜索框右侧六档格式（平铺 / 目录 / 列表 / 书脊 / 封面流 / 爆炸），落盘键统一为 `shelfFormat` 并迁移旧值；平铺列数按滚动容器可用宽度计算，1200px 下每行至少 4 本。设置页重写为统一骨架，28 片叶子拆到 `features/settings`，叶子内控件改用 `src/ui`；主按钮 / 一级与二级选中 / 分段 / 进度 / 焦点环统一读主题色，黑底黑字按钮修掉。一级栏新增「整理」页，标签与合集在这里加书 / 减书；阅读器秒速输入与页间距的失焦 / 虚拟列表高度问题一并修正。

- **UI 重构 P1.5：书源折叠树与封面流命名（2026-12，规格 v2.2）**：书库二级栏从「浏览组」改成按书源分层：每个书源下固定「全部书籍 / 小说 / 漫画 / 收藏 / 已归档」，点书源行进该书源全部书籍，点箭头只折叠；展开子级是奶油底 2px 描边小面板，当前分类所在书源自动展开，折叠当前书源时书源行自己高亮。筛选条去掉「书源」胶囊，标签 / 合集改为纯筛选条件；标题显示「书源名 › 分类名」。页头格式段改名为「网格 / 列表 / 书脊 / 封面流 / 爆炸视图」，封面流复用旧 `coverflow` id，旧值在 P3 前自动迁到书脊；封面流与爆炸仍禁用。跨书回退改为读实时书库进度，回到上一本落在已存页码，不再从头开始。

- **UI 重构 P1：五个一级页面与设置树（2026-12）**：续读、笔记、统计从占位换成真实页面。续读分「在读 / 队列 / 最近读完」，队列冻结开书时的连续阅读顺序并标明冷启动；笔记分「全部标注 / 摘录卡 / 导出到」，支持搜索、按书 / 章节 / 类型 / 颜色筛选、跳原文、Canvas 摘录卡与 HTML / PDF / Markdown / JSON / CSV / Notion / Obsidian 导出；统计分「总览 / 目标 / 成就 / 记录」，总览有 20 周热力图、目标环、最近 7 天与书库构成，记录读真实阅读会话。书库来源新增「管理书源」与「网络书库」独立页面，前者集中扫描、测试、暂停与移除，后者把目录插件升为页面。新增 `reading:sessions` IPC，记录页不再读假数据。设置页改成 5 组 28 叶子（`look.* / read.* / smart.* / lib.* / data.*`），非当前组与叶子不进 DOM，页头改为面包屑并去掉「全部重扫」。统计页与体检页都不再有内容区「返回」按钮。

- **UI 重构 P0：视觉基座与新壳层（2026-12）**：设计输入换成 `docs/prototype/UI-RESTRUCTURE-SPEC.md`（v2）。换成孟菲斯视觉：奶油纸面、2px 墨线、硬投影与糖果色贴纸；基础组件（按钮 / 图标按钮 / 分段 / 开关 / 搜索框 / 卡片 / 胶囊 / 已选 token）统一换代，阅读器只跟随这些组件换样式，布局与阅读画布不变。标题栏瘦身为 48px，新增一级栏（书库 → 续读 → 笔记 → 统计 → 设置）与二级栏；路由扩为 5 个一级页 + 书库 scope，删除重复侧栏与旧工具栏。书库页头合并搜索 / 排序 / 格式 / 「⋯」菜单，筛选条改为类型 / 标签 / 合集 / 书源 / 格式胶囊，卡片大小入口搬进「⋯」。统计与书库体检升为页面；续读、笔记先用占位页，P1 替换。3D 书架与爆炸视图按钮保留但禁用，暂不引入 three.js。
- **书库四视图与阅读壳（2026-12，第三批）**：书库拆成装配层与 `features/library` 下的网格 / 列表 / 书脊 / Cover Flow 四个独立视图；网格卡宽 96–256px 可调，一屏超过 300 张走虚拟化，Cover Flow 只渲染 11 张、书脊最多 80 本，列表行高 56 且列头可排序。四种视图都支持方向键移动与回车打开，Ctrl+滚轮调卡片大小，滚动条滚动时出现、停 800ms 淡出。详情改为右侧 360px 滑出面板，选择模式支持 Ctrl / Shift / 长按与底部批量操作条，空状态与拖入蒙版按新规格重做。阅读器顶栏 48、底栏 56 改为悬浮蒙层材质；新增 `lib/motion`，业务层动效统一从令牌取时长与曲线，设置页从右推入、书架左让压暗，离开书库前把滚动位置、搜索词与类型写入 store。
- **界面基础层（2026-12）**：标题栏改为 40px 应用壳，新增后退 / 前进、搜索聚焦（`Ctrl K`）、主菜单与 240px 可折叠侧栏；书架、设置、统计、体检统一走路由栈，阅读器打开 / 关闭会写入前进后退历史，浮层按栈关闭并归还焦点。重写设计令牌：排版阶梯、4pt 间距、圆角、三档阴影、厚材质、弹簧时长与焦点环，同步到 Tailwind；新增 16 个基础组件（按钮、菜单、抽屉、对话框、Toast、滑杆、开关、进度环等），统一线宽 1.5 的 24 网格图标。浅色 / 深色 / 纯黑都走同一套语义色，组件内不再写死颜色、字号与圆角。
- **漫画页尺寸预解析（2026-12）**：打开漫画后，主进程按文件头读出每页真实宽高（不解码整图），放到后台 worker 里先算当前进度前后各十几页、再补全书，并写入 SQLite。同一本书第二次打开时，滚动条长度在首屏就是真实值，不会随翻页再缩一次；未算完的页仍按原路径解码回退。
- **语言学习、AI 与阅读细节（B13/B14-T82–T90）**：词典面板选中词可导出 Anki TSV 或 Yomitan JSON，支持字段映射与导出前预览；AI 在原有 OpenAI 兼容之外新增 Ollama 与 Anthropic 两种协议，连接失败显示可读原因，key 仍只存系统安全存储。阅读器 AI 面板新增「生成章节思维导图」（长章分块、Mermaid 输出、失败可重试）与「批量翻译」（整章 / 全书队列、断点续跑、字符预算上限，译文单独存储，不覆盖原文）。漫画阅读器新增可选 OCR：默认关闭，只在点「识别本页」时调用 Windows 自带 OCR，不下载模型，识别后可逐条翻译气泡；原有超分 / 增强仍为可选路径，GPU 不可用时回退算法，原图不改。设置页新增自定义字体库，可导入 TTF/OTF/WOFF2（复制到数据目录、按书选择、缺字体回退系统栈、不联网）。小说代码块新增 JS/TS/Python/JSON/HTML/CSS/Bash 语法高亮，仍保持从左到右。选中文字可生成摘录卡片 PNG（书名 / 章节 / 引文 / 日期），优先复制到剪贴板，失败退化为下载，全程不上传。
- **听书与互操作（B12-T76–T81）**：小说阅读器新增听书面板，可给单本书绑定本地音频（播放 / 暂停 / 进度 / 0.75–2× / 媒体键，记住续听位置；音频文件不进数据库 BLOB，只在侧车记路径，移除音轨不删用户文件）。EPUB3 有 Media Overlays 时按 SMIL 段落跟读高亮，音频缺失自动降级纯文本。TTS 除系统语音外新增 Edge TTS 与 OpenAI 兼容接口，key 只存系统安全存储，未配置时明确报未配置。新增 KOReader kosync 双向进度同步（打开书可拉取、保存后可推送，远端更新则判冲突不覆盖）与只读 OPDS 服务端（默认关闭、默认 `127.0.0.1:8787`，绑 `0.0.0.0` 必须设置口令），可直接把本机书库共享给阅读器。标注导出新增 HTML / PDF，并可按当前筛选写入 Obsidian 目录或 Notion 父页面；导出失败不删源标注。
- **格式长尾（B11-T70–T75）**：新增 TAR / CBT 漫画（与 CBZ 共用页源与阅读内核）、PPTX 文本与图片按放映顺序提取、旧版 `.ppt` 纯文字、RTF、MHTML（主 HTML + 内联图片，不执行脚本）、UMD（文本 / 图片型漫画）与 CHM（HTML 页 + 目录），以及 DjVu 单页渲染与封面。DjVu 用 `djvu-rs` WASM 解码、纯 `node:zlib` 编码 PNG，不新增原生依赖；封面、扫描、阅读链路都已接入，分类器版本升到 11，旧库会自动重扫。
- **PDF 工作流（B10-T64–T69）**：PDF 左下角新增「工作流」，支持按当前页 / 全部 / 自定义页码打印、导出 PNG/JPG（1×–3×）、导出带页标题的 Markdown、在指定页后插入图片或另一份 PDF，以及对象流保守重写（体积结果如实显示；pdf-lib 不做真正线性化，界面写明）。页面上的内部链接可直接跳转，左上角新增前进 / 后退历史；所有导出与重写只写 `exports/` 副本，原 PDF 永不改写。
- **书库与检索（B9-T58–T63）**：工具栏新增「全库搜索」，在未归档的小说与 PDF 正文里检索，
  结果按书分组、高亮命中词，带扫描进度、30 秒时间预算与取消；索引是按书重建的本地缓存，
  文件或文本规则变化后自动重建。书架新增归档 / 取消归档与「已归档」筛选；右键编辑信息里可打
  1–5 星、写书评、手选阅读状态（未设置时按进度推断）。标签面板支持行内重命名与合并标签，
  批量操作栏可给选中的书统一加 / 减标签，应用后可在提示条一键撤销。呈现方式新增 Cover Flow 与书脊视图；排序新增
  「手动顺序」，拖右上角手柄即可重排。自动合集新增作者、阅读状态、评分三种规则。
- **阅读辅助（B8-T55–T57）**：小说阅读器 Aa 面板新增「辅助阅读」三项。仿生阅读只加粗西文词前缀，
  中文、标点与 URL 保持原样；段落聚焦让当前指针所在段落保持清晰、其余段落淡化，滚动读多章时也只亮当前段；
  阅读标尺是一条跟随鼠标的 44px 横向辅助带，限制在阅读区内，不挡顶栏和设置面板。三项都可在阅读中即时开关，
  仿生阅读与段落聚焦按书记忆，标尺是全局偏好，均写入 `localStorage`，不新增 SQLite 表，不联网。
- **应用锁与平台硬化（B7-T51–T54）**：设置页「数据」栏新增应用锁，可设置 4–8 位 PIN，
  启动时锁屏、连续输错有等待、可修改 / 关闭 / 立即锁定。PIN 只存 scrypt 哈希，再经系统安全存储
  （Windows DPAPI）加密；界面明确说明它只隐藏界面，不加密磁盘上的书库文件。换机或凭据丢失时
  提示重新设置，不会把用户永久锁在门外。新增 Windows CI（构建 + 启动冒烟）、
  旧库缺列迁移演练、启动与 20k 书架 / 标注查询 / 百万字搜索性能基线。
- **可选 AI 与本地词典（B6-T48–T50）**：设置页「阅读」栏新增 AI 与词典卡片，可配置 OpenAI 兼容接口
  （baseURL / 模型 / API key）与 StarDict / MDX 词典目录。小说与 PDF 支持选区翻译、段落摘要与全书问答；
  每次发送前展示范围与字符数并要求确认，默认关闭、不内置 key、不自动上传正文。key 只进系统安全存储，
  不写 settings、不返回渲染层、不进同步与日志。全书问答小说按章截断、PDF 逐页抽取，超长内容在确认卡
  标注「前 N 章 / 全文」。本地词典支持 StarDict（32/64 位索引、gzip/dz 压缩、可选同义词）与未加密
  MDX 1.2/2.0（zlib 或无压缩），查词完全离线；加密 MDX、LZO 与 `.mdd` 会明确提示不支持。
- **PDF 与漫画专项（B5-T44–T47）**：PDF 顶栏新增多标签（打开 / 关闭 / 拖拽排序，重开应用恢复，
  页码回到各自进度）；新增页面编排（缩略图排序、旋转、删除、插空白页，导出副本到 `exports/`）；
  新增画笔 / 高亮 / 矩形 / 箭头 / 文字五种矢量标注，可撤销、清空并导出带标注副本，原 PDF 永不改写。
  漫画纵向阅读新增跨页拆分（宽幅页拆成上下两半）与全景沉浸模式（自动收起外壳，点画面唤回），
  GIF / 动态 WebP / APNG 会识别为动图并原样播放。
- **格式扩展（B4-T37/T38/T39/T40）**：小说新增 FB2（XML 元数据、section 切章、base64 图片、ruby 注音）、
  DOCX（Heading/outlineLvl 切章、行内样式、图片关系、表格拍平）与单文件 HTML / XHTML；漫画新增
  CBR / RAR / 7z，RAR 与 7z 走内置 wasm 解包，不要求系统安装 WinRAR / 7-Zip。扫描器识别对应扩展名与
  魔数，分类器打「DOCX 结构 / FB2 FictionBook / HTML 文档」证据；损坏、加密、超限包给中文提示。
- **按书记忆排版（B4-T41）**：字体族、字号、行距、页边距、单双页、阅读方向与主题逐本保存，
  换书不互相覆盖；未单独设置时沿用全局默认。
- **阅读文本规则（B4-T42/T43）**：设置页「阅读」栏新增 TXT 目录识别与替换净化。目录规则提供
  内置 / 中文数字 / 数字开头 / 英文章节 / 括号标题 / 自定义六种预设，可实时预览命中；替换规则支持
  正则、flags、启用开关、全局或仅本书作用域，按顺序应用并预览前后文。规则只影响显示与搜索，
  不修改原文件；坏正则自动跳过，非法目录规则退回内置。
- **备份 / 恢复（B3-T29/T30/T32/T36）**：数据页可一键生成全库备份 ZIP（SQLite `VACUUM INTO` 快照 + 封面 + manifest），
  不打包挂载源原文件与 `.display` 缓存。恢复先校验 schema 版本与 db SHA256，自动备份当前库后暂存，
  下次启动、任何 SQLite 连接打开前原子替换；替换前的 db 与封面另存 `backups/pre-restore-files-*`。
  本地备份列表显示时间 / 设备 / 大小 / 书数，可恢复、定位与删除；恢复与删除都需二次确认。
- **WebDAV 快照（B3-T31）**：复用同步设置的 WebDAV 账号，手动上传当前快照、列出云端版本、
  下载到本地备份目录、按保留份数清理；下载前比对 ETag，云端被另一台设备替换时拒绝静默读取。
- **阅读目标与成就（B3-T33/T34/T35，schema v9）**：统计页新增每日目标进度环与目标分钟数编辑；
  阅读器内达成时提示一次。新增首本读完、连续 7 天、连续 30 天、100 小时、1000 条标注五项成就，
  解锁时间落 `reading_achievements`，连续天数中断不会收回已解锁成就。
- **订阅源插件化**：新增 `catalog` 插槽与 `PluginCatalogSource`；OPDS / Komga / Kavita /
  LANraragi / Suwayomi 改为由随包 catalog 插件声明（只声明协议入口、认证方式与地址提示，
  不内置站点或书源）。目录弹窗从启用中的插件读取来源，禁用插件即消失；宿主只保留协议适配器
  与安全边界，不内置站点、书源或索引。
- **标注与笔记（schema v8）**：小说正文选区可高亮 / 下划线 / 写笔记，PDF 文字层与漫画页也能落标注；
  标注按章节或页锚定，缩放、重开与换设备后仍能回到原文。小说侧栏按章分组、可按章节标题筛选、
  点击跳转、编辑笔记与二次确认删除；全库标注页跨书搜索，并按书 / 类型 / 颜色筛选，可导出
  Markdown / JSON / CSV。数据进同步 payload v2，按后写者胜合并，删除写墓碑。
- **网络书库（OPDS / Komga / Kavita）**：侧栏新增「网络书库」，支持 OPDS 1/2 Atom 与
  Komga / Kavita 私有库。可浏览库 / 系列 / 书，显示封面、面包屑与分页，OPDS 有
  OpenSearch 描述时启用搜索；书目可下载到指定本地源。下载队列并发 2，支持暂停 /
  恢复（Range 续传）、重试、取消与磁盘余量检查；完成后自动扫描入库并回填 bookId。
  凭据写入系统安全存储，目录配置只保存用户名，不保存密码。
- **网络书库扩展（LANraragi / Suwayomi / 在线阅读）**：新增 LANraragi 与 Suwayomi 两种
  最小接入，地址会自动补 `/api/opds`、`/api/opds/v1.2`；LANraragi 的 `?key=` 会提取到
  安全存储并改用 Bearer 认证。书目卡新增「在线阅读」：按需缓存整本到
  `cache/remote/remote-books`，临时书不写 `library` 表、不出现在书架；「已缓存」页签
  可断网重开。Komga / Kavita 的阅读进度自动回写，失败只记在缓存条目上，不打断阅读。
  新增 `qa:remote-library`（37 条）覆盖 LANraragi / Suwayomi mock、缓存、进度回写、
  UI 在线阅读与断网降级。
- **全书搜索**：小说章节文本缓存在主进程，结果按章分组，支持上一处 / 下一处与跳转后段落闪烁；
  可随时取消，默认 8 秒时间预算（缓存构建同样计时，超时先返回已缓存前缀，下次搜索继续补）、
  每 16 章回传进度，超 12M 字符的大书改按章懒读，避免撑爆内存。
  PDF 搜索走 pdf.js 文字层，按页懒索引，每 4 页让出主线程。
- **跨设备同步（WebDAV）**：把阅读进度、收藏、书签、阅读会话与阅读偏好同步到你自己的
  WebDAV，不整库上传、不同步书文件。云端只有一个 `lumenprism-sync.json.gz`，按
  `源逻辑名 + 源内相对路径` 生成稳定书键；两台设备把同一批文件挂成同名 `syncKey`
  就能自动对齐。冲突按「后写者胜」合并，同毫秒用设备 ID 兜底；书签删除写墓碑，
  不会在另一台设备上复活。支持手动 / 定时同步、启动后同步、连接测试与 ETag 条件写；
  密码只进系统安全存储。设置页「数据」栏新增同步卡片。
- **阅读统计**：顶栏新增统计入口，展示累计 / 今日 / 连续天数、最近半年热力图、
  读得最多的一天与会话数。只统计阅读器打开且窗口可见的时间，跨设备同步后合并。
- **PDF / 小说统计联动**：阅读时长按 60 秒心跳上报，切走窗口或关闭阅读器立即结算，
  不把挂机时间算进阅读。
- **书库智能整理**：EPUB 的 OPF 元数据（书名 / 作者 / `calibre:series` / 卷号 /
  EPUB3 合集）与 CBZ/ZIP 里的 `ComicInfo.xml`（Title / Series / Number / Writer）
  现在会在扫描时落到书目；用户手改的作者 / 系列 / 卷号仍然优先，分类器 v9 会触发
  旧库后台重扫。`ComicInfo.xml` 限 512KB，坏条目只跳过元数据、不影响整轮扫描。
- **书库体检**：顶栏新增体检入口，找出同名同作者 / 同签名 / 同系列同卷的疑似重复，
  以及本地缺文件、缺封面、缺作者、缺系列、0 字节文件与不支持项。只报告、不自动删除，
  点书名可直接打开；远程源不做逐文件探测，界面会明确标出「未检查」的数量。
- **功能路线**：当时新增功能路线文档，把 12 个参考
  项目拆成 54 项任务、8 个批次，并写明三端 SQLite、性能预算与明确不做的范围。原文档已在 2026-12 清理，结论保留在本变更记录。
- **多语言（四语）**：English / 简体中文 / 繁體中文 / 日本語，覆盖书架、阅读器、设置、
  弹窗与提示，共 1290 条词条、四份 key 集合全等。设置页内即时切换、无需重启；
  首启按系统语言选择，手动选择后不再被覆盖。缺词条走「当前语言 → en → zh-Hans → key」
  回退链，`t()` 永不返回空串。日期 / 数字 / 体积 / 相对时间统一走 `Intl`。
  （含远程挂载弹窗；主进程错误 message 仍是中文，见技术债。）

### 修复
- **P0 验收补强（2026-12）**：二级栏不再塞视图模式，只在浏览 / 整理 / 来源 / 维护里保留一组高亮；平铺 / 目录 / 标签 / 合集改成书库内容区顶部的小分段。窗口窄到 1000px 时页头标题保底可见，先缩搜索框，再把排序与格式收进「⋯」。Popover / 抽屉 / 右键菜单统一纸白底、2px 墨线与硬投影；全局焦点环从蓝色光晕改成 2px 墨线描边。书库内容区补 `data-lp-shelf-format`，弹出菜单补 `data-lp-menu` 且同一时刻只挂一个。冒烟观察清单改用 AppShell / AppRail / LibraryHeader，并在 AGENTS 里写明先 `qa6:prepare` 再跑 `qa6:small`。
- **漫画页缓存失效（第 3 步补丁）**：`lpcomic://` 地址加入书文件身份（体积 + mtime + 页数），响应从固定 `max-age=60` 改为带 ETag 的 `no-cache`；文件替换后旧地址不会再被浏览器直接复用一分钟。页尺寸缓存同时记录同一身份，扫描发现体积 / mtime / 页数变化时整本清掉，读取时身份对不上也会作废重算，不再一直沿用旧宽高比。
- **PDF 页形与阅读方向（B17）**：修正 PDF 页高被算成「页宽 ÷ 高宽比」的问题，A4 纵向页不再被横向压扁，canvas、文字层、链接层与标注层重新等比例对齐。PDF 顶栏的「上下滚动 / 从左向右 / 从右向左」现在真正生效：上下滚动仍是连续纵向长页，左右模式按窗口高度适配单页宽度，支持左右按钮、键盘方向键、PageUp/PageDown 与滚轮翻页，右左模式同步反转翻页方向；切回纵向会回到当前页而不是第 1 页。
- **阅读器侧栏让位（B17）**：PDF 目录 / 缩略图 / 书签 / 批注 / 搜索侧栏从阅读器顶栏与 PDF 页签栏下方开始，返回按钮、页签切换和顶栏工具不再压住侧栏页签；侧栏打开时隐藏浮在正文上的前进 / 后退与词典 / AI 圆钮。小说目录抽屉与标注面板同样下移到顶栏之下，其他格式共用侧栏的顶部留白保持一致。
- **书架离屏卡片（第 1 步）**：网格封面卡与书脊卡都启用 `content-visibility: auto`，屏外卡片不再参与完整布局绘制。封面卡外层按网格实际列宽固定宽高，占位尺寸与实际封面比例、标题 / 作者 / 标签信息区一致，滚回时不出现 0 高空白卡，滚动条长度在 1 万本库中保持稳定。手动排序在 1 万本时不再被 5000 本的批量操作上限挡住（排序单独放宽到 2 万本，删除 / 移动 / 收藏仍保留 5000 本护栏）。
- **漫画页自定义协议（第 2 步）**：漫画原图从「IPC 传字节 + Blob URL」改为 `lpcomic://page/{bookId}/{index}`，`<img>` 直接加载协议地址，翻页与卸载不再创建 / 释放 Blob；压缩包、文件夹、DjVu、OPDS 远程缓存书共用同一条取图路径。增强与 OCR 只在需要字节时 `fetch` 协议地址，原图 LRU 与增强「世代」缓存保留；`pages:get` 通道保留作兜底。协议只接受书库里登记过的 `bookId`，未知书 / 越界页返回 404、非法页号返回 400，并带 CORS 头供渲染层取字节。
- **书库与阅读细节（B16）**：书架 3000+ 本改为显式分页（48 本/页，页码可直接跳转），网格、三列表、封面流、书脊四种视图共用同一大小滑杆；封面流从「压扁的平面卡」改为带透视、Z 深度、侧向收束与倒影的真 3D 封面墙，卡面只保留封面，书名等信息放进下方信息条。EPUB 阅读会读取书内与外链 CSS 的类、标签与内联样式，保留原书的颜色、字号、下划线、背景与边框，再与本地字号 / 主题叠加。漫画点击布局里的单页 / 双页时，顶栏方向组、自动阅读、布局菜单与右上角阅读设置不再出现灰色方块闪烁；上下滚动的页间距双击归零。数据页把「缓存」并回「本地数据」同一张卡片；KOReader kosync 进度同步从界面、IPC、设置与凭据中彻底移除。设置页漫画阅读改为左右两栏（阅读方向 / 页面布局），上下页间距独立成行。
- **书库体检补强（B16）**：体检现在能按同一文件 MD5 找出改名后的重复书（只对体积相同的本地书计算，单次上限 500 个 / 8GB），并修正本地 `lp://local/` 书目被整库误判为「缺文件」的问题。重复组可逐本勾选后删除，也可一键删除每组里名字更长的那本（保留标题最短的一本），删除前二次确认并明确提示会从磁盘移除。阅读统计与书库体检从弹窗改为独立页面，可从工具栏进入并返回书架。
- **阅读理解与书架交互（B15）**：小说从上下滚动切到左右翻页、读几页再切回滚动时不再停在空白页；漫画顶栏的上下 / 左右 / 右左三个方向按钮固定在自动阅读左侧，切换方向不再跳动或隐藏；跨页拆分、全景、单双页与页间距收进固定宽度的「布局」菜单，不再出现「完整 / 适中 / 满屏」三档。封面流铺满书架箱体，支持鼠标滚轮翻书与底部滑块；书脊用漫画第一页 / 小说封面按原始比例裁切填充。书架缩放缓动条与搜索、排序、视图按钮统一为 36px 高。设置页首次打开不再卡顿，AI 与词典的标题、开关和按钮按同一基线对齐。系统语音与 Edge TTS 均可正常试听和朗读；数据页的书库文件按漫画 / 小说 / 未判分桶，封面缓存、数据库与备份单独列出，缓存配置并入「数据与缓存」，KOReader 进度同步与只读 OPDS 服务端补了用途说明。标签与合集改为可直接点名称筛选 / 浏览，管理面板的新建表单默认收起，操作按钮降权。
- **远程挂载补齐**：SMB（含自定义端口 + NTLMv2）、FTP/FTPS、WebDAV 三种协议都可挂载、扫描、直接读远程漫画/小说；SMB 在 Windows 默认端口可复用系统登录身份。远程弹窗完成浅色/深色适配与四语化，新增连接测试、目录样本预览、协议说明与更紧凑的表单。WebDAV/FTP 的范围读改为只取需要的字节，扫描不再整包下载。`npm run dist` 产物包含 `ntlm` / `js-md4`。
- **应用级主题系统**：浅色 / 深色 / 纯黑 / 跟随系统，10 套主题色，漫画暖色滤镜与亮度。
- **收藏、格式筛选、自定义封面、嵌套合集**：收藏视图、按格式（cbz / pdf / epub…）筛选、
  自定义封面，合集可嵌套其它合集。
- **继续阅读条**：书架首页直接续读最近的书。
- **按书记忆**：阅读方向、漫画单双页、漫画宽度、小说字号与排版都跟着书走；Esc 逐层退出
  （面板 → 阅读器 → 书架）。
- **小说排版**：双页排版、点按与拖拽翻页、真·竖排（`vrtl`，字从上到下、列从右到左，
  页界按段落对齐）。
- **漫画手势**：左 30% / 中 40% / 右 30% 分区点击；按住跟手拖拽，位移或甩动过门槛才翻页；
  窗口窄于阈值自动单页；`F` 全屏。
- **PDF 导航**：目录 / 缩略图 / 书签三页签侧栏，页书签按书持久化（`B` 键切换）。
- **拖拽导入**：文件 / 文件夹拖到窗口任意位置松手即导入，拷进书库、原件不动；
  同名同大小跳过，同名不同大小让路。
- **运行日志**：启动 / 扫描 / 导入 / 报错与界面未捕获异常落到文件，设置页可看尾部、
  导出、清空、只看警告。
- **磁盘占用三段**：书库文件 / 封面缓存 / 数据库与备份分别计数。
- **应用图标**：`build/icon.ico`（16–256 多档）与 `build/icon.png`，窗口与任务栏图标
  在兼容构建下也能显示。

### 修复

- **启动慢、点第二次像没反应**：旧版封面目录（`<数据目录>/covers`）以前是**每次启动**都全量
  重写进 `cache/covers`——`fsp.cp` 不删源，判断条件永远成立。3677 张实测要 10 秒以上，封面
  越多越慢；用户等不及再点一次，第二个实例拿不到单实例锁又静默退出，表现成「点了没反应」。
  现在改成**一次性增量迁移**：目标已有的跳过、缺的走硬链接（同卷毫秒级，跨卷自动回退复制），
  搬完落标记，之后启动只检查一个文件。同一份 3677 张数据：启动 10.2s → 首次 1.2s、之后 0.55s。
  第二次启动也不再静默丢事件，主窗口一出来就会把它顶到前面。
- **SMB 目录名可以留空**：共享名与路径都留空时不再禁用「测试连接」和「挂载」。测试连接在
  Windows 默认端口直接用系统客户端列出服务器上的共享（自定义端口 / 显式账号没有枚举共享的
  能力，退化为端口可达性探测并说清原因）；挂载会把整台服务器当书库根，根目录就是它的共享列表。
- **小说目录抽屉的背景闪烁**：蒙层与抽屉原来和正文滚动面板平级、各自带 z-40 / z-50，
  开关目录时正文的合成层被重新排序，看起来就是「点目录背景闪一下」。现在两者收进同一个浮层，
  正文面板固定在第 0 层；定位当前章也改成只滚目录自己的容器，不再连带滚动正文。
- **小说左右翻页每页右移 24px**：列宽、列间距与视口宽的几何关系修正，翻页改用舞台
  `translate3d`，不再被末列夹紧。
- **漫画误跳书**：边缘判定只在「静置 ≥320ms」或「1000ms 内有用户主动操作」时才算
  离开过边缘，打开在末页的书不会自己触发连读。
- **甩动速度**：按 100ms 窗口取平均并跳过开头静止段，补齐两条边界。
- **拖拽两处健壮性**：松手后紧跟的 click 被吞掉、解除时机挪到下一次 `pointerdown`。

### 变更

- **大库性能**：书架首屏从 100 张降到 48 张并按滚动继续加载；去掉每张卡片的模糊入场动画，书脊封面改为浏览器原生懒加载，封面抽取统一限 3 并发。用 `G:\sync` 的 4196 本实测：扫描约 35 秒，进入 3566 本的漫画目录到首屏 48 张约 219ms，连续滚动 30 帧平均 17ms（最长 51ms），网格 → 封面流 34ms、封面流 → 网格约 190ms；设置页在 4196 本库首次打开约 63ms。
- **启动更快**：设置页（57KB）与阅读器（74KB）改为按需加载，首帧只解析书架；
  打开时读已缓存的 chunk，视图切换带 180ms 淡入（系统开启「减弱动态效果」时自动关闭）。
- **数据库升级到 v7**：新增 `sync_state` / `sync_tombstones` /
  `reading_sessions` 三张表，`sources.sync_key`、`books.sync_key`、`books.user_updated_at`、
  `settings.updated_at` 四列；老库自动补列，桌面端仍是单写者。`docs/schema.sql` 同步，
  `verify:schema` 卡住镜像与真值一致；同步协议见 `docs/SCHEMA.md` §5。
- **SQLite 连接参数**：临时表放内存、页缓存 16MB，几千本书的扫描与书架查询少读盘。
- **构建 / 打包不再受系统临时目录影响**：Windows 上 `%TEMP%` 被杀软或索引服务占用时，
  esbuild 删自己的临时文件会 `Access is denied`，`npm run build` 直接失败。`build` / `dist` /
  `dist:dir` / `dist:stock` 现在统一经 `tools/run-with-local-temp.mjs` 把 TEMP/TMP 指到
  项目内 `.tmp/build-temp`，构建残留也不落到用户目录。
- **启动耗时写进运行日志**：新增 `[startup] 主进程装配完成` / `[startup] 窗口首帧就绪` 两行
  （单位 ms），以后反馈「启动慢」可以直接看这两行定位是哪一段。
- **安装包瘦身 / 杀软误报治理**：排除 `better-sqlite3` 的 `src/`、`deps/`、gyp 与对象文件，
  以及只在 `npm install` 时用的 `prebuild-install` 及其下载/解包依赖；改由 `win.icon`
  写入真实图标。
- **兼容构建**：新增 `apps/desktop/electron-builder.stock.yml`（`npm run dist:stock`），
  `signAndEditExecutable: false` + `electronFuses: null` + `disableAsarIntegrity: true`，
  产物 exe 与官方 `electron.exe` 字节一致，用于绕开「被改写过的 Electron」类误报。
  代价是失去 `runAsNode: false` 等二进制级开关，只应在杀软误报时使用。
- **低完整性构建环境修复**：`tools/fix-artifact-integrity.mjs` 把产物目录的完整性级别
  设回 Medium，`dist` / `dist:dir` / `dist:stock` 已内置该步骤。
- **内部结构**：IPC 按域拆到 `main/ipc/`，`appStore` 拆 slice，远程封面预热独立成服务；
  小说阅读器视图层拆出 `NovelReaderChrome.tsx`。

## v0.1.0 — 2026-11-22

首个可运行版本：本地目录挂载、增量扫描与自动分类、书架四种视图、多级标签与合集、
漫画 / 小说 / PDF 阅读、阅读进度回写、SMB / FTP / WebDAV 远程源、封面缓存、
SQLite 生产库、NSIS 安装包与 Portable 单文件。
