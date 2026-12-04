# 共用数据库 `lumenprism.db`（三端一份 schema）

> 适用：桌面端（Electron，Windows / macOS / Linux）、Android（Kotlin）、iOS（Swift）三个仓库。
> 真值在桌面端的 `apps/desktop/src/main/store/sqliteStore.ts`；同目录 [schema.sql](schema.sql) 是它的逐语句镜像，
> 三个仓库各放一份**完全相同**的拷贝：桌面 `docs/schema.sql`、Android `docs/schema.sql`、iOS `Packages/LumenprismCore/Sources/LumenprismCore/Persistence/schema.sql`。
> 桌面端 `npm run verify:schema` 卡住镜像与真值一致，并做一次旧库缺列迁移演练（删掉 6 个 `ensureColumn` 列 → `AppSqlite` 打开 → 断言补列、列集合全等、旧数据保留、重复打开幂等）；iOS 用 `python tools/validate-schema.py` 校验拷贝能执行且表列精确一致。

## 1. 规则

1. **以桌面端为准。** 要改表：先改桌面端 `sqliteStore.ts`（新列走 `ensureColumn`，老库才补得上），再同步 `schema.sql`，再把三份拷贝一起换。移动端**不得**自己加表 / 加列；确实只有移动端才需要的字段，先在桌面端加上（桌面端允许不写它），三端才都能读同一个文件。
2. **没有外键、没有 UNIQUE。** 桌面端连接时 `foreign_keys = OFF`；删书 / 删源时由应用层顺手清掉 `progress` / `overrides` / `book_meta` / `page_bookmarks` / `comic_page_sizes` / `collection_books` 里的关联行。移动端也按这个约定做，不要在移动端打开外键约束去「帮忙」。
3. **单写者（针对 `.db` 文件）。** 桌面端落盘是「事务内整表 DELETE + INSERT」（`writeLibrary`），`progress` 表也随书库整体重写。所以同一时刻**只能有一个进程 / 一台设备**写这个 `.db` 文件；不要把库文件直接放到 SMB / 云盘上让两端同时打开。跨设备的在线同步走 §5 的同步包（只含用户状态），不是同步这个文件。
4. **搬运前先 checkpoint。** 桌面端用 WAL；拷贝前执行 `PRAGMA wal_checkpoint(TRUNCATE)`，确保目录里没有 `-wal` / `-shm` 残留，否则另一端会丢最近一次写入。WAL 在网络盘（SMB / NFS）上不可靠，不要把库直接放在远程共享上用。
5. **版本。** 桌面端写出的文件 `PRAGMA user_version = 0`，等同 schema v1。移动端打开时读到 0 按 1 处理，并在自己的迁移后写成当前版本号；将来升 v2 时三端一起改 `schema.sql` 里的 `PRAGMA user_version`。
6. **不进库的东西。** 远程挂载密码（桌面 `credentialStore` / Android Keystore / iOS Keychain）、付费与授权状态（商店收据 + 平台安全存储）、封面图本体（库里只存路径）、缓存。

## 2. 通用约定

- 时间戳一律 Unix 毫秒（`Date.now()` / `System.currentTimeMillis()` / `Date().timeIntervalSince1970 * 1000`）。
- 布尔一律 `INTEGER` 0 / 1；可空列的 `NULL` 与 `0` 含义不同（例如 `folder_name_parsed` 用 0 / 1，`cover_custom` 用 `NULL` 表示「未设置」）。
- JSON 列都是 UTF-8 文本，字段名与桌面端 `packages/core/src/types.ts` 一致：`evidence_json` = `string[]`，`tags_json` = `string[]`，`tag_ids_json` = `string[]`，`book_meta.patch_json` = `BookMetaPatch`，`collections.rule_json` = `CollectionRule | NULL`，`settings.value` = 任意 JSON（一键一行）。
- `cover_path`：相对「封面基准目录」的路径（`/` 分隔）或绝对路径。桌面端基准目录 = `<缓存目录>/covers`；移动端用自己的封面目录。跨设备搬运时只搬相对路径部分能对应上的文件。
- `permille` 是跨端唯一进度标尺（0..1000）；`page_index` 漫画是页码、小说是章节序号；`char_offset` 小说章内偏移，漫画恒为 0。
- `sync_key` 是跨设备逻辑键（v7）：挂载源上是用户可改的逻辑名，书上是 `bookSyncKey(source.sync_key, rel_path)` 的结果。老库为 `NULL`，读时现算，下一次落盘补齐。
- `user_updated_at` 是**用户状态的最后修改时间**（Unix 毫秒，v7），与扫描时间分开；同步只比较它，扫描刷新书目不能把用户改动顶成「最新」。`settings.updated_at` 同义。
- B9 的五个用户列：`archived` 0/1（归档 = 从主书架收起，不是删除）；`rating` 1–5 整数，`NULL` = 未评分；`review` 纯文本（桌面端上限 2000 字），`NULL` = 没写；`reading_status` ∈ `unread` / `reading` / `finished` / `paused`，`NULL` = 按进度推断；`manual_order` 手动排序序号（桌面端写 0..n-1 的整数，列类型 REAL 以兼容将来插位）。

## 3. 表一览（18 张）

| 表 | 主键 | 存什么 | 谁写 |
| --- | --- | --- | --- |
| `app_meta` | `key` | `library_initialized` / `library_version`（当前 9）/ `library_written_at` / `settings_initialized` / `settings_written_at`，值都是文本 | 桌面端整库写入时 |
| `sources` | `id` | 挂载源。`kind` ∈ `local` / `smb` / `webdav` / `ftp`；`sync_key` 是跨设备逻辑名（默认 `协议:显示名`）；`classifier_version` 与当前不一致即增量缓存失效 | 扫描 / 挂载源管理 |
| `books` | `id` | 书目。扫描列（`uri` `rel_path` `size_bytes` `mtime` `page_count` `confidence` `evidence_json`…）扫描器写；用户列（`title` `author` `series` `status` `tags_json` `tag_ids_json` `favorite` `cover_custom` `overridden` `auto_kind` `archived` `rating` `review` `reading_status` `manual_order`）**扫描永不覆盖**；`sync_key` 跨设备书键，`user_updated_at` 用户列最后修改时间 | 扫描 + 用户编辑 |
| `progress` | `book_id` | 阅读进度（见 §2） | 阅读器 |
| `overrides` | `book_id` | 人工改判（`kind`），永远优先于自动判定 | 用户改判 |
| `book_meta` | `book_id` | 用户对元信息的补丁（`patch_json`） | 用户编辑 |
| `tags` | `id` | 多级标签树，`parent_id` 指向父节点 | 用户 |
| `collections` | `id` | 合集；`rule_json` 为 NULL = 手工合集；`parent_id` 为 NULL = 顶层 | 用户 |
| `collection_books` | `(collection_id, book_id)` | 合集成员，`ord` 是手动排序 | 用户 / 规则刷新 |
| `settings` | `key` | 每个设置项一行，`value` 是 JSON 文本，`updated_at` 为该键最后修改时间（v7） | 设置页 |
| `page_bookmarks` | `(book_id, page_index)` | PDF 等按页书签，`title` 可空串 | 阅读器 |
| `comic_page_sizes` | `(book_id, page_index)` | 漫画页像素宽高缓存；`revision` 记录写入时的书文件身份（体积 + mtime + 页数），文件替换后整本作废；只由主进程按图片文件头后台解析写入，不参与同步 | 阅读器后台预解析 |
| `sync_state` | `key` | 设备身份、上次同步时间/指纹等同步游标；**不参与书库整表重写** | SyncService |
| `sync_tombstones` | `(entity, entity_key)` | 删除墓碑（当前 `entity='bookmark'`），离线设备靠它知道「这条被删了」 | 阅读器 / SyncService |
| `reading_sessions` | `id` | 阅读会话（`book_sync_key` `started_at` `ended_at` `seconds` `pages_read` `device_id`），只追加、同 id 去重 | 阅读器心跳 / 同步合并 |
| `reading_goal` | `id`（恒 1） | 每日阅读目标（`daily_minutes`）与更新时间；单行配置，不塞 JSON | 统计页 |
| `reading_achievements` | `id` | 成就首次解锁时间与当时进度；`unlocked_at` 只写一次，成就不可回退 | 统计页读取时落库 |

`books.format` ∈ `zip` / `cbz` / `folder` / `pdf` / `epub` / `mobi` / `azw3` / `txt` / `image` / `unknown`；
`books.kind` / `auto_kind` ∈ `comic` / `novel` / `unsupported`。
方向 `ttb` / `ltr` / `rtl` 与排序口径等不在表里，存 `settings`。

## 4. 各端最小实现清单

| 端 | 打开连接 | 必须自己做 |
| --- | --- | --- |
| 桌面 | `journal_mode = WAL`、`synchronous = NORMAL`、`foreign_keys = OFF`、`temp_store = MEMORY` | `ensureSchema()` + `ensureColumn` 补列；整库替换写；同步包导出/应用 |
| Android | `SQLiteOpenHelper`（`onConfigure` 里 `setForeignKeyConstraintsEnabled(false)`，WAL 可用） | 读 `user_version` 迁移；删书 / 删源清关联行；付费开关不进库；实现 §5 同步包 |
| iOS | 系统 `sqlite3` 或 GRDB，`foreign_keys = OFF` | 同上；文件只能经文档选择器 / 书签进入沙箱 |

## 5. 跨设备同步协议（Sync v1）

### 5.1 存什么、不存什么

云端只放**一个 gzip 过的 JSON**：`<同步目录>/lumenprism-sync.json.gz`。不整库上传，不同步书目清单，不同步书文件本身。

同步内容只有「用户产生的阅读状态」：

| 段 | 内容 | 冲突口径 |
| --- | --- | --- |
| `books` | 书目的用户列：`title` `author` `series` `status` `tags` `tagIds` `favorite` `kind` `meta` `coverCustom` `archived` `rating` `review` `readingStatus` `manualOrder` | 整条 LWW（`updatedAt`） |
| `progress` | `permille` / `pageIndex` / `charOffset` | 按书键 LWW |
| `bookmarks` | 页书签 `pageIndex` / `title` / `createdAt` | 同书同页去重，`createdAt` 新者胜；同毫秒按 `title` 兜底 |
| `tombstones` | 删除墓碑（当前只有 `bookmark`） | `deletedAt` 新者胜；同毫秒按 `deviceId` |
| `sessions` | 阅读会话（跨设备统计/热力图） | 按 `id` 并集去重，只追加 |
| `settings` | 白名单阅读偏好（见 5.4） | 按 key LWW，`updatedAt` |

不同步：缓存目录 / 数据目录 / 语言 / 自动阅读计时 / `groupCollapse` / 上次挂载源 / 远程密码 / 付费与授权。这些是**设备本地状态**，同步过去只会把另一台设备弄坏。

### 5.2 书键：两台设备怎么认出「同一本书」

本地 `books.id` 是 `hash(sourceId + relPath)`，`sourceId` 每台设备都不同，**不能跨端**。跨端用：

```
bookSyncKey = stableHash( lower(trim(source.sync_key)) + "\0" + normalize(rel_path) )
```

- `normalize`：`\` → `/`，去掉前导 `/`，去首尾空白。
- `stableHash` 是 cyrb128 的四轮实现，取 24 个十六进制字符（96 位）；四端必须用**同一份**实现（桌面 `packages/core/src/sync/keys.ts`，移动端照抄常量，不要换成 SHA-256，否则键对不上）。
- `source.sync_key` 默认 `协议:显示名`（如 `webdav:books`）。两台设备把同一批文件挂在同名 label 下就自动对齐；不一致时在挂载源里改 `syncKey`，不用搬文件。
- 书键只描述「源逻辑名 + 源内相对路径」，与文件大小、修改时间无关；换协议挂载（SMB → WebDAV）时只要 `sync_key` 一致，进度仍然接得上。

### 5.3 合并规则

1. **LWW**：每条记录带 `updatedAt`（Unix 毫秒）。时间大的胜；同一毫秒按 `deviceId` 字典序大的胜。两端必须用同一条规则，否则永远收敛不了。
2. **墓碑**：删除书签写 `sync_tombstones(entity='bookmark', entity_key='<bookKey>#<page>', deletedAt, deviceId)`。合并时 `deletedAt >= bookmarks.createdAt` 才删除；旧墓碑不能吃掉后来重新加的书签。墓碑至少保留 90 天再清理（清理只影响「更老的离线设备」）。
3. **书删除不写墓碑**：一台设备没这本书（没挂载/没扫描）不等于用户删了它；给书删墓碑会把另一台设备的收藏和进度清掉。书状态只增不减，真删书由各端自己处理。
4. **会话只并集**：同 `id` 去重，不做 LWW；一条会话一旦生成就不该被改写。
5. **合并必须可交换、幂等、可结合**：`merge(A,B) == merge(B,A)`，`merge(merge(A,B),B) == merge(A,B)`。桌面 `npm run verify:sync` 对这三条有断言。

### 5.4 可同步设置白名单

`viewMode` `sortKey` `sortDir` `directoryLayout` `readerZoom` `comicDirection` `novelDirection` `novelFontSize` `novelTheme` `pageTurnAnimation` `continuousScope` `shelfCardScale` `coverSizeMode` `folderCardCover` `appTheme` `accentColor` `comicWarmth` `comicBrightness`

新增设置项时：先判断「换台设备是否应当一样」。是，才加进 `SYNCABLE_SETTING_KEYS`（桌面 `packages/core/src/sync/types.ts`），并确认移动端能理解这个 key；不确定就留在本地。

### 5.5 传输与并发

- 认证：WebDAV Basic（用户名 + 密码）。密码只进系统安全存储（桌面 `credentialStore`，Android Keystore，iOS Keychain），**不进** `settings` 表、日志、同步包。
- 读：`GET <dir>/lumenprism-sync.json.gz`，按**字节**读（gzip，不能走文本解码）；404 视为「云端还没有」，用空载荷继续。
- 写：`PUT` 同一个文件，带 `If-Match: <ETag>` 做乐观锁；412 表示别人刚写过，重新 `GET` → 合并 → 再写一次（桌面实现最多重试 1 次，再失败就报错让用户重试）。
- 单文件是刻意的：多文件会产生「一半新一半旧」的中间态，移动端弱网下很难恢复。单文件 + ETag 的代价是整包重传，但包体只含用户状态，几千本书通常仍是几百 KB。
- 自动同步：桌面默认关闭；开启后窗口首帧之后延迟 8 秒跑第一次，之后按设置间隔（15/30/60/120 分钟）跑，应用退出前不阻塞。
- 时钟：以各设备本地时钟为准。设备时间明显不准时 LWW 会偏向「未来」的那台；这是已知取舍，不引入服务器时间。

### 5.6 移动端最小实现

1. 打开库后确保 `sources.sync_key` / `books.sync_key` 有值（老库现算并回写）。
2. 导出：读用户列、`progress`、`page_bookmarks`、`reading_sessions`、白名单 `settings`，组装 `SyncPayload`，`gzip` 后 PUT。
3. 导入：GET → gunzip → 校验 `format === 'lumenprism-sync'` 且 `version <= 1` → `mergeSyncPayloads(local, remote)` → 只把胜出的记录写回库；书键映射不到本机书的记录**保留在包里**，不要丢（下次挂载同源就能用）。
4. 删除书签时同时写本地删除和墓碑；不要只 DELETE 行。
5. 会话上报：阅读器可见时每分钟一条，`id = 设备ID:开始毫秒:随机`，同 id 重复写入直接忽略。

