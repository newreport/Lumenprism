# 文档索引

三类文档分开看，别混：

- **现状**（代码今天怎么跑）—— 改动前必读，与代码不一致时以代码为准，并回来改文档。
- **参考**（格式、选型、构建细节）—— 按需查。
- **历史**（某一期做了什么、为什么这么做）—— 写完之后不再更新，只作决策依据。

## 现状

| 文档 | 内容 |
| --- | --- |
| [../README.md](../README.md) | 项目是什么、怎么跑、怎么打包 |
| [TESTING.md](TESTING.md) | **测试策略与命令选择**：默认增量、全量需明确要求、Windows 桌面 2 |
| [architecture.md](architecture.md) | **分层、模块职责、启动链路、存储、不可破坏的契约、技术债** |
| [STORAGE.md](STORAGE.md) | 数据目录与缓存目录、SQLite 表、指针与迁移、启动时的一次性动作 |
| [BUILD.md](BUILD.md) | 构建链、打包产物、数据位置、启动慢排查、杀软误报、常见坑 |
| [RELEASE.md](RELEASE.md) | 版本号规则、GitHub Actions 自动发布、发布前检查清单、回滚 |
| [../CHANGELOG.md](../CHANGELOG.md) | 每个版本新增 / 修复了什么 |

## 参考

| 文档 | 内容 |
| --- | --- |
| [MOBI-FORMAT.md](MOBI-FORMAT.md) | MOBI / PalmDOC 的字节级格式笔记与实测结论 |
| [FEATURE-ROADMAP.md](FEATURE-ROADMAP.md) | 对标 12 个开源阅读器的功能矩阵、B0–B8 已完成项与 B9–B14 排期 |
| [SCHEMA.md](SCHEMA.md) + [schema.sql](schema.sql) | **三端共用数据库** `lumenprism.db`：规则、约定、11 张表、各端最小实现；`schema.sql` 是 `sqliteStore.ts` 的镜像，拷到 Android / iOS 仓库 |
| [diagrams/](diagrams/) | 设置页截图（`settings-data.png`） |

## 历史（批次文档，不再更新）

| 文档 | 内容 |
| --- | --- |
| [history/v6-PRD.md](history/v6-PRD.md) | v6 十二条增量需求（REQ-01 ~ REQ-15） |
| [history/v6-ARCHITECTURE.md](history/v6-ARCHITECTURE.md) | v6 的设计推演：插件、i18n、数据模型、验收闸门 |
| [history/v6-PRE-FINDINGS.md](history/v6-PRE-FINDINGS.md) | v6 前置调研结论与沙箱纪律 |
| [history/v6-increment-7-prd.md](history/v6-increment-7-prd.md) | 批次 7 需求（REQ-16 ~ REQ-21，含 MOBI / 书架卡片 / 自动阅读） |
| [history/v6-increment-7-arch.md](history/v6-increment-7-arch.md) | 批次 7 的设计与实测记录 |
| [history/diagrams/](history/diagrams/) | 批次 7 时期的 mermaid 图（含未落地的设想，**与现状不符**） |

## 维护规则

1. 改了分层、存储、IPC 契约、插件规则、启动链路 —— 同一次提交里更新 `architecture.md` / `STORAGE.md` / `BUILD.md` 里对应的那一节。
2. 历史文档只追加「结论 / 回滚 / 遗留」，不回头改历史判断，也不把它搬回现状目录。
3. 文档里不写本机路径、真实 IP、真实书名：示例统一 `D:\library`、`192.168.1.x`、`books`。
4. 发布前把用户能看见的改动写进 `CHANGELOG.md`，并按 [RELEASE.md](RELEASE.md) 走清单。
5. 测试策略只改 [TESTING.md](TESTING.md) 一处；其他文档不重复抄命令清单。
6. 数字（文件数、词条数、产物体积、启动耗时）只在核实过的当天写，并标日期；不写「大约」。
