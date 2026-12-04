# Lumenprism v6 技术架构方案（棱光 · 阅读）

> 作者：高见远（架构师）｜日期：2026-11-20｜范围：v6 增量 12 条需求
> 本文所有结论**均有代码依据**，实测项标注了复现方式与输出。
> 与产品 PRD 并读使用：PRD 说「要什么」，本文说「怎么做、代价是什么、哪里有雷」。

---

## 〇、给工程师的三句话

1. **v6 不用改 `library.json`**。目录统计走渲染时实时聚合、MD5 走独立 `hashes.json`、阅读偏好走 `settings.json`。schema 保持 v5 → **零数据迁移风险**。
2. **先修地基，再加功能**。我实测发现**四个已存在的严重缺陷**（自动合集恒为空、标签筛选污染合集视图、远程源删不了目录型漫画、移除挂载源后合集留悬空引用）和一个**阻断性缺陷**。它们不修，v6 的新功能建在沙上。
3. **插件系统是本期最大风险**，但它**不阻塞 M1–M4**。插件任务全部排在最后，且已给出可直接执行的接口清单。

> **本轮（第十二轮）新增的两条硬结论**：
> - **自动合集的重算入口统一放在 `LibraryStore` 内部**（改签名取全库 + dirty 标志 + 读边界触发），**不要**在 `scanner.ts` 里接一行 —— 实测证明那样会**抹掉其它源的成员**（§4.15）。
> - **插件代码一律不进渲染层，CSP 的 `script-src` 不放开 `file:`** —— 实测证明 dev 模式下 `file:` 加载必挂，加白名单也救不回；插件资源改走自建 `lpplugin://` 协议（§2.10）。

---

## 一、架构总览

### 1.1 v6 引入的模块与三层归属

| 模块 | 层 | 位置 | 依赖 |
|---|---|---|---|
| `shared/i18n` | 三方共用 | `apps/desktop/src/shared/i18n/` | 无（纯 TS + JSON） |
| `shared/pluginApi` | 三方共用 | `apps/desktop/src/shared/pluginApi/` | 无（纯类型 + 文档 schema） |
| `main/plugins/*` | 主进程 | `apps/desktop/src/main/plugins/` | `LibraryStore`、`FileSystemProvider` |
| `renderer/plugins/*` | 渲染进程 | `apps/desktop/src/renderer/src/plugins/` | React、`shared/pluginApi` |
| `core/util/hash` | 纯 TS 内核 | `packages/core/src/util/hash.ts` | 无（零 Node） |
| `core/util/dedupe` | 纯 TS 内核 | `packages/core/src/util/dedupe.ts` | 无（纯算法，可被 verify 直接断言） |
| `core/util/readingOrder` | 纯 TS 内核 | `packages/core/src/util/readingOrder.ts` | 无（序列计算纯函数） |

**分层纪律（沿用现有铁律）**：`packages/core` 保持「零 DOM、零 Node、零 Electron」。所有可被 `verify-*.ts` 直接断言的**算法**（排序、查重相似度、序列计算、MD5 包装）一律下沉到 core；**能力**（读文件、算哈希缓存、跑 wasm）留在主进程；**呈现**留在渲染层。

### 1.2 v6 架构总览图

```mermaid
graph TB
  subgraph CORE["packages/core —— 纯 TS 内核（零 DOM / 零 Node / 零 Electron）"]
    CT["types.ts<br/>领域契约 + v6 新字段"]
    CS["util/shelfSort.ts<br/>排序（已有）"]
    CH["util/hash.ts ★新<br/>MD5 包装 / 缓存键"]
    CD["util/dedupe.py ★新<br/>查重算法：名字相似度 / P数重叠 / 作者重叠"]
    CR["util/readingOrder.ts ★新<br/>跨书序列 / 方向语义"]
    CV["viewer/viewerKernel.ts<br/>阅读状态机"]
  end

  subgraph MAIN["apps/desktop/src/main —— 主进程（Node 能力）"]
    MP["plugins/registry.ts ★新<br/>发现 / 加载 / 卸载 / 状态"]
    MS["plugins/sandbox.ts ★新<br/>node:vm 沙箱（D1 轻量域，CJS）<br/>注入 context.core"]
    MW["plugins/workerHost.ts ★新<br/>utilityProcess（D2 重计算域）"]
    MA["plugins/hostApi.ts ★新<br/>注入给插件的 api"]
    MD["plugins/docs.ts ★新<br/>文档页生成"]
    LP["main/protocols.ts ★新<br/>lpplugin:// 插件资源协议"]
    LS["store/libraryStore.ts<br/>schema v5（不变）<br/>★统一重算入口"]
    HH["store/hashStore.ts ★新<br/>hashes.json 独立缓存"]
    SS["store/settingsStore.ts<br/>升 v2：locale/zoom/direction"]
    SC["library/scanner.ts<br/>不改（重算由 store 内部触发）"]
  end

  subgraph SHARED["apps/desktop/src/shared —— 三方共用"]
    SI["i18n/ ★新<br/>t() / locale / 插值 / 复数"]
    SP["pluginApi/ ★新<br/>插件契约类型 + 文档 schema"]
    IPC2["ipc.ts<br/>+ plugins:* 通道"]
  end

  subgraph REND["apps/desktop/src/renderer —— 渲染进程"]
    RI["plugins/PluginHost.tsx ★新<br/>声明式 UI 宿主"]
    RW["plugins/widgets.tsx ★新<br/>内置控件集"]
    RS["store/appStore.ts<br/>+ locale / reader 偏好"]
    SH["书架：多样式 / 目录统计 / 分组折叠"]
    RD["阅读器：跨书连续 / 方向 / 缩放控件"]
    NO["不加载任何插件代码<br/>（CSP 不放开 file:）"]
    D0["D0 声明式域<br/>只贡献设置/面板/文档"]
  end

  CT --> CS
  CT --> CH
  CT --> CD
  CT --> CR
  CV --> CR
  MP --> D0
  MP --> MS
  MP --> MW
  MP --> MA
  MP --> MD
  MP --> LP
  MA --> LS
  MA --> HH
  MA --> CH
  MA --> CD
  SC --> LS
  LS -.->|"★统一重算：写侧置脏 → 读边界重算"| LS
  LS --> HH
  SP --> MP
  SP --> RI
  SP --> MA
  SI --> MA
  SI --> RI
  SI --> RS
  IPC2 --> MP
  MP -->|"声明式 WidgetSchema<br/>（无代码）"| RI
  RI --> RW
  RI --> NO
  LP -->|"插件图标/图片"| RI
  RD --> CR
  SH --> CD
```

### 1.3 关键结论速览

| # | 结论 | 依据 |
|---|---|---|
| 1 | **`library.json` 不升版本**，保持 v5 | 目录统计实时聚合、MD5 独立文件、阅读偏好进 settings.json，三者都不需要新字段 |
| 2 | **目录统计渲染时实时聚合**（0.905 ms/次 @4214 本） | 实测 `.tmp/verify-v6-probe.ts` |
| 3 | **MD5 落独立 `hashes.json`**，不进扫描流程 | MD5 要读全文件，4214 本实时算不可接受 |
| 4 | **`refreshAutoCollections` 是死代码 → 自动合集恒为空** | grep 无调用点 + store 级实测 |
| 5 | **标签/合集互串 = `activeTag` 跨视图残留**（不是 React 状态复用） | 真实 `App.tsx` 在 jsdom 的渲染级复现 |
| 6 | **插件不能直接 import core**（core 被内联进 `out/main/index.js`） | 实测 `out/main/index.js` 无 `require("@reader/core")` |
| 7 | **插件两级隔离**：`node:vm`（轻）+ `utilityProcess`（重） | `vm2` 已废弃、`isolated-vm` 有 ABI 风险（README 已记录 better-sqlite3 同类坑） |
| 8 | **插件 UI 用声明式描述**，不让插件注入 JSX | 插件是第三方代码，注入 JSX = 任意代码执行 |
| 9 | **插件逻辑一律在主进程，渲染层不加载任何插件代码** | 实测：渲染层 `import('file://')` 在 **dev 模式必挂**，加 `file:` 白名单也救不回（§2.10） |
| 10 | **L1 插件入口必须是 CommonJS**（`index.cjs`），不能用 ESM | 实测：Electron 33 的 `vm.SourceTextModule` 是 `undefined`，`vm.Script` 跑不了 `import` |
| 11 | **自动合集重算入口统一在 `LibraryStore` 内部**（读边界触发），不是每个调用点各写一遍 | 实测：给 `refreshAutoCollections` 传「本次扫描的子集」会**抹掉其它源的成员**（§4.15） |

---

## 二、插件系统详细设计（本期最大风险项）

### 2.1 插件形态选型：进程归属决策表

插件能力分布：**主进程插件（Node 能力）** vs **渲染进程插件（DOM/UI 能力）**。

| 需求场景 | 必需能力 | 进程 | 理由 |
|---|---|---|---|
| **查重 · MD5 比对** | 读文件全字节、`crypto` 哈希、遍历 4214 本书 | **主进程** | 渲染层没有 `fs`；IPC 传字节是 4GB 级别的往返 |
| **查重 · 名字相似度 / P 数重叠 / 作者重叠** | 纯算法 + 书库元数据 | **主进程**（算法下沉 core） | 算法是纯函数，放 core 可被 `verify` 直接断言 |
| **查重 · 结果 UI（哪些是重复、哪些保留）** | 渲染列表 / 批量操作 | **渲染进程** | DOM 呈现 |
| **画质优化 waifu2 · 算图** | wasm / 图像处理、CPU 密集 | **主进程独立子进程**（`utilityProcess`） | wasm 运行时在 Node 侧；CPU 密集不能阻塞主进程（否则 IPC 全卡） |
| **画质优化 · 阅读时调节**（缩放/强度/开关） | UI 控件 + 触发算图 | **渲染进程**（控件）+ **主进程**（算） | 混合：声明式 UI 在渲染侧，计算在 worker |
| **小说类插件 · 解析/改写正文** | 读文本、切章 | **主进程** | 文本在主进程侧解析（`NovelService`） |
| **小说类插件 · 面板 UI** | DOM | **渲染进程** | 同上 |

**结论**：插件**同时有两端**，但形态是「**一个插件 = 主进程逻辑 + 声明式 UI 描述**」，不是「两份插件」。

```
插件目录/
  plugin.json         ← manifest（声明 type: comic|novel、入口、权限、UI 贡献）
  index.cjs           ← 主进程逻辑（CommonJS 工厂，宿主注入 api）
  ui.json             ← 可选：声明式 UI 描述（也可内嵌在 manifest 里）
  docs/README.md      ← 可选：插件自带文档（宿主渲染）
```

**关键约束**：`type: 'comic' | 'novel'` 决定插件的 UI 挂载点（漫画阅读器工具条 / 小说阅读器侧栏），**主进程逻辑对两者一视同仁**。

### 2.2 能否让插件 import 项目的 core？

**实测事实**（关键）：

```
$ npx electron-vite build   # apps/desktop
out/main/index.js  268.23 kB
$ grep -o 'require("@reader/core")' out/main/index.js   → 无输出
$ grep -c "natCompare\|permilleFromPage" out/main/index.js → 15
```

→ **`packages/core` 被 electron-vite 内联进了 `out/main/index.js`**（`electron.vite.config.ts:9` 的 `externalizeDepsPlugin({ exclude: ['@reader/core'] })`）。渲染层同理内联（`out/renderer/assets/index-*.js` 里也有 8 处）。

**结论：插件无法 `require('@reader/core')` —— 那个模块在运行时根本不存在。**

三种方案对比：

| 方案 | 做法 | 优点 | 缺点 | 裁决 |
|---|---|---|---|---|
| **(a) 插件 bundle 自己的 core 副本** | 插件用 esbuild 把 core 打包进去 | 插件自洽 | **core 副本 × N 份**（core + fflate 约 0.86 MiB/插件）；**版本漂移**（core 升级后老插件行为不一致，且无法察觉） | ❌ |
| **(b) preload / contextBridge 暴露 API** | 渲染层插件走 `window.reader.*` | 渲染侧可行 | **主进程插件用不了**（主进程没有 contextBridge）；能力受限 | ⚠️ 仅作渲染侧补充 |
| **(c) 把 core 抽成独立可 require 的产物** | core 出 `dist/index.cjs`，main 与插件都 `require` | 单一实现、无漂移 | 需改 core 打包形态 + `packages/core/package.json` 的 `main`/`exports` + electron-builder 行为 → **影响现有构建链** | ✅ **推荐，但排 P1** |
| **(d) 宿主注入（dependency injection）** | 插件入口是工厂函数 `module.exports = (api) => ({...})`，宿主把 core 能力包进 `api.core.*` 注入 | **零构建改动**；契约显式可控；能力可审计（按权限裁剪） | 插件不能自由 import core，只能用 `api` 暴露的 | ✅ **v6 必做** |

**最终裁决：v6 采用 (d) 为主线，(c) 作为 v6.1 的可选增强。**

理由：
- (c) 要改 `packages/core/package.json` 的 `main` 指向 `dist/index.cjs`，意味着 core **不再被内联** → 主进程变成 `require('@reader/core')` → 运行时依赖 → electron-builder 的 `files` 规则与 asar 内 TS 源码处理都要重新验证。README 与 `docs/BUILD.md` 都明确记录了「core 已被内联」这一事实，改动属于**构建链变更**，风险面远超插件本身。
- (d) 把「插件能用 core 的哪些能力」变成**一份可版本化、可审计、可按权限裁剪的 API 契约**，这本来就是插件系统该有的形状。
- 插件作者若确实需要 core 的某个纯函数，v6.1 走 (c) 后即可自由 import；v6 期间用 `api.core.*` 覆盖同等需求（我已把常用能力列入清单）。

**`api.core` 需要覆盖的 core 能力（v6 必做）**：

```ts
export interface PluginCoreApi {
  /** 自然序比较（排序 tie-break 用） */
  natCompare(a: string, b: string): number
  /** 书架排序（纯函数） */
  sortBooks(books: BookItem[], sort: ShelfSortKey, dir: SortDirection, groupKeyOf: (b: BookItem) => string): BookItem[]
  /** 字节 → MD5 hex（宿主注入 crypto，插件只拿到纯函数） */
  md5(bytes: Uint8Array): string
  /** 查重相似度：名字 / 页数 / 作者 */
  dedupe: {
    nameSimilarity(a: string, b: string): number
    pageOverlap(a: number, b: number): number
    authorMatch(a: string | null, b: string | null): boolean
    /** 组合判定：返回 0..1 的相似度 */
    similarity(a: BookItem, b: BookItem, opts?: DedupeOptions): number
  }
  /** 跨书阅读序列 */
  readingOrder: {
    nextInSequence(sequence: BookItem[], currentId: string): BookItem | null
    prevInSequence(sequence: BookItem[], currentId: string): BookItem | null
  }
}
```

### 2.3 安全沙箱：插件是第三方代码

**先说结论：Electron 33 的渲染层（`nodeIntegration: false` + `contextIsolation: true`）**不能**直接跑任意插件代码** —— 渲染层插件只有 Node 能力等于零，所以插件 UI 必须是**声明式**（见 2.6）。

**主进程插件怎么防止它搞坏数据？** 分两级：

#### L1 轻量插件（查重、UI 扩展）→ `node:vm` 沙箱

| 方案 | 可用性（Electron 33 / Node 20） | 风险 |
|---|---|---|
| `vm2` | ❌ 不推荐。作者已声明不再维护，历史 CVE 密集（逃逸）。**不要引入** |
| `isolated-vm` | ⚠️ 原生模块，需按 Electron 33 的 ABI 重编译。README 已记录 `better-sqlite3` 同类坑（「只在用户机器上炸」）。**不引入** |
| Node 内置 `node:vm` | ✅ 可用 | **官方明确说明它不是安全边界**（`vm` 文档：「不是安全机制」） |
| **`utilityProcess`（Electron 33 内置）** | ✅ 可用 | 进程级真隔离 |

**裁决：L1 用 `node:vm` + 能力白名单（不注入 `require`/`process`/`fs`）+ 严格错误隔离；L2 用 `utilityProcess` 进程级隔离。**

`node:vm` 的正确用法（很多项目用错）：

```ts
// plugins/sandbox.ts
import vm from 'node:vm'

export function loadInSandbox(code: string, api: PluginHostApi, timeoutMs = 5000): PluginModule {
  // ① 全新 context：**不继承** process / require / Buffer / global
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false }   // 禁 eval / new Function
  })
  // ② 只注入被授权的能力；插件拿不到 require
  context['api'] = api
  context['console'] = safeConsole(pluginId)
  context['module'] = { exports: {} }
  context['exports'] = context['module']
  // ③ 超时保护：同步死循环不能拖死主进程
  const script = new vm.Script(code, { filename: `${pluginId}/index.cjs` })
  script.runInContext(context, { timeout: timeoutMs })
  return context['module']['exports']
}
```

**必须一起做的四件事**（缺一不可）：
1. **不注入 `require`** —— 插件拿不到 `fs`/`child_process`，无法读任意文件、无法起进程。
2. **`codeGeneration: { strings: false, wasm: false }`** —— 禁掉 `eval`/`new Function`，堵死「从字符串构造代码」的逃逸路径。
3. **`timeout`** —— `runInContext` 的同步超时（默认 5000ms）。**异步插件另加 Promise 超时**（`vm` 的 timeout 管不到异步）。
4. **能力按权限裁剪** —— `api` 的组装依据 manifest 的 `permissions`，未声明就不给。**不给 = 插件里是 `undefined`，调用即抛**，而不是抛宿主内部错误。

> ⚠️ **`node:vm` 不是真沙箱**。它防的是「插件手滑搞坏数据」，不是「恶意插件」。真正的第三方安全边界只有进程隔离。**因此文档页与设置页必须明示：插件与用户数据同信任域。** 若要支持不可信插件，只能全部走 L2。

#### L2 重计算插件（waifu2 画质优化）→ `utilityProcess` 独立进程

waifu2x 需要 wasm 运行时（`node_modules` **无任何 wasm 运行时**，实测确认）。三条路：

| 路线 | 做法 | 裁决 |
|---|---|---|
| (i) 插件自带 wasm + 宿主跑 | 插件 bundle 里带 `.wasm`，主进程 `WebAssembly.instantiate` | ⚠️ 主进程跑 wasm 会阻塞事件循环 → 卡住整个 IPC |
| (ii) **插件自带 wasm + `utilityProcess` 跑** | 插件 spawn 一个 Electron utilityProcess 执行 wasm 算图，主进程只做消息转发 | ✅ **推荐** |
| (iii) 插件调外部 CLI / 本地 HTTP 服务 | 插件自己起进程 | ⚠️ 需要用户装外部依赖，体验割裂；且引入端口/防火墙问题 |

**裁决：(ii)**。`utilityProcess` 是 Electron 33 内置的、**不继承 Node 主进程上下文**的轻量子进程，适合跑 wasm / 重 CPU 任务；宿主可 `kill()` 它、设超时、限制内存。

**沙箱与隔离策略总结**：

| 威胁 | L1（vm） | L2（utilityProcess） |
|---|---|---|
| 读用户任意文件 | ✅ 做不到（无 `require`/`fs`） | ✅ 做不到（除非插件自带 fs 权限，那要显式声明） |
| 改坏书库 | ✅ 只能通过 `api.library.*`，且受权限声明约束 | ✅ 同左 |
| 死循环卡死应用 | ✅ `timeout` 兜住 | ✅ 宿主可 kill |
| 内存爆炸 | ❌ 共享主进程堆 | ✅ 独立进程，可 kill |
| 恶意逃逸 | ❌ `vm` 不是安全边界 | ✅ 进程边界（真隔离） |
| 一个插件崩了带崩应用 | ✅ try/catch + 隔离注册 | ✅ 进程退出不影响宿主 |

### 2.4 插件清单格式（`plugin.json` manifest）

```jsonc
{
  // ── 身份 ────────────────────────────────────────────────
  "id": "lumenprism.dedupe",          // 反向域名式，全局唯一；目录名必须等于此值
  "name": { "zh-Hans": "查重", "en": "Duplicate Finder", "ja": "重複チェック" },
  "version": "1.0.0",                 // semver
  "apiVersion": 1,                    // 插件 API 主版本；与宿主不匹配则拒绝加载
  "type": "comic",                    // comic | novel —— 决定 UI 挂载点
  "description": { "zh-Hans": "找出重复漫画" },
  "author": "someone",
  "homepage": "https://…",            // 可选
  "icon": "icon.svg",                 // 可选，相对插件目录

  // ── 入口 ────────────────────────────────────────────────
  "main": "index.cjs",                // 主进程逻辑入口（CommonJS 工厂）
  "ui": "ui.json",                    // 可选：声明式 UI 描述
  "docs": "docs",                     // 可选：文档目录（Markdown）

  // ── 权限（最小声明原则；未声明 = 未授权）──────────────
  "permissions": [
    "library.read",                   // 读书目
    "library.write",                  // 改标签/作者/系列
    "hash.read",                      // 读/算 MD5（走 hashes.json 缓存）
    "fs.read:self",                   // 读插件自己目录
    "fs.write:self",                  // 写插件自己目录（配置/缓存）
    "image.decode",                   // 解码图片尺寸
    "image.encode",                   // JPEG 编码
    "net.fetch",                      // 允许 fetch 外部 URL（默认不给）
    "worker.spawn"                    // 允许起 utilityProcess（L2）
  ],

  // ── UI 贡献（声明式，宿主渲染）───────────────────────────
  "contributes": {
    "readerTools": [
      { "id": "dedupe.scan", "title": { "zh-Hans": "查重" }, "icon": "scan",
        "command": "dedupe.scan", "placement": "footer" }
    ],
    "panels": [
      { "id": "dedupe.panel", "title": { "zh-Hans": "查重结果" },
        "placement": "right", "command": "dedupe.panelData" }
    ],
    "settings": [
      { "id": "dedupe.threshold", "type": "number", "default": 0.9,
        "min": 0.5, "max": 1, "step": 0.01,
        "title": { "zh-Hans": "相似度阈值" } },
      { "id": "dedupe.mode", "type": "select", "default": "md5",
        "options": [
          { "value": "md5", "label": { "zh-Hans": "MD5 精确" } },
          { "value": "fuzzy", "label": { "zh-Hans": "模糊匹配" } }
        ],
        "title": { "zh-Hans": "判定方式" } }
    ]
  }
}
```

**校验规则（加载前必过，`manifest.ts`）**：
1. `id` 必须匹配 `/^[a-z0-9][a-z0-9.-]{1,63}$/`，且**目录名 === id**（防止路径穿越与同名歧义）。
2. `apiVersion` 必须 ≤ 宿主支持的版本，且 ≥ 宿主的最低支持版本（向后兼容窗口）。
3. `type` ∈ {`comic`, `novel`}。
4. `main` 必须是**相对路径**，解析后必须落在插件目录内（`path.resolve` 后校验前缀）。
5. `permissions` 必须在宿主白名单内，未知权限 → **拒绝加载**（不是忽略）。
6. `contributes.*` 的 `id` 全局唯一；`command` 必须在插件注册的命令表中存在。

### 2.5 加载机制

**存放位置**：`<数据目录>/plugins/<pluginId>/`
- 选数据目录（而非 `userData`）是为了**便携一致**：程序目录 + `data/plugins/` 一起拷走，插件跟着走；与「书库与插件同生命周期」的直觉一致。
- 设置页显示该路径 + 「打开目录」按钮。

**插件目录规范（实测后新增，v6 必做）**：

| 文件 | 必需性 | 说明 |
|---|---|---|
| `plugin.json` | **必需** | manifest（§2.4）。`id` 必须等于目录名 |
| `index.cjs` | **必需**（L1） | 主进程逻辑入口，**必须是 CommonJS**（见下方实测） |
| `package.json` | **建议**（不是必需） | 见下方「`type: module` 的真相」 |
| `docs/` | 可选 | Markdown 文档 |
| `assets/` | 可选 | 图标等资源，通过 `lpplugin://` 协议给渲染层 |

> **实测裁决：`package.json` + `"type": "module"` 到底要不要？**
>
> 主理人建议「插件目录必须带 `package.json`（含 `"type": "module"`）」。我实测了 6 种组合（`.tmp/l2-entry-probe.cjs`、`.tmp/l2-modtype-probe.cjs`）：
>
> | 入口 | 有无 `package.json` | `type` | 实测结果 |
> |---|---|---|---|
> | `.mjs` | 无 | — | ✅ 正常（ESM） |
> | `.mjs` | 有 | `module` | ✅ 正常（ESM） |
> | `.cjs` | 无 | — | ✅ 正常（CJS） |
> | `.js` | 无 | — | ✅ 按 **CJS** 解析（`require` 可用，`import` 语法报错） |
> | `.js` | 有 | `module` | ✅ 按 **ESM** 解析（`import` 可用，`require` 报错） |
> | `.cjs` 里写 ESM 语法 | — | — | ❌ `exit=1` 启动即崩 |
>
> **结论**：
> 1. **`"type": "module"` 不是必需的**。它只在「入口是 `.js` 且想写 ESM 语法」这一种情况下有影响。而**我们根本不需要那种情况** —— L1 入口必须是 CJS（见下），L2 入口用 `.mjs` 或 `.cjs` 即可，**扩展名本身就消除了歧义**。
> 2. **反而有风险**：如果插件目录带 `type: module` 而入口叫 `index.js` 且写的是 CJS，Node 会按 ESM 解析 → 启动即崩（实测第 6 行 `exit=1`）。
> 3. **因此规范改为**：**入口文件必须带显式扩展名** —— L1 用 `index.cjs`（CJS），L2 worker 用 `worker.mjs`（ESM）或 `worker.cjs`（CJS）。`package.json` **可选**，若存在则只用于声明 `name`/`version`/`dependencies`，**不强制 `type`**。
> 4. 若插件确实需要 npm 依赖 → **必须走 L2**（`utilityProcess` 有完整 `require`/`import` 能力），L1 沙箱不提供 `require`。
>
> **实测：`utilityProcess` 的模块类型判定**（`.tmp/l2-modtype-probe.cjs`）：`.js` 无 `package.json` → 按 CJS；`.js` + `type: module` → 按 ESM；`.mjs` → 恒 ESM；`.cjs` → 恒 CJS。**扩展名是唯一可靠的判据。**

**发现与加载流程**：

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant M as 主进程<br/>PluginRegistry
  participant S as plugins/sandbox.ts<br/>node:vm
  participant P as 插件 index.cjs
  participant W as plugins/workerHost.ts<br/>utilityProcess

  U->>M: 启动 / 点「刷新插件」
  M->>M: readdir(<数据目录>/plugins)
  loop 每个子目录
    M->>M: 读 plugin.json → manifest 校验
    alt 校验失败
      M->>M: 记录 error（插件禁用，不崩应用）
    else 通过
      M->>M: 检查 apiVersion 兼容性
      alt apiVersion 不兼容
        M->>M: 标记 disabled，提示「需要更新应用」
      else 兼容
        M->>M: 按 permissions 组装 api（裁剪）
        M->>S: loadInSandbox(code, api, timeout)
        S->>P: 在隔离 context 中执行工厂（CJS）
        P-->>S: module.exports = (api) => ({ activate, deactivate })
        S-->>M: 工厂函数
        M->>M: 调用 activate()（try/catch + 5s 超时）
        alt 插件声明 worker.spawn
          M->>W: fork utilityProcess（wasm 执行体）
          W-->>M: ready
        end
        M->>M: 注册命令 / 面板 / 设置项
      end
    end
  end
  M->>U: 插件列表（启用/禁用 + 错误原因）
```

> ⚠️ **注意上图没有「渲染层加载插件」这一环** —— 这是**故意的**，理由见 §2.10。

**热重载**：**不做自动热重载**。理由：插件是第三方代码，自动重载 = 反复执行不可信代码。改为**手动「刷新插件」按钮**：停用 → 重新加载 → 启用。用户改完代码点一下即可。
（可选的 v6.1 增强：`fs.watch` 目录 → 变化时**提示**「检测到插件变化，是否重新加载」，仍需用户确认。）

**错误隔离策略（一个插件崩了不能带崩应用）**：

| 故障 | 处理 |
|---|---|
| `plugin.json` 解析失败 / 校验不过 | 跳过该插件，UI 上标红显示原因，**其余插件照常加载** |
| 入口文件读不到 / 语法错误 | 同上（`vm.Script` 编译错误捕获） |
| 工厂执行抛异常 | 捕获 → 标记该插件 `failed` → **不影响其他插件** |
| `activate()` 抛异常 / 超时 | 捕获 → 回滚已注册的贡献 → 标记 `failed` |
| 插件调 API 时抛异常 | **只影响那一次调用**，包装成 `{ ok: false, error }` 返回给插件 |
| 插件进入死循环 | `vm` 的 `timeout`（同步）/ 宿主 `kill`（L2 worker） |
| 插件 OOM | L1 无法防（共享堆）→ **文档明示**；L2 可 kill |
| 插件起 worker 后崩溃 | 宿主收到 worker 退出事件 → 标记插件 `failed` → 重新 spawn 或禁用 |

**宿主侧硬约束**：
- 插件**永远拿不到** `ipcRenderer`、拿不到 `window.reader`、拿不到 `contextBridge`。
- 插件**不能**直接调 `store.*`（那是宿主的私有实现），只能调 `api.*`。
- 宿主 API 里的**每个写操作**都要走现有的 `LibraryStore` 校验（不能给插件开后门）。

### 2.6 API 接口清单（TypeScript 签名）

#### 2.6.1 主进程侧（注入给插件）

```ts
// apps/desktop/src/shared/pluginApi/types.ts

/** 插件可用的配置项（manifest.contributes.settings 声明的键） */
export type PluginConfigValue = string | number | boolean | string[] | null

export interface PluginHostApi {
  /** 插件自己的身份与沙箱路径 */
  readonly plugin: {
    readonly id: string
    readonly version: string
    readonly type: 'comic' | 'novel'
    /** 插件私有目录（绝对路径，宿主已保证插件只能通过 fs.read/write:self 访问它） */
    readonly dataDir: string
  }

  /** 日志：宿主转发到主进程 stdout，并打上插件 id 前缀 */
  readonly log: {
    info(...args: unknown[]): void
    warn(...args: unknown[]): void
    error(...args: unknown[]): void
  }

  /** i18n：与宿主同一套 locale 与词条；缺 key 回退 key 本身 */
  readonly i18n: {
    t(key: string, vars?: Record<string, string | number>): string
  }

  /** 核心算法（core 能力经宿主转发，插件无需 import @reader/core） */
  readonly core: PluginCoreApi

  /** 书库（只读为主，写操作受 library.write 权限约束） */
  readonly library: {
    /** 按条件查书；省略条件 = 全部 */
    list(query?: {
      sourceId?: string
      kind?: BookKind
      /** 按 groupPath 前缀过滤（目录视图用） */
      groupPathPrefix?: string
      tagIds?: string[]
      series?: string
      /** 分页：防止 4214 本一次性塞满插件内存 */
      offset?: number
      limit?: number
    }): Promise<BookItem[]>
    get(bookId: string): Promise<BookItem | null>
    /** 改标签/作者/系列；写进 meta 覆盖表，重扫不冲掉 */
    update(bookId: string, patch: BookMetaPatch): Promise<BookItem | null>
    /** 删除书（磁盘 + 书库 + 封面 + 合集引用），权限 library.write */
    remove(bookId: string): Promise<void>
  }

  readonly tags: {
    list(): Promise<TagNode[]>
    create(name: string, parentId: string | null): Promise<TagNode | null>
  }

  readonly collections: {
    list(): Promise<Collection[]>
    create(name: string, bookIds: string[], rule?: CollectionRule | null): Promise<Collection | null>
    update(id: string, patch: Partial<Pick<Collection, 'name' | 'description' | 'bookIds' | 'rule'>>): Promise<Collection | null>
    remove(id: string): Promise<boolean>
  }

  /** MD5 哈希（受 hash.read 权限）；走 hashes.json 缓存，命中即返回 */
  readonly hashes: {
    /** 取一本书的 MD5；未缓存则计算并写入缓存 */
    of(bookId: string): Promise<string | null>
    /** 批量：内部限并发（默认 4），逐本算并缓存；进度可订阅 */
    ensure(bookIds: string[], onProgress?: (done: number, total: number) => void): Promise<Record<string, string>>
    /** 清掉某本书的缓存（书被改/删后） */
    invalidate(bookId: string): Promise<void>
  }

  /** 受限文件访问：只允许插件自己目录内 */
  readonly fs: {
    read(relativePath: string): Promise<Uint8Array>
    write(relativePath: string, data: Uint8Array): Promise<void>
    list(relativePath: string): Promise<string[]>
  }

  /** 图像处理（复用宿主已有的 nativeImage / 离屏转码能力） */
  readonly image: {
    size(bytes: Uint8Array): Promise<{ width: number; height: number } | null>
    toJpeg(bytes: Uint8Array, quality?: number): Promise<Uint8Array | null>
  }

  /** 宿主设置（插件私有命名空间，存 <插件目录>/config.json） */
  readonly settings: {
    get<T extends PluginConfigValue>(key: string): Promise<T | undefined>
    set(key: string, value: PluginConfigValue): Promise<void>
  }

  /** 面板/工具条命令的注册（在 activate 里调用） */
  readonly ui: {
    /** 注册一个命令：宿主在合适的 UI 位置渲染按钮，点击时回调 */
    registerCommand(command: {
      id: string
      title: LocalizedText
      icon?: string
      /** 宿主允许该命令触发的动作范围 */
      scope: 'reader' | 'shelf' | 'settings'
    }, handler: (payload?: unknown) => void | Promise<void>): void
    /** 主动推送数据给渲染层的面板（宿主转发） */
    pushToPanel(panelId: string, data: unknown): void
    /** 请求宿主打开一个对话框（宿主渲染，插件只提供 schema） */
    openDialog(schema: DialogSchema): Promise<unknown>
  }
}

/** 插件入口签名：工厂函数，由宿主调用后返回生命周期对象 */
export interface PluginModule {
  activate?(): void | Promise<void>
  deactivate?(): void | Promise<void>
  /** L2 插件：返回 worker 入口的相对路径 */
  worker?: string
}

export type PluginEntry = (api: PluginHostApi) => PluginModule
```

#### 2.6.2 渲染侧插件 API（声明式）

```ts
// apps/desktop/src/shared/pluginApi/ui.ts

export type LocalizedText = string | Record<string, string>

/** 插件 UI 一律走声明式；宿主用内置控件集渲染，插件不注入 JSX */
export type WidgetSchema =
  | { type: 'text'; value: LocalizedText }
  | { type: 'heading'; value: LocalizedText; level?: 1 | 2 | 3 }
  | { type: 'button'; id: string; label: LocalizedText; command: string; variant?: 'primary' | 'ghost' | 'danger'; disabled?: boolean }
  | { type: 'input'; id: string; label: LocalizedText; placeholder?: LocalizedText; value?: string; kind?: 'text' | 'number' | 'select'; options?: { value: string; label: LocalizedText }[] }
  | { type: 'checkbox'; id: string; label: LocalizedText; checked?: boolean }
  | { type: 'progress'; id: string; value: number; max?: number; label?: LocalizedText }
  | { type: 'list'; id: string; items: { id: string; primary: LocalizedText; secondary?: LocalizedText; meta?: LocalizedText }[]; emptyText?: LocalizedText }
  | { type: 'table'; id: string; columns: { key: string; label: LocalizedText }[]; rows: Record<string, unknown>[] }
  | { type: 'separator' }
  | { type: 'spacer' }

/** 面板定义：插件声明形状，宿主填数据 */
export interface PanelSchema {
  id: string
  title: LocalizedText
  /** 数据来源命令：宿主调用插件命令取回 WidgetSchema */
  dataCommand: string
  placement: 'reader-right' | 'reader-bottom' | 'shelf-right'
}
```

**为什么不让插件直接返回 React 组件**：那等于把 `React` 交给第三方代码 = 任意代码执行（能读 `window.reader`、能改 DOM、能把任何东西发出去）。声明式 UI 让插件**只能表达「要显示什么」**，不能表达「要执行什么代码」—— 交互一律通过 `command` 回传到沙箱里执行。

### 2.7 文档页方案

**推荐：宿主内置 API 参考（schema 自动生成）+ 插件自带 Markdown（宿主渲染），二者拼在一页。**

| 部分 | 来源 | 生成方式 |
|---|---|---|
| **插件 API 参考**（有哪些 API、什么签名、什么权限） | `shared/pluginApi/` 里的**声明式 schema**（`apiSchema.ts`） | 宿主用内置控件渲染 → **与代码同源，改 API 就改 schema，文档不会过期** |
| **插件自己的说明**（怎么用、参数含义、示例） | 插件目录 `docs/README.md` + 其他 `.md` | 宿主内嵌一个**极简 Markdown 渲染器**（只支持标题/列表/代码块/表格/链接/粗体） |
| **示例插件的使用文档** | 随插件发布 | 同上 |

**为什么不选其他方案**：
- ❌ **纯手写 Markdown**：API 改了文档不会变，必然漂移（现有代码注释风格很好，但注释 ≠ 面向用户的文档）。
- ❌ **从 TypeScript 声明自动生成**：运行时拿不到 `.d.ts`（类型被擦除），需要额外的 dts 解析构建步骤；且生成的文档没有「怎么用」的语义。
- ⚠️ **mdast / react-markdown 依赖**：为一个文档页引入 Markdown 解析栈（含 HTML 注入面）不值当。**自建极简渲染器**（约 200 行），只白名单渲染，不解析原始 HTML → 无 XSS 面。

**落地位置**：设置 → 插件 → 每个插件的「文档」按钮，打开一个二级面板（需求 11 的「设置二级界面」）。

### 2.8 两个示例插件的设计

#### 插件 A：查重（`lumenprism.dedupe`，`type: comic`）

**判定维度**（对应需求 12 的四项）：

| 维度 | 算法 | 落点 |
|---|---|---|
| **MD5** | 文件内容完全一致 | `api.hashes.of()`（走 `hashes.json` 缓存） |
| **名字相似度** | 归一化（去扩展名/方括号标签/空格/大小写）后 Levenshtein 比率 | `core.dedupe.nameSimilarity`（纯函数 → 可被 verify 断言） |
| **P 数重叠** | `pageCount` 相同 → 1.0；不同按 `min/max` 比例 | `core.dedupe.pageOverlap` |
| **作者重叠** | 归一化后完全相等 或 编辑距离 ≤ 1 | `core.dedupe.authorMatch` |

**组合判定**：`similarity = 0.5·md5Equal + 0.2·nameSim + 0.15·pageOverlap + 0.15·authorMatch`（权重可在插件设置里调）。
- MD5 相等 → **直接判定重复**（不必算其余）。
- MD5 不等但 `similarity ≥ 阈值` → 标记「疑似重复」，让用户决定。

**流程**：
1. 用户点阅读器工具条「查重」→ 宿主调 `dedupe.scan` 命令。
2. 插件调 `api.hashes.ensure(bookIds, onProgress)` → 宿主并发 4 个算 MD5 并写 `hashes.json`（**大库要跑几分钟，用 progress 面板反馈**）。
3. 插件用 `api.core.dedupe.similarity` 做模糊比对。
4. 插件 `api.ui.pushToPanel('dedupe.panel', widgetSchema)` → 渲染层面板列出重复组。
5. 用户勾选要删的 → 插件调 `api.library.remove(bookId)`（走宿主既有删除链路，**含远程源递归删除修复**）。

**为什么插件能删书**：删除是既有能力，插件只是调用方。权限 `library.write` 显式声明，用户在设置里能看到并拒绝。

#### 插件 B：画质优化（`lumenprism.waifu2`，`type: comic`）

| 能力 | 归属 |
|---|---|
| wasm 放大算法（waifu2x） | **L2 `utilityProcess`**，插件自带 wasm |
| 强度/缩放倍数控件 | 渲染侧**声明式 UI**（插件设置项） |
| 结果缓存 | 插件私有目录 `<插件目录>/cache/`（`fs.write:self`） |
| 触发时机 | 漫画阅读时：宿主在页面加载后调插件命令 `waifu2.process` |

**关键工程约束（必须写进设计）**：
- **`node_modules` 无任何 wasm 运行时**（实测）→ wasm 必须由**插件自带**（随插件目录分发 `.wasm` 文件）。
- 主进程**不得**直接跑 wasm（阻塞事件循环 → 整个 IPC 卡死）→ 必须 L2。
- 处理后的图**不落原文件**（用户文件不可再生）→ 落插件缓存目录，渲染层用自定义 URL 读取。
- 缓存键：`原图 MD5 + 参数（scale/denoise）`。

### 2.9 插件相关的 IPC 通道（新增）

```ts
// shared/ipc.ts 追加
pluginsList: 'plugins:list',
pluginsInstall: 'plugins:install',      // 从本地目录复制/软链到 plugins/
pluginsUninstall: 'plugins:uninstall',
pluginsEnable: 'plugins:enable',
pluginsDisable: 'plugins:disable',
pluginsReload: 'plugins:reload',          // 「刷新插件」
pluginsDocs: 'plugins:docs',              // 取文档页内容（API 参考 + 插件 Markdown）
pluginsCommand: 'plugins:command',        // 渲染侧 → 主侧执行插件命令
pluginsEvent: 'plugins:event',            // 主侧 → 渲染侧推送（面板数据）
pluginSettingsGet: 'plugins:settings:get',
pluginSettingsSet: 'plugins:settings:set',
```

### 2.10 渲染层如何拿到插件资源：CSP 实测（**本期最容易被忽略的坑**）

主理人实测发现「渲染层用 `import('file://...')` 加载本地 ESM 插件在当前 CSP 下成功」，并建议**显式把 `file:` 加进 `script-src`**。我把这个结论做了**变体矩阵复测**（`.tmp/csp-matrix.cjs`，Electron 33.4.11 真实进程）：

| # | 场景 | `import('file://…')` | `fetch('file://…')` |
|---|---|---|---|
| A | **`file://` 页面**（打包态）+ `script-src 'self'` | ✅ OK | ✅ 200 |
| B | **`http://` 页面**（dev 态）+ `script-src 'self'` | ❌ FAIL | ❌ FAIL |
| C | `http://` 页面 + `script-src 'self' file:` | ❌ FAIL | ❌ FAIL |
| D | `http://` 页面 + `script-src 'self' file:` + `connect-src … file:` | ❌ FAIL | ❌ FAIL |

**结论（与主理人的初始判断不同，请注意）**：

1. **`file:` 加进 `script-src` 解决不了问题。** C/D 两组都显式加了 `file:` 白名单，**依然 FAIL**。根因不是 CSP 指令写错，而是 **Chromium 对「`http://` 页面发起 `file://` 子资源请求」的硬性限制**（跨 scheme 加载本地文件被浏览器直接拒绝），CSP 白名单只是必要条件、不是充分条件。
2. **主理人那次成功的测试是在 `file://` 页面（打包态）上做的** —— 那一侧确实能过（场景 A）。但**开发模式（`ELECTRON_RENDERER_URL` → `http://localhost:5173`，见 `main/index.ts:276,301-305`）必然失败**。这意味着：**任何「渲染层动态 import 本地插件」的方案，开发者本地永远调不通，只有打包后才炸** —— 最坏的调试体验。
3. **资源图片同理**：实测 `img-src` 加 `file:` 在 `http://` 页面下**依然加载失败**（`natural=0x0 (LOAD FAILED)`，`.tmp/img-csp-probe.cjs`）。

**因此架构裁决（三条，全部有实测支撑）**：

> **补充（第 13 轮）**：PM 主张的「独立 sandbox iframe」路线我也实测评估了（§2.11.1）。结论是：**`sandbox="allow-scripts"` 确实是真隔离**（摸不到 `window.reader`），**但它在 dev 模式同样创建不了 `file://` iframe**（同一个跨 scheme 根因），**且不继承父页 CSP → 网络不受控**。最终裁决见 §2.11.2。

| 决策 | 内容 |
|---|---|
| **① 插件代码一律不进渲染层** | 插件逻辑全部在主进程（`node:vm` L1 / `utilityProcess` L2）。渲染层**永远不执行插件代码**，因此**不需要改 CSP 的 `script-src`**，也就不存在 dev/prod 差异 |
| **② 插件资源走自建协议，不走 `file://`** | 新增 `lpplugin://<pluginId>/<path>` 协议（**照抄现有 `lpcover://` 的实现**：`main/index.ts:62` 的 `registerSchemesAsPrivileged` + `:160` 的 `protocol.handle`）。实测：dev 的 `http://` 页面下，`img-src` 加上 `lpplugin:` 后图片**正常加载**（`natural=1x1 (LOADED)`，未加则 `0x0 (LOAD FAILED)`，`.tmp/plugin-proto-probe.cjs`） |
| **③ 渲染层与插件的交互只有两条通道** | ① **声明式 UI**（`WidgetSchema` JSON，主进程算好 → IPC 推给渲染层 → 宿主控件渲染）；② **命令调用**（渲染层发 `plugins:command` → 主进程沙箱执行 → 结果回传）。**没有第三种** |

**CSP 的最终改动清单（只有一条，且是加法）**：

```html
<!-- apps/desktop/src/renderer/index.html:8 -->
<meta http-equiv="Content-Security-Policy"
  content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
           img-src 'self' data: blob: lpcover: lpplugin:;
           connect-src 'self' ws:" />
```

- ✅ **只加 `img-src` 里的 `lpplugin:`** —— 用于插件图标/图片。
- ❌ **不改 `script-src`**（不加 `file:`）—— 渲染层不加载插件代码，加了只是**扩大攻击面**（任何本地文件都能被当脚本执行），却不带来任何功能。
- ❌ **不改 `connect-src`** —— 插件的 `net.fetch` 权限在**主进程**用 Node `fetch` 实现，**主进程不受页面 CSP 约束**（实测 L2 worker 权限面：`readAny=yes, spawn=yes, net=yes`）。渲染层的 `connect-src` 保持不变。

> **附带说明：为什么 `node:vm` 沙箱在 Electron 33 里只能跑 CJS**
> 实测（`.tmp/electron33-probe.cjs`）：`vm.SourceTextModule` 在 Electron 33 主进程里是 **`undefined`**（需要 `--experimental-vm-modules`，而 Electron 默认不带），`vm.Script` 遇到 `import` 语句直接报 `Cannot use import statement outside a module`。
> → **L1 插件入口必须是 CommonJS**（`index.cjs`，`module.exports = (api) => ({ activate })`）。这正好与 §2.1 的插件目录规范一致。
> → 需要 npm 依赖 / ESM 的插件 → **走 L2 `utilityProcess`**（实测 ESM/CJS 入口都能跑，且有完整 Node 权限，但代价是「插件与用户数据同信任域」的隔离等级降到进程级）。

### 2.11 Q3 最终裁决：插件隔离（三执行域 + 能力矩阵）

> 本节是 2026-11-20 第 13 轮补写，回应 team-lead 的「Q3 插件隔离方案最终裁决」与 PM 的「独立 sandbox iframe」主张。**所有结论都有 Electron 33.4.11 真实进程实测支撑。**

#### 2.11.1 三条候选路线的实测评估

| 路线 | 能否摸到 `window.reader` | 能否摸到 Node | 网络能力 | dev 模式 | 结论 |
|---|---|---|---|---|---|
| **渲染层主世界**（插件代码进 renderer） | ❌ **能**（`preload/index.ts:262` 的 `contextBridge.exposeInMainWorld('reader', api)` 直接暴露） | ❌ 无 | 受页面 CSP 约束 | ✅ | ❌ **否决** |
| **sandbox iframe**（`sandbox="allow-scripts"`） | ✅ **摸不到**（实测 `parent.reader` → `SecurityError`） | ✅ 无 | ⚠️ **有 fetch 且不继承父页 CSP** | ❌ **file:// iframe 创建不了** | ⚠️ 备选（见下） |
| **`node:vm`（主进程内）** | ✅ **摸不到**（插件不在渲染层） | ✅ 无 | ✅ **无 fetch**（实测 `hasFetch: undefined`） | ✅ | ✅ **主线** |
| **`utilityProcess`（独立进程）** | ✅ 摸不到 | ⚠️ **全量**（实测 `readAny/spawn/net` 全 yes） | ✅ 可 | ✅ | ✅ 仅重计算 |

**sandbox iframe 的实测细节**（`.tmp/iframe-isolation-probe.cjs`）：

```
file:// 父页面 + 当前 CSP
[allowScripts]              {"hasOwnReader":"undefined","parentReader":"THROW:SecurityError",
                             "canReadParentSecret":"THROW:SecurityError","origin":"null",
                             "hasRequire":"undefined","hasProcess":"undefined","hasFetch":"function",
                             "parentIsSame":false,"canReadParentDom":"THROW:SecurityError"}
[allowScriptsSameOrigin]    {"parentReader":"object","canReadParentSecret":"MAIN_WORLD_SECRET",
                             "origin":"file://","canReadParentDom":"yes"}          ← ⚠️ 隔离完全失效
[noSandboxAttr]             {"parentReader":"object","canReadParentSecret":"MAIN_WORLD_SECRET"}  ← ⚠️ 同上

http:// 父页面（dev 态）+ 当前 CSP
[allowScripts]              TIMEOUT_or_BLOCKED        ← file:// iframe 根本创建不出来
[allowScriptsSameOrigin]    TIMEOUT_or_BLOCKED
[noSandboxAttr]             TIMEOUT_or_BLOCKED
http:// 父页面 + frame-src 'self' file:                ← 显式放行 frame-src 也没用
[allowScripts]              TIMEOUT_or_BLOCKED
```

**三条关键结论**：

1. **`sandbox="allow-scripts"`（不含 `allow-same-origin`）确实是真隔离** —— 摸不到 `window.reader`、摸不到父页 DOM、没有 require/process。**PM 的直觉是对的**，这一点要明确承认。
2. **但 `allow-same-origin` 一旦加上，隔离立刻归零** —— 实测能直接读到 `window.reader.secret`。→ **规范必须写死：禁止 `allow-same-origin`**。
3. **但它在 dev 模式（`http://localhost`）下根本创建不了 `file://` iframe** —— 与我 §2.10 实测的 `import('file://')` 是**同一个跨 scheme 根因**，且**显式放行 `frame-src file:` 也救不回来**。→ 走 iframe 路线必须额外解决「插件界面在 dev 模式怎么送达」的问题（自建协议 / dev server / 预构建产物），复杂度显著上升。

**附加发现（iframe 的网络面）**（`.tmp/iframe-net-probe.cjs`）：
```
sandbox iframe: hasFetch=function, hasXHR=function, ownCsp=NO-meta-csp
fetchLocal: FAIL:Failed to fetch     ← 但本地服务端确实收到了请求（hits=1）
fetchExternal: FAIL:Failed to fetch
```
→ **sandbox iframe 不继承父页面 CSP**（opaque origin → 非同源 → 不继承），且它**有 fetch**。请求能发出去（数据可外传），只是读不回响应。**这是 iframe 路线相对 `node:vm` 的一个退步** —— `node:vm` 里连 `fetch` 都不存在。

#### 2.11.2 最终裁决：**渲染层不是插件执行域；插件分三个执行域**

**裁决（一句话）**：**插件代码永不进入渲染层**；插件按「需要什么能力」落在三个执行域之一，**能力越界就越域**。

| 执行域 | 载体 | 谁能用 | 能力边界 |
|---|---|---|---|
| **D0 · 声明式** | 无代码 | 任何插件 | 只贡献 `manifest.contributes`（设置项 / 面板 / 工具条 / 文档）。**不执行任何用户代码** |
| **D1 · 轻量**（默认） | 主进程 `node:vm` | 绝大多数插件 | 纯计算 + 调宿主 API。**零 Node、零网络、零 DOM**。CJS only |
| **D2 · 重计算** | `utilityProcess` 独立进程 | 需要文件字节 / wasm / 网络的插件 | **完整 Node 权限**。仅在 manifest 声明 `worker.spawn` + 对应能力时才会被 spawn |

**分权规则（回答 team-lead 的「按操作类型分权」）**：
- 「只读元数据 / 纯算法 / 渲染面板」→ **D1**（不是 iframe）。理由：D1 在 host-API 隔离上与 iframe **等价甚至更严**（实测 iframe 有 fetch、D1 没有），且 dev/prod 行为一致、只有一套 UI 栈。
- 「读文件字节 / 图像处理 / wasm / 可选网络」→ **D2**。**这是唯一需要进程隔离的域**。
- **D1 ↔ D2 的路由由宿主做**：插件调 `api.heavy.run(command, payload)` → 宿主转发给**该插件自己的** D2 worker → 结果回传 D1 → D1 通过 `api.ui.pushToPanel` 把声明式 UI 推给渲染层。

> **保留的 future path**：若将来确实需要「插件自带任意前端界面」，走 `sandbox="allow-scripts"` iframe（**严禁 `allow-same-origin`**），并必须先解决 dev 模式的 `file://` iframe 阻断 + iframe 不继承 CSP 的网络问题。**本期不做。**

#### 2.11.3 能力矩阵（逐项回答 team-lead 的六项）

| 能力 | D0 声明式 | **D1 `node:vm`** | **D2 `utilityProcess`** | 宿主是否需要额外动作 |
|---|---|---|---|---|
| **读 bookId 与元数据** | ❌ | ✅ `api.library.list/get` | ✅ 同左（宿主转发） | 需 `library.read` 权限 |
| **读文件字节** | ❌ | ❌ **拿不到** | ✅ `api.heavy.readBytes` | 需 `fs.read:book` 权限 + 插件声明 `worker.spawn` |
| **调用 `deleteBook`** | ❌ | ✅ `api.library.remove`（**必须逐本确认**） | ✅ 同左 | 需 `library.write` 权限 |
| **调用图像处理** | ❌ | ❌ | ✅ `api.heavy.image.*` | 需 `image.decode` / `image.encode` + `worker.spawn` |
| **任意写文件** | ❌ | ❌ **只能写自己目录**（`api.fs.write` 限插件私有目录） | ⚠️ **能写任意路径**（完整 fs） | 需 `fs.write:self`（D1）/ `fs.write:any`（D2，**默认不给**） |
| **任意网络请求** | ❌ | ❌ **完全没有 fetch** | ⚠️ **能**（实测 `net=yes`） | 需 `net.fetch` 权限（**默认不给**） |

**额外说明**：
- **D1 拿不到文件字节，但查重插件照样能工作** —— MD5 由宿主算（`api.hashes.ensure`，走 `hashes.json` 缓存），插件只拿到哈希字符串。这是**刻意的**：让「读全文件」这件事留在宿主（有缓存、有并发限流），插件只做编排与算法。
- **D2 的权限是「进程级信任」，不是「能力级」** —— 一旦插件声明了 `worker.spawn` + `fs.write:any`，它在 D2 里可以写任何路径。**必须在安装确认页明确告知**，且这类插件应当进「信任」分组（§7 第 6 项）。

#### 2.11.4 写操作授权粒度

**裁决：两级授权 ——「插件级声明（安装时）」+「每次调用逐本确认（运行时）」。**

| 阶段 | 机制 | 理由 |
|---|---|---|
| **安装/启用时** | `manifest.permissions` 声明 `library.write` / `fs.write:any` / `net.fetch` 等；设置页**逐条列出**「这个插件想删除书 / 想联网」，用户勾选后才可启用 | 权限是**插件级开关**，一次性决定。用「每次弹窗」会变成弹窗地狱（查重插件删 50 本 → 50 次弹窗） |
| **运行时（破坏性操作）** | `api.library.remove` / `rename` / `move` **逐本弹确认框**，宿主渲染、插件无权跳过 | 权限解决「能不能」，确认解决「敢不敢」。查重插件批量删 50 本 → 宿主可提供**批量确认对话框**（列出 50 本 → 一次确认），但**不能静默删除** |
| **D2 写文件** | 只能写插件私有目录 `<插件目录>/`（`fs.write:self`）；写其它路径需 `fs.write:any`（**默认不给，给了要在设置页标红**） | 避免插件把用户书库当垃圾场 |

**为什么不做「每次调用弹窗」**：
- 读操作（`library.read`、`hash.read`）**不弹窗** —— 否则查重扫 4214 本要弹 4214 次。
- 只有**破坏性且不可逆**的操作才弹：删书 / 改名 / 移动 / 写任意路径。
- **批量场景用「批量确认对话框」**：一次列出全部受影响条目 + 总数 → 用户一次确认。这比逐本弹窗可用，又不牺牲安全。

#### 2.11.5 `node:vm` 沙箱里 core API 的注入形式与具体签名

**核心问题**：core 被内联进 `out/main/index.js`（实测无 `require("@reader/core")`），插件无法直接 import。**解法：宿主在创建 sandbox context 时，把 core 的纯函数**逐个注入**到 context 上。**

```ts
// apps/desktop/src/main/plugins/sandbox.ts

/**
 * 注入到 sandbox context 的 core 能力。
 *
 * 这些函数全部来自 @reader/core，是**纯函数、零 Node、零 DOM**，
 * 所以可以安全地跨 vm 边界传入（vm 上下文与宿主 realm 的对象互通是允许的，
 * 但传入的函数内部若引用了宿主 realm 的模块级变量，仍可能在调用时抛跨 realm 错误 ——
 * 因此这里只注入**自包含**的纯函数）。
 */
export interface PluginCoreApi {
  /** 自然序比较（core/src/util/natural.ts:53）。用于文件名/路径排序。 */
  natCompare(a: string, b: string): number

  /** 书架排序（core/src/util/shelfSort.ts:87）。返回新数组，不改入参。 */
  sortBooks(
    books: BookItem[],
    sort: ShelfSortKey,
    dir: SortDirection,
    groupKeyOf: (book: BookItem) => string,
  ): BookItem[]

  /** 排序比较器（core/src/util/shelfSort.ts:32）。插件要自定义排序时用。 */
  compareBooks(
    sort: ShelfSortKey,
    dir: SortDirection,
    groupKeyOf: (book: BookItem) => string,
  ): (left: BookItem, right: BookItem) => number

  /** 查重：名字相似度 0~1（core/src/util/dedupe.ts）。 */
  nameSimilarity(a: string, b: string): number

  /** 查重：页数重叠度 0~1。 */
  pageOverlap(a: number | null, b: number | null): number

  /** 查重：作者是否相同（归一化后完全相等或编辑距离 ≤ 1）。 */
  authorMatch(a: string | null, b: string | null): boolean

  /** 跨书连续阅读：按书库排序算出「下一本」（core/src/util/readingOrder.ts）。 */
  nextInReadingOrder(books: BookItem[], currentBookId: string): BookItem | null
  prevInReadingOrder(books: BookItem[], currentBookId: string): BookItem | null
}
```

**注入代码**（与 §2.3 的 `loadInSandbox` 合并）：

```ts
export function loadInSandbox(code: string, api: PluginHostApi, timeoutMs = 5000): PluginModule {
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  })
  // ① 注入 core 纯函数（宿主持有引用，插件不需要 import）
  context['core'] = buildCoreApi()
  // ② 注入按权限裁剪过的宿主 API
  context['api'] = api
  context['console'] = safeConsole(pluginId)
  context['module'] = { exports: {} }
  context['exports'] = context['module']

  const script = new vm.Script(code, { filename: `${pluginId}/index.cjs` })
  script.runInContext(context, { timeout: timeoutMs })
  return context['module']['exports']
}
```

**`buildCoreApi()` 的实现约束**（给 M5.2 的工程师）：

```ts
// main/plugins/hostApi.ts
import { natCompare, sortBooks, compareBooks } from '@reader/core'   // 主进程可以 import（core 被内联进来）
import { nameSimilarity, pageOverlap, authorMatch } from '@reader/core'
import { nextInReadingOrder, prevInReadingOrder } from '@reader/core'

export function buildCoreApi(): PluginCoreApi {
  return {
    natCompare, sortBooks, compareBooks,
    nameSimilarity, pageOverlap, authorMatch,
    nextInReadingOrder, prevInReadingOrder,
  }
}
```

> **⚠️ 跨 realm 注意**：`vm` 上下文与宿主 realm 的**对象原型不同**。`sortBooks` 内部会调 `localeCompare` / `natCompare` —— 这些是宿主 realm 的函数，在 vm 里调用**没问题**（传进去的 `books` 数组是宿主 realm 的普通对象，`book.title.localeCompare` 走的是宿主 realm 的 String.prototype，正常）。**但插件不能把 vm 里自己造的对象传给这些函数去触发原型混淆** —— 例如传一个 vm realm 的 `{}` 当 `groupKeyOf` 的返回值是可以的（只当字符串用）。
> **必须做的验证**：`tools/verify-plugins.ts` 里加一条断言 —— 在 sandbox 里调 `core.sortBooks(coreApi 造的书目数组)` 能正确排序（证明跨 realm 调用链没断）。

**为什么 core 的纯函数能安全跨 vm 边界**：
- 它们不引用 `process` / `fs` / `window` / `Buffer`；
- 不使用 `instanceof` 跨 realm 判断；
- 只做字符串/数字/数组操作。
→ 这也正是**「core 保持零 DOM、零 Node、零 Electron」这条铁律的额外收益**：它让 core 天然可注入沙箱。

#### 2.11.6 插件设置项的声明式 schema

**问题**：查重插件要「名字重复程度可调」阈值，waifu2 要倍率滑块 —— 这些**设置项**也必须声明式（插件不能注入 JSX）。

```ts
// apps/desktop/src/shared/pluginApi/ui.ts

export type PluginConfigValue = string | number | boolean | string[] | null

export type PluginSettingType = 'number' | 'boolean' | 'string' | 'select'

/** 单个设置项的声明。宿主用内置控件渲染，插件不碰 React。 */
export interface PluginSettingSchema {
  /** 插件内唯一 key。宿主存到 <插件目录>/config.json，结构 { [key]: value } */
  key: string
  type: PluginSettingType
  /** 所属分组 id（对应 manifest.contributes.settingsGroups） */
  group: string
  title: LocalizedText
  description?: LocalizedText

  // ── type: 'number' ──
  min?: number
  max?: number
  step?: number
  /** 数值输入框显示的精度（小数位） */
  precision?: number

  // ── type: 'select' ──
  options?: { value: string; label: LocalizedText }[]

  // ── type: 'string' ──
  placeholder?: LocalizedText
  maxLength?: number

  /** 默认值。配置缺失时宿主用它。**必须给**，不能是 undefined */
  default: PluginConfigValue
}

/** 设置分组。设置页里按组分区展示。 */
export interface PluginSettingsGroup {
  id: string
  title: LocalizedText
  description?: LocalizedText
  /** 排序用，小的在前 */
  order?: number
}
```

**manifest 里的声明示例**（查重插件）：

```jsonc
"contributes": {
  "settingsGroups": [
    { "id": "matching", "title": { "zh-Hans": "匹配条件" }, "order": 1 },
    { "id": "action",   "title": { "zh-Hans": "处理动作" }, "order": 2 }
  ],
  "settings": [
    {
      "key": "similarityThreshold", "type": "number", "group": "matching",
      "title": { "zh-Hans": "相似度阈值" },
      "description": { "zh-Hans": "综合相似度超过此值才判为疑似重复" },
      "min": 0.5, "max": 1, "step": 0.01, "precision": 2,
      "default": 0.9
    },
    {
      "key": "mode", "type": "select", "group": "matching",
      "title": { "zh-Hans": "判定方式" },
      "options": [
        { "value": "md5",   "label": { "zh-Hans": "MD5 精确（只认完全相同）" } },
        { "value": "fuzzy", "label": { "zh-Hans": "模糊匹配（含名字/P数/作者相似）" } }
      ],
      "default": "md5"
    },
    {
      "key": "includeNovels", "type": "boolean", "group": "matching",
      "title": { "zh-Hans": "也检查小说" },
      "default": false
    },
    {
      "key": "autoDelete", "type": "boolean", "group": "action",
      "title": { "zh-Hans": "删除前自动保留较高分的一本" },
      "default": true
    }
  ]
}
```

**waifu2 插件的声明示例**（含倍率滑块 + 强度选择）：

```jsonc
"settings": [
  {
    "key": "scale", "type": "number", "group": "output",
    "title": { "zh-Hans": "放大倍率" },
    "min": 1, "max": 4, "step": 1, "precision": 0,
    "default": 2
  },
  {
    "key": "denoise", "type": "number", "group": "output",
    "title": { "zh-Hans": "降噪强度" },
    "min": 0, "max": 1, "step": 0.1, "precision": 1,
    "default": 0.2
  },
  {
    "key": "format", "type": "select", "group": "output",
    "title": { "zh-Hans": "输出格式" },
    "options": [
      { "value": "png",  "label": { "zh-Hans": "PNG（无损，体积大）" } },
      { "value": "webp", "label": { "zh-Hans": "WebP（有损，体积小）" } }
    ],
    "default": "webp"
  }
]
```

**宿主侧契约**：
- 存储：`<插件目录>/config.json`，结构 `{ "settings": { "<key>": <value> } }`。
- 读取：`api.settings.get<T>(key)` —— 宿主校验 key 在 manifest 里声明过、值类型符合 schema、值在 `min/max` 范围内；**不合法就返回 `undefined` 并回退 `default`**。
- 写入：`api.settings.set(key, value)` —— 同样走校验。
- **插件读不到未声明的 key** → `api.settings.get('secretKey')` 返回 `undefined`。
- 宿主在 `activate()` 时把**全部已校验的设置**一次性注入 `api.settings.all`（只读快照），插件不必逐个 get。

### 2.12 插件系统验收断言（新增 `tools/verify-plugins.ts`）

| # | 断言 |
|---|---|
| 1 | manifest 校验：缺 `id` / `id` 非法 / `id` ≠ 目录名 / 未知权限 / `apiVersion` 超限 / `main` 路径穿越 → 全部拒绝加载且**不抛异常** |
| 2 | 沙箱：插件里 `typeof require === 'undefined'`、`typeof process === 'undefined'`、`typeof fetch === 'undefined'`、`eval('1+1')` 抛 `EvalError` |
| 2b | 沙箱逃逸面：`({}).constructor.constructor('return process')()` 必须抛错（实测 `codeGeneration:{strings:false}` 确实挡住） |
| 3 | 沙箱：插件死循环 → `timeout` 生效，宿主不卡死 |
| 4 | 沙箱：插件抛异常 → 该插件标 `failed`，**其他插件仍正常加载** |
| 5 | 权限裁剪：未声明 `library.write` 的插件调 `api.library.remove` → 抛「未授权」，且**书没被删** |
| 6 | 路径穿越：`main: "../../evil.cjs"` → 拒绝；`lpplugin://` 协议请求 `../` 路径 → 拒绝 |
| 7 | API 契约：宿主 `api` 的每个方法名与 `shared/pluginApi` 声明一致（防文档漂移） |
| 8 | `hashes.json`：同 `(size, mtime)` 复用缓存；文件变了重算；`hashes.json` 损坏不导致启动失败 |
| 9 | 查重算法：构造 5 组已知样本，断言 MD5 相等 / 名字相似度 / P 数重叠 / 作者重叠的判定结果 |
| 10 | 文档页：API 参考与 schema 一致；插件 Markdown 能渲染；**不解析原始 HTML**（`<script>` 被转义） |
| 11 | **入口格式**：`.cjs` / `.mjs` / `.js` 三种扩展名的模块类型解析符合预期（防止 `type: module` 误配导致启动即崩） |

---

## 三、i18n 详细设计（四语：英 / 简中 / 繁中 / 日）

### 3.1 方案选型

| 方案 | 优点 | 缺点 | 裁决 |
|---|---|---|---|
| **自建轻量 i18n** | 零依赖；能精确控制「落库文案不翻译」的边界；可让 core 保持零依赖 | 要自己写插值/复数/locale 检测 | ✅ **推荐** |
| `i18next` / `react-intl` | 生态成熟、工具链全 | 引入 ~40KB+ 依赖与一层抽象；**无法阻止**开发者把落库文案也塞进词条；且 `react-intl` 的 `<FormattedMessage>` 会让 JSX 里出现大量组件包装 | ❌ |
| `Intl.*` 原生 | 零依赖，日期/数字/复数规范 | 只覆盖格式化，**不覆盖文案翻译** | ✅ 作为格式化层配合使用 |

**裁决：自建 `t()` + 使用原生 `Intl` 做日期/数字/相对时间格式化。**

`packages/core` 保持零依赖（core 不引入 i18n）。

### 3.2 目录结构

```
apps/desktop/src/shared/i18n/
  index.ts              # t() / Locale / setLocale / detectLocale / 格式化工具
  types.ts              # Locale 类型、TranslationMap、Vars
  interpolate.ts        # {{var}} 插值 + {count, plural, ...} 复数
  evidence.ts           # 落库中文 evidence → i18n key 反查表（见 3.5）
  locales/
    en.json
    zh-Hans.json
    zh-Hant.json
    ja.json
```

**放在 `shared/` 的理由**：主进程（错误 message、插件 API 的 `t()`）、预加载、渲染进程都要用；`shared/` 已是「三方共用的唯一真相」的既定位置（`shared/ipc.ts` 注释原文）。

### 3.3 词条组织与 key 命名规范

**key 命名：`域.区块.语义`**，全小写、点分层级、**不翻译、不含变量**。

```
shelf.toolbar.view.flat
shelf.toolbar.view.directory
shelf.toolbar.sort.recent
shelf.panel.tags.title
shelf.panel.collections.title
reader.toolbar.zoom.label
reader.direction.ltr
common.action.cancel
common.action.delete
common.toast.bookDeleted
```

**JSON 结构**：扁平 key（不用嵌套对象）→ 合并与校验简单，避免深层路径解析。

```jsonc
// locales/zh-Hans.json
{
  "common.action.cancel": "取消",
  "common.action.delete": "删除",
  "common.action.save": "保存",
  "shelf.toolbar.view.flat": "平铺",
  "shelf.toolbar.view.directory": "目录",
  "shelf.toolbar.view.tags": "标签",
  "shelf.toolbar.view.collections": "合集",
  "shelf.toolbar.sort.recent": "最近阅读",
  "shelf.panel.tags.title": "标签",
  "shelf.panel.tags.empty": "还没有标签。",
  "shelf.stats.comicCount": "{{count}} 本漫画 · {{size}}",
  "reader.direction.ltr": "左 → 右",
  "reader.direction.ttb": "上 → 下",
  "reader.direction.rtl": "右 → 左",
  "reader.zoom.label": "{{percent}}%",
  "reader.novel.fontSize": "字号",
  "reader.plugin.dedupe.title": "查重"
}
```

**复数**：
```jsonc
{
  "reader.plugin.dedupe.found": "{count, plural, one {# 个重复项} other {# 个重复项}}",
  "reader.plugin.dedupe.scanned": "{count, plural, =0 {未扫描} one {已扫描 1 本} other {已扫描 # 本}}"
}
```
- 中文/日文只有 `other`；英文有 `one/other`。
- 日语的 `other` 分支即可（日语无复数变化），**但占位符结构保持一致** → 未来做纵排/敬体调整时不用改 key。

### 3.4 locale 检测与切换机制

**检测优先级**（`detectLocale()`）：
1. `settings.json` 的 `locale`（用户显式选择，**最高优先级**）
2. 操作系统语言（`app.getLocale()`，主进程可取；渲染层通过 IPC 拿）
3. 默认 `zh-Hans`

**支持列表**：`en` / `zh-Hans` / `zh-Hant` / `ja`。
**回退**：请求的 locale 缺词条 → 回退 `en` → 再回退 **key 本身**（绝不显示空串）。

**切换机制（即时生效，不重启）**：
- `locale` 存 `settings.json`（**升 v2**）。
- 渲染层 `appStore` 持有 `locale`，所有文案通过 `t()` 取 → `t()` 依赖 store 的 locale → **切换即整树重渲染**。
- 主进程持有同一份 locale（由 `settingsStore` 同步），错误 message 用主进程的 `t()` 生成。
- **插件**通过 `api.i18n.t()` 用宿主同一套 locale 与词条（插件自己的词条放 `plugin.json` 的 `name`/`title` 字段，是 LocalizedText）。

**`t()` 实现要点**：
```ts
export function t(key: string, vars?: Record<string, string | number>): string
```
- 词条查找：`current[locale] ?? current['en'] ?? key`
- 插值：`{{name}}` 替换；缺失的变量保留原样（不抛错）
- 复数：`{count, plural, one {…} other {…}}` → 解析 `count` 变量选分支，替换 `#` 为数字
- 性能：词条表常驻内存（4 语 × ~600 条 ≈ 200KB JSON），`t()` 是纯查表 + 正则替换 → 微秒级
- **缓存插值结果**？不需要，单次 <1μs

### 3.5 落库文案的处理策略（本节是 i18n 最容易做错的地方）

**问题**：`packages/core` 的 `Classification.evidence`（`packages/core/src/types.ts:218`）与主进程抛出的异常 message **会落进 `library.json`**。如果它们依赖当前语言，换语言后旧数据仍是旧语言。

**裁决：落库文案一律不做「运行时按当前语言生成」，而是「落库时存稳定标识，UI 层映射」。**

具体分三层：

| 层 | 内容 | 是否 i18n | 落库？ | 做法 |
|---|---|---|---|---|
| **L1 UI 文案** | 按钮、标题、提示、toast、设置项 | ✅ **全量 i18n** | ❌ | 直接 `t('key')` |
| **L2 用户可见错误** | 主进程 IPC 抛出的 message（会弹 toast） | ✅ **全量 i18n** | ❌ | 主进程用同一套 `t()` |
| **L3 落库文案** | `BookItem.evidence`、扫描 warning、分类器判据短语 | ⚠️ **不直接 i18n** | ✅ | 见下 |

**L3 的具体处理（零 schema 变更的最优解）**：

`evidence` 落库时**继续写中文短语**（`packages/core/src/classify/bookClassifier.ts` 的现有行为，一字不改 → **不升 schema**），但在渲染层加一张**反查表** `shared/i18n/evidence.ts`：

```ts
/** 落库 evidence（中文原文） → i18n key。未命中则显示原文。 */
const EVIDENCE_KEYS: Record<string, string> = {
  '文件头与扩展名均无法识别': 'classify.evidence.unknown',
  'Kindle 私有格式，请用 Calibre 转为 EPUB': 'classify.evidence.azw3',
  'RAR 漫画包，请解压或改名为 .cbz 后重新扫描': 'classify.evidence.cbr',
  '用户手动改判': 'classify.evidence.userOverride',
  // …其余由 core 产出的短语补齐
}
export function evidenceText(raw: string): string {
  const key = EVIDENCE_KEYS[raw]
  return key === undefined ? raw : t(key)
}
```

**好处**：
- **零 schema 变更**（`evidence` 仍是 `string[]`）
- **旧数据立刻可翻译**（反查表按中文原文匹配，与语言无关）
- **新落库的数据也能翻译**（只要 core 产出的短语在表里）
- **表里没有的**（如插件写入的、自定义的）→ 显示原文，**永不显示空串**
- 插件也能消费 `evidence`（原始字符串未被破坏）

**不采用「改成结构化 code 存库」的理由**：那要升 schema v6 + 写迁移 + 破坏所有插件与 verify 脚本对 `evidence` 的断言，而收益仅是「省一张反查表」。**反查表是 30 行的静态映射，代价与收益差两个数量级。**

> ⚠️ **副作用要说清楚**：反查表依赖 core 产出的**中文原文**。若 core 改了某个短语的措辞，该条反查会失配 → 回退显示原文（**不会崩、不会显示空**）。因此：**core 改 evidence 措辞时，必须同步更新 `evidence.ts`** —— 这条要写进「共享知识」。

### 3.6 简繁差异处理

**裁决：`zh-Hans` 与 `zh-Hant` 是两套独立文案文件，不做转换。**

理由：
1. 简繁差异**远不止字形**：软件/軟件、信息/資訊、默认/預設、设置/設定、文件夹/資料夾、缓存/快取、书签/書籤…… 转换工具（OpenCC 等）质量参差，且会引入运行时依赖。
2. **用户可读性优先**：日语用户看简中会明显不适，繁中用户看简中也难受。两套文件各 ~600 条，维护成本可接受（一次性的翻译工作）。
3. 体积可忽略：4 语 × 600 条 ≈ 200KB JSON。

**但要共享「术语表」**：一份 `docs/GLOSSARY.md`（中英日对照的核心术语，如「合集 / Collection / コレクション」），保证四语一致。

### 3.7 日语的排版特殊性

**本期不做纵排（縦書き）**，但**文案层要留口**：

| 留口 | 做法 |
|---|---|
| **复数结构** | 日语只有 `other` 分支，但占位符结构与英/中一致 → 未来加纵排不用改 key |
| **换行与禁则** | 纵排需要「禁则处理（kinsoku）」，属渲染层 CSS 范畴（`writing-mode: vertical-rl` + `line-break: strict`），与词条无关 → **v6 不预留代码，只在文档标注** |
| **字体** | 日文需额外的字重/字号微调 → 通过 i18n 的 `locale` 驱动渲染层 `font-family` fallback（`Hiragino Mincho / Yu Mincho / Noto Serif JP`）→ **v6 做一个 locale 感知的字体栈即可**（低成本） |
| **书名号/引号** | 日文用「」『』，中文用「」或""，英文用"" → 属于**文案层**，在各语言文件里直接写对即可，不需要代码特殊处理 |

### 3.8 i18n 工作量与分批策略（实测数据）

实测中文串分布：

| 层 | 中文串数 | 文件数 | 是否 i18n |
|---|---|---|---|
| 渲染层 `renderer/src` | **1576** | 37 | ✅ L1 全量 |
| 主进程 `main` | **2507** | 23 | ✅ L2 全量（用户可见的）+ 内部日志保持中文 |
| `packages/core` | **1432** | 23 | ❌ L3 不动 |
| `shared` | **140** | 2 | ✅ L2 全量 |

**总量约 4200 处需要替换（renderer + main + shared），core 的 1432 处不动。**

**分批策略（避免一次性大爆炸）**：
1. **P0**：搭 `shared/i18n` 骨架 + 4 语空词条 + `t()` + `locale` 进 settings.json v2 + 设置页语言选择器。
2. **P1**：**渲染层**全量替换（按目录分批：components → reader → SettingsView → App）。
3. **P2**：**主进程**用户可见 message 替换（IPC handler 的 throw、scanner warning、provider 错误）。
4. **P3**：`core` 的 evidence → 反查表映射（不改 core，只加 `evidence.ts`）。

**质量闸门（新增 `tools/verify-i18n.ts`）**：
- **四语 key 集合必须完全一致**（缺一个 key → FAIL）
- 词条里**不得出现未被 `{{}}` 包裹的中文**（防漏翻）
- `{{var}}` 的变量集合必须一致（en 有 `{{count}}` 而 zh 没有 → FAIL）
- 复数分支齐全（en 必须有 `one` 与 `other`）
- 反查表里的每个 value 必须在词条里存在

---

## 四、其余 11 条需求的技术方案

### 4.1 需求 1 · 删除书功能真正可用

**现状根因（已实测确认）**：链路五段齐全（`BookMenu.tsx:202` → `FileOpsDialog` → `appStore.ts:434` → `ipc.ts:474` → `fileOps.ts:66`），问题在**远程 provider 只支持删文件，不支持删目录**：

| Provider | 删文件 | 删目录（图片型漫画） | 位置 |
|---|---|---|---|
| local | ✅ | ✅ `fsp.rm(recursive)` | `localProvider.ts:203` |
| smb | ✅ `unlink` | ⚠️ `rmdir` **非递归** → 非空目录必失败 | `smbProvider.ts:234` |
| ftp | ✅ `connection.remove()` | ❌ **完全不支持** | `ftpProvider.ts:223` |
| webdav | ✅ `deleteFile()` | ❌ **完全不支持** | `webdavProvider.ts:181` |

真实书库有 **80 个目录条目** → 远程删目录型漫画必失败。

**方案**：在 `packages/core` 新增**共享递归删除**（纯逻辑，用 `FileSystemProvider` 契约抽象，零 Node 依赖 → 可被 verify 直接断言）：

```ts
// packages/core/src/util/recursiveDelete.ts
export interface RecursiveDeleteOptions {
  /** 深度上限（防环） */
  maxDepth?: number      // 默认 16
  /** 条目数上限（防误删整棵树） */
  maxEntries?: number    // 默认 20000
}
export async function deleteRecursive(
  provider: FileSystemProvider,
  uri: string,
  options?: RecursiveDeleteOptions,
): Promise<number>   // 返回删除的条目数
```
- 算法：`stat` 判断是文件还是目录 → 文件调 `provider.delete(uri)`；目录 → `list` 子项 → **先文件后子目录**（自底向上）→ 最后删空目录。
- 护栏：拒绝删挂载根（`provider.rootUri`）；深度/条目数超限即抛错并**停止**（宁可失败也不删半棵树）。
- 三个远程 provider 的 `remove` 改为：**先试文件删，失败则调 `deleteRecursive`**。

**改动文件**：`packages/core/src/util/recursiveDelete.ts`（新）、`packages/core/src/index.ts`、`main/providers/remote/{smb,ftp,webdav}Provider.ts`。

**风险**：
- ⚠️ **误删**：递归删除是破坏性操作。护栏（三条）+ 只删「用户显式选中的那一本」+ 删除前弹确认（现有 `FileOpsDialog` 已要求输入书名）。
- ⚠️ **远程部分失败**：SMB 的 `rmdir` 失败可能因同步软件占位（`.verysync`）。**策略：文件删成功、目录删失败 → 报明确错误（哪个路径失败），书库条目同步删除**（磁盘残留下次扫描会重新出现，但用户已明确删除，语义清晰）。

**验收**：`tools/verify-v5.ts` 补断言 —— **「契约存在」不等于「实现能删目录」**（这是原验证的洞）。新增：假 provider 造 3 层目录树 → 断言递归删除后树为空；断言超深度/超条目数时抛错且**未删除任何东西**。

---

### 4.2 需求 2 · 原始目录视图支持多样式（平铺 / 列表）

**现状**：`ShelfViewMode = 'flat' | 'directory' | 'tags' | 'collections'`（`packages/core/src/types.ts:97`）。`flat` = 全部平铺**不分组**；`directory` = 按原目录**分组**。需求要的是「原始目录视图下支持多样式（平铺/列表）」= **在目录视图内**再选**卡片平铺 / 紧凑列表**。

**方案**：新增 `directoryLayout: 'grid' | 'list'`（**独立于 `ShelfViewMode`**，因为它是「目录视图内的呈现方式」，不是分组维度）。
- 存 `settings.json`（v2 新增字段 `directoryLayout`）。
- `'grid'` = 现状（卡片网格）；`'list'` = 每行一本书：封面缩略图 + 标题 + 作者/系列 + `XXP` + 大小 + 进度条。
- **只在 `shelfView === 'directory'` 时生效**；其他视图模式保持各自的呈现（`flat` 仍是网格）。→ 需求原文是「原始目录视图支持多样式」，故限定在 directory 视图内。

**改动文件**：`packages/core/src/types.ts`（`DirectoryLayout` 类型）、`shared/ipc.ts`（`AppSettingsPayload`）、`main/store/settingsStore.ts`、`renderer/src/components/Toolbar.tsx`（分段控件，仅 directory 视图显示）、`renderer/src/components/ShelfGrid.tsx`（新增 `layout` 分支 → 复用 `BookCard` 的数据渲染成行）、`renderer/src/App.tsx`。

**数据结构变更**：`settings.json` 加 `directoryLayout: 'grid' | 'list'`。**`library.json` 不变。**

**风险**：低。列表视图复用 `BookCard` 的字段渲染，需注意 4200 本的性能 → 列表也走 `ShelfGrid` 的分批渲染（`PAGE_SIZE = 120`），不一次渲染全部。

---

### 4.3 需求 3 · 目录项显示「漫画数量 + 总大小」

**裁决：渲染时实时聚合（主理人已确认）。**

**关键设计点：聚合源是 `sourceBooks`（当前源全量），不是 `visibleBooks`（筛选后）。**
- 否则「目录统计」会随筛选跳变 → 用户看到「目录里有 584 本，但组标题写 12 本」这种自相矛盾的数字。
- 聚合与筛选**解耦**：统计恒等于「该目录下的全部漫画数量与总大小」。

**实现**（`renderer/src/App.tsx`）：
```ts
/** 目录统计：按分组键聚合漫画数量与总大小。
 *  依赖 [sourceBooks, groupKeyOf] —— 筛选/排序变化不触发重算（groupKeyOf 不依赖它们）。 */
const groupStats = useMemo(() => {
  const stats = new Map<string, { count: number; bytes: number }>()
  for (const book of sourceBooks) {
    if (book.kind !== 'comic') continue      // 只统计漫画
    const key = groupKeyOf(book)
    const cur = stats.get(key) ?? { count: 0, bytes: 0 }
    cur.count += 1
    cur.bytes += book.sizeBytes
    stats.set(key, cur)
  }
  return stats
}, [sourceBooks, groupKeyOf])
```

**实测性能**（`.tmp/verify-v6-probe.ts`）：
```
[1] 目录统计实时聚合：60 次 / 4214 本 = 54.3ms → 0.905ms/次，分组数 = 60
```
→ **0.9ms/次**，且稳态下几乎不重算（`books` 只在扫描/改判/删书时变）。

**改动文件**：`renderer/src/App.tsx`（聚合 + 传 `stats` 给 `ShelfGrid`）、`renderer/src/components/ShelfGrid.tsx`（`SectionHeader` 显示 `N 本 · 12.3 MB`）、`renderer/src/lib/format.ts`（复用已有 `formatBytes`）。

**数据结构变更**：**无**。`library.json` 不升版本。

**风险**：低。注意 `groupKeyOf` 的引用稳定性 —— 它是 `useCallback`，依赖 `[collections, shelfView, tagPaths, tagRoots]`，**不含 `sortKey/sortDir`**，所以排序变化不会让 `groupStats` 重算（这正是我们要的）。

---

### 4.4 需求 4 · 分组折叠（全部展开 / 部分展开）

**方案**：
- 折叠状态存在**渲染层**（`useState<Set<string>>`），**不落库**（折叠是瞬时视图状态，不是用户偏好）。
  - 理由：与现有「分批渲染游标 `limit`」同类，都是视图态；落库会让「打开 App 时书架处于半折叠」变得莫名其妙。
- **组标题可点击折叠/展开**（`SectionHeader` 加 chevron）。
- **「全部展开 / 部分展开」**：工具栏加一个分段控件：
  - `全部展开` / `全部折叠` / `部分展开`。
  - **「部分展开」的语义需要拍板**（见 §7 待明确事项）：推荐 = **「记住上次状态」**（首次进入时全部展开；用户手动折叠过的组保持折叠状态；提供「全部展开」按钮一键复位）。
- 折叠时组内**不渲染卡片**（`SectionBlock` 里 `section.books.length === 0` 时只渲染标题）→ 性能收益显著。

**改动文件**：`renderer/src/components/ShelfGrid.tsx`（折叠状态 + `SectionHeader` 交互）、`renderer/src/components/Toolbar.tsx`（展开/折叠控件）、`renderer/src/App.tsx`（传受控状态）。

**数据结构变更**：无。

**风险**：
- ⚠️ 折叠状态与 `limit` 分批游标交互：折叠再展开时，已渲染的卡片若超出 `limit` 会「少几本」。**修法**：展开时把该组的 `limit` 提升到「已渲染数 + 本组分批数」，或直接按组独立分批。**推荐**：折叠状态下不计入 `limit`（只统计展开组），展开时按需补渲。

---

### 4.5 需求 5 · 跨书连续阅读

#### （1）「读完一本」的定义

| 类型 | 判定 | 理由 |
|---|---|---|
| **漫画** | 滚动到**最后一页** 且**停留 ≥ 800 ms** | 纯「到最后一页」会因快速划过误触发；停留时间给用户「翻到底了但还在看这一页」的机会 |
| **小说** | 最后一章正文末尾（`chapters[last].result.index === totalChapters - 1` 且滚动到底） | 与小说现有「已到最后一章」提示一致（`NovelReader.tsx:713`） |

**实现**：漫画在 `ComicScrollReader` 末尾加一个**哨兵页**（`pageCount + 1` 的虚拟项），进入视口即视为「到末尾」；停留计时用 `IntersectionObserver` + 800ms 定时器。

#### （2）「下一本」的顺序口径

**裁决：按**当前书架排序口径 + 方向**得到的序列，且限定在**当前视图分组的序列**内。**

具体：
- 序列 = `visibleBooks`（已排序、已筛选的书），但**去掉 `activeTag` 之外的跨组跳转**？→ 不，简化：
- **序列 = 当前视图模式下的排序结果**（`sortBooks(filtered, sortKey, sortDir, groupKeyOf)` 的输出）。
- **跨组时**：目录视图下，书按 `groupKey` 分组排序（`shelfSort.ts:44-49`：分组顺序固定，方向只作用于组内）。→ 「下一本」= 序列中的下一个元素，**会自然跨组**（组 A 的最后一本的下一本 = 组 B 的第一本）。
- **推荐默认**：**限定在当前分组内**（读漫画 A 目录 → 读完 → 继续 A 目录的下一本，而不是跳到 B 目录）。
  - 理由：目录视图的语义是「这个目录是一个系列」，跨目录跳会打断沉浸。
  - **实现**：`nextInSequence(sequence, currentId, { sameGroup: true })` → 在 `groupKeyOf` 相同的子序列内找下一个；若已到该组末尾 → **该组读完**（提示「本目录已读完」）。
- **「按书库排序」的实现**：直接复用 `visibleBooks` 的顺序 → **排序口径与方向自动继承**（用户切到「按名称·升序」，连续阅读就按名称顺序）。**无需新配置。**

#### （3）实现位置

**推荐：渲染层**（`ReaderView` 持有序列，`ComicScrollReader` 只负责上报「到末尾」）。

- 主进程**不**需要提供「同组书目序列」—— 序列是纯客户端派生量，主进程重算一遍反而要同步。
- 数据流：`App.tsx` 计算 `visibleBooks` → 存入 `appStore`（新增 `readingSequence: BookItem[]`）→ `ReaderView` 读 → `ComicScrollReader` 到末尾时回调 `onReachEnd` → `ReaderView` 取 `sequence[current+1]` → 调 `openBook(next)`。

**改动文件**：`renderer/src/store/appStore.ts`（`readingSequence` + `openNextInSequence()`）、`renderer/src/App.tsx`（写入序列）、`renderer/src/reader/ReaderView.tsx`（跨书跳转 + 顶部提示条）、`renderer/src/reader/ComicScrollReader.tsx`（哨兵页 + `onReachEnd`）、`packages/core/src/util/readingOrder.ts`（纯函数）。

#### （4）上一本与「上滑回插」的共存

- **漫画没有上滑回插**（那是小说独有的机制）→ 漫画「向上滚过头 → 上一本最后一页」**无冲突**。实现：在 `ComicScrollReader` 顶部加**顶部哨兵**，进入即触发 `onReachStart`。
- **小说有上滑回插**（`NovelReader.tsx:369-397` `ensurePrev`）→ 「向上滚过头 → 上一本」**必须与之区分**：
  - 判据：`ensurePrev` 只在「当前窗口的第一章 index > 0」时前插上一章；「上一本」只在「**全书**的第一章（index === 0）且已到顶部」时触发。
  - → 两者不重叠：章级回插在书内，书级跳转在书边界。**无冲突，但必须在代码里写清楚判据**（否则后续维护者会改错）。

---

### 4.6 需求 6 · 阅读方向三选项（漫画=翻页方向 / 小说=排版方向，两套独立设置）

> **第 13 轮修订**：PM 已按主理人裁决定稿 REQ-06.10 —— **小说的三选项语义是「排版方向」而非「翻页方向」**，默认 `ltr`。本节据此重写。**注意：这推翻了我上一轮「小说本期不做方向」的裁决 —— 上一轮是因为语义未定，现在定了，所以能做，而且很轻。**

#### 4.6.1 两套独立设置（PM 的命名要求，已采纳）

| | 漫画 | 小说 |
|---|---|---|
| **设置项语义** | **翻页方向** | **排版方向** |
| **UI 文案** | 「翻页方向」 | 「排版方向」 |
| **类型** | `ReaderDirection = 'ltr' \| 'ttb' \| 'rtl'` | `NovelDirection = 'ltr' \| 'vertical' \| 'rtl'` |
| **默认值** | `'ttb'`（竖向无极滚动 = 现状） | **`'ltr'`**（= 现状） |
| **settings.json 字段** | `comicDirection` | `novelDirection` |
| **PRD 命名映射** | `reading.comicDirection` | `reading.novelDirection` |

> ⚠️ **两套设置互不影响，UI 上必须用不同文案**（「翻页方向」vs「排版方向」），否则用户会误认成同一个开关而互相覆盖。设置页的两个控件要**分区放置**，不要并排。

#### 4.6.2 漫画：加模式分支，不重写

- `ttb`（上→下）：**现状**，零改动。
- `ltr` / `rtl`：横向翻页。

**实现**：把 `ComicScrollReader` 的虚拟列表改为**方向感知**：
- `@tanstack/react-virtual` 支持 `horizontal: true` → 横向排列页，`scrollToIndex` 对齐 `start`。
- `ltr`：页序 0,1,2… 从左到右；滚动到末尾 → 下一本（与需求 5 联动）。
- `rtl`：**页序反转**（第 0 页在最右），且键盘 `←/→` 语义反转（`→` = 上一页）；滚动到**最左端** = 读完。
  - 「RTL = 页序反转」**是**。日漫（从右往左翻页）的通行做法就是页序反转 + 方向反转。
- **CSS**：`direction: rtl` 只影响**文本与内联流**，不改变虚拟列表的**页序**。→ 页序反转必须在**数据层**做（索引映射 `displayIndex = pageCount - 1 - realIndex`，不复制数组，避免大页数内存翻倍）。
- **缩放锚点**：`useZoomAnchor` 用的是 `scrollTop`；横向时要改成 `scrollLeft` → `hooks.ts` 的 `useZoomAnchor` 需要**方向参数**。

**改动文件**：`packages/core/src/types.ts`（`ReaderDirection`）、`renderer/src/reader/ComicScrollReader.tsx`（方向分支）、`renderer/src/reader/hooks.ts`（`useZoomAnchor` 支持横向）、`renderer/src/reader/ReaderView.tsx`（方向选择器 + 键盘语义）、`renderer/src/reader/types.ts`（props）。

#### 4.6.3 小说：排版方向（三个选项，全部是 CSS 级改动，**不重写阅读器**）

| 选项 | 语义 | 实现 | 复杂度 |
|---|---|---|---|
| **`ltr`（默认）** | 常规左对齐纵向排版 | **零改动**（= 现状） | — |
| **`vertical`** | **同 `ltr` + 章节标题吸顶** | 章节标题容器加 `position: sticky; top: 0` + 背景色 + `z-index` | **S** |
| **`rtl`** | 正文容器 `direction: rtl`，段落右对齐、首行缩进镜像 | 容器加 `direction: rtl`；`text-align` 默认会跟随 `direction` 变右对齐；首行缩进方向由 `direction` 自动镜像 | **S** |

**关键约束（好消息 —— 这就是为什么这个定稿很划算）**：
- 三个选项**都不改变滚动模型** → **无极滚动接章、上滑回插的视口补偿（`NovelReader.tsx:403-416`）、窗口裁剪（`:419-439`）三个机制全部不受影响**。
- **不需要** `writing-mode: vertical-rl`（真正的日文纵排）—— PM 定稿的 `vertical` 只是「左对齐 + 吸顶」，**不是**向下滚的纵排。→ **真纵排仍是 P2**（需要禁则处理 + 标点旋转 + 目录/进度重做，超出本期）。
- `rtl` 下的**滚动条方向**会跟着镜像（Chrome 的 `direction: rtl` 把滚动条移到左侧）—— 这是**预期行为**，但要在 UI 冒烟里确认不会让用户以为滚反了。

**改动文件**：`packages/core/src/types.ts`（`NovelDirection`）、`renderer/src/reader/NovelReader.tsx`（容器 `direction` + 章节标题 sticky）、`renderer/src/reader/novelTheme.ts`（读 `novelDirection`）、`renderer/src/SettingsView.tsx`（**两套文案分区**）、`main/store/settingsStore.ts`（加 `novelDirection` 字段）。

**风险**：低。都是 CSS 层改动；唯一要验的是 `rtl` 下滚动条镜像 + 章节吸顶在 `rtl` 下的定位方向。

**验收**：
- `tools/verify-v6.ts`：settings v2 的 `novelDirection` 白名单取值（`ltr`/`vertical`/`rtl`，默认 `ltr`）；旧文件缺字段 → 退回 `ltr`。
- `tools/qa-harness6.cjs`：三个选项各切一次 → 正文对齐正确、章节标题吸顶生效、滚动正常。
- `tools/verify-v6.ts`：**漫画 `comicDirection` 与小说 `novelDirection` 互不影响**（改一个另一个不变）—— 这是 PM 明确要求的「两套独立设置」，必须有断言护栏。


### 4.7 需求 7 · 小说字号可调

**现状：已实现！**
- `packages/core`… 准确说：`renderer/src/reader/novelTheme.ts:71` `NOVEL_FONT_SIZES = [17, 19, 21, 23]`，`:78-94` localStorage 读写。
- `renderer/src/reader/NovelReader.tsx:859-873` 字号选择面板（4 档），`:150` `useState(loadNovelFontSize)`。

**缺口（PRE-FINDINGS 已指出）**：
1. **只有 4 档离散值**，用户要「可调」→ 需要**连续可调**（滑杆 / 输入框）。
2. **存储割裂**：字号在 `localStorage`，其他设置在 `settings.json` → 换数据目录/换机时丢失；且 `localStorage` 不随数据目录迁移。
3. 主题同理在 `localStorage`。

**方案**：
- **步进改为连续**：`NOVEL_FONT_SIZES` 保留为「快捷档位」（4 个按钮），**外加一个滑杆或数字输入**（范围 14–28px，步进 1）。
- **存储统一到 `settings.json` v2**：`novelFontSize: number`（默认 19）、`novelTheme: 'light'|'sepia'|'dark'`（默认 light）。
- **存量迁移**：首次启动读 `localStorage` 的 `lp.novel.fontSize` / `lp.novel.theme` → 写入 settings.json → **删除 localStorage 键**（写完即清，避免两处打架）。
  - 迁移必须在 `SettingsStore.load()` 之后做（settings 与 localStorage 都在渲染层，localStorage 读不到主进程）→ 放在渲染层 `appStore.load()` 里做，或主进程暴露一个 `settings.importLegacy()`。
  - **推荐**：渲染层做（`appStore.load()` 里读 localStorage → 若有值且 settings 未设过 → `settings.set({novelFontSize})` → `localStorage.removeItem`）。

**改动文件**：`renderer/src/reader/novelTheme.ts`（改成 settings 读写 + 保留档位常量）、`renderer/src/reader/NovelReader.tsx`（字号控件加滑杆/输入）、`renderer/src/store/appStore.ts`（读 settings 的字号/主题 + 迁移）、`main/store/settingsStore.ts`（v2 字段）、`shared/ipc.ts`（`AppSettingsPayload`）。

**数据结构变更**：`settings.json` v2 加 `novelFontSize` / `novelTheme`。**`library.json` 不变。**

**风险**：低。注意 `NovelReader` 的字号要影响**所有**正文块（`NovelChapter.tsx` 收 `fontSize` prop，已支持）。

---

### 4.8 需求 8 · i18n 四语

见 §三（完整设计）。要点回顾：
- 方案：自建 `t()`，零依赖。
- 落库文案：**evidence 走反查表**，零 schema 变更。
- 繁简：两套独立文件。
- 日语：文案层留口（复数结构一致 + locale 感知字体栈），**纵排本期不做**。
- 工作量：约 4200 处（renderer 1576 + main 2507 + shared 140），core 1432 处不动。
- 闸门：`tools/verify-i18n.ts` 断言四语 key 集合一致 + 变量集合一致 + 复数齐全。

---

### 4.9 需求 9 · 修 bug：标签与合集面板多次点击互串状态

#### 已实测定位（**不是** PRE-FINDINGS 猜测的「React 状态复用」）

**排除猜测 1：React 状态复用 —— 已排除。**
用 jsdom + 真实 React 18.3.1 实测：面板关闭 → 卸载 → DOM 节点重建（`tag DOM node identical across close/reopen? false`）→ **面板本地 `useState` 不可能互串**。

**排除猜测 2：id 空间冲突 —— 概率极低但存在。**
`createTag` 用 `sha1(parentId:name:Date.now())`、`createCollection` 用 `sha1(name:now:random)`，都是 12 位 hex。理论上可碰撞。**但** `labelOf` 按 `shelfView` 分支查表（`App.tsx:245-262`），标签 id 只会去 `tagPaths` 查、合集 id 只会去 `collections` 查 → **碰撞不会造成跨视图串**。**建议仍加前缀**（`tag_` / `coll_`）作为纵深防御，但不是主因。

#### ✅ 真正根因（渲染级复现确认）：`activeTag` 跨视图残留

`App.tsx:112` 的 `activeTag` 是唯一的标签筛选状态（存 `tag:<id>` 或 `flat:<name>`）。
- `App.tsx:195-197` 只在「该标签从 `tagChips` 消失」时清它；
- **切换 `shelfView` 时从不清它**；
- `App.tsx:278-293` 的 `visibleBooks` **无条件**应用 `activeTag` 过滤，**与 `shelfView` 无关**。

**渲染级复现（真实 `App.tsx` 在 jsdom 中，mock `window.reader`）**：

```
=== 场景 A：直接进「合集」视图（无标签筛选）===
  组标题: [ '未归入合集 1 本', '我的合集 2 本' ]        ✅ 正确

=== 场景 B：切到「标签」视图 → 点标签胶囊「热血」 → 再切回「合集」===
  标签视图组标题: [ '未分类 1 本', '热血 1 本', '后宫 1 本' ]
  胶囊列表: [ '后宫1', '热血1' ]
  点「热血」后 → 组标题: [ '热血 1 本' ]
  ★ 切回合集视图 → 组标题: [ '我的合集 1 本' ]        ❌ 应为 2 本！
  ★ 可见书: []  ← 应为 b1,b2 两本！
  ★ 是否被标签筛选污染: 是（BUG 复现）

=== 场景 C：多次点击往返（标签→合集→标签→合集）===
  组标题: [ '我的合集 1 本' ]                          ❌ 状态不会自愈

=== 场景 D：清除标签筛选后，合集视图恢复？ ===
  组标题: [ '未归入合集 1 本', '我的合集 2 本' ]        ✅ 唯一变量就是 activeTag
```

**用户视角**：在标签视图点了一个标签 → 切到合集视图 → **合集里的书少了一半，合集显示「1 本」而不是「2 本」，「未归入合集」整组消失**。这就是「多次点击互串」。

#### 🔴 顺带发现的第二个缺陷（同一功能域，更严重）

**`refreshAutoCollections` 是死代码 → 自动合集恒为空。**

```
grep -rn "refreshAutoCollections" apps/desktop packages/core
→ libraryStore.ts:1008（注释）、libraryStore.ts:1087（定义）   ← 无任何调用点
```

store 级实测（`.tmp/verify-auto-coll.ts`）：
```
创建后 bookIds = []                        ← CollectionPanel.tsx:109 传的是 []
手动调用 refreshAutoCollections 后 bookIds = ["c1","t1"]   ← 逻辑本身是对的
现状（只 upsertBooks）bookIds = []          ← 自动合集恒为空！
  → 合集视图下 groupKeyOf 找不到归属 → 所有书落进「未归入合集」
```

**后果**：
- 自动合集（按类型/标签/来源/系列）**永远 0 本**。
- 合集视图下**所有书都落进「未归入合集」** —— 这与用户说的「合集面板点了没反应 / 数字对不上」高度吻合。
- `scanner.ts` 扫描结束只调 `store.upsertBooks(books)`，**从不调** `refreshAutoCollections`。
  → **修复方案见 §4.13**（注意：不能简单地在 scanner 里接一行，会抹掉其它源的成员）。

#### 修复方案

**修复 A（主因）**：`activeTag` 与 `shelfView` 解耦。
1. **切视图时清 `activeTag`**：`useEffect(() => setActiveTag(null), [shelfView])`。
   - 但这会破坏「在标签视图筛完 → 切平铺还想保留筛选」的合理预期？→ **裁决：切视图清筛选**（视图模式是结构，筛选是临时的；保留跨视图筛选正是本 bug 的成因）。
2. **合集视图下隐藏标签筛选胶囊**：标签筛选对合集视图无语义（合集自带成员关系）。→ `Toolbar` 传 `showTagFilters={shelfView !== 'collections'}`。
3. **可选增强**：把 `activeTag` 收敛到 `appStore`（现在在 `App.tsx` 局部 `useState`），让「标签面板里点一个标签 → 立刻筛选」这类联动可实现（**这正是用户可能想要的「标签面板与合集面板联动」**，见 §7）。

**修复 B（自动合集）**：见 §4.13 + §4.15（**统一重算入口**，不是每个调用点各写一遍）。

**修复 C（纵深防御）**：标签 id / 合集 id 加前缀（`tag_` / `coll_`），消除理论碰撞。

**改动文件**：`renderer/src/App.tsx`、`renderer/src/components/Toolbar.tsx`、`renderer/src/store/appStore.ts`、`main/library/scanner.ts`、`main/store/libraryStore.ts`、`packages/core/src/types.ts`（id 前缀）。

**验收**：
- 新增 `tools/verify-v6.ts`：store 级断言「建自动合集 → 成员立即非空 → 改规则 → 成员更新 → 删书 → 成员收缩」。
- 扩展 `tools/qa-harness5.cjs`：UI 级断言「标签视图点标签 → 切合集视图 → 合集计数正确 → 清除筛选后一致」。

---

### 4.10 需求 10 · 漫画缩放百分比控件

#### 现状
- `renderer/src/reader/ReaderView.tsx:332-359`：底部工具条已有 `-` / `100%` / `+` 三件套。
- `:162-172`：**Ctrl + 滚轮**缩放（步长 `ZOOM_STEP = 0.1`）。
- `:11-13`：`MIN_ZOOM = 0.6`、`MAX_ZOOM = 2`、`ZOOM_STEP = 0.1`。
- `:62`：`const [zoom, setZoom] = useState(1)` → **不持久化**，每次开书回到 100%。
- `renderer/src/reader/hooks.ts:27-58`：`useZoomAnchor` 按 `scrollTop` 比例保持锚点。

#### 需求四项 → 实现

| 需求 | 实现 | 位置 |
|---|---|---|
| **滚轮调** | **在控件上悬停滚轮** → 调整缩放（步长 1%）；同时保留 **Ctrl+滚轮**（在漫画内容区）。**不拦截漫画内容区的普通滚轮**（那是翻页/滚动，绝不能劫持） | `ReaderView.tsx` 缩放组加 `onWheel`（`passive:false` + `preventDefault`，仅当 `event.target` 在缩放组内） |
| **按住左右拖** | **拖拽 scrubber**：按住百分比数值左右拖动 → 连续调缩放。**复刻已有的进度条拖拽模式**（`ReaderView.tsx:295-311` 的 `scrubbingRef` + `setPointerCapture`） | 缩放组内加一条细 slider（宽度 ~72px），`onPointerDown/Move/Up` |
| **输入精确 1%** | 点击百分比 → 切 `input[type=number]`（`step=1`、`min=50`、`max=400`），回车/失焦提交，`Esc` 取消 | 复用现有「点击恢复 100%」的按钮位置 |
| **百分比显示** | 已是 `{Math.round(zoom * 100)}%` | `ReaderView.tsx:348` |

**步长与范围调整**：`ZOOM_STEP` 从 `0.1` 改 `0.01`；范围从 `[0.6, 2]` 放宽到 `[0.5, 4]`（与 `core/viewer/viewerKernel.ts:30-31` 的 `MIN_ZOOM=0.5/MAX_ZOOM=4` 对齐 —— **现有两处不一致，本身是个小 bug**）。

**存储位置**：`settings.json` v2 加 `readerZoom: number`（默认 1.0）。
- **全局而非 per-book**：阅读器缩放是**设备级偏好**（与小说字号/主题同类），不是「这本书的进度」。进度归 `progress.json`，偏好归 `settings.json` —— 与现有分工一致。
- **不进 `progress.json`**：进度文件是「可丢」数据（`appStore.ts:610-613` 注释），偏好不该跟着丢。

**改动文件**：`renderer/src/reader/ReaderView.tsx`（控件组重写 + 持久化）、`renderer/src/reader/hooks.ts`（`useZoomAnchor` 不变）、`main/store/settingsStore.ts`（v2 字段）、`shared/ipc.ts`。

**风险**：
- ⚠️ **拖拽时缩放连续变化 → 锚点抖动**。`useZoomAnchor` 已按比例还原（`hooks.ts:42-55`），但连续拖拽会连续触发 `requestAnimationFrame` 双帧 → **拖拽期间应节流**（用 rAF 合并）。
- ⚠️ **缩放范围放宽到 400%** → 页面容器高度暴涨 → 虚拟列表测量值变化 → 必须验证 `useZoomAnchor` 的补偿不失效。

---

### 4.11 需求 11 · 插件系统

见 §二（完整设计）。

---

### 4.12 需求 12 · 两个示例插件

见 §2.8（查重 / 画质优化）。

---

### 4.13 M1.2 的五条路径映射（回应 PM 的 REQ-15.5）

PM 的 REQ-15.5 要求自动合集走**统一重算入口**，必须覆盖五条触发路径。本节给出每条路径的**精确落点（file:line）**、**统一入口的签名**、**调用点写法**，以及**幂等与防抖策略**。

> ⚠️ **修正一处口径**：team-lead 消息里写的「你的任务表 M1.2 写的是『接进 scanner + create/updateCollection 即时展开』」—— **那是我上一轮的旧稿**。当前文档的 M1.2 已经是「**统一重算入口（改签名取全库 + dirty 标志 + 读边界触发）**」，见 §4.13。下表是它的完整落点。

#### 4.13.1 统一入口的签名（唯一真入口）

```ts
// apps/desktop/src/main/store/libraryStore.ts

/**
 * ★自动合集的唯一真入口。
 *
 * 签名**刻意不接收 books 参数** —— 历史上它接收一个「要参与匹配的书列表」，
 * 而调用方（scanner）传的是「本次扫描的那一个源的书」，
 * 导致 refreshAutoCollections 会把其它源的成员**整体替换掉**（实测：4 本 → 2 本）。
 * 现在方法内部永远取 this.state.books（全库），从根上杜绝传错。
 *
 * @returns 本次是否真的改动了成员（false = 无变化，不落盘）
 */
refreshAutoCollections(): boolean {
  const books = this.state.books
  let changed = false
  for (const collection of this.state.collections) {
    if (collection.rule === null) continue
    const next = this.booksMatchingRule(collection.rule, books)
    const same = next.length === collection.bookIds.length &&
      next.every((id, index) => collection.bookIds[index] === id)
    if (same) continue
    collection.bookIds = next
    collection.updatedAt = Date.now()
    changed = true
  }
  if (changed) this.scheduleSave()
  return changed
}

/** 书库变了 → 自动合集可能要重算。**只置标志，不立即算**（避免一次操作算 N 次）。 */
private markAutoCollectionsDirty(): void {
  this.autoCollectionsDirty = true
}

/**
 * ★读边界的统一重算点。全系统**只有这一处**真正调用 refreshAutoCollections()。
 * 写侧只置 dirty，读侧才算 —— 于是：
 *   - 漏调不可能（写侧在同一文件里，编译期就能看到）
 *   - 一次操作触发多次写 → 合并成一次重算
 */
private ensureAutoCollectionsFresh(): void {
  if (!this.autoCollectionsDirty) return
  this.autoCollectionsDirty = false
  this.refreshAutoCollections()
}
```

#### 4.13.2 五条路径 → 精确落点

| # | REQ-15.5 路径 | 触发链（file:line） | 写侧动作 | 读侧重算点 |
|---|---|---|---|---|
| **1** | **扫描** | `main/library/scanner.ts:503` `this.store.upsertBooks(books)` → `libraryStore.ts:690` | `upsertBooks` 末尾 `this.markAutoCollectionsDirty()` | `listCollections()` / `getCollection()` / `saveNow()` |
| **2** | **改判（overrides）** | `main/ipc.ts:446` `store.setKind(...)` → `libraryStore.ts:728` ；撤销走 `main/ipc.ts:453` → `libraryStore.ts:747` | `setKind` / `clearKind` 末尾置 dirty | 同上 |
| **3** | **删除** | `main/library/fileOps.ts:77` `this.store.removeBooks([bookId])` → `libraryStore.ts:811` | `removeBooks` 末尾置 dirty | 同上 |
| **4** | **改元数据（标签 / 作者 / 系列）** | `main/ipc.ts:461` `store.updateMeta(bookId, patch)` → `libraryStore.ts:649` | `updateMeta` 末尾置 dirty | 同上 |
| **5** | **规则变更（autoCollection 定义被编辑）** | `main/ipc.ts:526` `store.createCollection(...)` → `libraryStore.ts:1010` ；编辑走 `main/ipc.ts:545` → `libraryStore.ts:1039` | `createCollection` / `updateCollection` 末尾置 dirty | 同上 |

**外加两条 PRD 未列但同样会改命中的路径**（必须一并覆盖，否则会漏）：

| # | 路径 | 触发链 | 为什么必须覆盖 |
|---|---|---|---|
| **6** | **删标签** | `main/ipc.ts:514` `store.deleteTag(tagId)` → `libraryStore.ts:965` | `deleteTag` 会清书上的 `tagIds`（`:975-978`）→ `tag` 规则的命中集变了 |
| **7** | **移除挂载源** | `main/ipc.ts:356` `store.removeSource(sourceId)` → `libraryStore.ts:596` | 整个源的书消失 → 所有规则命中集都变。**且此路径还有独立缺陷**（不清合集引用，见 §4.15 末） |

#### 4.13.3 具体改法（给 M1.2 的工程师，逐行）

```ts
// libraryStore.ts —— 7 处写侧，各加一行
upsertBooks(incoming)   { ...; this.scheduleSave(); this.markAutoCollectionsDirty() }   // :690
removeBooks(bookIds)    { ...; this.scheduleSave(); this.markAutoCollectionsDirty() }   // :811
setKind(bookId, kind)   { ...; this.scheduleSave(); this.markAutoCollectionsDirty() }   // :728
clearKind(bookId)       { ...; this.scheduleSave(); this.markAutoCollectionsDirty() }   // :747
updateMeta(bookId,patch){ ...; this.scheduleSave(); this.markAutoCollectionsDirty() }   // :649
deleteTag(tagId)        { ...; this.scheduleSave(); this.markAutoCollectionsDirty() }   // :965
removeSource(sourceId)  { ...; this.scheduleSave(); this.markAutoCollectionsDirty() }   // :596
createCollection(...)   { ...; this.scheduleSave(); this.markAutoCollectionsDirty(); return { ...collection, bookIds: this.freshMembersFor(collection) } }  // :1010
updateCollection(...)    { ...; this.scheduleSave(); this.markAutoCollectionsDirty(); return { ...updated, bookIds: this.freshMembersFor(updated) } }      // :1039

// libraryStore.ts —— 3 处读侧，各加一行
listCollections()       { this.ensureAutoCollectionsFresh(); return this.state.collections.map(...) }   // :993
getCollection(id)       { this.ensureAutoCollectionsFresh(); const found = ...; return ... }          // :1000
saveNow()               { this.ensureAutoCollectionsFresh(); /* 之后才组装 snapshot */ }                 // :499
```

**`createCollection` / `updateCollection` 的返回值要特殊处理**：这两个方法**直接返回给调用方**（`ipc.ts:526/545` 的返回值会进渲染层），所以返回前必须让成员已是最新 → 调 `ensureAutoCollectionsFresh()` 后再取 `bookIds`（不能只置 dirty 就返回，否则渲染层会拿到空数组再等一次刷新）。

```ts
// libraryStore.ts
private freshMembersFor(collection: Collection): string[] {
  this.ensureAutoCollectionsFresh()
  const found = this.state.collections.find((item) => item.id === collection.id)
  return found === undefined ? [] : [...found.bookIds]
}
```

#### 4.13.4 幂等与性能：会不会重复展开？

**答：会触发「置 dirty」多次，但只会「重算」一次。**

| 场景 | 置 dirty 次数 | 实际重算次数 | 机制 |
|---|---|---|---|
| 改名 / 移动（`fileOps.ts:160-161`） | **2 次**（`removeBooks` + `upsertBooks`） | **1 次** | 两次置 dirty 之间没有读边界 → 合并 |
| 删书（`fileOps.ts:77`） | 1 次 | 1 次 | — |
| 改判（`ipc.ts:446`） | 1 次 | 1 次 | — |
| 扫描 4214 本（`scanner.ts:503`） | **1 次**（upsertBooks 是批量调用，不是逐本） | 1 次 | 批量入口天然只触发一次 |
| 建合集并立刻查（`ipc.ts:526` → 渲染层拉列表） | 2 次（`createCollection` + 可能的 `updateCollection`） | 1~2 次 | 返回值那次会走 `ensureAutoCollectionsFresh`；后续列表读边界若 dirty 已清则不再算 |

**幂等保证**：`refreshAutoCollections()` 内部用 `same` 比较（`next.length` + 逐项相等），**成员没变就不改 `bookIds`、不 `scheduleSave`** → 重复调用无副作用。

**防抖/去重策略（三层）**：
1. **dirty 标志合并**：写侧只置位，读侧才算 → 天然合并同一操作内的多次写。
2. **结果比对去重**：`same` 比较 → 成员相同就不动、不落盘 → 重复触发零成本。
3. **`scheduleSave` 本身有 300ms debounce**（`libraryStore.ts:490-496` 的 `SAVE_DEBOUNCE_MS`）→ 多次重算最多落盘一次。

**性能实测**（`.tmp/verify-unified-recompute.ts`，真实 `LibraryStore`）：
```
4214 本 × 10 个自动合集，单次重算 = 1.438 ms
第二次测量（已一致）= 1.268 ms     ← 幂等路径同样便宜
```
→ 读边界触发时每次 `listCollections()` 多花 ~1.4ms，**可接受**（与目录统计实时聚合的 0.905ms 同量级）。

**极端情况**：`upsertBooks` 在扫描 4214 本时被调用 **1 次**（批量），不是 4214 次 → 扫描路径不会退化。

---

### 4.14 目录统计的双口径与缓存失效策略（Q11 最后一环）

> PM 已按我的建议把 REQ-03 拆成**双口径**：目录口径用 `sourceBooks`，分组口径用 `visibleBooks`。本节给出**缓存 key 设计 + 失效时机 + 具体实现**，供 M2.1 落地。

#### 4.14.1 两种口径的落点（PM 的提示已复核，正确）

| 口径 | 聚合源 | 随筛选变化 | 落在哪 | REQ |
|---|---|---|---|---|
| **目录口径** | `sourceBooks`（`App.tsx:128-131`） | **不变** | 目录卡片 / 目录树节点 / 目录视图的分组标题 | REQ-03.3 / 03.4 / 03.5 |
| **分组口径** | `visibleBooks`（`App.tsx:285-300`） | **随筛选变化** | 标签 / 合集视图的分组标题 | REQ-03.8 |

**PM 的实现提示已复核为正确**：现有 `ShelfGrid` 的 `groupTotals`（`ShelfGrid.tsx:190-197`）从 `books` prop（即 `visibleBooks`）算。**不能**把 `books` 换成 `sourceBooks` —— 那会让筛选整体失效。正确做法是**额外传一个 prop**。

#### 4.14.2 最终实现：两个独立的 `useMemo`，各算各的

**`App.tsx` 新增（目录口径）**：

```ts
/**
 * 目录统计：当前源全量、按目录分组。
 *
 * 口径固定为「该目录里有多少本漫画、多大」——**不受筛选影响**。
 * 用户在目录视图里筛了标签，标题仍应显示这个目录的真实规模，
 * 否则会出现「目录里有 584 本，标题写 12 本」的自相矛盾。
 *
 * 依赖只有 sourceBooks：books 或 currentSourceId 变化才重算，
 * 筛选条件（activeTag/kind/query）变化**不触发**重算。
 */
const directoryStats = useMemo(() => {
  const stats = new Map<string, { count: number; bytes: number }>()
  for (const book of sourceBooks) {
    if (book.kind !== 'comic') continue
    const key = book.groupPath
    const current = stats.get(key) ?? { count: 0, bytes: 0 }
    current.count += 1
    current.bytes += book.sizeBytes
    stats.set(key, current)
  }
  return stats
}, [sourceBooks])
```

**`ShelfGrid.tsx` 保留现有（分组口径）**，并**新增一个 prop**：

```tsx
// ShelfGrid.tsx
interface ShelfGridProps {
  /** 参与渲染的可见书目（已排序、已筛选） */
  books: BookItem[]
  groupKeyOf: (book: BookItem) => string
  /**
   * ★目录口径的统计：key → { count, bytes }。
   * 由 App 用 sourceBooks 聚合后传入（不受筛选影响）。
   * 仅在 shelfView === 'directory' 时用于分组标题。
   */
  statsByGroupKey?: Map<string, { count: number; bytes: number }>
  shelfView: ShelfViewMode
  // ...既有 props
}

// 分组标题取值：目录视图用目录口径，其余视图用分组口径
const groupTotal = (key: string): number => {
  if (shelfView === 'directory' && statsByGroupKey !== undefined) {
    return statsByGroupKey.get(key)?.count ?? 0
  }
  return groupTotals.get(key) ?? 0
}
```

#### 4.14.3 缓存 key 设计（回答 team-lead 的四个要素）

**核心认知：React 的 `useMemo` 依赖数组就是缓存 key。** 不需要手写 Map 缓存，也不需要显式版本号。

| team-lead 问的要素 | 落在哪个依赖上 | 备注 |
|---|---|---|
| **library 版本号** | **不需要** —— 用 `sourceBooks` 的**数组引用**代替 | `sourceBooks` 是 `useMemo([books, currentSourceId])` 的产物（`App.tsx:128-131`）。`books` 数组由 store 更新时整体替换 → 引用必变 → 自动失效。**显式版本号反而更危险**（会忘记 bump） |
| **挂载源集合** | `currentSourceId` → `sourceBooks` 依赖它 | 切源 → `sourceBooks` 引用变 → 目录口径重算 ✅ |
| **筛选条件（activeTag / kind / 搜索词）** | `visibleBooks` 依赖 `activeTag/deferredQuery/kind`（`App.tsx:300`）→ 分组口径重算；**目录口径不受影响** | 这正是双口径的价值：筛选变化只让**分组口径**失效 |
| **视图模式（groupPath vs groupKeyOf）** | `groupKeyOf` 是 `useCallback([collections, shelfView, tagPaths, tagRoots])`（`App.tsx:248`）→ 其**函数身份**就是视图模式的代理 | 切视图 → `groupKeyOf` 身份变 → 分组口径重算 ✅；目录口径不变（除非 currentSourceId 也变了） |

**⚠️ 依赖数组纪律（写错就会算错或白算）**：

| 纪律 | 后果 |
|---|---|
| `directoryStats` 的依赖**只能是 `[sourceBooks]`** | 多写 `activeTag` → 筛选一变就重算目录统计 → 双口径失效（退化成单口径） |
| `directoryStats` 的依赖**不能少写 `sourceBooks`** | 少了 → 换源后统计还是旧源的 |
| `groupTotals` 的依赖**保持 `[books, groupKeyOf]`**（现状 `ShelfGrid.tsx:197`） | — |
| `sourceBooks` / `groupKeyOf` / `visibleBooks` 的 `useMemo`/`useCallback` 依赖数组**必须完整** | 依赖不全 → 拿到过期闭包 → 统计数字错乱（这类 bug 最难查） |

#### 4.14.4 缓存失效时机（逐事件）

| 事件 | `books` 是否变 | 目录口径失效？ | 分组口径失效？ | 机制 |
|---|---|---|---|---|
| **扫描完成** | ✅ 变 | ✅ 重算 | ✅ 重算 | `refreshBooks()` → `set({ books })`（`appStore.ts`） |
| **改元数据（标签/作者/系列）** | ✅ 变 | ✅ 重算 | ✅ 重算 | `setMeta` → `set({ books: ...map })`（`appStore.ts:421`） |
| **删书** | ✅ 变 | ✅ 重算 | ✅ 重算 | `deleteBook` → `set({ books: filter })`（`appStore.ts:438`） |
| **加标签** | ✅ 变（`tagIds` 变了） | ✅ 重算 | ✅ 重算 | 同「改元数据」 |
| **改判 kind** | ✅ 变 | ✅ 重算（若该目录的漫画数变了） | ✅ 重算 | `setKind` → `set({ books })`（`appStore.ts:388`） |
| **移除挂载源** | ✅ 变 | ✅ 重算 | ✅ 重算 | `removeSource` → `set({ books: filter })` |
| **切筛选（标签/类型/搜索词）** | ❌ 不变 | ❌ **不重算**（口径固定） | ✅ 重算 | `visibleBooks` 变 → `groupTotals` 依赖的 `books` prop 变 |
| **切视图（flat/directory/tags/collections）** | ❌ 不变 | ❌ 不重算 | ✅ 重算 | `groupKeyOf` 身份变 |
| **展开/折叠分组** | ❌ 不变 | ❌ 不重算 | ❌ 不重算 | 不涉及统计源 |

**关键结论**：**折叠/展开分组不需要重算** —— 因为统计是**一次性全量聚合**（不是按可见卡片累加），展开只是显示已有结果。这解决了 team-lead 担心的「分组下拉展开时每次都重新聚合全部书」。

#### 4.14.5 性能与「分批渲染」陷阱

- **成本**：目录口径 4214 本单次遍历 ≈ **0.1~0.9ms**（实测全量分组聚合 0.905ms/次 @4214 本/60 组，`ShelfGrid.tsx:190-197` 同量级）；分组口径因 `visibleBooks` 更小而更快。两者合计 < 1.5ms，且**只在依赖变化时算**。
- **⚠️ 陷阱（现有代码已处理，新口径必须继承）**：`ShelfGrid` 是**分批渲染**（`PAGE_SIZE` 游标，`ShelfGrid.tsx:178`），若分组标题用 `section.books.length` 统计，会把「584 本的组」写成「120 本」。**目录口径的 `count` 必须同样用于分组标题**，不能混用 `section.books.length`。

#### 4.14.6 M2.1 的验收断言

| # | 断言 | 落点 |
|---|---|---|
| 1 | 目录口径的 `count`/`bytes` 与「该目录实际漫画数/字节和」一致 | `tools/verify-v6.ts`（纯函数抽取后可断言） |
| 2 | **筛选后目录统计不变**（口径固定） | `tools/verify-v6.ts` |
| 3 | 切换 `shelfView` 时，两种口径各自取到正确的值 | `qa-harness6.cjs`（UI） |
| 4 | 分组标题的「N 本」用聚合值，**不是** `section.books.length` | `qa-harness6.cjs`（分批渲染到底后仍显示总数） |
| 5 | 聚合耗时 < 5ms @4214 本（性能闸门） | `tools/verify-v6.ts` |

---

### 4.15 缺陷 E 专节：自动合集的统一重算入口（P0）

主理人要求：给出一个**统一的「书库变更 → 重算自动合集」入口**，避免每个调用点各写一遍。我先做了一个**决定性的反面实测**，结论推翻了「在 scanner 里接一行」的最直白做法。

#### 🔴 实测发现：`refreshAutoCollections(books)` 传「本次扫描的子集」会**抹掉其它源的成员**

`refreshAutoCollections(books: BookItem[])` 的参数是**要参与匹配的书列表**，方法内部会**整体替换** `collection.bookIds`（`libraryStore.ts:1091-1096`）：

```ts
const next = this.booksMatchingRule(collection.rule, books)   // ← 只在 books 里找
collection.bookIds = next                                    // ← 整体替换，不是并集
```

而 `scanner.ts:503` 的 `books` 只是**本次扫描的那一个源**的书。实测（`.tmp/verify-auto-coll-subset.ts`，真实 `LibraryStore`）：

```
建合集后 bookIds = []
两次 upsert 后，全库 bookIds 实际应为 4 本
[修法 A] refreshAutoCollections(本次扫描子集) → ["s2-a","s2-b"]
   → 期望 4 本，实际 2 本  ❌ 另一个源被抹掉
[修法 B] refreshAutoCollections(全库) → ["s1-a","s1-b","s2-a","s2-b"]  ✅
[修法 C] 方法内部取 this.state.books → ["s1-a","s1-b","s2-a","s2-b"]  ✅（且调用方不可能传错）
```

**所以「在 `scanner.ts` 的 `upsertBooks` 之后立刻调 `refreshAutoCollections(books)`」是错的** —— 它只在一个源时看起来正常，**多源用户会看到合集成员被随机抹掉**。这个坑比原缺陷更隐蔽。

#### ✅ 裁决：统一入口放在 `LibraryStore` 内部，且**改签名去掉参数**

**三层设计**：

```
┌─ 写侧：书库发生任何变化 → 只置一个 dirty 标志 ──────────────┐
│  upsertBooks / removeBooks / setKind / clearKind /          │
│  updateMeta / deleteTag / removeSource /                   │
│  createCollection / updateCollection                        │
│         ↓ 各自调 this.markAutoCollectionsDirty()            │
└──────────────────────────────────────────────────────────────┘
┌─ 读侧：唯一真正重算的地方 ──────────────────────────────────┐
│  listCollections() / getCollection() → ensureFresh()        │
│  saveNow() → ensureFresh()（落盘前保证 library.json 一致）    │
└──────────────────────────────────────────────────────────────┘
```

**具体改法（`main/store/libraryStore.ts`）**：

```ts
// ① 改签名：不再接收 books，方法内部用全库 —— 从根上杜绝「传子集」
/** 按规则刷新自动合集的成员（成员 = 规则在全库上的匹配结果，不是增量）。 */
refreshAutoCollections(): void {
  const books = this.state.books          // ← 永远是全库
  let changed = false
  for (const collection of this.state.collections) {
    if (collection.rule === null) continue
    const next = this.booksMatchingRule(collection.rule, books)
    // ...
  }
  if (changed) this.scheduleSave()
}

// ② dirty 标志 + 读边界触发
private autoCollectionsDirty = false

/** 书库变了 → 自动合集可能要重算。只置标志，不立即算（避免扫描 4214 本时算 N 次）。 */
private markAutoCollectionsDirty(): void {
  this.autoCollectionsDirty = true
}

/** 读边界统一重算。这是全系统**唯一**真正执行重算的地方。 */
private ensureAutoCollectionsFresh(): void {
  if (!this.autoCollectionsDirty) return
  this.autoCollectionsDirty = false
  this.refreshAutoCollections()
}
```

**写侧要置 dirty 的地方（全部在 `LibraryStore` 内部，外部调用方无需关心）**：

| 方法 | 行号 | 为什么影响自动合集 |
|---|---|---|
| `upsertBooks` | `:690` | 扫描入库：新增书、`kind` 变化（分类器升版后重判） |
| `removeBooks` | `:811` | 删书 / 改名换 id（`fileOps.ts:160`）→ 成员要收缩 |
| `setKind` | `:728` | **人工改判** → `kind` 规则的合集成员立刻变 |
| `clearKind` | `:747` | 撤销改判 → 同上 |
| `updateMeta` | `:649` | 改标签 / 作者 / **系列** → `tag` / `series` 规则命中变化 |
| `deleteTag` | `:965` | 删标签会清书上的 `tagIds` → `tag` 规则命中变化 |
| `removeSource` | `:596` | 移除挂载源 → 该源全部书消失 |
| `createCollection` | `:1010` | **新建自动合集** → 必须立刻展开（否则用户看到 0 本） |
| `updateCollection` | `:1039` | 改规则 / 改手动成员 → 重算 |

**读侧要触发的地方**：
- `listCollections()`（`:993`）—— 渲染层拉列表的入口
- `getCollection()`（`:1000`）
- `saveNow()`（`:499`）—— 落盘前重算，保证 `library.json` 里的自动合集成员与书库一致
- `createCollection()` / `updateCollection()` 的**返回值**—— 建完立刻返回已展开的成员（`CollectionPanel` 依赖返回值做乐观 UI）

#### 为什么这个设计比「每个调用点各写一遍」好

| 对比项 | 每点各写 | **统一入口（本裁决）** |
|---|---|---|
| 漏一个调用点 | **必然发生**（原缺陷就是这么来的） | 结构性不可能 —— 所有写操作都在 `LibraryStore` 内部，dirty 标志跟它们在同一文件 |
| 「传错 books 子集」 | 可能（实测会抹成员） | **结构上不可能** —— 方法没有 books 参数了 |
| 扫描 4214 本的性能 | 每个写点算一次 → O(N) 次重算 | dirty 标志合并 → **一次读边界只算一次** |
| 外部调用方要不要知道 | 每个调用方都要记得调 | **完全不知道** —— `scanner.ts` / `fileOps.ts` / `ipc.ts` 一行都不用改 |

**性能实测**（`.tmp/verify-unified-recompute.ts`，真实 `LibraryStore`，4214 本 × 10 个自动合集）：

```
单次重算 = 1.438 ms
第二次测量（已一致）= 1.268 ms
→ 读边界触发时每次 listCollections 多花 ~1.4ms（可接受）
```

对比：目录统计实时聚合是 **0.905 ms/次**（`.tmp/verify-v6-probe.ts`）。同一个量级，**不需要**为自动合集引入「落库 + 迁移」。

#### 四个场景的验证结果（真实 store）

```
[1] 扫描后「全部漫画」=  ["c1","c2"]        ← 缺陷 E 修复（原来恒为空）
[2] 删 c2 后      =  ["c1"]                    ← 成员收缩
[3] c1 改判 novel 后=  []                      ← 改 kind 后立即变化
[4] 标签合集刚建   =  [] → 重算后 ["n1"]        ← 新建自动合集立刻展开
[5] 删标签后       =  []                        ← 删标签后成员变化
```

#### 关于「删除后合集引用」的修正（回应主理人的更正）

主理人更正得对，我补充三点：

1. **`removeBooks`（`:811`）已经清了所有合集的 `bookIds`**（含自动合集），所以**不会有悬空引用**。
2. **但自动合集被清空后必须重算才能恢复正确成员** —— 这正是缺陷 E 的延伸：`removeBooks` 把自动合集也清成了空，若不重算，删一本书会让**所有**自动合集变成 0 本（不只是少一本）。
   - 实测：`删书前 = ["s1-a","s1-b","s2-a","s2-b"]` → `removeBooks 后（未重算）= ["s1-b","s2-a","s2-b"]` → `重算后 = ["s1-b","s2-a","s2-b"]` ✅ 收缩正确。
3. **手动合集与自动合集语义不同**：手动合集的成员是**用户挑的快照**，删书就该少一本（`removeBooks` 的现有行为正确）；自动合集的成员是**规则算出来的**，删书后重算自然就不含它了。**统一入口同时正确处理两者**。

#### ⚠️ 附带发现的第 6 个缺陷：`removeSource` 不清合集引用

`removeSource`（`:596-607`）删了源和它的书、清了 `overrides`/`meta`，**但没有清 `collections[].bookIds`** → 移除挂载源后，合集里留下**指向不存在书的悬空 id**。

对比 `removeBooks`（`:820-823`）是清了 的 —— 说明这是 `removeSource` 的**遗漏**。

**修复**：在 `removeSource` 里复用同一段清理逻辑（或调用 `removeBooks(removedIds)`），并置 dirty。**必须修**，否则用户移除一个源后，那个源的书会在合集里显示成「幽灵成员」。

#### 验收标准（建议给 QA）

| # | 断言 | 落点 |
|---|---|---|
| 1 | 建自动合集（`kind=comic`）→ **成员立即非空**且与规则一致 | `tools/verify-v6.ts` |
| 2 | 扫描入库后 → 自动合集成员自动更新 | `tools/verify-v6.ts` |
| 3 | 改一本书的 `kind` → 自动合集成员**立即变化** | `tools/verify-v6.ts` |
| 4 | 删一本书 → 自动合集成员收缩；手动合集成员收缩 | `tools/verify-v6.ts` |
| 5 | 删标签 → `tag` 规则合集成员变化 | `tools/verify-v6.ts` |
| 6 | **移除挂载源 → 该源的书从所有合集消失（无悬空 id）** | `tools/verify-v6.ts` |
| 7 | **多源场景**：源 A 扫描后源 B 扫描 → 自动合集同时含 A 和 B 的书（防「子集抹除」回归） | `tools/verify-v6.ts` |
| 8 | UI 级：合集视图下自动合集显示正确本数 | `qa-harness5.cjs` 扩展 |

> **给 QA 的提醒**：现有 `qa-harness5.cjs:716` 的断言是「自动规则可创建合集」，**只验了对话框出现**，没验成员非空 —— 这是盲区。新断言必须验**成员内容**，不能只验存在性。

---

## 五、schema v6 数据结构

### 5.1 裁决：**`library.json` 保持 v5，不升版本**

| 需求 | 是否需要 `library.json` 新字段 | 去处 |
|---|---|---|
| 1 删除书 | ❌ | — |
| 2 目录多样式 | ❌ | `settings.json` v2 |
| 3 目录统计 | ❌ | 渲染时聚合 |
| 4 分组折叠 | ❌ | 渲染层瞬时态 |
| 5 跨书连续阅读 | ❌ | 渲染时派生 |
| 6 阅读方向 | ❌ | `settings.json` v2 |
| 7 小说字号 | ❌ | `settings.json` v2 |
| 8 i18n | ❌ | `settings.json` v2 + `shared/i18n/locales/*` |
| 9 标签合集互串 | ❌ | 修复代码 |
| 10 缩放控件 | ❌ | `settings.json` v2 |
| 11/12 插件 | ❌ | `plugin.json`（插件目录） |

→ **没有任何一条需求需要改 `BookItem`。零数据迁移风险。**

### 5.2 `library.json` —— 保持 v5（不改）

```ts
// packages/core/src/types.ts —— v6 不新增字段
export interface BookItem {
  id: string; sourceId: string; uri: string; relPath: string
  title: string; format: BookFormat; kind: BookKind
  confidence: number; needsConfirm: boolean
  evidence: string[]          // ⚠️ 保持 string[]，不国际化、不改结构（见 §3.5）
  overridden: boolean; autoKind?: BookKind
  sizeBytes: number; mtime: number
  groupPath: string
  tags: string[]; tagIds: string[]
  author: string | null; series: string | null; seriesIndex: number | null
  pageCount: number | null; coverPath: string | null
  addedAt: number; progress: BookProgress | null
}
```

**唯一可选的微调**（非必需）：标签/合集 id 加前缀防碰撞。

```diff
- id: createHash('sha1').update(`${parentId ?? 'root'}:${trimmed}:${Date.now()}`).digest('hex').slice(0, 12),
+ id: 'tag_' + createHash('sha1').update(`${parentId ?? 'root'}:${trimmed}:${Date.now()}`).digest('hex').slice(0, 12),
```
⚠️ **注意**：改 id 前缀会让**已有的 `tagIds` 引用失效**（书上的 `tagIds` 指向旧 id）→ 需要迁移。**建议：v6 不改，留到 v7 统一做一次 id 规范化迁移。**（或只给**新增**的合集 id 加 `coll_` 前缀 —— 合集 id 不被书引用，零迁移成本。**推荐后者**。）

### 5.3 `settings.json` —— 升 v2

```ts
// apps/desktop/src/main/store/settingsStore.ts
export interface AppSettings {
  cacheDir: string | null
  viewMode: ShelfViewMode
  sortKey: ShelfSortKey
  sortDir: SortDirection
  sidebarCollapsed: boolean

  // ── v6 新增 ───────────────────────────────────────────────
  /** 界面语言 */
  locale: Locale                       // 'en' | 'zh-Hans' | 'zh-Hant' | 'ja'
  /** 目录视图内的呈现方式 */
  directoryLayout: 'grid' | 'list'
  /** 漫画阅读缩放倍率（全局设备偏好） */
  readerZoom: number                   // 0.5 ~ 4.0，默认 1.0
  /** 漫画「翻页方向」 */
  comicDirection: ReaderDirection      // 'ltr' | 'ttb' | 'rtl'，默认 'ttb'
  /** 小说「排版方向」—— 与 comicDirection 是两套独立设置（PRD REQ-06.10） */
  novelDirection: NovelDirection       // 'ltr' | 'vertical' | 'rtl'，默认 'ltr'
  /** 小说字号（px） */
  novelFontSize: number                // 14 ~ 28，默认 19
  /** 小说主题 */
  novelTheme: 'light' | 'sepia' | 'dark' // 默认 'light'
}
```

**JSON 示例**（对齐现有 v1 风格）：
```json
{
  "version": 2,
  "cacheDir": null,
  "viewMode": "directory",
  "sortKey": "recent",
  "sortDir": "desc",
  "sidebarCollapsed": false,
  "locale": "zh-Hans",
  "directoryLayout": "grid",
  "readerZoom": 1,
  "comicDirection": "ttb",
  "novelDirection": "ltr",
  "novelFontSize": 19,
  "novelTheme": "light"
}
```

> ⚠️ **字段名变更说明**：上一稿把漫画方向叫 `readerDirection`。为与小说的 `novelDirection` 构成**对称且不歧义**的一对，改名为 **`comicDirection`**。PRD 的 `reading.comicDirection` / `reading.novelDirection` 是**设置页的分组路径**，落到 `settings.json` 时就是这两个扁平字段（现有 `settings.json` 本就是扁平结构，没有嵌套）。
> **向后兼容**：`sanitizeSettings` 是白名单清洗器 → 旧文件里的 `readerDirection` 会被**忽略**（当作未知字段）→ 用户升级后漫画方向回到默认 `ttb`（= 现状，无感知）。**无需迁移函数。**

**迁移**：现有 `sanitizeSettings`（`settingsStore.ts:72-84`）是**白名单取值 + 未知字段忽略**的清洗器 → **加字段即自动向后兼容**（旧文件缺字段 → `oneOf(raw['locale'], LOCALES, 'zh-Hans')` 退回默认）。**无需写迁移函数**，只需把 `SETTINGS_VERSION` 从 1 改 2。

### 5.4 `hashes.json` —— 新增（独立文件，v1）

```ts
// apps/desktop/src/main/store/hashStore.ts
export interface HashEntry {
  /** 文件内容的 MD5（hex，小写） */
  md5: string
  /** 计算时的文件大小 —— 失效判据之一 */
  size: number
  /** 计算时的 mtime（epoch ms）—— 失效判据之一 */
  mtime: number
  /** 计算时间 */
  at: number
}
export interface HashSnapshot {
  version: 1
  /** bookId → 哈希条目 */
  entries: Record<string, HashEntry>
}
```

**JSON 示例**：
```json
{
  "version": 1,
  "entries": {
    "a1b2c3d4e5f6": { "md5": "9f86d081884c7d659a2feaa0c55ad015", "size": 20971520, "mtime": 1763600000000, "at": 1763600100000 }
  }
}
```

**为什么独立文件**：
- `library.json` 已 4.2MB 且每次扫描全量重写 → 哈希表跟着重写是纯浪费；
- 哈希是**按需、渐进填充**的（只有用户点「查重」才算）→ 不该常驻扫描路径；
- 损坏时只需重建哈希，不影响书库。

**失效判定**：`(size, mtime)` 与书库 `BookItem.sizeBytes/mtime` 比对，一致则复用，不一致则重算。**与现有 `classifierVersion` 增量机制同构。**

**不与目录统计耦合**：目录统计用 `BookItem.sizeBytes`（扫描时已有），哈希用独立的 `hashes.json`。**两套数据、两个生命周期。**

### 5.5 `plugin.json` —— 见 §2.4

---

## 六、任务分解表

**排序说明**：按依赖关系。**M1 是地基**（修已存在的缺陷 + 基础设施），**M2–M4 可并行**，**M5 依赖 M1**（插件要用修好的删除/查重能力）与 **M4**（插件 UI 要 i18n 感知）。

| # | 任务 | 涉及文件 | 依赖 | 可并行组 | 复杂度 |
|---|---|---|---|---|---|
| **M1** | **地基：修四个已存在缺陷 + 基础设施** | | — | **P0 串行前置** | **L** |
| M1.1 | **远程 provider 递归删除**（core 共享算法 + 三协议接入） | `packages/core/src/util/recursiveDelete.ts`(新)、`packages/core/src/index.ts`、`main/providers/remote/smbProvider.ts`、`ftpProvider.ts`、`webdavProvider.ts` | — | P0-A | M |
| **M1.2** | **修复自动合集恒为空 + 统一重算入口**（`refreshAutoCollections()` 去参数取全库 + dirty 标志 + 读边界触发；**覆盖 REQ-15.5 五条路径 + 删标签 + 移除源**（落点见 §4.13.2）；`removeSource` 清悬空引用） | `main/store/libraryStore.ts` | — | P0-A | **M** |
| M1.3 | **修复标签/合集互串**（`activeTag` 跨视图残留 + 合集视图隐藏标签筛选 + `activeTag` 入 store） | `renderer/src/App.tsx`、`renderer/src/components/Toolbar.tsx`、`renderer/src/store/appStore.ts` | — | P0-A | **M** |
| M1.4 | **`settings.json` 升 v2**（locale / directoryLayout / readerZoom / **comicDirection** / **novelDirection** / novelFontSize / novelTheme）+ 存量 localStorage 迁移 | `main/store/settingsStore.ts`、`shared/ipc.ts`、`renderer/src/store/appStore.ts` | — | P0-A | **S** |
| M1.5 | **共享契约补齐**（`ReaderDirection` / `NovelDirection` / `DirectoryLayout` / `Locale` 类型 + `shared/pluginApi/types.ts` 骨架 + `shared/pluginApi/ui.ts`（含设置项 schema，§2.11.6）） | `packages/core/src/types.ts`、`apps/desktop/src/shared/pluginApi/types.ts`(新)、`apps/desktop/src/shared/pluginApi/ui.ts`(新) | — | P0-A | **S** |
| M1.6 | **新增验收脚本骨架** `tools/verify-v6.ts` + `tools/verify-i18n.ts` + `tools/verify-plugins.ts`（空壳 + 基础断言） | `tools/verify-v6.ts`(新)、`tools/verify-i18n.ts`(新)、`tools/verify-plugins.ts`(新)、`package.json` | M1.5 | P0-A | **S** |
| **M2** | **书架增强** | | M1.3, M1.4, M1.5 | **P1（与 M3/M4 并行）** | **M** |
| M2.1 | **目录统计双口径实时聚合**（`directoryStats`（源口径，`sourceBooks`）+ `groupTotals`（分组口径，`visibleBooks`）；`ShelfGrid` 新增 `statsByGroupKey` prop；**缓存 key = useMemo 依赖数组**，见 §4.14） | `renderer/src/App.tsx`、`renderer/src/components/ShelfGrid.tsx`、`renderer/src/lib/format.ts` | M1.5 | P1-A | **M** |
| M2.2 | **目录视图多样式**（`directoryLayout` grid/list + 列表行渲染 + 工具栏控件） | `renderer/src/components/Toolbar.tsx`、`renderer/src/components/ShelfGrid.tsx`、`renderer/src/App.tsx` | M1.4, M1.5 | P1-A | **M** |
| M2.3 | **分组折叠**（组标题折叠 + 全部展开/折叠/部分展开 + 与分批游标协同） | `renderer/src/components/ShelfGrid.tsx`、`renderer/src/components/Toolbar.tsx`、`renderer/src/App.tsx` | M1.3 | P1-A | **M** |
| **M3** | **阅读器增强** | | M1.4, M1.5 | **P1（与 M2/M4 并行）** | **L** |
| M3.1 | **缩放百分比控件**（悬停滚轮 / 拖拽 scrubber / 精确输入 / 步长 0.01 / 范围 0.5–4 / 持久化） | `renderer/src/reader/ReaderView.tsx`、`renderer/src/reader/hooks.ts` | M1.4 | P1-B | **M** |
| M3.2 | **小说字号连续可调 + 存储统一**（滑杆/输入 + settings.json + localStorage 迁移） | `renderer/src/reader/novelTheme.ts`、`renderer/src/reader/NovelReader.tsx`、`renderer/src/reader/NovelChapter.tsx` | M1.4 | P1-B | **M** |
| M3.3 | **跨书连续阅读**（core 序列纯函数 + 哨兵页 + 上一本/下一本 + 跨组策略） | `packages/core/src/util/readingOrder.ts`(新)、`renderer/src/reader/ComicScrollReader.tsx`、`renderer/src/reader/ReaderView.tsx`、`renderer/src/store/appStore.ts`、`renderer/src/App.tsx` | M1.5, M2.1 | P1-B | **L** |
| M3.4 | **漫画阅读方向**（`ltr/ttb/rtl` 横向/竖向分支 + RTL 页序反转 + 锚点横向适配 + 键盘语义） | `renderer/src/reader/ComicScrollReader.tsx`、`renderer/src/reader/hooks.ts`、`renderer/src/reader/ReaderView.tsx`、`renderer/src/reader/types.ts` | M1.5, M3.1 | P1-B | **L** |
| M3.5 | **小说排版方向**（`ltr` / `vertical`（左对齐+章节吸顶）/ `rtl`（容器 `direction: rtl`）—— **纯 CSS 级，不重写阅读器**，§4.6.3） | `renderer/src/reader/NovelReader.tsx`、`renderer/src/reader/novelTheme.ts`、`renderer/src/SettingsView.tsx` | M1.4, M1.5 | P1-B | **S** |
| **M4** | **i18n 四语** | | M1.4, M1.5 | **P1（与 M2/M3 并行）** | **L** |
| M4.1 | **i18n 骨架**（`shared/i18n/`：t() / locale 检测 / 插值 / 复数 / 4 语空词条 / 设置页语言选择器） | `apps/desktop/src/shared/i18n/*`(新)、`renderer/src/SettingsView.tsx`、`renderer/src/components/DataSection.tsx` | M1.4 | P1-C | **M** |
| M4.2 | **渲染层全量替换**（37 文件，按 components → reader → App 分批） | `renderer/src/**/*.tsx`（37 文件） | M4.1 | P1-C | **L** |
| M4.3 | **主进程错误 message 替换**（IPC handler / scanner warning / provider 错误 / 文件操作） | `main/ipc.ts`、`main/library/*.ts`、`main/providers/**/*.ts`、`main/store/*.ts` | M4.1 | P1-C | **M** |
| M4.4 | **evidence 反查表 + 术语表 + 验收闸门** | `shared/i18n/evidence.ts`(新)、`shared/i18n/locales/*.json`、`tools/verify-i18n.ts`、`docs/GLOSSARY.md`(新) | M4.2, M4.3 | P1-C | **M** |
| **M5** | **插件系统** | | M1.1, M1.5, M2.1, M4.1 | **P2（最后，可再切两批）** | **XL** |
| M5.1 | **插件契约与 manifest 校验**（`shared/pluginApi/` 完整化 + `main/plugins/manifest.ts` + 权限白名单） | `shared/pluginApi/*.ts`、`main/plugins/manifest.ts`(新) | M1.5 | P2-A | **M** |
| M5.1b | **`packages/plugin-sdk`（纯 `.d.ts`）+ `plugin-template/` 脚手架**（TypeScript 一等公民；SDK 只导出类型，**零运行时**；模板默认编译到 CJS 以满足 L1 约束，§2.11.5） | `packages/plugin-sdk/package.json`(新)、`packages/plugin-sdk/index.d.ts`(新)、`plugin-template/`(新) | M1.5 | P2-A | **S** |
| M5.2 | **插件注册表 + 沙箱加载**（`main/plugins/registry.ts`、`sandbox.ts`、`hostApi.ts`、`pluginService.ts`；`node:vm` + 无 require + timeout + 能力裁剪；**L1 入口强制 CJS**；**core 纯函数注入 `context.core`**，签名见 §2.11.5） | `main/plugins/*.ts`(新)、`main/ipc.ts`、`shared/ipc.ts`、`preload/index.ts` | M5.1 | P2-A | **L** |
| M5.3 | **渲染侧声明式 UI 宿主**（`renderer/src/plugins/`：`PluginHost.tsx`、`widgets.tsx`、面板/工具条/设置二级界面 + 文档页；**渲染层不加载任何插件代码**） | `renderer/src/plugins/*`(新)、`renderer/src/SettingsView.tsx`、`renderer/src/reader/ReaderView.tsx` | M5.2, M4.1 | P2-B | **L** |
| M5.4 | **`hashes.json` 缓存 + MD5 服务**（`main/store/hashStore.ts` + `api.hashes` + 并发限流 + 失效判定） | `main/store/hashStore.ts`(新)、`main/plugins/hostApi.ts`、`packages/core/src/util/hash.ts`(新) | M5.2 | P2-B | **M** |
| M5.5 | **示例插件 A：查重**（core 查重算法 + MD5 + 名字/P数/作者相似度 + 结果面板 + 批量删除） | `packages/core/src/util/dedupe.ts`(新)、`plugins/lumenprism.dedupe/`(新) | M5.3, M5.4, M1.1 | P2-C | **L** |
| M5.6 | **示例插件 B：画质优化**（`utilityProcess` L2 + wasm 执行体 + 阅读时调节 + 结果缓存） | `main/plugins/workerHost.ts`(新)、`plugins/lumenprism.waifu2/`(新)、`renderer/src/reader/ReaderView.tsx` | M5.3, M5.4 | P2-C | **XL**（wasm 依赖外部获取） |
| M5.7 | **`lpplugin://` 插件资源协议 + CSP 收紧**（照抄 `lpcover://` 实现；`img-src` 加 `lpplugin:`；**`script-src` 不加 `file:`**） | `main/index.ts`、`main/protocols.ts`(新)、`renderer/index.html` | M5.3 | P2-B | **S** |
| M5.8 | **插件验收闸门**（`tools/verify-plugins.ts` 11 条断言 + 文档页快照 + 沙箱逃逸测试 + **入口扩展名解析测试**） | `tools/verify-plugins.ts` | M5.5, M5.6, M5.7 | P2-C | **M** |

### 6.1 任务依赖图

```mermaid
graph LR
  M11["M1.1 远程递归删除"]
  M12["M1.2 自动合集修复"]
  M13["M1.3 标签/合集互串修复"]
  M14["M1.4 settings v2"]
  M15["M1.5 共享契约类型"]
  M16["M1.6 验收脚本骨架"]
  M21["M2.1 目录统计"]
  M22["M2.2 目录多样式"]
  M23["M2.3 分组折叠"]
  M31["M3.1 缩放控件"]
  M32["M3.2 小说字号"]
  M33["M3.3 跨书连续阅读"]
  M34["M3.4 漫画阅读方向"]
  M35["M3.5 小说排版方向"]
  M41["M4.1 i18n 骨架"]
  M42["M4.2 渲染层 i18n"]
  M43["M4.3 主进程 i18n"]
  M44["M4.4 evidence 反查 + 闸门"]
  M51["M5.1 插件契约"]
  M51b["M5.1b plugin-sdk + 脚手架"]
  M52["M5.2 沙箱加载"]
  M53["M5.3 声明式 UI 宿主"]
  M54["M5.4 hashes 缓存"]
  M55["M5.5 示例插件：查重"]
  M56["M5.6 示例插件：画质优化"]
  M57["M5.7 lpplugin 协议 + CSP"]
  M58["M5.8 插件验收"]

  M15 --> M16
  M15 --> M13
  M15 --> M21
  M15 --> M33
  M14 --> M13
  M14 --> M22
  M14 --> M31
  M14 --> M32
  M14 --> M41
  M13 --> M23
  M21 --> M33
  M31 --> M34
  M14 --> M35
  M15 --> M35
  M41 --> M42
  M41 --> M43
  M42 --> M44
  M43 --> M44
  M11 --> M55
  M15 --> M51
  M15 --> M51b
  M51 --> M51b
  M51 --> M52
  M52 --> M53
  M52 --> M54
  M53 --> M55
  M54 --> M55
  M54 --> M56
  M53 --> M56
  M53 --> M57
  M55 --> M58
  M56 --> M58
  M57 --> M58
```

**并行分组**：
- **P0**（串行前置）：M1.1 – M1.6（组内 M1.1/M1.2/M1.3/M1.4/M1.5 可并行）
- **P1**（三路并行）：M2 组 ｜ M3 组 ｜ M4 组（M3.5 小说排版方向可与 M3.1~M3.4 并行）
- **P2**（插件，最后）：M5.1 → M5.1b → M5.2 → {M5.3, M5.4} → {M5.5, M5.6, M5.7} → M5.8

### 6.2 验收落点（新增脚本）

| 需求 | 落点 |
|---|---|
| 1 删除（含目录型、远程） | `tools/verify-v6.ts`（递归删除正确性 + 护栏） |
| 2 目录多样式 | `tools/qa-harness6.cjs`（UI） |
| 3 目录统计 | `tools/verify-v6.ts`（聚合正确性 + 性能） |
| 4 分组折叠 | `tools/qa-harness6.cjs`（UI） |
| 5 跨书连续阅读 | `tools/verify-v6.ts`（序列纯函数）+ `qa-harness6.cjs`（UI） |
| 6 阅读方向 | `tools/qa-harness6.cjs`（UI） |
| 7 小说字号 | `tools/qa-harness6.cjs`（UI）+ settings 持久化断言 |
| 8 i18n | `tools/verify-i18n.ts`（四语 key 集合一致 + 变量一致 + 复数齐全） |
| 9 标签合集互串 | `tools/verify-v6.ts`（自动合集 8 条断言，见 §4.13）+ `qa-harness5.cjs` 扩展（跨视图筛选） |
| 10 缩放控件 | `tools/qa-harness6.cjs`（UI：滚轮/拖拽/输入三条路径） |
| 11 插件系统 | `tools/verify-plugins.ts`（manifest/沙箱/权限/契约 11 条，含入口扩展名解析） |
| 12 示例插件 | `tools/verify-plugins.ts`（查重算法断言）+ `qa-harness6.cjs`（UI） |

**沙箱纪律**（沿用）：破坏性操作只在 `.tmp/qa6-src` / `.tmp/qa6-data` 副本上跑，**绝不能碰 `D:\library` 真实书库**。

---

## 七、待明确事项（需产品/用户拍板）

| # | 事项 | 我的推荐默认值 | 若不拍板的后果 |
|---|---|---|---|
| 1 | **目录统计的口径**：是「该目录全部漫画数与体积」（不受筛选影响）还是「当前筛选结果」？ | **全部**（用 `sourceBooks` 聚合，与筛选解耦） | 若按筛选口径，用户会看到「目录里 584 本，标题写 12 本」的自相矛盾数字 |
| 2 | **「部分展开」的语义**（需求 4） | **记住上次状态**：默认全展开，用户手动折叠的组保持折叠，另给「全部展开」按钮 | 实现者各写各的，行为不一致 |
| 3 | **小说的「阅读方向三选项」到底指什么**（需求 6） | **本期小说不做方向切换**（只做字号）；语义 = 横向翻页 or 日文纵排？纵排超范围 | 若强行做纵向翻页，会破坏已实现的「无极滚动 + 上滑回插 + 视口补偿」三个机制 |
| 4 | **跨书连续阅读是否跨目录组**（需求 5） | **不跨组**（读完当前目录 → 提示「本目录已读完」） | 跨组会在目录视图里把用户从 A 目录扔到 B 目录，破坏沉浸 |
| 5 | **「读完一本」的判定** | **到达末页 + 停留 800ms** | 快速划过末页就跳下一本，用户体验突兀 |
| 6 | **插件的信任边界** | **插件与用户数据同信任域**（`node:vm` 不是真沙箱，实测逃逸面见 §2.10）；不可信插件必须走 L2 进程隔离 | 用户会以为「装插件 = 装应用」，实则是同权限 |
| 7 | **插件是否允许删除书 / 改书库**（需求 12 查重插件要批量删） | **允许，但需 `library.write` 显式声明 + 设置页可见 + 逐本确认** | 查重插件只能「报告」不能「清理」，功能减半 |
| 8 | **画质优化的 wasm 来源**（waifu2x 无现成依赖） | **插件自带 wasm**（随插件分发），宿主不内置 | M5.6 会被卡住（无法自行获得 wasm 二进制） |
| 9 | **i18n 落库文案的最终口径**（§3.5） | **evidence 存中文原文 + 渲染层反查表翻译**（零 schema 变更） | 若要求「evidence 存结构化 code」，则 `library.json` 必须升 v6 并写迁移 |
| 10 | **插件文档页的 Markdown 渲染强度** | **极简白名单渲染器**（标题/列表/代码块/表格/链接/粗体，不解析 HTML） | 若要支持完整 Markdown，需引入解析栈 + 处理 XSS |
| 11 | **跨书连续阅读的「上一本」在小说里的行为** | **书内上滑回插章；书边界才跳上一本**（两者判据不重叠） | 若不区分，上滑回插会被误判成「跳上一本」 |
| 12 | **繁体中文是否需要**（若 v6 时间紧） | **四语全做**（词条量不大，一次性工作） | 若砍掉繁体，后续补做要重新走一遍翻译流程 |
| **13** | **插件是否允许自带 npm 依赖 / ESM**（§2.5 实测：L1 沙箱无 `require`，Electron 33 无 `vm.SourceTextModule`） | **L1 只允许零依赖 CJS；需要依赖的插件走 L2 `utilityProcess`** | 若要求 L1 也支持 npm 依赖 → 沙箱必须放开 `require` → **隔离等级直接塌陷**，与第 6 项冲突 |
| **14** | **自动合集的重算时机**：立即重算 vs 读边界重算（§4.15） | **读边界重算 + dirty 标志**（实测 1.4ms/次 @4214 本 × 10 合集） | 若要求每次写都立即重算，扫描 4214 本时会算 N 次 → 无谓的 CPU 开销 |
| **15** | **插件资源是否需要独立协议 `lpplugin://`**（§2.10 实测：`file:` 在 dev 模式必挂） | **需要**，照抄 `lpcover://` 实现；CSP 只加 `img-src` 不加 `script-src` | 若坚持用 `file:`，插件图标在开发模式下**永远显示不出来**，且 `script-src` 放开 `file:` 会扩大攻击面 |
| **16** | **插件 UI 是否走 iframe**（§2.11.1 实测） | **不走**。插件代码不进渲染层，UI 走声明式（D0/D1/D2 三执行域） | 若坚持 iframe：dev 模式创建不了 `file://` iframe（跨 scheme）、iframe 不继承父页 CSP（网络不受控）、要维护第二套 UI 栈 |
| **17** | **D2（`utilityProcess`）插件是否允许「写任意路径 / 联网」** | **默认不给**。`fs.write:any` / `net.fetch` 需在安装页单独勾选并标红 | D2 有完整 Node 权限（实测 `readAny/spawn/net` 全 yes）→ 给了等于把用户文件系统交给插件 |
| **18** | **批量删除的确认粒度**（§2.11.4） | **插件级声明 + 运行时批量确认框**（一次列出全部受影响条目） | 若逐本弹窗：查重删 50 本要弹 50 次，实际不可用 |

---

### 7.1 与 PM 的 PRD 主张的逐条对照（**需 PM 确认改哪一边**）

> PM 在第 13 轮消息里给了 4 条与我的实测冲突或需要对齐的结论。下表逐条给出**我的实测证据**与**建议**。**标注「建议改 PRD」的是我有把握的**（有实测）；标注「需你拍板」的是取舍问题。

| # | PM 的主张 | 我的实测结论 | 建议 |
|---|---|---|---|
| **A** | **「CSP `index.html:8` 必须显式放行 `file:`」** | ❌ **实测：放行也救不回来。** 4 组变体矩阵：`file://` 页面 ✅ / `http://` 页面 ❌ / **`http://` + `script-src 'self' file:` ❌** / **`http://` + `script-src` 与 `connect-src` 都加 `file:` ❌**。根因是 Chromium 对「http 页面发起 file:// 子资源」的硬限制，**CSP 白名单是必要条件不是充分条件**（§2.10） | **建议改 PRD**：不是「必须显式放行」，而是「**渲染层根本不加载插件代码，因此不需要放行**」。若放行 `file:` 到 `script-src`，反而**扩大攻击面**（任何本地文件都能被当脚本执行）却不带来功能。插件资源改走 `lpplugin://`（实测成功） |
| **B** | **「插件目录必须带 `package.json` 且 `type: module`」** | ⚠️ **实测：不必要，且有风险。** `.js` 无 pkg → 按 **CJS**；`.js` + `type:module` → 按 **ESM**；**`.cjs` 写 ESM 语法 → 启动即崩 `exit=1`**（§2.5） | **建议改 PRD**：改为「**入口必须带显式扩展名**（L1 `index.cjs` / L2 `worker.mjs`）；`package.json` 可选，若存在则**不强制 `type`**」。理由：**Electron 33 的 `vm.SourceTextModule` 是 `undefined`** → L1 沙箱只能跑 CJS，强制 `type: module` 与 L1 冲突 |
| **C** | **「Q3 倾向独立 sandbox iframe」** | ⚠️ **部分成立**：实测 `sandbox="allow-scripts"`（**不含** `allow-same-origin`）**确实是真隔离**（`parent.reader` → `SecurityError`、无 preload、无 require/process）—— 你的直觉对。但有三条实测缺陷：**① dev 模式创建不了 `file://` iframe**（与 A 同根因，`frame-src file:` 也救不回）；**② iframe 不继承父页 CSP 且有 `fetch`** → 网络不受控（请求能发出去）；**③ 加了 `allow-same-origin` 隔离立刻归零**（实测能读 `window.reader.secret`） | **建议改 PRD**：REQ-11.5 保持「不依赖具体隔离方案」的表述（**这个写法很好，保留**）。架构上走「**插件代码不进渲染层 + 三执行域 D0/D1/D2**」（§2.11.2）。iframe 作为**未来路径**保留，规范里写死「禁止 `allow-same-origin`」 |
| **D** | **「插件 TypeScript 一等公民 + 新增 `packages/plugin-sdk`（纯 `.d.ts`）+ `plugin-template/`」** | ✅ **完全同意，已采纳** → 新增任务 **M5.1b** | **无需改动**。已写进 §6 任务表（M5.1b）。补充一条约束：**SDK 只导出类型、零运行时**（否则插件 import SDK 会把宿主代码拖进沙箱）；**模板默认编译到 CJS**（满足 L1 约束） |

**另外两条已对齐、无需再讨论的**：
- **REQ-03 双口径**（目录口径 `sourceBooks` / 分组口径 `visibleBooks`）→ **你的实现提示正确**（不能把 `ShelfGrid` 的 `books` 换成 `sourceBooks`，要额外传 prop）。我已把**缓存 key 设计 + 失效时机 + 具体代码**补在 §4.14。
- **REQ-06.10 小说 = 排版方向** → **已按你的定稿重写 §4.6**。好消息：`ltr`/`vertical`/`rtl` 三项**都是 CSS 级改动，不改变滚动模型** → 无极滚动接章 / 上滑回插视口补偿 / 窗口裁剪三个机制**全部不受影响**，工作量 **S**（不是 L）。已新增任务 **M3.5**。

---

## 八、共享知识（跨文件约定）

### 8.1 类型放哪

| 类型 | 位置 | 理由 |
|---|---|---|
| 领域类型（`BookItem` / `ShelfSortKey` / `ReaderDirection`） | `packages/core/src/types.ts` | 三端共用，core 是纯 TS |
| IPC 契约（通道名 + 载荷类型） | `apps/desktop/src/shared/ipc.ts` | 既有铁律：「任何一端想加能力，先改这里」 |
| 插件契约（`PluginHostApi` / `WidgetSchema`） | `apps/desktop/src/shared/pluginApi/` | 主进程与渲染进程共用；插件作者可引用 |
| i18n 契约（`Locale` / `TranslationMap`） | `apps/desktop/src/shared/i18n/types.ts` | 同上 |
| 渲染层局部类型 | 就近定义 | — |

### 8.2 命名规范

- **组件文件**：`PascalCase.tsx`（`ShelfGrid.tsx`）；**hooks**：`useXxx.ts`；**纯函数模块**：`camelCase.ts`（`shelfSort.ts`、`readingOrder.ts`）。
- **i18n key**：小写点分层级 `域.区块.语义`，**不翻译、不含变量**。例：`shelf.toolbar.view.flat`、`reader.direction.rtl`。
- **IPC 通道**：`域:动作`，全小写，连字符分词。例：`plugins:reload`、`library:set-meta`。
- **插件 id**：反向域名式 `lumenprism.dedupe`，**目录名必须等于 id**。
- **插件命令 id**：`<插件id>.<动作>`，例 `dedupe.scan`。
- **共享知识常量**：集中在 `packages/core/src/types.ts` 的类型别名 + `apps/desktop/src/shared/ipc.ts` 的通道表，**不散落各处**。

### 8.3 注释与文案纪律（沿用现有铁律）

- **注释写「为什么」，不写「是什么」**（现有代码风格：`fileOps.ts:1-15`、`shelfSort.ts:1-20`）。
- **落库文案不随语言变化**（§3.5）。
- **`evidence` 短语改动必须同步 `shared/i18n/evidence.ts`**（否则反查失配 → 回退显示原文，不会崩）。

### 8.4 插件 API 版本策略

- `manifest.apiVersion` 是**整数主版本**。
- 宿主声明 `SUPPORTED_API_VERSIONS: number[]`。
- 兼容性规则：
  - `apiVersion` **小于**宿主最小支持版本 → 拒绝加载，提示「插件过旧，需要更新应用」。
  - `apiVersion` **大于**宿主最高支持版本 → 拒绝加载，提示「插件需要更新应用」。
  - 在窗口内 → 加载；**新增能力以可选字段形式加，不改已有签名**（破坏性变更 = 升主版本）。
- 宿主同时声明 `PLUGIN_API_VERSION`（当前 = 1），插件用它做编译期检查。

### 8.5 数据落点约定（v6 强化）

| 数据 | 落点 | 写频率 | 丢了会怎样 |
|---|---|---|---|
| 书目 / 标签 / 合集 | `library.json`（v5，**不变**） | 扫描/改判时 | 丢书 |
| 阅读进度 | `progress.json`（v1，不变） | 滚动时（800ms 节流） | 丢进度（可接受） |
| 用户偏好 | `settings.json`（**v2**） | 切设置时 | 丢偏好（可接受） |
| 文件哈希 | `hashes.json`（**新 v1**） | 查重时 | 重算即可（可接受） |
| 插件代码 | `<数据目录>/plugins/<id>/` | 用户安装 | 需重装 |
| 插件配置 | `<插件目录>/config.json` | 插件写入 | 重置配置 || 插件缓存（如放大后的图） | `<插件目录>/cache/` | 插件写入 | 重算即可 |

**铁律**：**「可重算的」不进 `library.json`**（哈希、缓存、统计）；**「不可重算的」才进**（书目本身）。

### 8.6 新增依赖

**v6 建议不引入任何新的运行时第三方依赖**：
- i18n：自建（§3.1）。
- 插件沙箱：Node 内置 `node:vm` + Electron 内置 `utilityProcess`。
- Markdown 渲染：自建极简渲染器（§2.7）。
- wasm：waifu2x 由**插件自带**，宿主不引入。

**理由**：现有工程已因 `webdav@5`（ESM）与 `better-sqlite3`（ABI）踩过两次「构建通过 ≠ 能跑」的坑（README 明确记录）。**每加一个原生/ESM 依赖，就多一份「只在用户机器上炸」的风险。** 插件体系的设计前提就是「插件自带依赖，宿主零依赖」。

### 8.7 v6 新增的跨文件约定（工程师必读）

| # | 约定 | 理由 |
|---|---|---|
| 1 | **书库任何变化只置 dirty 标志，不直接算合集**。重算只在 `LibraryStore` 的读边界（`listCollections` / `getCollection` / `saveNow`）发生 | 消除「每个调用点各写一遍」的漏调风险（§4.15） |
| 2 | **`refreshAutoCollections()` 不接收 `books` 参数**，内部永远取 `this.state.books` | 传子集会抹掉其它源的成员（实测） |
| 3 | **渲染层刷新合集的时机**：凡是影响合集成员的操作后都要 `await get().refreshCollections()`。现有 `appStore.ts:381-399`（`setKind`）、`:401-415`（`clearKind`）、`:417-432`（`setMeta`）**都没刷** —— M1.2 必须补上 | 改判/改标签后合集视图数字不更新，用户会觉得「合集坏了」 |
| 4 | **插件代码不进渲染层**。渲染层与插件只有两条通道：声明式 `WidgetSchema`（主→渲）+ 命令 `plugins:command`（渲→主） | dev 模式下 `file:` 加载必挂（实测）；且放开 `script-src` 只扩大攻击面 |
| 5 | **CSP 只加 `img-src` 的 `lpplugin:`**，`script-src` **不加 `file:`** | 见 §2.10 |
| 6 | **L1 插件入口必须带显式扩展名**（`.cjs`）；`package.json` 可选、**不强制 `type: module`** | `.js` + `type:module` + CJS 代码 → 启动即崩（实测 `exit=1`） |
| 7 | **需要 npm 依赖或 ESM 的插件走 L2**（`utilityProcess`）。L1 沙箱**不注入 `require`** | L1 注入 `require` = 沙箱直接塌陷 |
| 8 | **`node:vm` 不是安全边界**，`utilityProcess` 也不是（实测 L2 有完整 `fs`/`child_process`/`net` 权限）→ **两级的区别只是「崩溃隔离」不是「权限隔离」** | 文档页与设置页必须明示信任边界（§7 第 6 项） |
| 9 | **`registerSchemesAsPrivileged` 必须在 `app.ready` 之前调用** | 现有 `main/index.ts:62` 已遵守；新增 `lpplugin://` 时照做，否则协议注册无效（实测踩过：放到 `whenReady` 里 → 图片加载失败） |

### 8.8 复现 Electron 探针的环境注意事项

本机环境预置了 `ELECTRON_RUN_AS_NODE=1`。**不清掉的话，`electron.exe` 会以纯 Node 模式启动**（`require('electron')` 返回路径字符串而非 API 对象 → `app is undefined`）。所有 Electron 探针脚本必须这样跑：

```bash
unset ELECTRON_RUN_AS_NODE && ./node_modules/electron/dist/electron.exe .tmp/<probe>.cjs
```

（`npx electron` 在本环境同样受影响，不要用。）

---

## 附录 A · 我做的实测（可复现）

| # | 实测 | 命令 / 文件 | 输出 |
|---|---|---|---|
| 1 | 目录统计聚合性能 | `.tmp/verify-v6-probe.ts` | `60 次 / 4214 本 = 54.3ms → 0.905ms/次` |
| 2 | core 是否内联进主进程产物 | `npx electron-vite build` + `grep` | `out/main/index.js 268.23 kB`；`require("@reader/core")` **无**；core 符号命中 15 次 |
| 3 | React 面板状态是否复用 | `.tmp/panel-repro/probe.mjs`（jsdom + React 18.3.1） | `tag DOM node identical across close/reopen? false` → **本地 useState 不互串** |
| 4 | 标签/合集互串根因 | `.tmp/panel-repro/app-probe.tsx`（真实 `App.tsx` 渲染级） | 场景 A `我的合集 2 本` → 场景 B `我的合集 1 本` → 场景 D 恢复 `2 本` |
| 5 | 自动合集是否恒为空 | `.tmp/verify-auto-coll.ts`（store 级） | `现状（只 upsertBooks）bookIds = []`；手动调 `refreshAutoCollections` → `["c1","t1"]` |
| 6 | `refreshAutoCollections` 调用点 | `grep -rn` | 只有**注释 + 定义**，无调用点 |
| 7 | 远程 provider 删目录能力 | 读 `smbProvider.ts:234` / `ftpProvider.ts:223` / `webdavProvider.ts:181` | 只有文件删；SMB 的 `rmdir` 非递归 |
| 8 | wasm 运行时是否存在 | `grep -i wasm node_modules/package-lock.json` | **无任何 wasm 运行时** |
| 9 | i18n 库是否存在 | `ls node_modules` | 无 `i18next` / `react-intl` |
| 10 | 中文串分布 | `grep -roP "[\x{4e00}-\x{9fff}]+"` | renderer 1576/37 文件；main 2507/23；core 1432/23；shared 140/2 |
| 11 | **自动合集重算传子集会抹成员** | `.tmp/verify-auto-coll-subset.ts` | 传「本次扫描子集」→ 只剩 2 本（应 4 本）；传全库 → 4 本 ✅ |
| 12 | **统一重算入口的 4 个场景 + 成本** | `.tmp/verify-unified-recompute.ts` | 扫描后非空 / 删书收缩 / 改判即变 / 删标签即变；4214 本 × 10 合集 = **1.438 ms/次** |
| 13 | **CSP：渲染层 `import('file://')` 的 dev/prod 差异** | `.tmp/csp-matrix.cjs`（Electron 33.4.11 真实进程） | `file://` 页面 ✅ OK；`http://` 页面 ❌ FAIL；**加 `file:` 白名单仍 ❌ FAIL** |
| 14 | **`img-src` 加 `file:` 能否救插件图标** | `.tmp/img-csp-probe.cjs` | ❌ `natural=0x0 (LOAD FAILED)`（http 页面，加不加 `file:` 都一样） |
| 15 | **自定义协议 `lpplugin://` 能否救插件图标** | `.tmp/plugin-proto-probe.cjs` | ✅ 加 `lpplugin:` → `natural=1x1 (LOADED)`；不加 → `0x0 (LOAD FAILED)` |
| 16 | **Electron 33 能否在 vm 里跑 ESM** | `.tmp/electron33-probe.cjs` | `vm.SourceTextModule` = **undefined**；`vm.Script` 跑 `import` → `Cannot use import statement outside a module` |
| 17 | **utilityProcess 的模块类型判定** | `.tmp/l2-modtype-probe.cjs`、`.tmp/l2-entry-probe.cjs` | `.js` 无 pkg → CJS；`.js` + `type:module` → ESM；`.mjs` → ESM；`.cjs` → CJS；**`.cjs` 写 ESM 语法 → exit=1 启动即崩** |
| 18 | **L2 worker 的真实权限面** | `.tmp/electron33-probe.cjs` | `readAny=yes, spawn=yes, net=yes` → **L2 是进程隔离，不是权限沙箱** |
| 19 | **vm 沙箱逃逸面** | `.tmp/plugin-escape-probe.cjs` | `eval` / `new Function` / `({}).constructor.constructor(...)` 全部抛 `EvalError`；`globalThis.process` = undefined ✅ |
| 20 | **`removeSource` 是否清合集引用** | 读 `libraryStore.ts:596-607` | **不清** → 移除源后合集留悬空 id（第 6 个缺陷） |
| 21 | **sandbox iframe 的隔离能力** | `.tmp/iframe-isolation-probe.cjs` | `sandbox="allow-scripts"`：`parent.reader` → **SecurityError**、无 preload、无 require/process ✅；**加 `allow-same-origin` → 读到 `window.reader.secret` ❌**；无 sandbox 属性 → 同 ❌ |
| 22 | **sandbox iframe 在 dev 模式能否创建** | 同上 | `http://` 父页面下**三种 sandbox 组合全部 TIMEOUT_or_BLOCKED**；**显式放行 `frame-src file:` 也一样** ❌ |
| 23 | **sandbox iframe 的网络能力** | `.tmp/iframe-net-probe.cjs` | 有 `fetch`/`XHR`；**不继承父页 CSP**（`ownCsp: NO-meta-csp`）；请求**能发出去**（服务端 hits=1）但读不回响应 |
| 24 | **sandbox iframe 是否被注入 preload** | `.tmp/iframe-isolation-probe.cjs` | `hasOwnReader: undefined` → **Electron 的 preload 不注入 sandbox iframe** ✅（主世界 API 隔离成立） |

> **复现说明**：第 13–19 项的 Electron 探针需在仓库根运行 `unset ELECTRON_RUN_AS_NODE && ./node_modules/electron/dist/electron.exe .tmp/<probe>.cjs`。本机环境预置了 `ELECTRON_RUN_AS_NODE=1`，不清掉会让 electron 以纯 Node 模式启动（`app` 为 `undefined`）。

## 附录 B · 本文引用的关键代码位置

| 位置 | 内容 |
|---|---|
| `packages/core/src/types.ts:97` | `ShelfViewMode`（v6 不变） |
| `packages/core/src/types.ts:218` | `Classification.evidence`（保持 `string[]`，不国际化） |
| `packages/core/src/util/shelfSort.ts:44-49` | 分组顺序固定，方向只作用于组内（跨书序列的排序基础） |
| `packages/core/src/viewer/viewerKernel.ts:30-31` | `MIN_ZOOM=0.5 / MAX_ZOOM=4`（与 `ReaderView.tsx:11-13` 不一致 → 小 bug） |
| `apps/desktop/src/renderer/src/App.tsx:112` | `activeTag`（**互串 bug 的根因**） |
| `apps/desktop/src/renderer/src/App.tsx:195-197` | 只在标签消失时清 `activeTag`，切视图不清 |
| `apps/desktop/src/renderer/src/App.tsx:230-235` | 合集视图的 `groupKeyOf`（自动合集为空时全部落「未归入合集」） |
| `apps/desktop/src/renderer/src/App.tsx:278-293` | `visibleBooks` 无条件应用 `activeTag` 过滤 |
| `apps/desktop/src/renderer/src/components/TagPanel.tsx:57-59` | 标签面板本地 state（React 卸载即丢，非 bug 源） |
| `apps/desktop/src/renderer/src/components/CollectionPanel.tsx:109` | 建自动合集传 `bookIds=[]` |
| `apps/desktop/src/renderer/src/reader/ComicScrollReader.tsx:102` | `transform: scale(zoom)` |
| `apps/desktop/src/renderer/src/reader/ComicScrollReader.tsx:170` | `useZoomAnchor` 保锚点 |
| `apps/desktop/src/renderer/src/reader/hooks.ts:27-58` | `useZoomAnchor`（用 `scrollTop`，横向需扩展） |
| `apps/desktop/src/renderer/src/reader/ReaderView.tsx:11-13` | `MIN_ZOOM/MAX_ZOOM/ZOOM_STEP` |
| `apps/desktop/src/renderer/src/reader/ReaderView.tsx:162-172` | Ctrl + 滚轮缩放 |
| `apps/desktop/src/renderer/src/reader/ReaderView.tsx:295-311` | 进度条拖拽模式（缩放 scrubber 可复刻） |
| `apps/desktop/src/renderer/src/reader/ReaderView.tsx:332-359` | 现有 `-`/`100%`/`+` 控件组 |
| `apps/desktop/src/renderer/src/reader/NovelReader.tsx:369-397` | 上滑回插（与「上一本」判据不重叠） |
| `apps/desktop/src/renderer/src/reader/NovelReader.tsx:403-416` | 前插后的视口补偿 |
| `apps/desktop/src/renderer/src/reader/novelTheme.ts:71-94` | 字号 4 档 + localStorage 持久化 |
| `apps/desktop/src/renderer/src/store/appStore.ts:381-399` | `setKind` —— 改判后**没有**刷新合集（需补 `refreshCollections`） |
| `apps/desktop/src/renderer/src/store/appStore.ts:550-592` | `refreshCollections` / 合集增删改 |
| `apps/desktop/src/main/store/libraryStore.ts:1087` | `refreshAutoCollections`（**死代码**；`:1091-1096` 整体替换 `bookIds` → 子集陷阱根源） |
| `apps/desktop/src/main/store/libraryStore.ts:596-607` | `removeSource`（**不清合集引用** → 第 6 个缺陷） |
| `apps/desktop/src/main/store/libraryStore.ts:811-825` | `removeBooks`（清合集引用 ✅，含自动合集） |
| `apps/desktop/src/main/store/libraryStore.ts:499-526` | `saveNow`（落盘前需触发重算） |
| `apps/desktop/src/main/store/settingsStore.ts:72-84` | `sanitizeSettings`（白名单清洗 → 加字段自动兼容） |
| `apps/desktop/src/main/library/scanner.ts:503` | `upsertBooks`（**不需要**在这里调 `refreshAutoCollections`，见 §4.13） |
| `apps/desktop/src/main/index.ts:62-73` | `registerSchemesAsPrivileged`（`lpplugin://` 照此注册） |
| `apps/desktop/src/main/index.ts:160` | `protocol.handle`（`lpplugin://` 照此实现） |
| `apps/desktop/src/main/index.ts:276,301-305` | dev 用 `ELECTRON_RENDERER_URL`（http） / prod 用 `loadFile`（file）→ **CSP 行为分叉的根源** |
| `apps/desktop/src/renderer/index.html:8` | 当前 CSP（只需加 `img-src` 的 `lpplugin:`） |
| `apps/desktop/src/main/providers/remote/smbProvider.ts:234` | `rmdir` 非递归 |
| `apps/desktop/src/main/providers/remote/ftpProvider.ts:223` | 只支持删文件 |
| `apps/desktop/src/main/providers/remote/webdavProvider.ts:181` | `deleteFile` 只支持文件 |
| `apps/desktop/electron.vite.config.ts:9` | `externalizeDepsPlugin({ exclude: ['@reader/core'] })` → core 被内联 |
