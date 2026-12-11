# Lumenprism 交接说明（给豆包）

## 0. 你要接手的东西

Windows 桌面端本地漫画 / 电子书阅读器。Electron 39 + React 18 + TypeScript + Tailwind，npm workspaces（`packages/core` 纯 TS 内核 + `apps/desktop` 桌面宿主）。

工作区：`H:\AICache\Lumenprism`（2026-12-08 复核确认，旧文档里的 `D:\Lumenprism` 已作废）。

**动手前必须先读这三个文件，它们是硬约束：**
1. `AGENTS.md` —— 项目边界、硬约束、分层契约、测试铁律
2. `docs/architecture.md` —— 分层与模块职责
3. `docs/TESTING.md` —— 测试策略

## 1. 硬约束（违反会被打回）

- **只改 `H:\AICache\Lumenprism` 之内**。项目外（其他磁盘、桌面/文档、`%APPDATA%`、注册表、系统环境变量、其他仓库）不写、不删、不改。
- **依赖只装项目内**（根 `npm install`）。禁止 `npm i -g`，禁止改全局 npm / git 配置。
- **不删不改 `data/` 里的用户书库与进度、挂载源原始文件**。可删的只有本项目产物：`dist/` `out/` `.tmp/` 构建缓存。
- **不伪造验收**：测试红就是红；跳过的必须写明「本次跳过 + 原因」。
- **不写敏感信息进源码/文档/测试/UI**：密钥、凭据、真实内网 IP、共享名、本机绝对路径、真实书名一律用 `192.168.1.x` / `share` / `D:\library` / `books` / `示例书名`。
- **未获要求不 push、不发 Release。**
- **分层铁律**：渲染层不碰 `fs`/`net`/路径拼接，一切走 `window.reader`（preload 是唯一入口）。`packages/core` 必须零 DOM / 零 Node / 零 Electron。
- **跨层只传可序列化数据**，不传函数、类实例、DOM、大 Buffer。
- **新增 IPC 四处一起改**：`shared/ipc.ts` → preload → main handler → renderer 调用点。
- **新增设置项五处一起改**：`AppSettingsPayload` → `ipc.ts` 白名单 → `settingsStore` 清洗 → `appStore` 初值/`load()` → 设置页控件。
- **新增 UI 文案走 `src/shared/i18n` 四份语言包**（en / zh-Hans / zh-Hant / ja），再跑 `verify:i18n`。
- **测试只测当次改动**：`npm run typecheck` + 相关 `verify:*`。**全量测试只有用户明确要求时才跑**，「阶段完成 / 要提交了」不构成理由。
- **GUI / Electron / QA 一律在 Windows 虚拟桌面 2 跑**（`Win + Ctrl + D` 新建，命名 `Lumenprism-Test`），禁止在用户当前桌面弹窗。
- 复合的 `npm run verify` 会被安全策略拦，**永远逐条跑**。
- 打包前先 `taskkill /F /IM Lumenprism.exe`，否则 `*.dat` 被锁。

## 2. 目前改到哪了

### 已完成
UI 重构按 `docs/prototype/UI-RESTRUCTURE-SPEC.md`（v2.3）分期推进，**P0 → P1 → P1.5 → P2 → P3 全部已落地并提交**（该规格与配套原型已于 2026-12-12 删除，现状以 `AGENTS.md` §8 与 `docs/DESIGN-OPTIMIZATION.md` 为准）：

- **P0** 视觉基座与新壳层：孟菲斯视觉（奶油纸面 + 2px 墨线 + 硬投影）、`src/ui` 基础组件、标题栏瘦身、一级栏 6 项
- **P1** 五个一级页面 + 设置 5 组 28 叶子；续读 / 笔记 / 统计 / 体检 / 管理书源 / 网络书库升为独立页面
- **P1.5** 主题色贯通、`cn()` 的 tailwind-merge 修复、书源折叠树、整理页、续读性能预算
- **P2** 阅读器三态 + 共用顶底栏 + 320px 停靠面板（漫画五页签 / 小说三页签 / PDF 五页签）
- **P3** 3D 书库：封面流 + 爆炸视图接上 three.js 画布（lazy chunk，首屏不含 three）、无 WebGL 降级矩形树图

后续又做了四批优化（批 A/B/C/D）+ 批 1 扫描刷新增量 + 批 2 渲染层派生与列表渲染。2026-12-08 复核时 HEAD 为 `4997ed6`，之后又完成了交接文档、视觉令牌、懒加载、PDF 版面、搜索、死代码、快捷键与续读队列等收尾项；以 `git log -1` 为准。

### 当前基线状态（2026-12-08）
- `npm run typecheck` **通过**（core + desktop + tools 三段全绿）
- `verify:design-tokens` 已扩大到 `components/` 与 `features/settings/`，并清掉旧视觉别名
- `CHANGELOG.md` 顶部「未发布」段落记录了自 v0.1.0 起的全部改动

### 旧审计项状态
第 3、4 节列的是 2026-12-07 审计时的原始问题与位置，**其中的 P0/P1 已全部修复并提交**，仅作追溯，不要按旧行号重做。仍在跟踪的只剩第 5 节 P2 与 `CHANGELOG.md` 里明确记录的未达标项。

### 仍在跟踪的已知项
- 书库搜索已从 44.1ms 降到目标附近，但真实库最终数字以 `CHANGELOG.md` 与 `perf:library` 当次记录为准；没有实测就不写“已达标”
- `verify:scan` 用真实库跑时有一条既有断言失败（「目录名正则：series/status/author 同时落库」），原因是真实库有 27 本父目录名为 `kindle` 的书 `series` 有值但 `status` 为空，**断言判定条件过宽**，未放宽断言
- 当前验收会话 `supportsWebgl2() === false`，封面流 / 爆炸的 chunk 与纹理两段**没有真实 WebGL 数据**，探针已就位，换有 GPU 的桌面会话才能复测

## 3. 已修复：P0（保留原始审计记录）

按这个顺序做，每条独立可验。

### P0-1 标注删除永远同步不出去
- **位置**：`apps/desktop/src/main/store/libraryStore.ts:1318`
- **现状**：`listSyncTombstones()` 把所有墓碑的 `entity` 硬编码成 `'bookmark'`，覆盖了 `db.listTombstones()` 返回的真实值（`deleteAnnotation` 写的是 `'annotation'`，见 1271 行）
- **改法**：改成 `entity: item.entity as SyncTombstone['entity']`；先给 `verify:sync` 补一条「标注删除能同步到对端」的断言再动
- **影响**：远端 `applySyncPayload`（1593 行）按 `tomb.entity !== 'annotation'` 过滤，本机标注删除永远传不出去，另一台设备会一直把已删标注同步回来

### P0-2 改名 / 移动会连带删掉标注、页书签、页尺寸
- **位置**：`apps/desktop/src/main/library/fileOps.ts:252`
- **现状**：`rebuildAfterPathChange()` 先 `store.removeBooks([book.id])` 再 `upsertBooks`；而 `removeBooks`（libraryStore.ts:2121）会调 `pruneBookmarks`（1853-1858），后者执行 `deleteBookmarks` + `deletePageSizes` + `deleteAnnotationsForBooks`。注释只说「保留进度与全部元数据」，没提这三个 sidecar
- **改法**：给 `LibraryStore` 加 `rekeyBook(oldId, next)`（或给 `removeBooks` 加 `{ keepSidecars: true }`），把 bookmarks / page_sizes / annotations 的 `book_id` 改成新 id；`fileOps` 改调它
- **影响**：用户给 PDF 打的标注、页书签在改文件名或移动目录后**全部消失且不可恢复**

### P0-3 平铺 / 目录网格的方向键导航完全失效
- **位置**：`apps/desktop/src/renderer/src/features/library/ShelfGrid.tsx:379-382`
- **现状**：选择器用 `[data-book-id]`，但 `BookCard.tsx:305` 只写 `data-book-card`（只有 `ShelfSpine.tsx:43` / `ShelfList.tsx:122` 写 `data-book-id`）。`target.closest('[data-book-id]')` 在平铺/目录网格里恒为 null，处理器每次首行 return
- **改法**：统一成一个属性名（给 BookCard 补 `data-book-id` 或改选择器）；同时把 `BookCard.tsx:316` 的 `tabIndex={0}` 改成 roving tabindex（照 `ShelfSectionBlock.tsx:279` 的做法）
- **影响**：默认格式方向键不可用；且 100 张卡全在 Tab 序里，键盘用户要按 100 次 Tab

### P0-4 模块级常量在 import 时求值 `t()`，界面语言被永久冻结
- **位置**：`features/shell/sub/LibrarySub.tsx:11`、`ContinueSub.tsx:6`、`NotesSub.tsx:6`、`OrganizeSub.tsx:6`、`StatsSub.tsx:6`、`features/library/LibraryHeader.tsx:23`、`features/library/LibraryFilterBar.tsx:27`
- **现状**：`const CATEGORIES = [{ label: t('shell.all-books') }, …]` 这类常量在模块加载时求值；`i18n/runtime.ts:56` 初值是 `navigator.language`，之后 `applyLocale(settings.locale)` 才覆盖 —— 已加载模块里的字符串再不会变
- **改法**：改成同仓已有的 getter 写法（`ReaderShell.tsx:107` / `AppearanceLeaves.tsx:29` 的 `get label() { return t(...) }`），或搬进组件内 `useMemo`
- **影响**：非系统语言的用户，书库二级栏五分类、页头六档格式切换器、筛选条类型胶囊一直显示系统语言，设置页切语言也不生效

### P0-5 三处测试脚本在「该红的时候报绿」
- **`tools/verify-v5.ts:1199`**：找不到 core 文件时 `check('...zero node: imports', true, '跳过：找不到 …')` —— 硬编码 `true` 计入 PASS。改成 `check(name, false, …)`，或引入 skip 计数并让 `skips > 0` 时非零退出。影响：`recursiveDelete.ts` 一旦改名/移动，「core 零 node: 依赖」这条红线静默变绿
- **`tools/verify-v6.ts:272-273` / `459-463`**：一条 `skip('V6-A-1 ~ A-8 自动合集', …)` 顶掉 A 组 12+ 条断言；末尾只按 `failures` 决定 `exit(1)`。改成逐条 `skip` 列出，并对「本该跑的断言被跳过」非零退出。影响：`createCollection` 退化或方法改名时，A 组契约全部消失而脚本仍报「全部通过」
- **`tools/verify-schema.ts:120-124`**：`better-sqlite3` 不可用（未先跑 `npm run sqlite:node`）时，迁移演练整段 SKIP 但退出码仍 0。SKIP 时设 `process.exitCode = 1`，或至少打印「本次未验迁移」并要求显式 `--allow-skip`。影响：DDL/迁移是本脚本最高价值部分，却最容易被环境静默跳过

## 4. 已修复：P1（性能 / 内存 / 安全，保留原始审计记录）

### P1-1 每次落盘都是「整表 DELETE + 全量 INSERT」
- **位置**：`apps/desktop/src/main/store/sqliteStore.ts:593`（`writeLibrary`）/ `:746`（`writeProgress`）
- **改法**：改成按行 upsert（`INSERT ... ON CONFLICT DO UPDATE`）+ 显式删除被移除的 id；`writeProgress` 只写 `bookId` 传入的那一行（`saveProgress` 已知 bookId）
- **影响**：翻一页就重写几千行 progress；书架滚动触发 `updateBookCoverAspect` 也会重写整张 books 表（7000 本量级下每次几百毫秒，主线程同步阻塞）

### P1-2 插件命令调用无超时，坏插件能卡死主进程
- **位置**：`apps/desktop/src/main/plugins/manager.ts:445`
- **现状**：`sandbox.ts` 的 `timeout` 只作用于 `script.runInContext`（模块顶层）；命令是 `fn(payload)` 在主进程同步调用，插件里 `while(true){}` 会永久卡死
- **改法**：把命令调用搬进 `worker_threads`（或 `utilityProcess`）并带超时 + `terminate()`；至少在 `apiBridge` 写明同步宿主调用无法被 AbortSignal 覆盖，并写进 UI 风险提示
- **影响**：一个坏插件让整个应用无响应，且无法通过 UI 禁用它（IPC 已不回了）

### P1-3 `cache:move` 只改设置，运行期 `cacheRoot` 不跟着变
- **位置**：`apps/desktop/src/main/ipc/settings.ts:111`
- **现状**：`settings.patch({ cacheDir })` 之后，`context.cacheRoot`（bootstrap 时 `resolveCacheRoot` 的一次性快照）和 `registerCoverProtocol(cacheRoot.coversDir, …)`（`index.ts:1493`）都还指向旧目录
- **改法**：把 `cacheRoot` 改成 getter（每次从 settings 现算），或在 `cacheMove` 成功后 `app.relaunch()`；`cacheInfo` / `cacheClear` 必须读新值
- **影响**：搬迁后设置页仍显示旧目录、`cache:clear` 清的是旧目录、封面协议继续读旧目录，用户以为搬成功了

### P1-4 其余性能与安全问题（逐条给位置，细节自己看代码）
| 位置 | 问题 | 改法方向 |
| --- | --- | --- |
| `main/sync/syncService.ts:98` | `counts()` 为数个数做五次全库导出，`tick()` 每分钟调一次 | 改 `SELECT COUNT(*)`；`tick()` 直接读 `configOf()` |
| `main/store/libraryStore.ts:1477`/`:1530` | `applySyncPayload` 两个循环里对每条远端记录 `findIndex`，O(书库×载荷条数) | 一次建 `Map<bookId, index>` |
| `main/library/readerService.ts:139` | `getFile()` 把整本 PDF 读进内存再走 IPC，无体积上限 | 加 `MAX_WHOLE_FILE_BYTES`，或改走 `lppdf://` 流式按 Range 喂 pdf.js |
| `main/library/readerService.ts:83`/`:91` | `lpcomic://` 每页请求做两次全库线性扫描 + 对象克隆 | `LibraryStore` 加 `Map<bookId, index>` 索引 |
| `main/sync/webdavClient.ts:109` | 超时只覆盖响应头，响应体无超时（`finally` 里 `clearTimeout` 太早） | 把 `clearTimeout` 挪到 body 读完之后 |
| `main/sync/syncService.ts:170`/`:205` | 同步包无体积上限，且用同步 gzip/gunzip | 改 promisify 版本；`getBytes` 加 `MAX_SYNC_BYTES` |
| `main/backup/backupService.ts:189` | `extractZip` 对每个条目同时开读流+写流，几千张封面 = 几千个 fd | 串行，或限并发 4–8 |
| `main/plugins/apiBridge.ts:343` | `api.net.fetch` 响应体无上限 | 先判 `content-length`，超阈值抛 `PluginHostError` |
| `main/index.ts:934` | `compactCoversOnce` 在主线程同步 stat 整库两轮 | 改 `await fsp.access` + 并发 32 |
| `main/index.ts:371` | `lpaudio://epub` 每个 Range 请求都重读整段音频 | `NovelService` 加 `resourceRange(bookId, name, start, end)` |
| `main/library/scanner.ts:857` | 阶段 3 把已分批提交过的书再全量 `upsertBooks` 一遍 | 改成 `if (rest.length > 0) this.store.upsertBooks(rest)` |
| `main/library/scanner.ts:527` | `commit()` 每次从 0 遍历整个 `builtBooks` | 维护待提交下标队列 |
| `main/ipc/library.ts:226` | 批量改判逐本走 `store.setKind`（每本 findIndex + scheduleSave） | 加 `setKinds(bookIds, kind)` 批量方法 |
| `main/ipc/reading.ts:393` | 每次阅读心跳（60s）都跑一遍全表聚合的 `readingStats()` | 加只查今天的轻量方法 |
| `main/opds/opdsServer.ts:286` | `/opds/all` 把整库拼成一个 XML，无分页 | 加 `?page=&size=` + `rel="next"` |
| `main/opds/opdsServer.ts:210` | Basic 口令用 `===` 比较，无失败限流 | 改 `crypto.timingSafeEqual` + 每 IP 失败退避 |
| `main/index.ts:764` | `will-navigate` 放行任意 `file://` | 只放行 `pathToFileURL(renderer index.html)` 前缀 |
| `main/ipc/data.ts:86` | `system:openFolder` 接受渲染层任意路径 | 只允许 dataDir / cacheRoot / userDataDir / 日志目录 |

### P1-5 渲染层性能（细节见代码）
| 位置 | 问题 | 改法方向 |
| --- | --- | --- |
| `store/slices/library.ts:87` | `mergeBookRows` 对整库逐本 `JSON.stringify` 比较 | 改成稳定字段指纹（id+sizeBytes+mtime+progress.updatedAt+coverPath）做 Map 比较 |
| `features/library/LibraryWorkspace.tsx:118-140` | `sortCache` 命中条件含 `books` 引用，点一次收藏就重排整库 | 排序键不变时沿用旧 `sorted`，只替换那一行 |
| `features/library/libraryView.ts:293` | 合集筛选用 `bookIds.includes`，O(书数×合集成员数) | 进 `buildLibraryVisible` 时先 `new Set(...)` |
| `reader/PdfReader.tsx:1434-1438` | PdfPage 未 memo，每页都对全量 annotations/marks 做 filter | 按 pageIndex 预分组成 Map + 给 PdfPage 加 memo |
| `reader/PdfReader.tsx:918-944` | 每量到一页比例就整组件重渲染 + 全量 `buildFlowLayout` | `aspects` 放 ref + 版本号，或按页批量合并 |
| `features/library/useShelfScroller.ts:39-40` | 每个 scroll 事件都写全局 store + setState（无节流） | scrollTop 存 ref，rAF 节流后只写 DOM/CSS 变量 |
| `components/LogSection.tsx:58` | 自动刷新 interval 在叶子滚走后不停（叶子「只挂不卸」） | 用 IntersectionObserver 或 visibilityState 门控 |

### P1-6 core 正确性问题
| 位置 | 问题 | 改法方向 |
| --- | --- | --- |
| `core/classify/bookClassifier.ts:821-848` | 扩展名分支压过已算出的魔数，`.cbt` 实为 ZIP / `.rtf` 实为 PDF 会错标 | 改 `magic === X \|\| (extension === X && magic === 'none')`，冲突走 penalty |
| `core/util/autoRead.ts:749-753` | pause→start 不恢复剩余时间，与 564/596 行契约矛盾；`pausedRemainingMs` 只用于展示 | `start()` 用 `pausedRemainingMs` 起表，或改注释并补恢复断言 |
| `core/util/natural.ts:244-270` | 排序比较器无缓存，每次比较都重新 `segmentize` + `parseChineseNumber` | 导出 `prepareNatKey`，`sortBooks` 走 Schwartzian 变换；`compareNames` 复用模块级 `COLLATOR` |
| `core/dictionary.ts:249-260`/`:504-519` | `suggest` 全表线性扫描；MDX `decodeKeyBlock` 每次查询重新解压整块 | `suggest` 建前缀桶或排序二分；block 加 1–2 块 LRU |
| `core/library/health.ts:250-252` | 重复组截断到 60 组但 summary 不标记 | 返回 `{ groups, truncated }`，summary 用未截断计数 |
| `core/annotations.ts:236-245` | `mergeOverlappingAnnotations` 不比较 bookId / pageIndex，且 O(n²) | 加 bookId 比较；按 `(bookId, chapterId, kind)` 分桶 |
| `core/mindmap.ts:63` | 超长章节静默截断到 24 块，无 `truncated` 标记 | 返回 `{ chunks, truncated }` 或在 prompt 里注明 |
| `core/util/autoRead.ts:422`/`:443` | `nextAutoPage` / `autoReadRemainingPages` 对 NaN 无防护 | 入口加 `if (!Number.isFinite(page))` |
| `core/pdfWorkflow.ts:18` | `pageCount` 为 NaN 时范围校验失效，会静默导出第 1 页 | `total` 非有限时直接返回可读错误 |
| `core/sync/merge.ts:230-233` | `isNewer` 在 deviceId 相同时不反对称，违反文件头声称的交换律 | 同 deviceId 同时间戳用内容指纹兜底；`verify:sync` 补同 deviceId 交换用例 |
| `core/sync/merge.ts:44-206` | `parseSyncPayload` 对数组长度无上限 | 加条数上限并抛可读错误 |
| `core/importer.ts:35-39` | `extensionOfName` 不切目录，与另两份实现语义不一致 | 统一到一个 `extensionOf` |
| `core/annotations.ts:267-270`/`:404` | CSV / Markdown 导出未防公式注入、未转义书名 | CSV 对 `=+-@` 前缀加 `'`；Markdown 转义 `#*_[]` |

### P1-7 违反硬约束：源码注释里写了真实书名
- `packages/core/src/archive/zipDirectory.ts:238` —— 注释含 `12我的青春恋爱物语果然有问题.epub`
- `packages/core/src/classify/bookClassifier.ts:419` —— 注释含「狼与辛香料」
- **改法**：换成 `示例.epub` / `某轻小说`

### P1-8 渲染层把 DOM 元素与函数塞进全局 store
- **位置**：`store/slices/overlay.ts:28`（`OverlayEntry.returnFocus?: HTMLElement`，`pushOverlay` 还直接读 `document.activeElement`）、`store/slices/toast.ts:30`（`ToastMessage.actions[].onAction: () => void`、`MenuItem.onSelect?: () => void`）
- **现状**：文件头注释自称「store 不碰 DOM，保证纯数据」，实际不是
- **改法**：`returnFocus` 改成元素 id 或在 OverlayHost 侧用 ref 记；toast/menu 回调改为「动作 id + 注册表」，store 只存 id
- **影响**：违反 AGENTS.md §4「不传函数、DOM」；store 无法快照/序列化，未 pop 的 entry 还会拽住已卸载 DOM

## 5. 要你改的：P2 建议（可维护性 / 规范一致性）

### P2-1 设置叶子内部控件仍是旧视觉（规格 3.6 要求 P1.5 做完，实际没做）
规格 3.6 明确列了这些文件要按替换清单换成 `src/ui` 组件，实际仍有旧写法（`backdrop-blur` / `shadow-card` / `shadow-lift` / `rounded-xl2` / `rounded-xl3` / `text-white` / `bg-ink-900`）：

`components/` 下：`AiDictionarySection`(4处) `AppLockSection`(3) `BackupSection`(9) `CacheSection`(6) `DataSection`(3) `SyncSection`(3) `LogSection`(3) `InteropSettingsSection`(3) `LanguageSection`(2) `PluginSettingsSection`(8) `ImageEnhanceSettings`(5) `ReaderTextRulesSection`(2)

另外 `CatalogDialog` `RemoteMountDialog` `LibraryHealthDialog` `ReadingStatsDialog` `LockScreen` `BulkTagDialog` `FileOpsDialog` `BatchFileOpsDialog` `GlobalSearchDialog` `DropImportZone` `ScanToast` `ShelfFolderCards` `TitleBar` `ShelfSkeleton` 也有残留。

**注意**：`tools/verify-design-tokens.ts:18-24` 的 `SCAN_ROOTS` 只扫 `ui` / `features/shell` / `features/library` / `features/reader-shell` / `lib/motion`，**不扫 `components/` 和 `features/settings/`**，所以这些残留不会被现有断言抓到。扩大扫描范围必须同时清干净。

### P2-2 阅读器深色底色写死 15 处，无设计令牌
`reader/PdfReader.tsx`(11处) `reader/comic/ComicScrollReader.tsx:1252` `reader/comic/ComicPagerReader.tsx` `reader/pdf/PdfWorkflowDialog.tsx:317` `reader/pdf/PdfOrganizeDialog.tsx:149` 都写死 `#0e0e12` / `#1b1b22`；而 `styles.css:280 .lp-reader-canvas` 与 `:785 .lp-reader-surface` 两个类**零引用**（死 CSS）。
**改法**：加 `--lp-reader-canvas-bg` / `--lp-reader-chrome-bg` 两个令牌，15 处统一引用；删掉两个死类或接上。

### P2-3 五色批注色表抄了三份且色值不一致
`reader/PdfReader.tsx:68-74`（`PDF_MARK_HEX`）与 `reader/pdf/PdfRightPanel.tsx:28-34`（`COLOR_FILL`）相同；`reader/shared/PageNoteDialog.tsx:8`（`PAGE_NOTE_COLOR_HEX`）是另一组值。`PdfRightPanel.tsx:20` 还本地重声明 `ANNOTATION_COLORS`，遮蔽了 `@reader/core` 的同名导出。
**改法**：收进 `@reader/core`（或 `reader/shared/` 单文件）统一导出，删三处副本。

### P2-4 死代码（可直接删）
- `components/SourceSidebar.tsx`（415 行，零引用）
- `screens/PlaceholderScreen.tsx`（零引用）
- `screens/StatsScreen.tsx`（12 行壳，`AppShell` 用的是 `features/pages/StatsScreen`）
- `components/TagPanel` / `CollectionPanel` 的 `mode="panel"` 浮层分支：`LibraryOverlays.tsx:75-76` 仍挂，但全仓没有任何地方把 `panel` 设成 `'tags'` / `'collections'`，**这条分支不可达**。规格 7.3 也要求「`TagPanel` / `CollectionPanel` 浮层与书库二级栏里的标签树 / 合集树删除」——现在整理页只用了它们的 `picker` 模式

### P2-5 规格与实现的口径偏差（要么改代码，要么改规格文档，别两处不一致）
- 规格 7.1 要求 `Route` 里 settings 用 `leaf: SettingsLeafId`，实现仍是 `section: SettingsSection`（5 组）；28 叶子定义在 `components/SettingsDock.tsx`
- 规格 4.7 要求笔记二级 `all / highlight / note / pageNote / card / export` 六档，实现只有 `all / card / export` 三档（类型/颜色/书/章筛选改成了页内筛选器）
- 规格 4.8 要求统计二级 `overview / goals / achievements / sessions`，实现第四档叫 `records`
- 规格 4.6 要求续读二级 `reading / queue / done`，实现第三档叫 `finished`
- 规格 7.5 要求 `data-pane-key` 写**叶子 id**，实现（`SettingsView.tsx:216`/`229`）写的是**组 key**，叶子 id 在 `data-leaf-key`
- 规格 7.7 要求的快捷键 `Alt + 1…6`（切一级）、`Ctrl/Cmd + ,`（开设置）、`T`（左面板目录）、`A`（右面板显示）**全部未实现**；`Ctrl + K` 只在 `LibraryHeader.tsx:61` 生效（书库页）

### P2-6 其它建议
- `main/ipc/interop.ts:33` 整个文件用裸 `ipc.handle`，绕开了 `shared.ts:149` 的 `createHandle()` 统一异常包装
- `main/ipc/interop.ts:91` `opdsServerStart` 先落设置再启动，`start()` 抛错时设置已是「启用」
- `main/store/settingsStore.ts:705` `SettingsStore` 与 `LibraryStore` 各开一条 `AppSqlite` 连接（同库两条 WAL 连接）
- `main/store/settingsStore.ts:527`/`:616` 布尔清洗两套写法混用（`=== true` vs `boolOr`）
- `main/index.ts:293` 显示档临时文件名可能撞车（`pid + Date.now()`，同毫秒并发会 ENOENT）
- `main/index.ts:407` `lpfont://` 用 `fs.readFileSync`（字体 10–30MB 同步读盘）
- `main/opds/opdsServer.ts:181` `stop()` 不主动断 keep-alive，点「停止」可能一直转圈
- `main/library/globalSearch.ts:283` `scanIndex` 给每章全文做一次 `toLowerCase()`（300 章每次搜索多分配几百 MB 临时串）
- `main/ipc/library.ts:56` `library:list` 每次全库浅拷贝 + 全量结构化克隆
- `main/plugins/ipc.ts:87` `plugins:invoke` 把整页图片字节走 IPC 传进传出，与 `lpcomic://`「字节留在主进程」契约相反
- `main/store/libraryStore.ts:1824` `listBookmarks` 注释写「书不存在返回 null」，代码 `return []`
- `features/pages/ContinueScreen.tsx:200` 队列视图封面 `<img>` 漏了 `loading="lazy"`，且 `session.queue` 无长度上限
- `features/shell/AppShell.tsx:10-17` 六个整页静态 import 进首屏包（`architecture.md` 写「首帧只解析书架」）
- `features/library/LibraryHeader.tsx:128-129` 用 `t('shelf.subtitle').replace('{readable}', …)` 绕过 i18n 插值
- `ui/Dialog.tsx:68-69` `aria-labelledby` 用标题文案拼 id，两个同标题 Dialog 会产生重复 id（改 `useId()`）
- `reader/PdfReader.tsx:828-847` `createMark`/`undoMark` 在 `setMarks` updater 里发 IPC（并发渲染会重复写盘）
- `components/magic/MagicCard.tsx:29` 每次 mousemove 都 `getBoundingClientRect()`（100 张卡持续强制 reflow）
- `lib/runtimeLogBridge.ts:38,45-47` `dropped` 计数只累加不清零上报
- `tools/verify-auto-read.ts:599-609`/`:652-656` F-1/F-2 用 `<=` 上界（0 也算过）、G-7 恒真
- `tools/verify-plugins.ts:1222` G-1 正则依赖 union 后必须有空行，一次格式化就会误 FAIL
- `tools/verify-i18n.ts:55`/`:604` `skip()` 是死代码；`M4-24` 只验 `rel.includes('5')` 过弱
- `tools/verify-v6.ts:12-13`/`:1410` 头注释与汇总文案已过期（`refreshAutoCollections` 已落地，仍写「现在故意失败」）
- `core/util/natural.ts:130-140` `parseChineseNumber` 接受重复单位（`十十`→20、`二十三十`→50）
- `core/pdfWorkflow.ts:94-99` `stripRepeatedPdfLines` 逐行 trim，Markdown 导出丢掉列表/代码块缩进
- `core/opds.ts:184`/`:285` 条目与链接被静默截断，无 `truncated` 标记
- `core/mindmap.ts:109-128` `sanitizeMermaid` 只处理半角括号，`[`/`]`/`{`/`}`/引号未处理

### P2-7 超大文件（建议按 `architecture.md` §7.1 方向拆）
`reader/novel/NovelReader.tsx`(3554 行，约 70 个 useState 连续声明在 301-469 行) · `features/reader-shell/ReaderShell.tsx`(2042) · `reader/PdfReader.tsx`(1801) · `reader/comic/ComicScrollReader.tsx`(1333) · `components/CatalogDialog.tsx`(1187) · `reader/novel/NovelReaderChrome.tsx`(1070) · `reader/comic/ComicPagerReader.tsx`(1051) · `components/PluginSettingsSection.tsx`(1041) · `shelf-scene/ExplodedCanvas.tsx`(985) · `main/store/libraryStore.ts`(2574) · `shared/ipc.ts`(1735) · `main/index.ts`(1626)

## 6. 验收怎么跑

每改完一条：
1. `npm run typecheck`（core + desktop + tools）
2. 相关 `verify:*`（逐条跑，不要跑复合 `npm run verify`）
3. 触及真实 UI / IPC / 阅读链路时，先 `npm run qa6:prepare` 再跑对应 `qa:*`
4. 改到远程挂载相关文件加 `verify:mount` + `qa:mount`；改到文件操作加 `verify:fileops`

按改动选测试（详见 `docs/TESTING.md`）：

| 改了什么 | 跑什么 |
| --- | --- |
| 纯函数 / 解析 / 排序 / 分页 | 对应 `verify:*` |
| IPC / preload / 主进程服务 | `typecheck` + 对应 `verify:*` + 受影响 `qa:*` |
| 书架 / 格式 / 虚拟网格 | `verify:shelf-scale` `verify:v6` `verify:ui-kit` |
| 阅读器 / 自动阅读 / 翻页 | `verify:reading` `verify:autoread` `verify:direction` + 对应 `qa:*` |
| 续读页 / 大库列表 | `perf:seed` + `perf:continue`（3 轮取中位数） |
| 设置页 / 组件库 / 主题 | `verify:ui-kit` `verify:i18n` `verify:theme` |
| 数据库 / 迁移 | `verify:schema`（**必须先 `npm run sqlite:node`**） `verify:store` |

环境注意：
- `qa6:prepare` 在 Node 里跑，必须先 `npm run sqlite:node`；`qa6:small` 在 Electron 里跑，跑前再 `npm run sqlite:electron`。顺序反了报 `NODE_MODULE_VERSION` 不匹配
- Electron 窗口被遮挡会节流 rAF，测试窗口放桌面 2 并关后台节流，不要靠「多跑几次」掩盖
- `verify:scan` 用真实库要 `LUMEN_VERIFY_LIBRARY=<路径>`，默认跑会跳过

## 7. 交付

- 默认增量验证；每轮改动跑 `npm run dist:dir` 并给出 `dist\win-unpacked\Lumenprism.exe`
- 用户能看见的改动写进 `CHANGELOG.md`（Keep a Changelog 格式，顶部分「未发布」段）
- 提交信息用 Conventional Commits，冒号后用中文：`refactor: 拆分小说阅读器设置面板`
- 不提交 `data/` `fixtures/` `dist/` `out/` `.tmp/` `.arch/` `.workbuddy/` `node_modules/`；`build/` 必须入库

## 8. 已确认没问题的部分（别重复查）

主进程：`providers/localProvider.ts` 路径防护（`..`/盘符/NUL/越界全挡死，`remove` 拒删挂载根、`move` 拒覆盖）· `store/credentialStore.ts`（全走 safeStorage，不可加密时宁可不存也不落明文，日志不打内容）· `plugins/paths.ts` + `plugins/protocol.ts`（先解码再判 `..`，扩展名白名单不含 `.js/.cjs/.html`）· `plugins/sandbox.ts`（沙箱只有 module/exports/console，`codeGeneration.wasm=false`）· `plugins/apiBridge.ts` 的 `fs.*`（全过 `inside()`，AI 后端明确抛错不冒充算法）· `store/dataRoot.ts` / `cacheRoot.ts`（指针只读）· `library/scanner.ts` 暂停/放弃闸门 · `comic/comicSizeService.ts` · `security/appLockService.ts`（scrypt 加盐 + 指数退避）· `tts/ttsService.ts`（无命令注入面）· `backup/backupService.ts` 路径与校验 · `sync/webdavClient.ts` 凭据 · `ai/aiService.ts` · `ipc/shared.ts` 校验器 · `preload/index.ts`（只暴露 `window.reader`）· `ipc/window.ts`

渲染层：全量 grep 零 `fs`/`net`/`path` 导入（仅 3 处 fetch + 2 处 `new Image` 都在 `lpcomic://` / `lpcover://` 协议地址上）· 无硬编码中文（除带 `// i18n:locked` 的两处）· 定时器/监听清理成对 · 虚拟列表 key 与高度 · 图片懒加载 · 3D 书库 lazy 与降级 · 设置页 28 叶 switch 无遗漏 · `ui/focus.ts` 焦点陷阱与归还 · store 分片与扫描增量合并

core 与测试：`packages/core/src` 全量 grep 无 `node:*` / `document.` / `window.` / `localStorage` / `process.` / `require(`（`TextDecoder`/`atob`/`globalThis.Buffer` 都是 typeof 探测 + 手写最小形状，不违规）· ZIP/TAR 解析（EOCD 尾随容忍、ZIP64 extra 顺序、UTF-8 严格校验回退 GBK）· 图像增强 3 行环形缓冲 · 方向与分页互逆 · 自然排序传递性 · OPDS rel 匹配 · 测试脚本卫生（统一 `192.168.1.10` / `share` / `D:\library` / `books`，无本机路径与真实凭据）· 测试间无相互依赖

## 9. verify:* 脚本可信度（由低到高）

1. `verify-v5.ts` —— 有硬编码 `true` 的断言（:1199），架构红线类断言不可信
2. `verify-v6.ts` —— 自称「先红后绿」，`skip` 一条顶一组，失败文案把真回归和预期红混在一起；只能当开发期探针，不能当回归闸门
3. `verify-schema.ts` —— 文本比对可靠，但迁移演练可被 ABI 环境整段静默跳过且退出 0；必须先 `npm run sqlite:node`
4. `verify-auto-read.ts` —— 无 skip、覆盖 13 组，但 F-1/F-2 用 `<=` 上界、G-7 恒真；缺 NaN 页号与 pause→resume 用例
5. `verify-plugins.ts` —— G-1 正则依赖空行格式；G-2/G-5 已改成从源码推导（好实践）
6. `verify-i18n.ts` —— 无实际 skip；`M4-23`/`M4-24`/`M4-24c` 依赖 ICU 输出与弱包含判断，跨机器有抖动风险
7. `verify-core` / `verify-natural` / `verify-direction` / `verify-reading` / `verify-mount` —— 真值比较、地址统一、`verify-natural` 有传递性模糊测试，可信度最高
8. `qa-harness6.cjs` + `qa6-prepare.ts` —— PASS/FAIL/SKIP 三计数齐全、FAIL 一定非零退出、双实现互校，本仓库最严谨的一组
