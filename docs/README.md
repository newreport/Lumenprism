# 文档索引

文档按用途分开看：

- **现状**（代码今天怎么跑）—— 改动前必读，与代码不一致时以代码为准，并回来改文档。
- **参考**（格式、选型、构建细节、设计输入）—— 按需查。
- **历史**—— 过期批次文档已清理；需要追溯时看 git 历史，不在工作区保留过期副本。

## 现状

| 文档 | 内容 |
| --- | --- |
| [../README.md](../README.md) | 项目是什么、怎么跑、怎么打包 |
| [TESTING.md](TESTING.md) | **测试策略与命令选择**：默认增量、全量需明确要求、Windows 桌面 2 |
| [architecture.md](architecture.md) | **分层、模块职责、启动链路、存储、不可破坏的契约、技术债** |
| [STORAGE.md](STORAGE.md) | 数据目录与缓存目录、SQLite 表、指针与迁移、启动时的一次性动作 |
| [BUILD.md](BUILD.md) | 构建链、打包产物、数据位置、启动慢排查、杀软误报、常见坑 |
| [RELEASE.md](RELEASE.md) | 版本号规则、GitHub Actions 自动发布、发布前检查清单、回滚 |
| [prototype/UI-RESTRUCTURE-SPEC.md](prototype/UI-RESTRUCTURE-SPEC.md) | **P1.5 UI 重构唯一设计输入**（v2.3）；配套原型 `prototype/index.html` |
| [../CHANGELOG.md](../CHANGELOG.md) | 每个版本新增 / 修复了什么 |

## 参考

| 文档 | 内容 |
| --- | --- |
| [MOBI-FORMAT.md](MOBI-FORMAT.md) | MOBI / PalmDOC 的字节级格式笔记与实测结论 |
| [SCHEMA.md](SCHEMA.md) + [schema.sql](schema.sql) | **三端共用数据库** `lumenprism.db`：规则、约定、11 张表、各端最小实现；`schema.sql` 是 `sqliteStore.ts` 的镜像，拷到 Android / iOS 仓库 |
| [diagrams/](diagrams/) | 设置页截图（`settings-data.png`） |

## 维护规则

1. 改了分层、存储、IPC 契约、插件规则、启动链路 —— 同一次提交里更新 `architecture.md` / `STORAGE.md` / `BUILD.md` 里对应的那一节。
2. 过期文档直接删除，不留在工作区当“历史”；需要追溯看 git 历史，也不要把旧判断搬回现状目录。
3. 文档里不写本机路径、真实 IP、真实书名：示例统一 `D:\library`、`192.168.1.x`、`books`。
4. 发布前把用户能看见的改动写进 `CHANGELOG.md`，并按 [RELEASE.md](RELEASE.md) 走清单。
5. 测试策略只改 [TESTING.md](TESTING.md) 一处；其他文档不重复抄命令清单。
6. 数字（文件数、词条数、产物体积、启动耗时）只在核实过的当天写，并标日期；不写「大约」。
