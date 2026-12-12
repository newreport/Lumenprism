# AGENTS.md — Lumenprism AI 协作指南

> 动代码前读完本页；分层、契约与模块职责见 [docs/architecture.md](docs/architecture.md)。
> 本文与代码冲突时以代码为准，并回来改文档。过期的批次文档与旧路线图已清理；需要追溯看 git 历史。

## 1. 项目边界

Windows 桌面端本地漫画 / 电子书阅读器：Electron 39 + React 18 + TypeScript。
`packages/core` 是纯 TS 内核（零 DOM / 零 Node / 零 Electron），只服务本桌面宿主。

- 工作区：npm workspaces（`packages/*` + `apps/*`），包名 `@reader/core` / `@lumenprism/desktop`。
- 数据真值：SQLite `<数据目录>/lumenprism.db`；JSON 快照只用于调试镜像。
- 只做 Windows 桌面端。Android / iOS 不在这里规划、写代码或维护构建。
- 本项目 schema：[docs/SCHEMA.md](docs/SCHEMA.md) + [docs/schema.sql](docs/schema.sql)，以本仓库 `sqliteStore.ts` 为准；改 DDL 必跑 `verify:schema`。

## 2. 硬约束

- 只改 `H:\AICache\Lumenprism` 之内。项目外（其他磁盘、归档目录、桌面 / 文档、`%APPDATA%`、注册表、服务、驱动、计划任务、系统环境变量、其他仓库目录）不写、不删、不改。
- 依赖只装在项目内（根 `npm install`）；禁止 `npm i -g`，禁止改全局 npm / git 配置。
- 不删除、不改写 `data/` 里的用户书库与进度、挂载源原始文件、用户手放的文件。可删的只有本项目产物：`dist/`、`out/`、`.tmp/`、构建缓存。
- 远程挂载（SMB / FTP / WebDAV）改动要跑 `verify:mount` + `qa:mount`；凭据只走 `credentialStore`，不落明文、不进日志。
- 不伪造验收：测试红就是红；跳过的写明“本次跳过 + 原因”。
- 密钥、凭据、真实内网 IP、共享名、本机绝对路径、真实书名不写进源码 / 文档 / 测试 / UI 示例。统一用 `192.168.1.x`、`share`、`D:\library`、`books`。
- 未获要求不 push、不发 Release。

## 3. 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | electron-vite 开发模式 |
| `npm run build` | 产出 `out/main` / `out/preload` / `out/renderer` |
| `npm run typecheck` | core + desktop + tools |
| `npm run verify:<name>` | 业务断言，逐条跑；可用名称看 `package.json` 或 [docs/TESTING.md](docs/TESTING.md) |
| `npm run qa6:prepare` | 准备端到端沙箱；`qa6:small` 前必须 |
| `npm run qa6:small` / `qa6:large` | 端到端冒烟，沙箱 `.tmp/qa6-*` |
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
- 新纯逻辑优先进 `packages/core`，配一条 `tools/verify-*.ts`；只在桌面端成立的留 `main/`。
- 新增 IPC 四处一起改：`shared/ipc.ts` → preload → main handler → renderer 调用点。
- 新增设置项五处一起改：`AppSettingsPayload` → `ipc.ts` 白名单 → `settingsStore` 清洗 → `appStore` 初值 / `load()` → 设置页控件。
- 新增 UI 文案走 `src/shared/i18n` 四份语言包，再跑 `verify:i18n`；不随语言变化的字符串行尾标 `// i18n:locked`。
- 跨层只传可序列化数据，不传函数、类实例、DOM、大 Buffer；重对象不塞进会被深度遍历的状态。

速查契约：

- 方向：`ttb` 上下滚动，`ltr` 从左到右，`rtl` 从右到左；rtl 在数据层反转页序，不用 CSS `direction`。
- 自动阅读只有 `ttb` 有“平滑滚页 → 距末尾 ≤3 页预读下一本 → 无缝切书”；横向只按页翻。
- 缩放：阅读器顶栏 `+/−` 10%，方向键 / 滚轮 1%；书架卡片 `+/−` 10%（50–200%）。
- 一级栏 6 项固定顺序：书库 → 续读 → 笔记 → 整理 → 统计 → 设置；设置页隐藏二级栏。
- 书库格式固定六档：`flat` 平铺 / `folder` 目录 / `list` 列表 / `spine` 书脊 / `coverflow` 封面流 / `exploded` 爆炸；封面流与爆炸由 `shelf-scene/CoverFlowCanvas` 与 `ExplodedCanvas` 渲染，均为 `React.lazy` + three.js 画布，不进首屏产物。
- 3D 书库场景：纯布局在 `packages/core/src/util/shelfSceneLayout.ts`（封面流 / 书堆 / 炸开 / 树图），分组与搜索匹配在 `shelf-scene/explodedGroups.ts`，纹理 LRU 在 `shelf-scene/coverTextures.ts`；桌面端由 `features/library/shelf-scene/SceneHost` 统一写 `data-lp-shelf-scene="ready|fallback|off"`，`ready` 必须等画布 `onCreated` 首帧真正建立，lazy chunk 未到不算 ready。无 WebGL / 上下文连续丢失两次 / 帧耗时超预算时降级：封面流回网格、爆炸回 `ShelfTreemap` DOM 树图，不伪造 ready。`shelfSceneQuality` 默认 `medium`，`explodedGroupBy` 默认 `auto`。
- 设置页 7 组固定顺序：外观 → 阅读 → 插件 → 存储 → 局域网 → 导入与导出 → 关于与更新；组内 26 叶子（`read.pdf` 已删：无任何可改项）。「关于与更新」组内顺序固定为 应用锁 → 运行日志 → 检查更新 → 关于。原「书库 / 挂资源」栏整栏删除：挂载源、扫描、分类、测试连接都归「书库 → 管理书源」；笔记导出、备份恢复与多设备同步在「导入与导出」（两条链路互补：备份 = 整库时间点回滚，同步 = 阅读状态增量合并，共用 WebDAV 地址但不互相替代）；OPDS、局域网访问在「局域网」；运行日志、应用锁、版本与检查更新在「关于与更新」；存储只管数据位置与缓存占用。一级栏只做导航：点哪一栏，右侧就把该组**全部叶子连续铺成一条可滚动的列**（外观＝主题→字体→书架→动效，阅读＝通用→…→文本规则），不再有二级项列表，也不逐片点选；别组的叶子一律不进 DOM，换栏回顶部（再点当前栏也回顶部）。窄屏是横向 chip + 同一套组内叶子列。默认落「阅读」。设置页无内容区返回按钮。更新检查只打 GitHub 公开 Releases 接口（私有仓库 404 → 明确显示查不到）；版本号问主进程 `update.version()`，不在渲染层写死，也不拿 `app.getVersion()` 在 dev 下串成 Electron 版本。
- 书库范围只有 `{ kind: 'books', sourceId, category }`；分类固定 全部书籍 → 小说 → 漫画 → 收藏 → 已归档；标签 / 合集只做筛选。
- 扫描刷新：`ScanProgress.commit` 带 `changedIds`，渲染层只走 `library:rows` 取变化行的投影；扫描期间不得用 `library:list` 整库重拉。`library:list` 的 `evidence / review / uri / syncKey` 不投影，单本详情走 `library:get`。
- 插件：目录名 === `plugin.json` 的 `id`；源码必须 IIFE；九项权限；路径穿越先解码再判；AI 未启用不得拿算法结果冒充 AI。`type` 四选一：comic / novel / catalog / theme；主题插件只贡献 `contributes.themes`，不碰 DOM、不塞脚本、不改宿主代码，设置里存 `pluginId::themeId`，指不到就回落内置主题。主题 = **整套风格**（颜色归「主题色」，插件主题管其余全部），契约见 [docs/THEME-PACKS.md](docs/THEME-PACKS.md)：`tokens`（`THEME_TOKEN_NAMES` 里的 CSS 令牌，RGB 三元组）+ `decor: 'none'` 只留纯色底（不许换图）+ `style`（`iconSet` 图标集 / `fontSans`·`fontMono`·`fontDisplay` 字体栈 / `radius` 圆角 / `border` 描边 / `shadow` 阴影 / `typeScale` 字形档）+ `layout`（`readerMenu` 阅读器菜单结构 / `stats` 统计页结构）。插件只能在宿主**已实现**的变体里点名，写错或写了没实现的档位一律当没写、回落内置孟菲斯；新增一套变体 = 宿主加实现 + 白名单加名字。内置主题插件四套：`theme-cyberpunk`（霓虹夜 / 霓虹昼）、`theme-clay`（黏土浅 / 黏土夜）、`theme-y2k`（电镀白昼 / 电镀夜）、`theme-neo-brutalist`（纸白 / 夜）；每套两档明暗、`decor: none`。默认仍是内置孟菲斯风格（`themePlugin` 为空串），内置孟菲斯（`round` / `thick` / `hard` / `default`）一根手指都不许动。
- 漫画顶栏不再有「更多」菜单：写页批注是顶栏按钮，「沉浸」只由「显示 → 全景」与点画面中间承担；「显示」页签直接摊开单双页 / 中缝 / 页间距。
- 动图页（GIF / 动态 WebP / APNG）永不送图像增强：增强输出是静态 PNG，会把动画冻成首帧。
- 存储：改数据根只改指针，不删旧目录；`better-sqlite3` 的 Node / Electron 两份 ABI 不能混用。

## 5. 测试

完整策略与命令选择见 [docs/TESTING.md](docs/TESTING.md)；性能实测口径、优化前后的数字与「哪些做不到」见 [docs/PERF.md](docs/PERF.md)（`tools/qa-perf.cjs` 测、`tools/perf-report.cjs` 出表）。三条硬规则：

1. **默认只测当次改动**：`npm run typecheck` + 相关 `verify:*`；不要每轮跑全量。
2. **全量测试只有用户明确要求时才做**；“阶段完成 / 要提交了”不构成理由。
3. **GUI / Electron / QA 一律在 Windows 虚拟桌面 2 跑**（`Win + Ctrl + D` 新建，命名 `Lumenprism-Test`），禁止在用户当前桌面弹窗。

## 6. 子 agent / 多智能体

费 token、可拆分、无需主线程连续判断的琐碎活，交给多智能体 `ds1017` 的子 agent 做，可以多路并行：

- 适合下派：批量文件盘点 / 重命名、日志筛选与归类、重复文档校对、测试夹具生成、截图与素材整理、独立的小范围代码搜索、互不依赖的模块改造。
- 主 agent 保留：需求判断、跨模块设计、冲突合并、最终验收与对用户汇报。
- 每个子 agent 必须拿到明确输入（路径、目标、验收条件）和独立工作区；不要让两个子 agent 改同一个文件。
- 下派前先切好边界，回收时主 agent 自己跑 `typecheck` + 相关测试，不把子 agent 的“已完成”当验收结果。

## 7. 交付

- 默认增量验证；每轮改动跑 `npm run dist:dir` 并给出 `dist\win-unpacked\Lumenprism.exe`。
- 用户能看见的改动写进 [CHANGELOG.md](CHANGELOG.md)。
- 发版按 [docs/RELEASE.md](docs/RELEASE.md)：两处版本号一致、lock 同步、先跑 `qa:exe`。
- 提交信息用 Conventional Commits，冒号后用中文：`refactor: 拆分小说阅读器设置面板`。
- 不提交 `data/`、`fixtures/`、`dist/`、`out/`、`.tmp/`、`.arch/`、`.workbuddy/`、`node_modules/`；`build/` 必须入库。

## 8. 当前 UI 状态

- 视觉与排版的**唯一设计输入**是 [docs/DESIGN-OPTIMIZATION.md](docs/DESIGN-OPTIMIZATION.md)（v1.0）：只改视觉与排版，按 D0 → D5 分批，每批单独提交、单独验收。上一轮的分期规格与可点击原型已完成使命并删除，追溯看 git 历史。
- 上一轮 UI 重构（P0 → P1 → P1.5 → P2 → P3）已收官，落地现状：
- P0 / P1 / P1.5 / P2 已落地：六档格式、设置页 28 叶子拆分、主题色、整理页、阅读器外壳与四个面板换 `src/ui`、续读页大库分页；P2 四批完成阅读器沉浸 / 工具 / 面板三态与纸白硬投影，三种格式的左右面板都由 `features/reader-shell/ReaderPanelHost` 渲染，面板是 320px 正常流停靠列、挤压正文，图钉按 side 分别记。漫画与 PDF 左面板五页签「目录 / 缩略图 / 书签 / 标注 / 搜索」；小说左面板只有「目录 / 标注 / 搜索」—— 小说没有缩略图能力，也没有现成页书签能力，不造占位页签。漫画右面板「显示 / 识别 / 增强」；小说「显示 / AI / 词典 / 朗读」，从「⋯」打开追加「导图 / 翻译」；PDF「显示 / 批注 / 整理 / 工作流」。PDF 的 `pdf-nav-row` 独立页签行与 `pl-[320px]` 假挤压已删除。清单 6 六条断言在三种格式上都由 `qa6:small` / `qa:pdf` 覆盖。**P3 已收官**：第一批落 `shelfSceneLayout` 纯函数内核 + `verify:shelf-scene`、`shelfSceneQuality` / `explodedGroupBy` 两项设置、`SceneHost` 与 DOM 树图降级骨架；第二批接 three.js 画布（`CoverFlowCanvas` / `ExplodedCanvas`，均 lazy）、修 `SceneHost` 的 ready 判定（`onCreated` 首帧后才 ready）、解除页头封面流 / 爆炸入口禁用、删除旧 CSS 封面流组件，真实 `WEBGL_lose_context` 连续两次丢失可降级到树图。`three` 只在 lazy chunk，首屏产物不含 three。
