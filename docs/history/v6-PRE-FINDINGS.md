# v6 前置调研结论（主理人记录，供工程师直接使用）

> 这是我在派单前亲自读代码 + 实测确认的现场事实，**不是推测**。工程师可直接采信，省去重复排查。
> 若与架构师的设计冲突，以架构师的为准；这里记的是「现状是什么」。

---

## 〇、【已确认根因】删除书不可用：远程 provider 不支持删目录

**这是本轮最重要的发现，已实证确认。**

| 协议 | 删文件 | 删目录（图片型漫画） | 位置 |
| --- | --- | --- | --- |
| 本地 | ✅ | ✅ `fsp.rm(recursive: true, force: false)` | `providers/localProvider.ts:203` |
| SMB | ✅ `unlink` | ⚠️ `rmdir` **非递归** → 目录非空必失败 | `providers/remote/smbProvider.ts:234` |
| FTP | ✅ `connection.remove()` | ❌ **完全不支持** | `providers/remote/ftpProvider.ts:223` |
| WebDAV | ✅ `client.deleteFile()` | ❌ **完全不支持** | `providers/remote/webdavProvider.ts:181` |

### 证据链
1. 三个远程 provider 的 `remove` 实现**只覆盖文件**（WebDAV 的 `deleteFile` / FTP 的 `remove` 都不接受目录）。
2. SMB 有 `unlink` → `rmdir` 回退，但 `rmdir` 非递归。
3. **真实书库画像**（我抽样 `D:\library` 4338 个条目）：
   - 最长路径 **203 字符**（未超 260）
   - **633 个只读文件**
   - **80 个目录条目**，含**图片型漫画目录**，例：
     `D:\library\xs\[完结][岩井恭平][LLO]虫之歌\`（25 个子项，1 张图片 + 多个 `.epub`）
   - 另有 `.verysync\Archive` 这类同步软件占位目录（子项 0）
4. → **在远程源上删除目录型漫画必然失败。**

### 为什么之前没测出来
`tools/verify-v5.ts` 只断言了「webdav: has delete」——**契约字段存在**，
没断言**实现能删目录**。契约与实现之间有洞。

### 修法要点
- 三个 provider 需要**共享的递归删除**：先 `list` 子项 → 自底向上删（先文件后空目录）。
  webdav@5 有 `getDirectoryContents`；basic-ftp 有 `client.list()`；SMB2 有 `readdir`。
- 安全护栏：不能删挂载根（三者已有 ✅）、递归**深度上限**（防环）、**条目数上限**（防误删整棵树）。
- 建议放 `packages/core`（纯逻辑，用 `FileSystemProvider` 契约抽象，零 Node 依赖可行）。

### 已实证排除的猜测（别再查了）
| 猜测 | 实测 |
| --- | --- |
| 只读文件删不掉 | ❌ `fs.rm` 会先 chmod，删除成功 |
| 文件被占用删不掉 | ❌ 持有 fd 时 `fs.rm` 仍成功 |
| 路径超 260 | ❌ 175 字符路径删除成功 |
| 目录名含 `[` `]` | ❌ `[完结][岩井恭平][LLO]虫之歌` 删除成功 |
| `removeBooks` 没落盘 | ❌ `libraryStore.ts:811` 完整且带 `scheduleSave()` |
| `provider.delete` 不存在 | ❌ 三个远程 provider 都实现了，只是只覆盖文件 |
| UI 链路缺失 | ❌ 五段齐全，qa-harness5 断言本已通过 |

---

## 一、删除书功能：链路是通的，问题在别处

### 现状（已逐段读代码确认）
| 环节 | 位置 | 状态 |
| --- | --- | --- |
| UI 入口 | `components/BookMenu.tsx:202` 「删除文件」 | ✅ 存在 |
| 对话框 | `components/FileOpsDialog.tsx` | ✅ 有，需输入书名确认 |
| 渲染层调用 | `store/appStore.ts:434` `deleteBook()` | ✅ 存在 |
| IPC | `main/ipc.ts:474` `IPC.libraryDeleteBook` | ✅ 存在 |
| 主进程实现 | `main/library/fileOps.ts:66` `deleteBook()` | ✅ 存在 |
| 收尾 | `store/appStore.ts:443-445` 清合集引用 + toast | ✅ 存在 |

### 关键发现
- `fileOps.ts:66` 的注释写明「磁盘删除失败就整体失败 —— 书库里的条目必须跟着消失」，语义正确。
- `appStore.ts:440` 在删除后**重新拉取 collections 列表**，但**没有重新拉取 books 列表**，而是用本地 filter 剔除：
  ```ts
  set({ books: get().books.filter((item) => item.id !== bookId) })
  ```
  这意味着：**删除只从内存移除，不落 `library.json`**。
  真正落盘的是主进程的 `fileOps.deleteBook()` → `store.removeBooks([bookId])`，
  但 `removeBooks` 是否同时清掉了 `meta` / `overrides` / 合集成员，需要工程师复核
  （`fileOps.ts:153-160` 的注释声称会连带清理，**但那段是 `rebuildAfterPathChange` 的逻辑，
  不是 `deleteBook` 的**——`deleteBook` 走的是 `fileOps.ts:77` 的 `this.store.removeBooks([bookId])`）。
  **这是最可疑的点，工程师第一步应该验证这里。**

### 用户说「删除书的功能需要可用」，可能的真实含义（按可能性排序）
1. **删除后重启，书又回来了** —— 若 `removeBooks` 没把条目写进 `library.json` 的持久化状态。
2. 删除有反馈但**没有明确的成功/失败提示**（当前有 toast，但要确认 toast 是否真的弹出）。
3. 删除**只从书架移除、没删磁盘文件**（或反之），用户期望的是「真删」。
4. 在**远程源**（SMB/FTP/WebDAV）上删除失败 —— `provider.delete === undefined` 时抛错。
5. 需要**批量删除**。

> **建议工程师第一步**：写一个能复现「删除 → 重启 → 书是否还在」的自动化断言。
> 现有 `tools/qa-harness5.cjs` 里有一条「删除同时清了磁盘文件和书架条目」，
> 但它**只验了内存态**，没验**重启后**的状态——这正是漏掉的地方。

---

## 二、标签 / 合集「多次点击互相串」：候选根因

### 现状事实
- `App.tsx:112` `activeTag` 是**唯一的标签筛选状态**（`string | null`，存的是 `tag:<id>` 或 `flat:<name>`）。
- `App.tsx:230-235` 合集视图的分组键：
  ```ts
  case 'collections': {
    for (const collection of collections) {
      if (collection.bookIds.includes(book.id)) return collection.id
    }
    return ''
  }
  ```
- `App.tsx:245-262` `labelOf` 按 `shelfView` 分支取标题；`collections` 分支用
  `collections.find((c) => c.id === key)?.name ?? '合集'`。
- `App.tsx:112` 的 `activeTag` **在切换视图模式时不会重置**。
- `TagPanel` 与 `CollectionPanel` 的本地状态（`draft` / `parentOf` / `selected` / `mode` / `ruleKind`）
  都是各自 `useState`，面板互斥渲染（`App.tsx:423-424`），**看起来不会互串**。
  > **架构师已实证排除「React 状态复用」**：面板关闭即卸载，DOM 节点重建
  > （`tag DOM node identical across close/reopen? false`）→ 面板本地 `useState` 不可能互串。

### 三个候选根因（**根因 1 已由架构师渲染级复现确认；根因 2 已排除**）

**✅ 根因 1（确认）：`activeTag` 跨视图残留** —— 在标签视图点了标签筛选 → 切到合集视图 → 标签筛选**依然生效**，
   于是「合集视图里看到的书被标签筛过」，看起来就是「标签和合集串了」。

> **架构师独立复现（jsdom + 真实 React 18.3.1 + 真实 `App.tsx`，mock `window.reader`）**：
> 场景 A（直接进合集视图）正常 → 场景 B（标签视图点标签 → 切回合集）**分组标题错乱** →
> 场景 C（标签→合集→标签→合集多次往返）**错误持续累积** → 场景 D（清除标签筛选）恢复。
> 根因锁定：`App.tsx:112` 的 `activeTag` 是局部 state，切 `shelfView` 时不重置。

**❌ 根因 2（已排除，不是主因）：合集 id 与标签 id 空间冲突** —— `createTag` 用 `sha1(parentId:name:Date.now())`，
   `createCollection` 用 `sha1(name:now:random)`，都是 12 位 hex，理论上可能碰撞。
   **但 `labelOf` 按 `shelfView` 分支查表**（`App.tsx:245-262`）：标签 id 只会去 `tagPaths` 查、
   合集 id 只会去 `collections` 查 → **碰撞不会造成跨视图串**。
   → **仍建议加前缀（`tag_` / `coll_`）作为纵深防御，但不是主因，不必作为 M1.3 的阻塞项。**
3. **自动合集规则的 tag 维度** —— `CollectionPanel.tsx:78` 的 `ruleOptions` 用
   `tags.map((tag) => ({ value: tag.id, label: tag.name }))`，
   而 `buildRule('tag', value)` 存的是**标签 id**。
   如果用户建了「按标签 X 自动收集」的合集，同时标签 X 被删了，
   规则的 value 指向不存在的标签 → 合集成员解析异常。

> **建议工程师第一步**：写一个自动化断言——建标签 A、建合集 B（A 的书也在 B 里）、
> 反复在标签/合集视图间切换 3 次，每次断言分组标题与书籍归属正确。
> 现有 `tools/qa-harness5.cjs` 的相关断言只验了单次切换。

---

## 三、其他与需求相关的现状事实

### 目录统计（第 3 条需求）
- `main/library/scanner.ts:334` 已有 `groupPath`，`sizeBytes` 在 `:353`/`:402` 落库，
  `pageCount` 在 `:400` 落库。**所以「漫画数量 + 总大小」的原始数据已经全有了**，
  缺的是**按目录聚合**这一步。
- 关键问题：聚合是**扫描时落库**（需要 schema v6 + 增量失效逻辑）还是**渲染时实时 reduce**？
  → 交给架构师决策。补充事实：书已经在内存里（`appStore.books`），
  `App.tsx:278` 的 `visibleBooks` 已经在做 filter+sort，**再加一次 reduce 的边际成本很低**。

### 缩放（第 10 条需求）
- `reader/ComicScrollReader.tsx` 的 `zoom` 是**外部传入的 prop**（`:25`），
  底层用 `transform: scale()`（`:102`）+ `useZoomAnchor`（`:170`）保持锚点不跳。
- `reader/hooks.ts` 有 `useElementWidth` / `useZoomAnchor`。
- **当前没有任何百分比 UI 控件**——缩放值从哪来需要查 `ReaderView.tsx`。
- 缩放值存哪（settings.json 全局 / 每本书 progress）目前**没有明确落点**。

### 阅读方向（第 6 条需求）
- 漫画阅读器 `ComicScrollReader` 是**纯竖向滚动**。
- 小说 `NovelReader` 已是**无极滚动**（下滚接章、上滚回插）。
- 需求原文对小说也说「三个选项」，但小说做「从左到右」含义不明 → **需要产品拍板**。

### i18n（第 8 条需求）
- `packages/core` 的 `evidence` 字段与异常 message **会落进 `library.json`**。
  这些是**数据**不是 UI —— 落库的文案一旦依赖当前语言，换语言后旧数据仍是旧语言。
  → 必须区分「UI 文案」与「落库文案」两类，架构师需要给策略。
- 当前代码里中文文案**硬编码在 JSX 里**（如 `TagPanel.tsx:162` `<h2>标签</h2>`、
  `CollectionPanel.tsx:145` `<h2>合集</h2>`），数量很大。
- `node_modules` 里**没有** i18n 库（i18next / react-intl 均无）→ 要么装依赖，要么自建。

### 插件系统（第 11 条需求）
- `node_modules` 里**没有**任何 wasm 运行时库，也没有 waifu2x 相关包。
- `packages/core` 是纯 TS，打包后被 electron-vite **内联进 `out/main/index.js`**
  （`docs/BUILD.md` 有记录）→ 插件想用 core 的能力，需要额外机制。
- 主进程产物是 CommonJS；`webdav@5` 已因 ESM 问题改用动态 `import()`
  （`main/providers/remote/webdavProvider.ts`）——**插件若要 require ESM 依赖会踩同一个坑**。

---

## 四、验收落点（已有脚本可扩展）

| 需求 | 落在哪个脚本 |
| --- | --- |
| 删除真的生效（含重启后） | 新增 `tools/verify-v6.ts`（store 层）或扩展 `qa-harness5.cjs` |
| 标签/合集不互串 | `tools/qa-harness5.cjs`（UI 层，模拟反复切换） |
| 目录统计 | `tools/verify-v6.ts` |
| 分组折叠 | `tools/qa-harness5.cjs` |
| 跨书连续阅读 | 新增 UI 冒烟（`tools/qa-harness6.cjs`） |
| 阅读方向 / 字号 / 缩放控件 | 新增 UI 冒烟 |
| i18n | `tools/verify-v6.ts`（key 完整性：四语文案文件 key 集合必须一致） |
| 插件系统 | 新增 `tools/verify-plugins.ts`（manifest 校验 + API 契约） |

**沙箱纪律**：所有破坏性操作只在 `.tmp/qa5-src` 副本上跑，**绝不能碰 `D:\library` 真实书库**。
新增沙箱请参照 `tools/qa5-prepare.ts` 建独立的 `.tmp/qa6-src` / `.tmp/qa6-data`。

---

## 〇-B、【产品经理独立发现】两个我先前遗漏的缺陷

PM 在 PRD 第 2 章独立定位到，**我已逐条核实属实**：

### 1. `progress.json` 删书后不清 → 孤儿条目累积
`libraryStore.ts:811` `removeBooks()` 清了 `books` / `overrides` / `meta` / 合集 `bookIds`，
但 **`progress.json` 是独立文件（`PROGRESS_FILE = 'progress.json'`, `:43`）**，删书时**不清里面的条目**。
→ 每删一本书就留一条孤儿进度记录，长期累积且语义错误（进度指向不存在的书）。
→ **必须补**：`removeBooks` 同步清 `progress.json`。

### 2. 侧栏「标签/合集」是双状态源 + 翻转式切换
`SourceSidebar.tsx:214` 与 `:231`（已核实原文）：
```tsx
onClick={() => setPanel(panel === 'tags' ? 'none' : 'tags')}
...
panel === 'tags' || shelfView === 'tags' ? 'bg-accent-soft ...' : ...
```
`panel` 与 `shelfView` 是**两个独立 state**，互不同步：
- 点「标签」→ `panel='tags'`（面板开），按钮高亮 ✅
- 再点「标签」→ `panel='none'`（面板关），**但按钮仍高亮**（因为 `shelfView==='tags'`）→ 用户观感「点了没反应」
- 更糟：`shelfView==='tags'` 且 `panel==='none'` 时点「标签」→ 面板开了；但 `shelfView` 还是 `'tags'` → 两个入口同时高亮

→ **修法方向**：侧栏按钮的高亮条件应**只由 `panel` 决定**；`shelfView` 相关的浏览入口应**独立成另一个 UI 元素**
（或者点侧栏时同时设置 `shelfView`）。PM 在 REQ-09 里给的方案是「双状态源收敛为单一状态」。

### 3. `activeTag` 跨视图残留（我先前也发现了，PM 同样列出）
`App.tsx:112` `activeTag` 是局部 state，切换 `shelfView` 时不清空。
→ 从标签视图（已筛选）切到合集视图，标签筛选仍生效 → 「书莫名少了」→ 这就是用户说的「串」。

**结论：PM 的根因分析完整且属实，REQ-09 交给工程师时可直接按其四条根因执行。**

---

## 〇-C、【第 5 个真实缺陷，已实证】自动合集成员永远为空

### 事实
- `apps/desktop/src/main/store/libraryStore.ts:1087` 定义 `refreshAutoCollections(books: BookItem[]): void`
  （按 `collection.rule` 重算成员，`booksMatchingRule` 在 `:1104`）。
- **全项目零调用点**：`grep -rn refreshAutoCollections` 只命中定义那一处。
- `apps/desktop/src/main/library/scanner.ts:503` 扫描结束只调 `this.store.upsertBooks(books)`，**从不调它**。

### 实测（真实 LibraryStore，tsx 直跑）
```
创建后 bookIds = []                  ← 应为 ["c1","c2"]
store 内部该合集成员 = []
手动调 refreshAutoCollections 后 = ["c1","c2"]
```

### 影响
用户建的「自动收集」合集**永远是空的**；「手动挑选」是好的。
直接命中用户原话「合集可以自动或者手动批量选择书籍」——**自动那条路是坏的**。

### 现有测试盲区
`tools/qa-harness5.cjs` 的断言「自动规则可创建合集」**只验了对话框出现，没验成员非空**。

### 修复方向（待架构师定具体位置）
需要**统一的「书库变更 → 重算自动合集」入口**，覆盖：
扫描完成 / 删书 / 移动 / 改名 / 改判（kind 变）/ 改标签 / 改合集规则。

---

## 〇-D、插件侧两个实测细节

### 1. CSP：当前能加载插件，但依赖 Chromium 的隐式行为
`apps/desktop/src/renderer/index.html:8`：
```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: lpcover:; connect-src 'self' ws:
```
实测：真实 Electron BrowserWindow + 同 CSP 的页面里，`import('file:///.../plugin/index.js')` **成功**
（返回 `OK:["activate","manifest"]`）。
原因：`file:` 协议页面下 Chromium 把 `'self'` 视为匹配任意 `file:` URL。

**风险**：这是隐式行为 —— 换协议、换 Electron 版本、或页面改用 `app://` 自定义协议就会失效。
**修法**：显式把 `file:` 加进 `script-src`（插件要 fetch 则 `connect-src` 也要）。

### 2. 插件目录必须带 `package.json` 声明 `"type": "module"`
实测：插件 `index.js` 所在目录若无该声明，Node 走「重新解析为 ESM」路径，
产生 `MODULE_TYPELESS_PACKAGE_JSON` 警告 + 每次加载有额外开销。
**修法**：插件规范要求每个插件目录带 `package.json`（含 `"type": "module"`），宿主加载前校验并给清晰提示。
