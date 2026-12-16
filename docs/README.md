# 文档索引（2026-12-16，第十八批）

每份现状文档开头都有「当前有效结论」摘要；历史批次细节已压缩，过期草稿直接删除（需要追溯看 git 历史）。

## 先读这四份（5 分钟看懂现状）

| 文档 | 一句话 |
| --- | --- |
| [../README.md](../README.md) | 项目是什么、怎么跑、怎么打包 |
| [../AGENTS.md](../AGENTS.md) | AI / 开发者协作硬规则：分层、三棵树、触控/主题/测试/交付纪律 |
| [RESPONSIVE.md](RESPONSIVE.md) | **三棵独立界面树**（桌面 / 平板 / 手机）断点、目录、样式唯一入口、互斥挂载与布局矩阵 |
| [PERF.md](PERF.md) | 性能口径、三树基准命令、第十八批实测表与仍然昂贵的地方 |

## 现状

| 文档 | 内容 |
| --- | --- |
| [TESTING.md](TESTING.md) | 测试策略与命令选择：默认增量、会话收尾全量（AGENTS.md §7）、Windows 虚拟桌面 2；`qa:cards` / `qa:matrix` / `qa:perf` 入口 |
| [architecture.md](architecture.md) | 分层、模块职责、启动链路、三树入口、存储、不可破坏的契约、技术债 |
| [STORAGE.md](STORAGE.md) | 数据目录与缓存目录、SQLite 表、指针与迁移、启动时一次性动作 |
| [BUILD.md](BUILD.md) | 构建链、打包产物、数据位置、启动慢排查、杀软误报、常见坑 |
| [RELEASE.md](RELEASE.md) | 版本号规则、GitHub Actions 自动发布、发布前检查、回滚 |
| [DESIGN-OPTIMIZATION.md](DESIGN-OPTIMIZATION.md) | 桌面视觉与排版设计输入（v1.0）：孟菲斯裁决、目标令牌、组件规格、D0→D5 验收 |
| [../CHANGELOG.md](../CHANGELOG.md) | 每个版本 / 批次用户可见的变化（含第十八批） |

## 参考

| 文档 | 内容 |
| --- | --- |
| [THEME-PACKS.md](THEME-PACKS.md) | 主题插件契约：令牌 / style / layout 白名单、8 套内置主题与 accent 对比度规则、gloss/corner-shape 等硬规则 |
| [SCHEMA.md](SCHEMA.md) + [schema.sql](schema.sql) | `lumenprism.db` 表定义与实现要点；`schema.sql` 是 `sqliteStore.ts` 的镜像，改 DDL 必跑 `verify:schema` |
| [MOBI-FORMAT.md](MOBI-FORMAT.md) | MOBI / PalmDOC 字节级格式笔记与实测结论 |
| [diagrams/](diagrams/) | 设置页截图（`settings-data.png`），被 STORAGE.md 引用 |
| [screenshots/](screenshots/) | 界面截图；第十八批矩阵在 [screenshots/v18-matrix/](screenshots/v18-matrix/)（三树 × 多视口 × 4 语言） |

## 待办

当前无独立待办文档。已过期的交接记录（旧 HANDOFF）与单树时代的路线草稿（旧 RESPONSIVE-ROUTES-DRAFT）已于第十八批删除；审计项要么已在代码与闸门中核销，要么以 `tools/verify-*` / `tools/qa-*` 断言形式常驻。

## 维护规则

1. 改了分层、存储、IPC 契约、插件规则、启动链路、三树结构 —— 同一次提交更新对应文档与每份开头的「当前有效结论」。
2. 过期文档直接删除，不留在工作区当“历史”；不要把旧判断搬回现状目录。
3. 文档里不写本机绝对路径 / 真实 IP / 真实书名：示例统一 `D:\library`、`192.168.1.x`、`books`。
4. 发布前把用户能看见的改动写进 `CHANGELOG.md`，按 [RELEASE.md](RELEASE.md) 清单走。
5. 测试策略只改 [TESTING.md](TESTING.md) 一处；其他文档不抄命令清单。
6. 数字（文件数、产物体积、耗时）只在核实过的当天写，并标日期与机器口径；性能只写实测，不写假倍数。