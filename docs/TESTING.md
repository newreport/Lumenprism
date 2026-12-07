# 测试与验收

> 本文件是测试策略的唯一入口。命令清单会随代码变化，不确定时以 `package.json` 的 `scripts` 为准。
> 铁律：**默认只测当次改动；全量测试必须由用户明确要求。** 不要为了“看起来绿”每轮跑全量。

## 1. 默认怎么测

1. 先跑 `npm run typecheck`。
2. 再跑与改动直接相关的一条或几条 `verify:*`。
3. 只有改动触及真实 UI / IPC / 阅读链路时，才跑对应的 `qa:*`；跑前先 `qa6:prepare`。
4. 测试红就是红。跳过的写明“本次跳过 + 原因”，不许重跑刷绿。

按改动选测试：

| 改了什么 | 跑什么 |
| --- | --- |
| 纯函数 / 解析 / 排序 / 分页 | 对应的 `verify:*` |
| IPC、preload、主进程服务 | `typecheck` + 对应 `verify:*` + 受影响的 `qa:*` |
| 书架 / 格式 / 虚拟网格 | `verify:shelf-scale`、`verify:v6`、`verify:ui-kit` |
| 阅读器 / 自动阅读 / 翻页 | `verify:reading`、`verify:autoread`、`verify:direction`、对应 `qa:*` |
| 续读页 / 大库列表 | `perf:seed` + `perf:continue`（300 在读 + 1,500 读完，3 轮取中位数） |
| 漫画 / PDF | `verify:comic-tools` 或 `verify:pdf*`，再加对应专项 |
| 设置页 / 组件库 / 主题 | `verify:ui-kit`、`verify:i18n`、`verify:theme` |
| 数据库 / 迁移 | `verify:schema`、`verify:store` |
| 文档 / 注释 / 无行为重构 | `typecheck` 即可；不必跑 QA |

## 2. 全量测试

只有用户明确说“全量测试”“跑全部”“发版前全量”时才做。全量包括：

- 逐条跑需要覆盖的 `verify:*`（复合 `npm run verify` 会被安全策略拦，必须逐条）。
- `qa6:prepare` 后跑 `qa6:small`，必要时再跑 `qa6:large`。
- 受影响的专项 `qa:*`。
- `npm run dist:dir && npm run qa:exe`。

用户没要求时，不要因为“阶段完成”“要提交了”就自动全量。

## 3. 测试窗口：Windows 桌面 2

GUI / Electron / QA 一律在 **Windows 虚拟桌面 2** 里跑，禁止在用户当前桌面弹窗。

1. 执行测试的 agent 先确认 / 创建桌面 2：`Win + Ctrl + D` 新建，`Win + Ctrl + 左/右` 切换。
2. 把测试桌面命名为 `Lumenprism-Test`，所有 Electron、QA、截图窗口都留在这一桌面。
3. 测试结束只关本项目进程：`taskkill /F /IM Lumenprism.exe`。不要关用户其他窗口，不切回桌面 1 抢焦点。
4. 自动化仍在 `.tmp/qa*-*` 沙箱跑，绝不读写正式 `data/`。

## 4. 沙箱与稳定性

- 端到端统一用 `.tmp/qa*-src` / `.tmp/qa*-data` / `.tmp/qa*-userdata`。
- `qa6:prepare` 在 Node 里跑，必须先 `npm run sqlite:node`；`qa6:small` 在 Electron 里跑，跑前再 `npm run sqlite:electron`。顺序反了会报 NODE_MODULE_VERSION 不匹配。
- 续读性能沙箱：`npm run sqlite:node && npm run perf:seed && npm run sqlite:electron && npm run perf:continue -- --label after`；结果在 `.tmp/perf-continue-*.json`，默认 3 轮中位数。
- `qa6:small` 前先 `npm run qa6:prepare`；上一轮残留窗口会让整组假红。
- Electron 窗口被遮挡会节流 `requestAnimationFrame`；测试窗口放桌面 2 并关闭后台节流，不要靠“多跑几次”掩盖。
- 截图入库统一放 `docs/prototype/shots/`，文件名写清场景，不写本机路径。

### 4.1 已知环境问题：better-sqlite3 预编译下载超时

`npm run sqlite:node` / `npm run sqlite:electron` 内部调用 `prebuild-install`，在本机访问 GitHub Releases 会超时（输出 `prebuild-install warn install Request timed out`），脚本因此退出，二进制不会落位。

绕过办法（**不改全局 npm 配置**）：从 npmmirror 的二进制镜像取同版本预编译包，解出 `build/Release/better_sqlite3.node`，覆盖到两处：

- `node_modules/better-sqlite3/build/Release/better_sqlite3.node`
- `.tmp/native/better_sqlite3-node.node`（Node 测试进程显式加载这一份）

包名形如 `better-sqlite3-v<包版本>-<runtime>-v<ABI>-win32-x64.tar.gz`（Node 22 → ABI 127；Electron 39 → ABI 130，runtime 为 `electron`），镜像路径为 `https://registry.npmmirror.com/-/binary/better-sqlite3/`。落位前先核对 `node_modules/better-sqlite3/package.json` 的版本与根 `package.json` 声明的版本一致（当前都是 `12.11.1`）。

注意：

- `npm install` / `npm ci` 会重装依赖，手工落位的文件被冲掉；之后 `npm run verify:schema` 会以 `FAIL 迁移演练本次未验证（先跑 npm run sqlite:node…）` 退出。这是 P0-5 之后的预期行为，不是回归。
- 同一时刻只保留一种 ABI：跑 Node 侧测试（`verify:*`、`qa6:prepare`）用 Node ABI；开 Electron（`qa6:small`、应用本体、`dist:dir` 前的本地试跑）前切 `npm run sqlite:electron`。
- 项目 `.npmrc` 只配了 electron / electron-builder 的二进制镜像，`registry` 仍是官方源；本机「GitHub 预编译不通」这一点不要靠改全局 npm 配置解决。

## 5. 并行与子 agent

- 批量日志归类、重复用例筛选、夹具生成、截图整理这类费 token 的琐碎活，可以交给多智能体 `ds1017` 的子 agent 并行做。
- 子 agent 必须有独立工作区和明确验收条件；不要让两路改同一个文件。
- 主 agent 负责合并结果并重新跑 `typecheck` + 相关测试；子 agent 说“通过”不算验收。

## 6. 交付前

- 只提交源码与文档；`data/`、`fixtures/`、`dist/`、`out/`、`.tmp/` 不入库。
- 用户能看见的行为变化写进 `CHANGELOG.md`。
- 需要给包时跑 `npm run dist:dir`，交付 `dist\win-unpacked\Lumenprism.exe`；未获要求不 push、不发 Release。
