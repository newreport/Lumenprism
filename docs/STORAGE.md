# 本地数据：存在哪、是什么格式、怎么迁移

> ⚠️ **状态说明（2026-11）**：本文写于 v5「JSON 快照」时期，描述的是 `library.json` /
> `progress.json` / `settings.json` 的结构与迁移流程，**仍然有效作为历史与结构参考**。
> 但 v6 起生产库已切到 SQLite（`<数据目录>\lumenprism.db`，见
> `apps/desktop/src/main/store/sqliteStore.ts`），JSON 只在开启调试镜像时落盘。
> 「数据放哪、怎么指路」的规则没变；真正以哪份为准，看
> [architecture.md](architecture.md) 的「存储」一节。

> 这份文档回答三个问题：书库存在哪、数据长什么样、换位置/换版本时数据怎么走。

## 一、结论先说

- **不是 SQLite。当前是 JSON 快照**，文件名 `library.json`。
- 默认位置：**`<程序目录>\data\`**（便携：解压即用，U 盘一拷就走；开发期即 `<仓库根>\data`）。
- 可在 **设置 → 本地数据 → 更改数据位置** 迁到任意目录（例如 `D:\LumenData`），
  或点「搬到程序目录」搬回来。
- 真正「指路」的文件：`<程序目录>\bootstrap.json`。
  它只存一个 `dataDir` 字段，数据目录搬走后靠它找到新家。
- 兼容存量用户：老版本把指针放在 `%APPDATA%\@lumenprism\desktop\bootstrap.json`，
  它依然会被读取（优先级低于便携指针），这类用户的数据不会被搬走。
- 解析优先级（自上而下）：环境变量 `LUMENPRISM_DATA_DIR` → `<程序目录>\bootstrap.json`
  → `%APPDATA%\@lumenprism\desktop\bootstrap.json` → `<程序目录>\data`。

## 二、界面上的样子

![设置 → 本地数据](diagrams/settings-data.png)

路径、占用、指针文件位置都在这一块；右上角「更改数据位置」选新目录，
数据不在程序目录时还会多一个「搬到程序目录」。标题旁的小胶囊标注数据现在落在哪
（`程序目录` / `系统目录` / `自定义` / `环境变量覆盖`）。

## 三、目录结构

> ⚠️ **`data/` 与 `bootstrap.json` 是你的真实书库，不是缓存。**
> - 它们已在 `.gitignore` 里（不进版本控制），所以 `git clean -xdf`、删仓重克隆、或把项目目录一起清理，都会让书库**只剩旧目录那一份**——请单独备份 `data/`。
> - 把整个项目目录打包发给别人时，会连这 250 MB 书库一起带出去；分发请用 `dist\` 下的三个产物，它们不含任何数据（`files` 只收 `out/**` 与 `package.json`）。

```
<程序目录>\
  Lumenprism.exe
  bootstrap.json                      ← 便携指针 { version, dataDir, migratedFrom }
  data\                               ← 默认数据根（可迁移）
    library.json                      ← 书库快照（schema v5，不含阅读进度）
    library.json.tmp                  ← 写入中间态，正常不存在
    progress.json                     ← 阅读进度（独立小文件，翻页只写它）
    settings.json                     ← 设置（排序口径、缓存目录位置等）
    cache\                             ← 缓存根（可改位置，默认在数据根内）
      covers\<bookId>.jpg             ← 封面缩略图（400px 宽 JPEG）
      covers\.compact-v3              ← 历史封面压缩标记
      remote\<bookId>.<ext>           ← 远程源首页图（扁平布局，bookId 全局唯一）
    backups\library-<时间戳>.json      ← 迁移前的自动留档

%APPDATA%\@lumenprism\desktop\        ← Electron userData（窗口状态、缓存、旧指针）
  bootstrap.json                      ← 旧指针，仅存量用户存在；启动时不会被删除或改写
  window-state.json                   ← 窗口尺寸/位置
  credentials.json                    ← 远程源密码（safeStorage 系统级加密）
  <Electron 自己的 Cache / GPUCache>   ← 与书库无关
```

两点容易误会的细节：

- 旧指针只有在**用户主动迁移**时才会被改写（那是切数据位置的唯一手段）；
  启动阶段的「补写指针」永远不会碰它，也不会在程序目录里另造一份便携指针去抢方向。
- 旧指针 / 环境变量生效时，程序目录下**不会被**顺手造一个空的 `data\`，
  避免用户看到空目录以为书丢了。

### 数据 vs 缓存：两回事

`data\` 里混着两类东西，性质完全不同：

| | 数据 | 缓存 |
| --- | --- | --- |
| 内容 | `library.json` / `progress.json` / `settings.json` | `cache\covers\` / `cache\remote\` |
| 丢了会怎样 | **书库没了** | 只是重新生成一遍 |
| 位置 | 数据根（可改） | **独立的缓存目录**（可改，默认在数据根内） |

缓存之所以单独拎出来，是因为它**占空间但可再生**：几千张封面加上远程源首页图，
轻松几百 MB，而重建只是重新抽一遍封面。把它放在可配置的独立目录里，
用户就能把它放到另一块盘（或者临时目录），不必连着书库一起搬。

设置 → 缓存里可以看占用、换位置、清空。换位置的流程是「复制 → 统计 → 切设置」，
不是移动 —— 移动中途失败会丢缓存，复制失败最多是下次重新生成。

`library.json` 的顶层结构：

```jsonc
{
  "version": 5,
  "sources": [{ "id": "...", "kind": "local", "label": "books", "uri": "D:\\library", "createdAt": 0 }],
  "books":   [{ "id": "...", "relPath": "...", "kind": "novel", "format": "epub",
                "groupPath": "kindle", "tags": ["轻小说"], "tagIds": ["t1"],
                "author": "…", "series": "…",
                "seriesIndex": 3, "coverPath": "covers\\a1b2c3.jpg" }],   // 不含 progress
  "overrides": { "<bookId>": "comic" },     // 人工改判，永远优先于自动判定
  "meta":      { "<bookId>": { "tags": ["…"], "tagIds": ["t1"], "author": "…" } },  // 人工标签/作者/系列，扫描不冲掉
  "tags":       [{ "id": "t1", "name": "轻小说", "parentId": null, "createdAt": 0 }],  // 多级标签树
  "collections":[{ "id": "c1", "name": "睡前读物", "bookIds": ["…"], "rule": null, "description": null }]
}
```

- **v3 把阅读进度拆去了 `progress.json`**（几百 KB 的小文件）。
  翻页是高频写（滚动时每 800 ms 一次），如果进度还嵌在书目里，就会每秒重写整个 4 MiB 快照；
  拆开后 `library.json` 只在扫描 / 改判 / 改标签时写，进度文件随便写。
- **v3 给每本书补了四个新字段**：`groupPath`（挂载目录的顶层分组，书架按它还原原目录结构）、
  `tags`（多标签，全靠用户手动打）、`author`（EPUB 的 `dc:creator`，扫描自动回填）、
  `series` / `seriesIndex`（默认取直接父目录名，可手改）。
- **v5 加了两张表**：`tags` 是多级标签树（`parentId` 串层级，顶级为 `null`），
  `collections` 是合集（`bookIds` 手动挑，或 `rule` 按类型/标签/来源/系列自动收集）。
  书与标签的关系记在 `books[].tagIds`（引用 `tags[].id`），
  同时保留 v3 时代的扁平字符串 `books[].tags` 作兼容区。
  合集**不存书单副本**：`rule` 型合集每次扫描后重新计算成员，`bookIds` 型合集只存 id。
- `books[].autoKind` 记录改判前的自动判定结果。没有它，用户点错一次「标记为漫画」就再也回不到自动判定；右键菜单的「恢复自动判定」读的正是这个字段（旧库缺该字段时，下次扫描会补上）。

## 四、为什么不是 SQLite

不是「没想到」，是当前规模下的权衡：

| 维度 | JSON 快照（现状） | SQLite |
| --- | --- | --- |
| 依赖 | 零依赖 | Electron 33 内置 Node 20 **没有** `node:sqlite`；`better-sqlite3` 是原生模块，必须按 Electron ABI 重编译（要 VS 工具链） |
| 4214 本书的读取 | 4.2 MiB，解析约 30 ms | 更快，但差距在人类感知之外 |
| 写入 | 整份重写（150 ms 防抖 + 原子 rename） | 按行写入，写放大更小 |
| 迁移/备份 | 拷一个文件即可 | 需要 `.backup` 或 WAL 检查点 |
| 崩溃安全 | tmp + rename，不会留半个 JSON | WAL 更强 |

触发换 SQLite 的条件（满足任一条就该换）：

1. 书目 > 2 万本，或 `library.json` > 20 MB；
2. 书架筛选 / 排序出现可感知卡顿（当前全量排序 4000+ 本在渲染进程一帧内完成，还不构成瓶颈）；
3. 需要多窗口/多进程同时写，或做增量同步。

（翻页进度写入已不在此列：v3 拆出 `progress.json` 后，翻页只重写几百 KB 的小文件，
SSD 上微秒级；原先「每翻一页重写 4 MiB 主库」的成本已经不存在。）

换的时候只动 `LibraryStore` 一个类：调用方只认 `listBooks / upsertBooks / saveProgress / setKind / setMeta / stats` 这几个方法，schema 与迁移脚本届时放进 `@reader/core`，三端共用。**UI 与扫描器不需要改。**

## 五、两层迁移，别混为一谈

### 1）schema 迁移（版本升级，自动）

`library.json` 带 `version`。当前 v5。

- **v1 → v2**：一期把封面绝对路径写进了快照（`C:\Users\...\covers\x.jpg`），数据目录一换就全断。
  v2 改为**相对数据根的路径**（`covers\x.jpg`），读取时再拼回绝对路径。
- **v2 → v3**：阅读进度搬去独立的 `progress.json`；书目补 `groupPath / tags / author /
  series / seriesIndex` 四类新字段（旧库缺字段由 `normalizeBook` 统一补齐，不会流出 undefined）。
- **v3 → v5**：新增多级标签树 `tags` 与合集 `collections` 两张表，
  书目补 `tagIds` 字段（引用 `tags[].id`）；旧的扁平 `tags` 字符串数组**原样保留**，
  所以老用户已有的文字标签一个都不会丢，只是不出现在新的多级标签树里。
- 触发时机：`LibraryStore` 构造时读到旧版本，立刻在内存里转换，并按当前版本原子落盘；
  控制台打印 `[library] schema 3 → 5`。
- 失败处理：任何一条书目录形状不对，只丢那一条，不会整库清空；整个文件读不动时，备份成 `library.corrupt-<时间戳>.json` 后空库启动。`progress.json` 损坏同理：留档后按空进度继续，不拖垮启动。

### 2）数据根迁移（换盘/换目录，手动触发）

入口：设置 → 本地数据 → 更改数据位置。流程固定为六步，**任一步失败都不切指针**：

1. **校验目标**：不能与当前目录相同或互相包含；目标里不能已有 `library.json` 或非空 `covers/`
   （点开头的标记文件如 `covers\.compact-v3` 不算占用）；写入探针确认可写。
2. **留档**：把当前快照复制到 `<旧目录>\backups\library-<时间戳>.json`。
3. **落盘**：先 `store.flush()`，保证复制的是最新状态（而不是 150 ms 防抖窗口里的旧状态）。
4. **复制**：`library.json` + `covers/` 逐文件复制，每 20 个文件或 100 ms 上报一次进度（设置页显示「已复制 N / M」）。
5. **校验**：重新读目标 `library.json` 并 `JSON.parse`，比对书目数与封面文件数；不一致直接判失败。
6. **切换**：原子写指针（便携体系写 `<程序目录>\bootstrap.json`；旧指针体系改旧指针；
   环境变量覆盖时不写）→ 提示重启 → `app.relaunch()`。

失败时只回收**本次写入**的文件（先删文件，目录空了才 `rmdir`），旧目录一个字节都不动。
目标目录里只有 `covers\.compact-v3` 这类点开头的标记文件不算「已有封面」——
否则「搬到程序目录」会在第二次使用时必然失败。

**旧数据不会被删除。** 迁移成功后设置页会显示「旧数据仍保留在 …」，确认新位置一切正常后自行清理即可。

### 3）退出时一定会重写一次 `library.json`

`before-quit` 里会调 `store.flush()`（无条件 `saveNow()`），所以**每次正常退出都会重写一遍** `library.json`：
内容通常与上次一致，但 `mtime` 会变、`tmp + rename` 会走一次。这是既有行为，不是数据被外部改写 ——
验收时别把 `mtime` 变化当成异常；判断是否被篡改应该比内容哈希。

### 4）识别规则升级后，启动时会自动补扫

识别规则每改一次，`CLASSIFIER_VERSION` 就 +1。每个挂载源记着自己上次是用哪个版本扫的
（`sources[].classifierVersion`）。

启动时凡是 `classifierVersion` 对不上的源，**主进程会在后台自动补扫一遍**（2.5 秒后开始，串行，界面照常可用）：
不这么做的话，升级后的第一次启动看到的是一片扁平书架 —— 新字段（分组 / 页数 / 作者 / 大小）
在旧库里全是空值，而扫描是按需触发的，用户得自己想到去点「重新扫描」。

补扫期间扫描进度照常推给窗口（设置页 / 书架顶部会显示进度）。四个源全量补扫约 40 秒，
主要耗在真实抽封面上（xs 的 449 本每本都要解 EPUB 取封面）。

补扫完会把 `classifierVersion` 刷回当前版本，下次启动就不会再扫。

## 六、封面缓存策略（为什么扫描不再卡）

| 类型 | 何时抽封面 | 说明 |
| --- | --- | --- |
| 图片目录 / 单图 / EPUB | 扫描时 | 单文件顺序读，成本可控；EPUB 走 OPF 的 `cover-image` 或 `meta name="cover"` |
| ZIP / CBZ | 卡片进入视口时 | 3500 个 ZIP 全量抽封面会把首扫拖到几分钟，改为 `IntersectionObserver` 触发 `covers.ensure` |
| PDF | 首次阅读时 | 渲染进程画出第一页后 `covers.save` 回存 |
| TXT / 未识别 | 不抽 | 书架用书名首字生成渐变占位 |

所有封面统一处理成 **400px 宽 JPEG**：`nativeImage` 能解的（JPEG/PNG）直接缩；解不了的（WebP/JXL，本库里有 1873 张）交给隐藏窗口里的 Chromium 解码后再缩。目标单张 20–80 KB。

历史封面（一期直接落原图，3196 张共 2.1 GB）在首次启动后延迟 3 秒做一次性压缩，标记 `.compact-v3` 写在 covers 目录；中断可续（已压过的不会再压）。

## 七、这台机器上的真实数字（4214 本书）

| 项 | 值 |
| --- | --- |
| 数据根 | `H:\AICache\Lumenprism\data\`（程序目录；便携指针 `bootstrap.json` 指向它。存量书库已从 `%APPDATA%` 迁入，旧目录保留未删） |
| 书目 / 挂载源 | 4214 本 / 4 个源 |
| `library.json` | 约 4.2 MiB，schema v5（退出时会被 flush 重写一次，字节数会有 ±几字节浮动，比内容别看 mtime；阅读进度在 `progress.json`，不计入此文件） |
| 封面 | 3620 张（3057 jpg + 563 webp）/ 246.6 MB（235 MiB），统一 400px；另有 2 个 `.compact-*` 标记文件 |
| 数据根总占用 | 250.9 MB（239 MiB）：`library.json` 4.35 MB + `covers` 246.6 MB，**不含** Electron 的 Cache/GPUCache |
| 全量重扫 | 5.4 s（4214 本 / 4 个源，增量命中时更短） |
| 打开一本书 | EPUB 6–24 ms、TXT 0–12 ms（含解码与切章） |

设置页展示的就是这张表的实时值，统计口径刻意排除 Electron 自己的浏览器缓存——否则用户会看到 2 GB 的「书库占用」而找不到对应文件。
