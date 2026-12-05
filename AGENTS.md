# AGENTS.md — Lumenprism 协作指南

> 写给接手这个仓库的 AI / 新协作者。**动代码前读完这一页**，再去看 [docs/architecture.md](docs/architecture.md)。
> 本文与代码冲突时以代码为准，并回来改文档；`docs/history/` 里的批次文档是历史记录，不是现行规范。
> 本仓库只做桌面端。Android（Kotlin）与 iOS（Swift）是独立仓库，各自原生实现，不在这里规划、不在这里写代码。
> 三端只共用一份数据库 schema：[docs/SCHEMA.md](docs/SCHEMA.md) + [docs/schema.sql](docs/schema.sql)，**以本仓库为准**；动 `sqliteStore.ts` 的 DDL 必跑 `npm run verify:schema`。

## 1. 这是什么

桌面端本地漫画 / 电子书阅读器（Electron 39 + React 18 + TypeScript）：Windows 优先，macOS / Linux 由 Electron 覆盖，目前只有 Windows 构建链。
`packages/core` 是纯函数内核（不碰 DOM / Node / Electron），只服务本仓库的桌面宿主：

- 工作区：npm workspaces（`packages/*` + `apps/*`），包名 `@reader/core` / `@lumenprism/desktop`
- 数据：SQLite（`<数据目录>/lumenprism.db`）为生产真值；JSON 快照只在调试镜像时落盘
- 版本：根与 `apps/desktop/package.json` 的 `version` 必须一致

## 2. 操作边界（硬约束）

- 只改 `H:\AICache\Lumenprism` 之内的东西。项目外（其他磁盘、归档目录、桌面/文档、`%APPDATA%`、注册表、服务、驱动、计划任务、系统环境变量、`LumenprismAndroid` / `LumenprismIOS` 目录）一律不写、不删、不改。
- 依赖只装在项目内（根 `npm install`，workspaces 会把依赖落到本项目 `node_modules`）。禁止 `npm i -g`，禁止改全局 npm / git 配置。
- **不得删除或改写 `data/` 里的用户书库与进度、挂载源里的原始文件、用户手放的其他文件**。可删的只有本项目自己生成的产物：`dist/`、`out/`、`.tmp/`、构建缓存。
- **远程挂载（SMB / FTP / WebDAV）已于 2026-12 解冻**：改动 `main/providers/remote/*`、`remoteFactory.ts`、`windowsSmbProvider.ts`、`RemoteMountDialog.tsx`、`remoteForm.ts`、`ipc.ts` 的 sources 段、`qa-mount-flow.cjs`、`verify-mount.ts` 时，必须跑 `verify:mount` + `qa:mount`；凭据只能走 `credentialStore`，不落明文、不进日志。
- 一切端到端测试用 `.tmp/qa*-src` / `.tmp/qa*-data` 沙箱，**不得读写正式 `data/`**。
- 破坏性 / 不可逆操作（批量删除、格式化、改注册表、卸装驱动、杀非本项目进程）一律不做。
- 不伪造验收结果：**测试红就是红**，跳过的要在回复里写「本次跳过」。
- 密钥与凭据不得写成项目内明文文件或日志；`credentialStore` 走系统安全存储。

## 3. 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | electron-vite 开发模式（热更新） |
| `npm run build` | 产出 `out/main` / `out/preload` / `out/renderer` |
| `npm run dist:dir` | 免安装目录包 → `dist/win-unpacked/Lumenprism.exe`（内部会 build） |
| `npm run dist` | NSIS 安装包 + 便携单文件 |
| `npm run dist:stock` | 兼容构建 → `dist-stock/win-unpacked/Lumenprism.exe`（不改写 Electron 二进制，杀软误报时用，代价见 [docs/BUILD.md](docs/BUILD.md)） |
| `npm run typecheck` | core + desktop + **tools**（三个 tsconfig 全查，tools 无排除项） |
| `npm run verify:<name>` | 内核 / 业务断言，一条一条跑（见下） |
| `npm run qa6:small` / `qa6:large` | 端到端冒烟，沙箱 `.tmp/qa6-*` |
| `npm run qa:exe` | 打包产物能不能真的启动（CDP 断言） |

`verify:*` 清单：`core` / `store` / `schema` / `scan` / `v5` / `v6` / `fileops` / `mount` / `reading` / `direction` / `natural` / `shelf-scale` / `folder-covers` / `plugins` / `i18n` / `autoread` / `mobi` / `formats` / `theme` / `vertical` / `gestures` / `shelf` / `pdf` / `sync` / `features` / `ingest` / `opds` / `annotations` / `novel-search` / `backup` / `backup-webdav` / `goals` / `catalog-plugins` / `fb2` / `docx` / `archives` / `per-book-layout` / `replace` / `toc-rules` / `pdf-tools` / `pdf-workflow` / `b11` / `b12` / `comic-tools` / `dictionary` / `app-lock` / `perf` / `reader-aids` / `book-library`（共 49 条）。

端到端专项（都先 `npm run qa6:prepare`，跑在 `.tmp/qa6-*` 沙箱）：`npm run qa:vertical`、`qa:gestures`、`qa:pdf`、`qa:pdf-workflow`、`qa:ingest`、`qa:opds`、`qa:remote-library`、`qa:restore`。

B5 专项（先 `npm run qa:b5:prepare`，跑在 `.tmp/qa-b5-*` 沙箱）：`qa:pdf-tabs`、`qa:pdf-organize`、`qa:pdf-annotate`、`qa:comic-view`。

B6 专项（先 `npm run qa:ai:prepare`，跑在 `.tmp/qa-ai-*` 沙箱）：`qa:ai`；`verify:dictionary` 覆盖 StarDict / MDX 解析。

B7 专项（跑在 `.tmp/qa-app-lock-*` / `.tmp/ci-startup` 沙箱）：`qa:app-lock`（真实 Electron 应用锁全链路）、`qa:startup`（跨平台启动冒烟，Linux 用 `xvfb-run -a`）；`verify:perf` 需要先 `npm run build`，并关闭正在运行的 Lumenprism。CI 定义在 `.github/workflows/cross-platform.yml`。

> 复合的 `npm run verify` 会被安全策略拦截，**永远逐条跑**。
> **`qa6:small` 之前必须先跑 `npm run qa6:prepare`**；沙箱残留状态会让自动阅读那组假红。
> 依赖真实书库的断言只从环境变量取样本（`LUMEN_VERIFY_LIBRARY` / `LUMEN_MOBI_SAMPLE_1|2` / `LUMEN_QA_LIBRARY`），不设就 SKIP；源码里不允许出现本机路径。

## 4. 分层规则

```
renderer（React，只管视图） → window.reader（preload，唯一入口）
  → shared/ipc.ts（通道常量 + 载荷类型，唯一真相）
  → main/ipc.ts（参数校验 + 调服务）→ store / library / covers / providers
      → packages/core（纯函数：解析、判定、分页、排序、方向、进度）
```

- 新纯逻辑优先进 `packages/core`，并配一条 `tools/verify-*.ts`；只在桌面端成立的才留在 `main/`。
- 渲染层不碰 `fs` / `net` / 路径拼接，一切走 `window.reader`。
- 新增 IPC 通道四处一起改：`shared/ipc.ts` 常量与类型 → preload → main handler → renderer 调用点。
- 新增设置项五处一起改：`AppSettingsPayload` → `ipc.ts` 白名单 → `settingsStore` 清洗 → `appStore` 初值与 `load()` → 设置页控件。漏一处就是「改了不生效，还没报错」。
- 新增 UI 文案不在组件里写死：走 `apps/desktop/src/shared/i18n` 的词条，四份语言包一起补，再跑 `npm run verify:i18n`。不随语言变化的字符串在行尾标 `// i18n:locked`。
- 跨层只传可序列化的数据，不传函数、类实例、DOM、大 Buffer。
- 重对象（大数组、解码结果、定时器、DOM 引用）不要塞进会被深度遍历的状态。

## 5. 不可破坏的契约（速查）

完整表在 [docs/architecture.md §5](docs/architecture.md)。

- 方向：`ttb` = 上下滚动、`ltr` = 从左向右、`rtl` = 从右向左；rtl 在数据层反转页序，不用 CSS `direction`。
- 自动阅读只有 `ttb` 有「平滑滚页 → 距末尾 ≤3 页预读下一本 → 无缝切书」；横向只按页翻。
- 缩放：阅读器顶栏 `+/−` 10%，方向键 / 滚轮 1%；书架卡片 `+/−` 10%（50–200%）。
- 设置页 5 组固定顺序：外观 → 阅读 → 智能与扩展 → 书库 → 数据与安全；组内 28 叶子（id 见规格 4.10.2）；**非当前组、非当前叶子都不挂载**。设置页无二级栏、无内容区返回按钮。
- 壳层（P0 起）：标题栏 48px；一级栏 6 项固定顺序 书库 → 续读 → 笔记 → 整理 → 统计 → 设置；二级栏不重复一级项；设置页隐藏二级栏。
- 书库显示格式固定六档：`flat` 平铺 / `folder` 目录 / `list` 列表 / `spine` 书脊 / `coverflow` 封面流 / `exploded` 爆炸；页头搜索框右侧一段切换，不再有「分组方式」行。封面流与爆炸 P3 前显示但禁用，不得引入 three.js。
- 书库只有 `{ kind: 'books', sourceId, category }` 一种浏览范围，分类固定 全部书籍 → 小说 → 漫画 → 收藏 → 已归档；标签 / 合集只做筛选，不做路由范围。
- 插件：目录名 === `plugin.json` 的 `id`；源码必须 IIFE；九项权限；路径穿越「先解码再判」；AI 未启用不得拿算法结果冒充 AI。
- 存储：改数据根只改指针，不删旧目录；`better-sqlite3` 的 Node / Electron 两份 ABI 不能混用。表结构以 `sqliteStore.ts` 为真值，`docs/schema.sql` 是给移动端仓库的镜像，改 DDL 后跑 `verify:schema` 并同步镜像。
- 封面：缩略图 400px；远程第一页缓存可随时重建，不能拖慢扫描。

## 6. 测试与交付

- **默认增量**：`npm run typecheck` + 改动对应的 `verify:*`。只在改 core 模型、扫描器、存储迁移、跨模块重构或发版前跑全量。
- UI 自动化必须用隔离沙箱；窗口尽量后台跑，不要在主桌面反复闪屏。
- 每轮改动都要 `npm run dist:dir` 并给出 `dist\win-unpacked\Lumenprism.exe`；打包前先 `taskkill /F /IM Lumenprism.exe`（否则 `*.dat` 被锁，EBUSY）。
- 用户能看见的改动同步写进 [CHANGELOG.md](CHANGELOG.md)；要发版时按 [docs/RELEASE.md](docs/RELEASE.md) 的清单走（两处版本号一致、lock 同步、先跑 `qa:exe`）。
- 未获要求不 push、不发 Release。

## 7. 隐私与提交

- 源码、注释、文档、测试、UI 示例里**禁止**真实内网 IP、共享名、本机绝对路径、真实书名。统一用 `192.168.1.x` / `share` / `D:\library` / `books`。
- 提交信息用 Conventional Commits，冒号后用中文：`refactor: 拆分小说阅读器设置面板`。
- 不提交：`data/`、`fixtures/`、`dist/`、`out/`、`.tmp/`、`.arch/`、`.workbuddy/`、`node_modules/`。`build/` 例外 —— 它是 electron-builder 的 buildResources，必须入库。

## 8. 现状与债

分层与模块职责的唯一权威是 [docs/architecture.md](docs/architecture.md)；技术债清单在同一篇 §7。
改大文件（`NovelReader.tsx` / `appStore.ts` / `ipc.ts`）时优先「拆结构、不改行为」，一次只动一个方向，并跑对应 `verify:*`。

## 9. 进行中的 UI 重构（v2）

- 设计输入只有 [docs/prototype/UI-RESTRUCTURE-SPEC.md](docs/prototype/UI-RESTRUCTURE-SPEC.md) 与 [docs/prototype/index.html](docs/prototype/index.html)；v1 方案已作废，不要参考旧稿。
- 按规格 7.10 分期实施：P0 视觉基座 + 框架 → P1 → P1.5 → P2 → P3，每阶段单独提交、单独验收，不跳阶段。
- **P0 / P1 已落地；P1.5 正在收尾**：六档 `ShelfFormat` 与旧值迁移已落地；设置页 28 叶子拆到 `features/settings/*Leaves.tsx`，壳层只做导航；主按钮 / 一级与二级选中 / 分段 / 进度 / 焦点环统一读主题色；一级栏「整理」页已接路由。剩余：阅读器面板外壳换 `src/ui`、续读性能前后耗时、四张截图按 v2.3 重建、`qa6:small` 稳定性。
- **代码未落地前，§5 的现行契约仍然有效**；某一阶段合入后，才按规格 7.8 的清单同步 AGENTS.md / architecture.md / CHANGELOG 中被取代的那几条。
