# 本地数据：存在哪、是什么、怎么迁移

> 回答三个问题：书库存在哪、数据长什么样、换位置 / 换版本时数据怎么走。
> **SQLite 是生产唯一真值**（`<数据目录>\lumenprism.db`）；JSON 快照只在开启调试镜像时落盘，
> 结构见 `apps/desktop/src/main/store/libraryStore.ts`，本文不再复述。

## 一、结论先说

- **生产库**：`<数据目录>\lumenprism.db`（SQLite，WAL）。业务规则在 `LibraryStore`，`sqliteStore` 只做行 ↔ 对象映射。
- **默认位置**：`<程序目录>\data\`（便携：解压即用，U 盘一拷就走；开发期即 `<仓库根>\data`）。
- **指针**：`<程序目录>\bootstrap.json`，只存一个 `dataDir`；数据目录搬走后靠它找到新家。
- **缓存**（封面缩略图、远程首页图）在独立的缓存根（默认 `<数据根>\cache`），可搬到任意目录；丢了只是重新抽一遍。
- **迁移只复制、不删旧目录**；改数据位置只改指针。

## 二、目录结构

```
<程序目录>\
  Lumenprism.exe
  bootstrap.json                     ← 便携指针 { version, dataDir, migratedFrom }
  data\                              ← 数据根（可迁移）
    lumenprism.db  (+ -wal / -shm)   ← 书库 / 标签 / 合集 / 进度 / 书签 / 设置 / 挂载源
    settings.json                    ← 设置的兼容副本（真值在 lumenprism.db 的 settings 表）
    plugins\<id>\                    ← 插件（内置插件首启播种到这里）
    backups\lumenprism-<时间戳>.db    ← 迁移前的自动留档
    cache\                           ← 缓存根（默认在数据根内，可改到任意目录）
      covers\<bookId>.jpg            ← 封面缩略图（400px 宽 JPEG）
      covers\.compact-v3             ← 历史封面一次性压缩标记
      remote\<bookId>.<ext>           ← 远程源首页图
      .legacy-covers-migrated.json   ← 旧封面一次性迁移标记（在 cache\ 下，不在 covers\ 里）
    covers\                          ← 旧版封面目录（存量用户才有；启动时一次性硬链接进 cache\covers，源目录保留）
    library.json / progress.json    ← 调试镜像，默认不写

%APPDATA%\Lumenprism\                ← Electron userData（不随数据目录迁移）
  window-state.json                 ← 窗口尺寸 / 位置
  credentials.json                  ← 远程源密码（safeStorage 系统级加密）
  logs\main.log（轮转留一代 main.1.log）
  <Electron 自己的 Cache / GPUCache> ← 与书库无关
```

> ⚠️ `data\` 与 `bootstrap.json` 是你的真实书库，不是缓存。它们在 `.gitignore` 里，
> `git clean -xdf`、删仓重克隆都会让它只剩旧目录那一份 —— 请单独备份 `data\`。
> 分发请用 `dist\` 下的产物，它们不含任何数据。

## 三、SQLite 里有什么

| 表 | 内容 |
| --- | --- |
| `sources` | 挂载源（本地 / SMB / FTP / WebDAV），含 `classifierVersion`（识别规则版本，落后就在启动后自动补扫） |
| `books` | 书目：相对路径、格式、自动判定、分组、页数、大小、作者 / 系列、封面路径 |
| `overrides` | 人工改判（永远优先于自动判定）；`autoKind` 记着改判前的结果，供「恢复自动判定」 |
| `book_meta` / `tags` | 人工标签（多级标签树）、作者、系列等人工字段，重扫不冲掉 |
| `collections` / `collection_books` | 合集（手挑或按规则） |
| `progress` | 阅读进度（翻页只写这张表，不动书目） |
| `page_bookmarks` | PDF 页书签，按书按页唯一，500 条 / 本，删书级联清理 |
| `settings` / `app_meta` | 设置（清洗后）、应用级元数据（语言、schema 版本等） |

完整的列定义、三端共用规则与给移动端仓库的 DDL 镜像见 [SCHEMA.md](SCHEMA.md) / [schema.sql](schema.sql)（表结构以 `sqliteStore.ts` 为真值）。

`better-sqlite3` 是原生模块：**一个 `.node` 只对应一个 ABI**。Node 测试进程用 `.tmp/native/` 下那份，
Electron 用打包前 `npm run sqlite:electron` 换好的那份；跑 `verify:*` 前不要混。

## 四、数据 vs 缓存

| | 数据 | 缓存 |
| --- | --- | --- |
| 内容 | `lumenprism.db`、`plugins\`、`settings.json` | `cache\covers` / `cache\remote` |
| 丢了会怎样 | **书库没了** | 重新抽一遍封面 / 首页图 |
| 位置 | 数据根（可改） | 独立的缓存根（可改，默认在数据根内） |

缓存换位置走「复制 → 统计 → 切设置」，不是移动：移动中途失败会丢缓存，复制失败最多是下次重新生成。
设置 → 缓存里可以看占用、换位置、清空。

## 五、换位置的三条路（按优先级从高到低）

1. **环境变量** `LUMENPRISM_DATA_DIR=D:\LumenData`：优先级最高，写了指针也压不过它；相对路径按程序目录解析；
   生效期间设置页的迁移按钮会隐藏。
2. **手改指针文件** `<程序目录>\bootstrap.json`：

   ```json
   { "version": 1, "dataDir": "D:\\LumenData", "migratedFrom": null }
   ```

   改完重启即生效。目录不存在会被创建；不可用（盘没插、权限变了）则回退默认位置并给出提示，**指针本身不会被改写**。
3. **设置 → 本地数据**：「更改数据位置」选一个空目录，或「搬到程序目录」，走同一条迁移流程。

解析优先级：`LUMENPRISM_DATA_DIR` → 程序目录 `bootstrap.json` → `%APPDATA%\Lumenprism\bootstrap.json`
→ 程序目录 `data\`。旧指针 / 环境变量生效时，程序目录下**不会**顺手造一个空的 `data\`，避免用户以为书丢了。

### 迁移流程（六步，任一步失败都不切指针）

1. **校验目标**：不能与当前目录相同或互相包含；目标里不能已有 `lumenprism.db` 或非空 `covers\`（点开头的标记文件不算占用）；写探针确认可写。
2. **留档**：用 SQLite backup API 把当前库定格到旧目录 `backups\lumenprism-<时间戳>.db`（旧 JSON 库按 JSON 备份）。
3. **落盘**：先 `store.flush()`，保证复制的是最新状态。
4. **复制**：`lumenprism.db`（走 backup API，把 WAL 一起定格，不能按普通文件拷）+ `covers\` 逐文件复制，每 20 个文件或 100 ms 上报一次进度。
5. **校验**：重新打开目标库，比对书目数与封面文件数；不一致直接判失败。
6. **切换**：原子写指针（便携体系写程序目录的 `bootstrap.json`；旧指针体系改旧指针；环境变量覆盖时不写）→ 提示重启 → `app.relaunch()`。

失败时只回收**本次写入**的文件，旧目录一个字节都不动；迁移成功后设置页会显示「旧数据仍保留在 …」，确认无误后自行清理。

## 六、启动时的四个一次性 / 后台动作

都在建窗口之前或 `ready-to-show` 之后，不阻塞首屏（排查方法见 [BUILD.md §五](BUILD.md)）：

| 动作 | 时机 | 标记 | 说明 |
| --- | --- | --- | --- |
| 旧封面迁移 | 建窗口前，**一次性** | `cache\.legacy-covers-migrated.json` | 旧版把封面放在 `<数据根>\covers`；现在缺的文件硬链接进 `cache\covers`（同卷毫秒级，跨卷回退复制），已有的跳过。有失败就不落标记，下次启动增量补。源目录保留不删 |
| 历史封面压缩 | 窗口显示后 3 秒，一次性 | `cache\covers\.compact-v3` | 一期直接落原图的封面转成 400px JPEG，中断可续 |
| 识别规则补扫 | 窗口显示后 2.5 秒 | `sources.classifierVersion` | 分类器版本落后的源在后台串行重扫，进度照常推给窗口 |
| 启动耗时日志 | 全程 | — | 运行日志里 `[startup] 主进程装配完成` / `[startup] 窗口首帧就绪` 两行（ms），报「启动慢」先看它 |

## 七、封面缓存策略

| 类型 | 何时抽封面 | 说明 |
| --- | --- | --- |
| 图片目录 / 单图 / EPUB / MOBI | 扫描时 | 单文件顺序读，成本可控；EPUB 走 OPF 的 `cover-image` 或 `meta name="cover"` |
| ZIP / CBZ | 卡片进入视口时 | 几千个 ZIP 全量抽会把首扫拖到几分钟，改为 `IntersectionObserver` 触发 `covers.ensure` |
| PDF | 首次阅读时 | 渲染进程画出第一页后 `covers.save` 回存 |
| TXT / 未识别 | 不抽 | 书架用书名首字生成渐变占位 |
| 远程源 | 扫描后低并发抓第一页 | 落到 `cache\remote`，断网也能看封面；可随时重建 |

所有封面统一 400px 宽 JPEG：`nativeImage` 能解的直接缩，解不了的（WebP / JXL）交隐藏窗口里的 Chromium 解码后再缩。

## 八、界面上的样子

![设置 → 本地数据](diagrams/settings-data.png)

路径、占用、指针文件位置都在这一块；标题旁的小胶囊标注数据现在落在哪
（`程序目录` / `系统目录` / `自定义` / `环境变量覆盖`）。

## 九、已知问题：应用名固定后的 userData 变更

应用名在 `main/index.ts` 里固定为 `Lumenprism`（为了兼容构建的 userData 不落到 `@lumenprism/desktop`）。
副作用：Electron userData 从 `%APPDATA%\@lumenprism\desktop` 变成 `%APPDATA%\Lumenprism`，于是

- **旧路径里的指针不再被读取**：只有旧指针、没有便携指针的存量用户，升级后会落到程序目录 `data\`，看到空书架。
  处理：手把 `@lumenprism\desktop\bootstrap.json` 的 `dataDir` 抄进程序目录的 `bootstrap.json`。
- **旧路径里的 `credentials.json` 不再被读取**：远程源密码要重输一次。
- 普通便携用户（数据在程序目录 `data\`）不受影响。

这是债，不是设计；修法是 `dataRoot.ts` 多探一次旧路径，补 `verify-store` 断言后再动。
