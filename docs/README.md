# 文档索引

三种文档分开看，别混：

- **现状**（代码今天怎么跑）——改动前必读，与代码不一致时以代码为准，并回来改文档。
- **批次**（某一期做了什么、为什么这么做）——写完之后不再更新，只作决策依据。
- **参考**（格式与构建的具体细节）——按需查。

## 现状

| 文档 | 内容 |
| --- | --- |
| [../README.md](../README.md) | 项目是什么、能读到什么、怎么跑、怎么打包 |
| [architecture.md](architecture.md) | **分层、模块职责、请求链路、存储、不可破坏的契约、技术债** |
| [BUILD.md](BUILD.md) | 构建链、打包产物、数据目录与环境变量、常见坑 |
| [RELEASE.md](RELEASE.md) | 版本号规则、GitHub Actions 自动发布、发布前检查清单、回滚 |
| [../CHANGELOG.md](../CHANGELOG.md) | 每个版本新增 / 修复了什么 |

## 参考

| 文档 | 内容 |
| --- | --- |
| [STORAGE.md](STORAGE.md) | 数据目录解析、JSON 快照结构、迁移流程（写于 JSON 时代，结构仍可参考） |
| [MOBI-FORMAT.md](MOBI-FORMAT.md) | MOBI / PalmDOC 的字节级格式笔记与实测结论 |
| [diagrams/](diagrams/) | 架构图、类图、时序图、任务依赖（mermaid 源码） |

## 批次（历史，不再更新）

| 文档 | 内容 |
| --- | --- |
| [v6-PRD.md](v6-PRD.md) | v6 十二条增量需求（REQ-01 ~ REQ-15） |
| [v6-ARCHITECTURE.md](v6-ARCHITECTURE.md) | v6 的设计推演：插件、i18n、数据模型、验收闸门 |
| [v6-PRE-FINDINGS.md](v6-PRE-FINDINGS.md) | v6 前置调研结论与沙箱纪律 |
| [v6-increment-7-prd.md](v6-increment-7-prd.md) | 批次 7 需求（REQ-16 ~ REQ-21，含 MOBI / 书架卡片 / 自动阅读） |
| [v6-increment-7-arch.md](v6-increment-7-arch.md) | 批次 7 的设计与实测记录 |

## 维护规则

1. 改了分层、存储、IPC 契约、插件规则 —— 同一次提交里更新 `architecture.md`。
2. 批次文档只追加「结论 / 回滚 / 遗留」，不回头改历史判断。
3. 文档里不写本机路径、真实 IP、真实书名：示例统一 `D:\library`、`192.168.1.x`、`books`。
4. 发布前把用户能看见的改动写进 `CHANGELOG.md`，并按 [RELEASE.md](RELEASE.md) 走清单。
