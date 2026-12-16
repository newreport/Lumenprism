# 测试与验收

> 测试策略的唯一入口。命令以根 `package.json` 的 `scripts` 为准。
> 第十八批起：日常改哪跑哪；**每次会话结束前按 AGENTS.md §7 跑完全部闸门、重打包、启动 `dist/win-unpacked/Lumenprism.exe` 校验窗口**。

## 1. 当前有效结论

- 三棵界面树：`desktop`（≥1200）/ `tablet`（640–1199）/ `mobile`（≤639），断点在 `apps/desktop/src/shared/responsive.ts`，由 `lib/appTree.ts` 映射到 `html[data-lp-tree]`（只写在 `<html>`，壳根用 `data-lp-tree-root`）。
- 每屏独立组件、同一时刻只挂当前屏；切档卸载旧树，禁止 `display:none` / 隐藏层残留旧树 DOM。
- 触控布局（手机/平板）硬规则：热区 ≥44px、按钮文本不省略、无横向溢出、可点与文字不重叠、无 tofu / 原始 i18n key、`vh/dvh` 清零（走 `--lp-vh`）、触控 CSS `!important` 为 0。
- 视觉/布局自测不靠用户发 MHT：统一矩阵脚本 `tools/qa-matrix-v18.cjs` 覆盖三树 × 12 视口 × 4 语言 × 全部屏并落截图 `docs/screenshots/v18-matrix/`。

## 2. 按改动选测试

| 改了什么 | 跑什么 |
| --- | --- |
| 纯函数 / 解析 / 排序 / 分页 | `npm run test:core`（Node 内置 test runner，`packages/core/src/**/*.test.ts`，零新增依赖；`npm test` 为别名）+ 对应的 `verify:*` |
| 静态检查 / 未用变量 / 重复键 / 宽松相等 | `npm run lint`（Biome，当前覆盖 `packages/core`；其余目录存量规则后续批次收窄，警告不阻断） |
| IPC、preload、主进程服务 | `npm run typecheck` + 对应 `verify:*` + 受影响的 `qa:*` |
| 三树 / 断点 / 壳层 / 触控屏 | `npm run typecheck` + `npm run verify:responsive` + `npm run qa:matrix`（可加 `LP_MATRIX_TREE/VIEWPORT/LOCALES/SCREENS/SHOTS` 缩小范围）+ `npm run qa:cards` |
| 样式 / 布局 / 触控 CSS | `npm run verify:responsive` + `verify:ui-kit` + `npm run verify:touch-tokens` + `npm run qa:matrix` + `npm run qa:layout-overflow`（若存在该脚本） |
| 局域网 Web 桥 / 只读模式 | `npm run verify:web-server`（含只读白名单、写拒绝 `LP_WEB_READONLY`、设置键过滤与真实 HTTP 用例） |
| 阅读器 / 翻页 / 自动阅读 | `verify:reading`、`verify:autoread`、`verify:direction`、`npm run qa:reader-geometry`、对应 `qa:*` |
| 性能 / 主题 / 设置 | `npm run qa:perf`、`verify:theme`、`verify:ui-kit`、`verify:control-coverage` |
| i18n | `npm run verify:i18n`、`npm run verify:i18n-keys` |
| 书库 / 格式 / 虚拟网格 | `verify:shelf-scale`、`verify:v6`、`verify:ui-kit` |
| 数据库 / 迁移 | `verify:schema`、`verify:store` |
| 文档 / 注释 / 无行为重构 | `typecheck` 即可 |

常用新增命令：

- `npm run qa:matrix` = `node tools/qa-run-electron.cjs tools/qa-matrix-v18.cjs`
  - 环境变量：`LP_MATRIX_TREE`（mobile/tablet/desktop，逗号分隔）、`LP_MATRIX_VIEWPORT`（如 `820x1180`）、`LP_MATRIX_LOCALES`（默认 `zh-Hans,zh-Hant,en,ja`）、`LP_MATRIX_SCREENS`（逗号分隔）、`LP_MATRIX_SHOTS=0` 跳过截图、`LP_MATRIX_OUT`（报告路径）、`LP_MATRIX_SHOT_DIR`（截图目录）、`LP_MATRIX_DATA_DIR` / `LP_MATRIX_USER_DATA`（沙箱）。
  - 默认矩阵：手机 5 视口×15 屏、平板 4 视口×15 屏、桌面 3 视口×7 屏，×4 语言；结果 `.tmp/v18-matrix/report.json`，截图 `docs/screenshots/v18-matrix/<tree>-<w>x<h>-<screen>-<locale>.png`。
  - 断言：树命中 / `[data-lp-tree]` 唯一 / 他树根为 0 / 只挂当前屏 / 旧屏卸载 / 子页 marker 命中 / 可点重叠 / 命中 / 横向溢出 / tofu / i18n key 泄漏 / 按钮文字截断 / DOM 深度上限 / 多余 wrapper 上限 / 内容在主区 / 切档卸载旧树。
- `npm run qa:perf` = `node tools/qa-run-electron.cjs tools/qa-perf-3tree.cjs`
  - 环境变量：`LP_PERF_TREE`、`LP_PERF_OUT`、`LP_PERF_ITER`（默认 5）、`LP_PERF_APP_ENTRY`、`LP_PERF_VIEWPORTS`、`LP_PERF_MERGE=1`。
  - 测 4 视口（1440×900 / 820×1180 / 1180×820 / 390×844）× 15 路径：冷启动、切屏、设置切组、主题切换、阅读器开/翻页/面板、切档；输出 median/p95、DOM 节点、深度、样式规则数、切档卸载/挂载耗时。

## 3. 全量测试清单（会话收尾）

1. `npm run typecheck`
2. `npm run test:core`（core 纯函数单测）与 `npm run lint`（当前覆盖 `packages/core`，警告不阻断）
3. 静态闸门：`verify:responsive`、`verify:i18n`、`verify:i18n-keys`、`verify:mobile-buttons`、`verify:touch-tokens`、`verify:control-coverage`、`verify:ui-kit`（以及本次触及的其它 `verify:*`，如 `verify:web-server`、`verify:store`、`verify:theme`）
3. Electron QA：`npm run qa:cards`、`npm run qa:matrix`、`qa-layout-overflow`（若存在脚本）、`npm run qa:reader-geometry`、`npm run qa:perf`
4. 打包：`taskkill /F /IM Lumenprism.exe` → `NODE_OPTIONS=--max-old-space-size=1536`、`GOGC=30` 下 `npm run dist:dir`
5. 启动 `dist/win-unpacked/Lumenprism.exe`，确认进程 `MainWindowTitle = 棱光 · 阅读`
6. 文档与 `CHANGELOG.md` 回填；不 commit / 不 push（除非用户明确要求）

## 4. 沙箱与稳定性

- QA 一律在 `.tmp/qa*-*` / `.tmp/v18-matrix-*` 沙箱复制数据，绝不直接读写正式 `data/`。
- 测试窗口放 Windows 虚拟桌面 2（`Lumenprism-Test`），结束只 `taskkill /F /IM Lumenprism.exe`。
- Electron 窗口被遮挡会节流 rAF；脚本内 `setBackgroundThrottling(false)`，不要靠多跑几次掩盖。
- 同一时刻只保留一种 better-sqlite3 ABI：Node 测试用 `.tmp/native/better_sqlite3-node.node`；开 Electron 前 `npm run sqlite:electron`。GitHub 预编译下载超时时从 npmmirror 同版本取包，覆盖 `node_modules/better-sqlite3/build/Release/better_sqlite3.node` 与 `.tmp/native/better_sqlite3-node.node`；不要改全局 npm 配置。
- 截图入库统一放 `docs/screenshots/`，文件名带树/视口/屏/语言，不写本机路径 / 真实 IP / 真实书名。
- 本机 4GB 内存，`dist:dir` 前释放内存；OOM 可先 `Restart-Service StorSvc -Force`。

## 5. 并行与验收

- 同一轮并发子代理 ≤2，工作包文件边界互不重叠；子代理自报“通过”不算验收，主线程对最终构建复跑闸门。
- 所有对外汇报数字必须来自最终构建；红项、未跑项、已知代价单列，不把未跑写成通过。