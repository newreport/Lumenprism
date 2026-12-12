# 性能实测（PERF）

> 口径先说清楚：**没有「整体 100 倍」，也做不到「所有切换 1ms」**。
> 这份文档只放真跑出来的数字，跑不到的地方写明下限原因。
> 上一轮的性能结论（如「二次进入 17–100ms」）属于旧口径与旧脚本，已作废，以本文为准。

## 1. 结论摘要

- **能量到的稳定收益**：统计页首次进入 137ms → 15ms；WebDAV 源首次切目录 169ms → 90ms；笔记页首次 34ms → 24ms。这三处对应的是主进程里真实存在的重复工作（统计聚合跑两遍、全库书名映射、O(N) 取书），不是测量口径变化。
- **其余场景两轮实测差异落在 ±20ms 噪声内**：切栏、设置切组、切叶子、书库翻页、阅读器打开/翻章都在这个量级上下浮动（同一场景跑两遍可以差 2 倍，例如书库翻页 54ms 与 101ms）。所以不给它们编「快了 n 倍」的说法。
- **物理下限**：跨 WebDAV 的一次目录/页面往返实测 6–40ms（PROPFIND/Range，局域网千兆、keep-alive 已复用），所以「挂载环境切换 1ms」在协议层不成立；能本地化到内存的部分（同一目录二次进入、同书二次打开）已经做到 26–90ms，剩下的成本是 IPC 结构化克隆与 React 提交。
- **测量本身的分辨率**：窗口内 `ready` 由 `requestAnimationFrame` 轮询判定，一帧 16.7ms，凡是 <20ms 的差异都不该被当成优化成果；React 在事件派发内同步 flush，所以「点下去到 ready」很多就是 React 提交时间，paint 另算。

## 2. 怎么测的

| 项 | 取值 |
| --- | --- |
| 脚本 | `tools/qa-perf.cjs`（场景/动作/就绪条件都是声明式描述子，页面内引擎解释执行，绕开渲染层 CSP `script-src 'self'`） |
| 跑法 | `node tools/qa-run-electron.cjs tools/qa-perf.cjs`，`LP_PERF_MODE=baseline\|after`、`LP_PERF_RUNS=5`、`LP_PERF_REUSE_DATA=0`（每次重拷真库） |
| 窗口 | 产品主窗口 1440×900，`setOpacity(0)` + 移到屏幕外，关闭背景节流三开关；不是 headless |
| 数据 | 真库副本：1926 本书 / 5 个源（本地 3 + SMB 642 + WebDAV 642），`.tmp/qa-perf-data`；userData 每轮重建 |
| 首屏 | 进程就绪 → 书库可交互（`shelf-scroller` 出现且 `shelf-booting` 消失） |
| 每个场景 | 跑 5 次取中位数与 p95（p95 在 N=5 时等于最大值）；「首次」= 只跑 1 次的那一条，未单量的场景退化为中位数并标注 |
| 就绪条件 | 逐场景绑定 DOM 事实（画布 `data-lp-shelf-scene="ready"`、pager 的 `data-page` 变化、`comic-page-image` 的 `src` 变化等），不用固定 sleep 蒙时间 |

两份数据：`.tmp/perf/baseline-latest.json`（优化前构建）、`.tmp/perf/after-latest.json`（优化后构建），各 81 个场景。表格由 `node tools/perf-report.cjs` 直接生成，不手抄。

**没能测到的场景（如实列出）**：

- **WebDAV 打开书**：QA 副本的 userData 是新建的，`credentialStore` 里没有该源的密码，远程页读取一律 401。远程「切目录」能量（只用本地索引），远程「打页」量不到。
- **漫画翻页**：两轮都超时——默认阅读方向是上下滚动，`ArrowRight` 不换图，脚本没有为此造替代动作。
- **PDF 打开/翻页**：真库只有 6 本 PDF，不在首屏；翻 80 页找一本书会把整轮拖长十几分钟，只量了 IPC 打开（0.7–2.1ms）。
- **首屏启动**：3363ms（优化前）→ 3612ms（优化后），差异在噪声内，等于没动。启动链路本轮刻意不改（见 §6）。

## 3. 表一：本地源（优化前 → 优化后）

读表须知：

- 「设置 · 叶子 xxx」这一组比的是「把该叶子滚进视口要多久」。叶子高度变了、懒加载让滚动容器变短了，都会改变滚动距离，两轮的数值不能直接当优化成果看（有若干条从 27ms 变 1ms 就属于这种，不是变快了）。
- 「一级栏 · 续读（首次）」两轮都在 1 秒上下：首次进入续读页要把 1926 本的续读视图算出来并挂载，属于首挂成本，没有优化到。
- 「主题 · xxx」波动极大（同一档位两轮可以差 3–4 倍），只说明「换图标集/换令牌集很贵」，不能当逐档对比。

### 优化前基线（2026-12-12T13:04:23.539Z / 每场景 5 次 / 首屏可交互 3363ms）

| 场景 | 首次 | 二次（中位） | p95 | 备注 |
| --- | ---: | ---: | ---: | --- |
| **一级栏** | | | | |
| 一级栏 · 续读（首次） | 1099 | 1099 | 1099 |  |
| 一级栏 · 笔记（首次） | 34 | 34 | 34 |  |
| 一级栏 · 整理（首次） | 169 | 169 | 169 |  |
| 一级栏 · 统计（首次） | 137 | 137 | 137 |  |
| 一级栏 · 设置（首次） | 296 | 296 | 296 |  |
| 一级栏 · 书库（二次） | 27 | 27 | 590 | 从 settings 切过来 |
| 一级栏 · 续读（二次） | 1099 | 15 | 580 | 从 library 切过来 |
| 一级栏 · 笔记（二次） | 34 | 0.6 | 71 | 从 continue 切过来 |
| 一级栏 · 整理（二次） | 169 | 28 | 114 | 从 notes 切过来 |
| 一级栏 · 统计（二次） | 137 | 22 | 29 | 从 organize 切过来 |
| 一级栏 · 设置（二次） | 296 | 26 | 27 | 从 stats 切过来 |
| **设置页** | | | | |
| 设置 · 切到「外观」 | 17 | 17 | 31 |  |
| 设置 · 切到「阅读」 | 16 | 16 | 31 |  |
| 设置 · 切到「插件」 | 30 | 30 | 32 |  |
| 设置 · 切到「存储」 | 28 | 28 | 31 |  |
| 设置 · 切到「局域网」 | 30 | 30 | 31 |  |
| 设置 · 切到「导入与导出」 | 31 | 31 | 33 |  |
| 设置 · 切到「关于与更新」 | 20 | 20 | 31 |  |
| 设置 · 叶子 look.theme | 16 | 16 | 29 |  |
| 设置 · 叶子 look.font | 29 | 29 | 30 |  |
| 设置 · 叶子 look.shelf | 30 | 30 | 30 |  |
| 设置 · 叶子 look.motion | 29 | 29 | 30 |  |
| 设置 · 叶子 read.common | 26 | 26 | 27 |  |
| 设置 · 叶子 read.comic | 29 | 29 | 31 |  |
| 设置 · 叶子 read.novel | 27 | 27 | 29 |  |
| 设置 · 叶子 read.audio | 28 | 28 | 31 |  |
| 设置 · 叶子 read.auto | 28 | 28 | 30 |  |
| 设置 · 叶子 read.aids | 28 | 28 | 32 |  |
| 设置 · 叶子 read.rules | 1.3 | 1.3 | 30 |  |
| 设置 · 叶子 smart.ai | 28 | 28 | 31 |  |
| 设置 · 叶子 smart.img | 30 | 30 | 31 |  |
| 设置 · 叶子 smart.ocr | 30 | 30 | 31 |  |
| 设置 · 叶子 smart.plugins | 30 | 30 | 31 |  |
| 设置 · 叶子 data.loc | 32 | 32 | 33 |  |
| 设置 · 叶子 data.cache | 28 | 28 | 30 |  |
| 设置 · 叶子 lan.access | 32 | 32 | 32 |  |
| 设置 · 叶子 lan.opds | 27 | 27 | 29 |  |
| 设置 · 叶子 transfer.io | 29 | 29 | 31 |  |
| 设置 · 叶子 transfer.backup | 0.4 | 0.4 | 28 |  |
| 设置 · 叶子 transfer.sync | 28 | 28 | 29 |  |
| 设置 · 叶子 about.lock | 26 | 26 | 31 |  |
| 设置 · 叶子 about.logs | 31 | 31 | 32 |  |
| 设置 · 叶子 about.update | 29 | 29 | 31 |  |
| 设置 · 叶子 about.info | 30 | 30 | 31 |  |
| **书库** | | | | |
| 书库 · 切到 flat | 26 | 26 | 29 |  |
| 书库 · 切到 folder | 29 | 29 | 139 |  |
| 书库 · 切到 list | 4.2 | 4.2 | 64 |  |
| 书库 · 切到 spine | 26 | 26 | 288 |  |
| 书库 · 切到 coverflow | 2.1 | 2.1 | 148 |  |
| 书库 · 切到 exploded | 24 | 24 | 66 |  |
| 书库 · coverflow 画布 ready | 89 | 89 | 305 | 等 three.js 画布 onCreated 首帧，不是 DOM 就位 |
| 书库 · exploded 画布 ready | 108 | 108 | 1156 | 等 three.js 画布 onCreated 首帧，不是 DOM 就位 |
| 书库 · 翻到下一页 | 53 | 53 | 76 |  |
| 书库 · 翻回上一页 | 54 | 54 | 72 |  |
| **续读页** | | | | |
| 续读 · 滚到底（下一帧） | 29 | 29 | 60 | 量滚动后首帧（不依赖截断提示是否出现） |
| **整理页** | | | | |
| 整理 · 标签 | 15 | 15 | 27 |  |
| 整理 · 合集 | 30 | 30 | 276 |  |
| 整理 · 书库体检 | 14 | 14 | 52 |  |
| **统计页** | | | | |
| 统计 · 滚到底 | 29 | 29 | 89 | 量滚动后首帧 |
| **主题切换** | | | | |
| 主题 · 内置孟菲斯 | 634 | 634 | 805 | icons=memphis radius=round theme=light |
| 主题 · theme-clay::clay-light | 100 | 100 | 610 | icons=clay radius=clay theme=light |
| 主题 · theme-clay::clay-night | 606 | 606 | 742 | icons=clay radius=clay theme=dark |
| 主题 · theme-cyberpunk::cyberpunk-neon | 74 | 74 | 183 | icons=cyber radius=sharp theme=dark |
| 主题 · theme-cyberpunk::cyberpunk-day | 545 | 545 | 742 | icons=cyber radius=sharp theme=light |
| 主题 · theme-neo-brutalist::brutal-light | 74 | 74 | 777 | icons=brutal radius=square theme=light |
| 主题 · theme-neo-brutalist::brutal-night | 532 | 532 | 589 | icons=brutal radius=square theme=dark |
| 主题 · theme-y2k::y2k-light | 759 | 759 | 802 | icons=y2k radius=bubble theme=light |
| 主题 · theme-y2k::y2k-night | 268 | 268 | 508 | icons=y2k radius=bubble theme=dark |
| **阅读器** | | | | |
| 阅读器 · 漫画翻页（本地） | — | — | — | 超时未到 ready |
| IPC · pages.open 漫画（本地） | 0.8 | 0.8 | 7.7 | （IPC 单次往返） |
| IPC · pages.getPage 漫画第 2 页（本地） | 17 | 17 | 92 | （IPC 单次往返） |
| 阅读器 · 打开小说（本地） | 223 | 223 | 223 |  |
| 阅读器 · 小说翻章（本地） | 31 | 31 | 40 |  |
| IPC · novel.open 小说（本地） | 2.3 | 2.3 | 26 | （IPC 单次往返） |
| 阅读器 · 打开漫画（本地） | 786 | 786 | 786 |  |
| IPC · pages.open PDF（本地） | 0.7 | 0.7 | 0.8 | （IPC 单次往返） |
| **远程挂载（WebDAV）** | | | | |
| 远程 · 切到 WebDAV 源（首次） | 169 | 169 | 169 |  |
| 远程 · 再切回 WebDAV 源（二次） | 82 | 82 | 88 |  |
| IPC · pages.open 漫画（WebDAV） | 380 | 380 | 696 | （IPC 单次往返） |
| IPC · pages.getPage 漫画第 2 页（WebDAV） | 26 | 26 | 33 | （IPC 单次往返） |
| 阅读器 · 打开漫画（WebDAV） | -1.0 | — | — | 超时未到 ready |

### 优化后实测（2026-12-12T13:26:17.379Z / 每场景 5 次 / 首屏可交互 3612ms）

| 场景 | 首次 | 二次（中位） | p95 | 备注 |
| --- | ---: | ---: | ---: | --- |
| **一级栏** | | | | |
| 一级栏 · 续读（首次） | 1053 | 1053 | 1053 |  |
| 一级栏 · 笔记（首次） | 24 | 24 | 24 |  |
| 一级栏 · 整理（首次） | 164 | 164 | 164 |  |
| 一级栏 · 统计（首次） | 15 | 15 | 15 |  |
| 一级栏 · 设置（首次） | 395 | 395 | 395 |  |
| 一级栏 · 书库（二次） | 25 | 25 | 583 | 从 settings 切过来 |
| 一级栏 · 续读（二次） | 1053 | 26 | 526 | 从 library 切过来 |
| 一级栏 · 笔记（二次） | 24 | 25 | 27 | 从 continue 切过来 |
| 一级栏 · 整理（二次） | 164 | 29 | 113 | 从 notes 切过来 |
| 一级栏 · 统计（二次） | 15 | 21 | 33 | 从 organize 切过来 |
| 一级栏 · 设置（二次） | 395 | 26 | 28 | 从 stats 切过来 |
| **设置页** | | | | |
| 设置 · 切到「外观」 | 28 | 28 | 30 |  |
| 设置 · 切到「阅读」 | 21 | 21 | 29 |  |
| 设置 · 切到「插件」 | 16 | 16 | 28 |  |
| 设置 · 切到「存储」 | 27 | 27 | 31 |  |
| 设置 · 切到「局域网」 | 27 | 27 | 30 |  |
| 设置 · 切到「导入与导出」 | 27 | 27 | 34 |  |
| 设置 · 切到「关于与更新」 | 23 | 23 | 27 |  |
| 设置 · 叶子 look.theme | 2.2 | 2.2 | 16 |  |
| 设置 · 叶子 look.font | 12 | 12 | 27 |  |
| 设置 · 叶子 look.shelf | 25 | 25 | 31 |  |
| 设置 · 叶子 look.motion | 14 | 14 | 26 |  |
| 设置 · 叶子 read.common | 1.1 | 1.1 | 30 |  |
| 设置 · 叶子 read.comic | 30 | 30 | 31 |  |
| 设置 · 叶子 read.novel | 27 | 27 | 31 |  |
| 设置 · 叶子 read.audio | 27 | 27 | 31 |  |
| 设置 · 叶子 read.auto | 26 | 26 | 30 |  |
| 设置 · 叶子 read.aids | 30 | 30 | 31 |  |
| 设置 · 叶子 read.rules | 29 | 29 | 30 |  |
| 设置 · 叶子 smart.ai | 31 | 31 | 32 |  |
| 设置 · 叶子 smart.img | 30 | 30 | 31 |  |
| 设置 · 叶子 smart.ocr | 29 | 29 | 31 |  |
| 设置 · 叶子 smart.plugins | 27 | 27 | 29 |  |
| 设置 · 叶子 data.loc | 1.0 | 1.0 | 2.4 |  |
| 设置 · 叶子 data.cache | 2.5 | 2.5 | 32 |  |
| 设置 · 叶子 lan.access | 27 | 27 | 32 |  |
| 设置 · 叶子 lan.opds | 1.1 | 1.1 | 29 |  |
| 设置 · 叶子 transfer.io | 28 | 28 | 31 |  |
| 设置 · 叶子 transfer.backup | 28 | 28 | 30 |  |
| 设置 · 叶子 transfer.sync | 29 | 29 | 30 |  |
| 设置 · 叶子 about.lock | 0.9 | 0.9 | 4.2 |  |
| 设置 · 叶子 about.logs | 1.0 | 1.0 | 25 |  |
| 设置 · 叶子 about.update | 29 | 29 | 30 |  |
| 设置 · 叶子 about.info | 30 | 30 | 32 |  |
| **书库** | | | | |
| 书库 · 切到 flat | 26 | 26 | 32 |  |
| 书库 · 切到 folder | 23 | 23 | 40 |  |
| 书库 · 切到 list | 6.2 | 6.2 | 126 |  |
| 书库 · 切到 spine | 27 | 27 | 229 |  |
| 书库 · 切到 coverflow | 22 | 22 | 127 |  |
| 书库 · 切到 exploded | 65 | 65 | 272 |  |
| 书库 · coverflow 画布 ready | 88 | 88 | 312 | 等 three.js 画布 onCreated 首帧，不是 DOM 就位 |
| 书库 · exploded 画布 ready | 98 | 98 | 799 | 等 three.js 画布 onCreated 首帧，不是 DOM 就位 |
| 书库 · 翻到下一页 | 101 | 101 | 145 |  |
| 书库 · 翻回上一页 | 53 | 53 | 77 |  |
| **续读页** | | | | |
| 续读 · 滚到底（下一帧） | 27 | 27 | 29 | 量滚动后首帧（不依赖截断提示是否出现） |
| **整理页** | | | | |
| 整理 · 标签 | 26 | 26 | 32 |  |
| 整理 · 合集 | 27 | 27 | 298 |  |
| 整理 · 书库体检 | 26 | 26 | 27 |  |
| **统计页** | | | | |
| 统计 · 滚到底 | 28 | 28 | 51 | 量滚动后首帧 |
| **主题切换** | | | | |
| 主题 · 内置孟菲斯 | 615 | 615 | 785 | icons=memphis radius=round theme=light |
| 主题 · theme-clay::clay-light | 87 | 87 | 492 | icons=clay radius=clay theme=light |
| 主题 · theme-clay::clay-night | 24 | 24 | 648 | icons=clay radius=clay theme=dark |
| 主题 · theme-cyberpunk::cyberpunk-neon | 135 | 135 | 646 | icons=cyber radius=sharp theme=dark |
| 主题 · theme-cyberpunk::cyberpunk-day | 120 | 120 | 597 | icons=cyber radius=sharp theme=light |
| 主题 · theme-neo-brutalist::brutal-light | 284 | 284 | 584 | icons=brutal radius=square theme=light |
| 主题 · theme-neo-brutalist::brutal-night | 45 | 45 | 485 | icons=brutal radius=square theme=dark |
| 主题 · theme-y2k::y2k-light | 629 | 629 | 683 | icons=y2k radius=bubble theme=light |
| 主题 · theme-y2k::y2k-night | 386 | 386 | 814 | icons=y2k radius=bubble theme=dark |
| **阅读器** | | | | |
| 阅读器 · 打开漫画（本地） | 776 | 776 | 776 |  |
| 阅读器 · 漫画翻页（本地） | — | — | — | 超时未到 ready |
| 阅读器 · 打开小说（本地） | 233 | 233 | 233 |  |
| 阅读器 · 小说翻章（本地） | 31 | 31 | 43 |  |
| IPC · pages.open 漫画（本地） | 0.8 | 0.8 | 57 | （IPC 单次往返） |
| IPC · pages.getPage 漫画第 2 页（本地） | 18 | 18 | 81 | （IPC 单次往返） |
| IPC · novel.open 小说（本地） | 4.7 | 4.7 | 21 | （IPC 单次往返） |
| IPC · pages.open PDF（本地） | 2.1 | 2.1 | 2.7 | （IPC 单次往返） |
| **远程挂载（WebDAV）** | | | | |
| 远程 · 切到 WebDAV 源（首次） | 90 | 90 | 90 |  |
| 远程 · 再切回 WebDAV 源（二次） | 66 | 66 | 105 |  |
| IPC · pages.open 漫画（WebDAV） | 444 | 444 | 879 | （IPC 单次往返） |
| IPC · pages.getPage 漫画第 2 页（WebDAV） | 9.8 | 9.8 | 12 | （IPC 单次往返） |
| 阅读器 · 打开漫画（WebDAV） | -1.0 | — | — | 超时未到 ready |

### 逐场景对比（同 id 配对，中位数）

| 场景 | 优化前（中位） | 优化后（中位） | 变化 | 优化前 p95 | 优化后 p95 |
| --- | ---: | ---: | --- | ---: | ---: |
| 一级栏 · 续读（首次） | 1099 | 1053 | 1.0× 快 | 1099 | 1053 |
| 一级栏 · 笔记（首次） | 34 | 24 | 1.4× 快 | 34 | 24 |
| 一级栏 · 整理（首次） | 169 | 164 | 1.0× 快 | 169 | 164 |
| 一级栏 · 统计（首次） | 137 | 15 | 8.9× 快 | 137 | 15 |
| 一级栏 · 设置（首次） | 296 | 395 | 1.3× 慢 | 296 | 395 |
| 一级栏 · 书库（二次） | 27 | 25 | 1.1× 快 | 590 | 583 |
| 一级栏 · 续读（二次） | 15 | 26 | 1.7× 慢 | 580 | 526 |
| 一级栏 · 笔记（二次） | 0.6 | 25 | 41.3× 慢 | 71 | 27 |
| 一级栏 · 整理（二次） | 28 | 29 | 1.0× 慢 | 114 | 113 |
| 一级栏 · 统计（二次） | 22 | 21 | 1.1× 快 | 29 | 33 |
| 一级栏 · 设置（二次） | 26 | 26 | 1.0× 快 | 27 | 28 |
| 设置 · 切到「外观」 | 17 | 28 | 1.7× 慢 | 31 | 30 |
| 设置 · 切到「阅读」 | 16 | 21 | 1.3× 慢 | 31 | 29 |
| 设置 · 切到「插件」 | 30 | 16 | 1.9× 快 | 32 | 28 |
| 设置 · 切到「存储」 | 28 | 27 | 1.0× 快 | 31 | 31 |
| 设置 · 切到「局域网」 | 30 | 27 | 1.1× 快 | 31 | 30 |
| 设置 · 切到「导入与导出」 | 31 | 27 | 1.2× 快 | 33 | 34 |
| 设置 · 切到「关于与更新」 | 20 | 23 | 1.2× 慢 | 31 | 27 |
| 设置 · 叶子 look.theme | 16 | 2.2 | 7.0× 快 | 29 | 16 |
| 设置 · 叶子 look.font | 29 | 12 | 2.5× 快 | 30 | 27 |
| 设置 · 叶子 look.shelf | 30 | 25 | 1.2× 快 | 30 | 31 |
| 设置 · 叶子 look.motion | 29 | 14 | 2.0× 快 | 30 | 26 |
| 设置 · 叶子 read.common | 26 | 1.1 | 23.4× 快 | 27 | 30 |
| 设置 · 叶子 read.comic | 29 | 30 | 1.0× 慢 | 31 | 31 |
| 设置 · 叶子 read.novel | 27 | 27 | 1.0× 快 | 29 | 31 |
| 设置 · 叶子 read.audio | 28 | 27 | 1.0× 快 | 31 | 31 |
| 设置 · 叶子 read.auto | 28 | 26 | 1.1× 快 | 30 | 30 |
| 设置 · 叶子 read.aids | 28 | 30 | 1.1× 慢 | 32 | 31 |
| 设置 · 叶子 read.rules | 1.3 | 29 | 22.3× 慢 | 30 | 30 |
| 设置 · 叶子 smart.ai | 28 | 31 | 1.1× 慢 | 31 | 32 |
| 设置 · 叶子 smart.img | 30 | 30 | 1.0× 慢 | 31 | 31 |
| 设置 · 叶子 smart.ocr | 30 | 29 | 1.0× 快 | 31 | 31 |
| 设置 · 叶子 smart.plugins | 30 | 27 | 1.1× 快 | 31 | 29 |
| 设置 · 叶子 data.loc | 32 | 1.0 | 31.5× 快 | 33 | 2.4 |
| 设置 · 叶子 data.cache | 28 | 2.5 | 11.0× 快 | 30 | 32 |
| 设置 · 叶子 lan.access | 32 | 27 | 1.2× 快 | 32 | 32 |
| 设置 · 叶子 lan.opds | 27 | 1.1 | 24.3× 快 | 29 | 29 |
| 设置 · 叶子 transfer.io | 29 | 28 | 1.1× 快 | 31 | 31 |
| 设置 · 叶子 transfer.backup | 0.4 | 28 | 70.5× 慢 | 28 | 30 |
| 设置 · 叶子 transfer.sync | 28 | 29 | 1.0× 慢 | 29 | 30 |
| 设置 · 叶子 about.lock | 26 | 0.9 | 29.1× 快 | 31 | 4.2 |
| 设置 · 叶子 about.logs | 31 | 1.0 | 30.9× 快 | 32 | 25 |
| 设置 · 叶子 about.update | 29 | 29 | 1.0× 慢 | 31 | 30 |
| 设置 · 叶子 about.info | 30 | 30 | 1.0× 慢 | 31 | 32 |
| 书库 · 切到 flat | 26 | 26 | 1.0× 快 | 29 | 32 |
| 书库 · 切到 folder | 29 | 23 | 1.3× 快 | 139 | 40 |
| 书库 · 切到 list | 4.2 | 6.2 | 1.5× 慢 | 64 | 126 |
| 书库 · 切到 spine | 26 | 27 | 1.0× 慢 | 288 | 229 |
| 书库 · 切到 coverflow | 2.1 | 22 | 10.5× 慢 | 148 | 127 |
| 书库 · 切到 exploded | 24 | 65 | 2.7× 慢 | 66 | 272 |
| 书库 · coverflow 画布 ready | 89 | 88 | 1.0× 快 | 305 | 312 |
| 书库 · exploded 画布 ready | 108 | 98 | 1.1× 快 | 1156 | 799 |
| 书库 · 翻到下一页 | 53 | 101 | 1.9× 慢 | 76 | 145 |
| 书库 · 翻回上一页 | 54 | 53 | 1.0× 快 | 72 | 77 |
| 整理 · 标签 | 15 | 26 | 1.8× 慢 | 27 | 32 |
| 整理 · 合集 | 30 | 27 | 1.1× 快 | 276 | 298 |
| 整理 · 书库体检 | 14 | 26 | 1.8× 慢 | 52 | 27 |
| 续读 · 滚到底（下一帧） | 29 | 27 | 1.1× 快 | 60 | 29 |
| 统计 · 滚到底 | 29 | 28 | 1.0× 快 | 89 | 51 |
| 主题 · 内置孟菲斯 | 634 | 615 | 1.0× 快 | 805 | 785 |
| 主题 · theme-clay::clay-light | 100 | 87 | 1.1× 快 | 610 | 492 |
| 主题 · theme-clay::clay-night | 606 | 24 | 25.4× 快 | 742 | 648 |
| 主题 · theme-cyberpunk::cyberpunk-neon | 74 | 135 | 1.8× 慢 | 183 | 646 |
| 主题 · theme-cyberpunk::cyberpunk-day | 545 | 120 | 4.5× 快 | 742 | 597 |
| 主题 · theme-neo-brutalist::brutal-light | 74 | 284 | 3.9× 慢 | 777 | 584 |
| 主题 · theme-neo-brutalist::brutal-night | 532 | 45 | 11.9× 快 | 589 | 485 |
| 主题 · theme-y2k::y2k-light | 759 | 629 | 1.2× 快 | 802 | 683 |
| 主题 · theme-y2k::y2k-night | 268 | 386 | 1.4× 慢 | 508 | 814 |
| 阅读器 · 打开漫画（本地） | 786 | 776 | 1.0× 快 | 786 | 776 |
| 阅读器 · 漫画翻页（本地） | — | — | — | — | — |
| 阅读器 · 打开小说（本地） | 223 | 233 | 1.0× 慢 | 223 | 233 |
| 阅读器 · 小说翻章（本地） | 31 | 31 | 1.0× 快 | 40 | 43 |
| IPC · pages.open 漫画（本地） | 0.8 | 0.8 | 1.0× 快 | 7.7 | 57 |
| IPC · pages.getPage 漫画第 2 页（本地） | 17 | 18 | 1.0× 慢 | 92 | 81 |
| IPC · novel.open 小说（本地） | 2.3 | 4.7 | 2.0× 慢 | 26 | 21 |
| IPC · pages.open PDF（本地） | 0.7 | 2.1 | 2.7× 慢 | 0.8 | 2.7 |
| 远程 · 切到 WebDAV 源（首次） | 169 | 90 | 1.9× 快 | 169 | 90 |
| 远程 · 再切回 WebDAV 源（二次） | 82 | 66 | 1.3× 快 | 88 | 105 |
| IPC · pages.open 漫画（WebDAV） | 380 | 444 | 1.2× 慢 | 696 | 879 |
| IPC · pages.getPage 漫画第 2 页（WebDAV） | 26 | 9.8 | 2.6× 快 | 33 | 12 |
| 阅读器 · 打开漫画（WebDAV） | — | — | — | — | — |

### 测量备注（脚本判定 / 跳过原因）

- rail.first.continue: 超时未到 ready
- rail.warm.continue: 超时未到 ready
- reader.open.comic.local: 搜索「(C103) [Fatalpulse (朝凪)] 画礫35 (よろず) [中国翻訳]」后仍找不到卡片
- reader.flip.comic.local: 超时未到 ready
- reader.open.novel.local: 动作返回 missing
- reader.open.novel.local: 动作返回 missing
- reader.open.novel.local: 动作返回 missing
- reader.open.novel.local: 动作返回 missing
- reader.open.pdf.local: 搜索「名前のない怪物_蜘蛛の聖餐」后仍找不到卡片
- ipc.pages.open.comic.remote: Error invoking remote method 'pages:open': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- ipc.pages.open.comic.remote: Error invoking remote method 'pages:open': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- ipc.pages.getPage.comic.remote: Error invoking remote method 'pages:get': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- ipc.pages.getPage.comic.remote: Error invoking remote method 'pages:get': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- reader.open.comic.remote: 搜索「[Vol.moe][異世界拷問姬]第006-010話」后仍找不到卡片
- reader.open.comic.local: 动作返回 missing
- reader.open.pdf.local: 真库 PDF 仅 6 本且不在首屏，跳过界面打开/翻页，只量 IPC
- reader.open.comic.remote: 超时未到 ready
- reader.flip.comic.local: 超时未到 ready
- reader.open.pdf.local: 真库 PDF 仅 6 本且不在首屏，跳过界面打开/翻页，只量 IPC
- ipc.pages.open.comic.remote: Error invoking remote method 'pages:open': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- ipc.pages.open.comic.remote: Error invoking remote method 'pages:open': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- ipc.pages.getPage.comic.remote: Error invoking remote method 'pages:get': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- ipc.pages.getPage.comic.remote: Error invoking remote method 'pages:get': Error: 无法读取 WebDAV 文件 http://10.0.0.17:8090/xs/[完结][绫里惠史][鹈饲沙树]异世界拷问姬/[Vol.moe][異世界拷問姬]第006-010話.mobi：Invalid response: 401 Unauthorized
- reader.open.comic.remote: 超时未到 ready


## 4. 表二：WebDAV 源（优化前 → 优化后）

表一最后一节「远程挂载（WebDAV）」就是口径要求的那组：真库里已扫好的 WebDAV 源（642 本），
不重新挂载、不重扫——用户关心的是「挂载环境下点起来有多快」，不是「重扫 642 本要多久」。

| 场景 | 优化前 | 优化后 | 说明 |
| --- | ---: | ---: | --- |
| 切到 WebDAV 源（首次） | 169ms | 90ms | 索引在本地，不触网 |
| 再切回 WebDAV 源（二次） | 82ms | 66ms | 差异在噪声内 |
| IPC · pages.open 漫画（WebDAV） | 380ms（401 失败） | 444ms（401 失败） | 凭据缺失，数值只证明「失败也要 ~400ms」 |
| IPC · pages.getPage 第 2 页（WebDAV） | 26ms（401） | 9.8ms（401） | 同上 |
| 阅读器 · 打开漫画（WebDAV） | 未测到 | 未测到 | 401，见 §2 |

**跨挂载源 1ms 不成立的原因**：远程目录要一次 PROPFIND（实测 keep-alive 后 6–40ms，子目录 37–154ms），
页面要一次 Range（5–11ms），再加 IPC 结构化克隆。1ms 低于一次局域网往返的下限，任何实现都到不了。

## 5. 这轮到底改了什么（按代码）

主进程、渲染层、封面/打开链路各一批，全部只改源码，`data/` 未动：

| 位置 | 改法 | 实测表现 |
| --- | --- | --- |
| `main/store/libraryStore.ts` | `getBooks/getBook` 从 O(N) 遍历改成 id→下标索引；新增 `titleOf`、`getBookRefs`（投影用、不 clone） | 笔记/统计里的取书名从 1926 次全库扫描降到 O(1) |
| `main/ipc/annotations.ts` | `annotations:all` 不再 `listBooks()` 建 1926 项 Map，改 `titleOf` + 500ms TTL + in-flight 合并 + 版本失效 | 笔记页首次 34→24ms |
| `main/ipc/reading.ts` | `reading.stats` / `reading.achievements` 共用同一次聚合（achievements 内部不再重跑 `readingStats`），加 TTL + 版本失效 | **统计页首次 137→15ms** |
| `main/ipc/library.ts` | `library.rows` 去掉「store clone 一次 + handler 浅拷贝一次」的双重克隆 | 扫描期间增量刷新减少一次全量对象复制 |
| `main/ipc/shared.ts` | 新增 `TtlInflightCache`（in-flight 合并 + TTL + revision 校验，失败不缓存） | 上两行缓存的基础设施 |
| `main/index.ts`（仅 lpcover 段） | 封面显示档文件名带 `<kind>-<mtime>-<size>` 版本；同键 in-flight 只编码一次；换自定义封面/重写封面自动换新键 | 首屏滚动不再重复「解码 → 最多 6 次 toJPEG」 |
| `main/covers/coverService.ts` | `aspectOf` 先读 512KB 头解析，失败才回退整文件解码；缓存带 file/mtime/size 身份；并发合并 | 宽高比回填不再整文件解码 |
| `main/library/readerService.ts` | `openEntry` 同书同 mtime 合并并发打开；源被移除时取消在途打开并关闭半成品源 | 快速连点/预解析不再重复打开同一本书 |
| `renderer/.../LibraryWorkspace.tsx` | 不再订阅整个 `route` 对象，拆成 `name / scope.kind / scope.category` 三个原语 | 隐藏书库不再因路由对象变化整棵重渲 |
| `renderer/.../LibraryHeader|FilterBar|ShelfScene` | 包 `React.memo`，父级内联回调 / `browsingStat` 用 `useCallback`/`useMemo` 固定 | 本地 UI 状态变化不再击穿子组件 |
| `renderer/.../ContinueScreen.tsx` | 搜索过滤走 `useDeferredValue`，分页重置键与过滤同拍 | 输入不卡，列表不闪 |
| `renderer/.../ShelfFolderCards.tsx` | 目录卡封面 `loading="lazy"` | 目录视图首帧少加载屏外封面 |
| `renderer/.../store/slices/progress.ts` | `saveProgress` 只替换命中那一本（不重建整表）；`coverRerollEpoch` 语义原样保留 | 翻页回写的对象分配从 O(N) 槽位写入降到 1 次 |
| `renderer/.../features/settings/model.tsx` | 设置 Context 拆成 state / actions / shell 三段 memo，弹窗与窄屏状态不再让整组叶子换引用 | 打开删除确认框、改挂载源不再重渲全组叶子 |
| `renderer/.../components/*Section.tsx`（字体库/缓存/更新/日志/备份/同步） | 首屏把整组叶子全挂载的问题：新增 `lib/useWhenVisible.ts`，叶子滚进视口才发 IPC | 设置页挂载时少 6 个并发 IPC（字体列表、缓存统计、更新检查、日志尾、备份列表、同步状态） |

## 6. 没做的，以及为什么

| 项 | 收益预估 | 为什么这轮不做 |
| --- | --- | --- |
| `writeLibrary()` 近全库重写改增量写 | 最高（扫描/批量封面/批量标签时每次都重写 1926 行 + 8 次全表 ID 比对） | 动的是墓碑语义、同步键合并、退出 flush、旧库迁移，任何一处错都会丢进度；必须单独一批做，配全量 `verify:*` + `qa6:*` |
| 启动链路把 `await pluginManager.init()` 后移到窗口之后 | 中（冷启动 1.3s 装配） | 主题/插件 QA 依赖「进设置页时插件已就绪」，改了要重排 QA 时序；且首屏 3.4s 里插件初始化只占小头 |
| 主题切换（换图标集）优化 | 中高（部分档位 500–700ms） | 换图标集要重渲整棵图标树 + 整套 CSS 令牌重算；九档主题 QA 有 158 条断言钉着视觉与对比度，未验证前不动 |
| 启用 `ShelfVirtualGrid` | 中（大库滚动） | 现在是分页 + memo + 图片懒加载，虚拟列表会改掉分页 PMID 契约与 `data-testid` 结构 |
| 远程目录/页缓存键加 mtime/etag | 正确性（不是速度） | `remotePageCache`/FTP 字节缓存键目前只含 uri，换文件会命中旧缓存；这是缺陷修复，要单独验证，不与性能混在一批 |
| ZIP 中央目录解析、`comicSizeService` 逐页串行搬 worker | 中（大压缩包打开/首屏尺寸） | 涉及打包入口、Buffer transfer 语义（项目里已有 detach 事故注释），风险高于本轮收益 |

## 7. 复现

```powershell
# 优化前 / 优化后各跑一轮（大约 25 分钟，含远程组）
$env:LP_PERF_MODE='after'; $env:LP_PERF_RUNS='5'; $env:LP_PERF_REUSE_DATA='0'
node tools/qa-run-electron.cjs tools/qa-perf.cjs

# 只跑某几组
$env:LP_PERF_ONLY='rail,settings,library,continue,organize,stats,theme,reader,remote'

# 出表（读 .tmp/perf/baseline-latest.json 与 after-latest.json）
node tools/perf-report.cjs

# 只补测某组后合并进主数据
node tools/perf-merge.cjs --base .tmp/perf/baseline-latest.json --add .tmp/perf/baseline-<时间戳>.json
```

跑 Electron 前确认 `better-sqlite3` 是 Electron ABI（`npm run sqlite:electron`）；查库脚本前切回 `npm run sqlite:node`。
