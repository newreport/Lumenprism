# AGENTS.md — Lumenprism 执行规范（AI 必读）

> 本文件是本项目对所有 AI / Agent / 自动化脚本的硬约束，优先级高于临时任务描述。
> 与用户当轮指令冲突时，先守住这里的边界，再说明原因。
> 最后更新：2026-11-23

## 1. 操作边界（硬约束）

- **唯一允许创建、修改、移动、重命名、删除的根目录：`H:\AICache\Lumenprism`（含全部子目录）。**
- 项目外一律不写、不删、不改：其他磁盘与目录、`H:\AICache\归档项目\Lumenprism`（只读参考）、用户桌面/文档、`%APPDATA%`、系统目录、注册表、服务、驱动、计划任务、系统环境变量。
- **依赖只装在本项目内**：在项目根执行 `npm install`（workspaces 会把依赖落到本项目 `node_modules`）。
  - 禁止 `npm i -g`、禁止在项目外生成 `node_modules`、禁止修改全局 npm 配置。
  - 模型、推理二进制、下载物、临时产物统一放项目内（优先 `.tmp/` 或明确的功能目录）。
- 删除只允许删「本项目内、且由本项目生成」的产物：构建产物、`.tmp/`、测试沙箱、缓存。
  **不得删除** `data/` 里的用户书库与进度、挂载源里的原始文件、用户手放的其他文件。
- 本机环境可以实跑测试：`npm run dev`、`verify:*`、`qa6:*`、打包、启动 Electron、CDP 调试均允许。
  但必须使用隔离数据：`.tmp/qa6-src` 沙箱或独立 `--user-data-dir`，**不得读写用户正式 `data/`**。
- 破坏性 / 不可逆操作（批量删除、格式化、改注册表、卸装驱动、杀非本项目进程）一律不做；即使任务要求，也要先确认目标在项目内。
- 密钥与凭据不得写成项目内明文文件或日志；`credentialStore` 走系统安全存储。
- 外部网络只用于获取依赖 / 模型；下载物留在项目内，不写系统目录。

## 2. 改动纪律

- 最小改动：只改与任务直接相关的文件；不顺手重构、不批量格式化无关文件。
- 改前先读：目标模块 + `.workbuddy/memory/MEMORY.md` + `docs/v6-ARCHITECTURE.md` / `docs/v6-PRD.md` 对应条目。
- 新增 core 模块必须同时新增 `tools/verify-*.ts` 并在 `package.json` 注册。
- 新增依赖前先评估体积、许可证、是否需要 ABI 重编译；能用 core 纯函数实现的不要引库。
- 不留死代码、不保留注释掉的旧实现；**不伪造验收结果**，测试红就是红。

## 3. 测试与交付流程（2026-11-23 起）

- **默认增量测试，不跑全量**：只跑 `typecheck` + 改动模块对应的 `verify:*` / QA 断言。
  - 远程挂载：`verify:core`（地址/路径纯函数）、`verify:v5`（Provider/UNC）、`qa6:small` 的 `REQ-26.*`。
  - 阅读器/页间距：`verify:reading` / `verify:autoread` / `qa6:small` 对应断言。
  - 扫描/存储/插件改动：对应 `verify:scan` / `verify:store` / `verify:plugins`。
- **全量 13 项只在**：改 core 数据模型、扫描器、存储迁移、跨模块重构，或发布版本前。
  - 复合 `npm run verify` 仍会被安全策略拦截，必须逐条跑。
  - 回复必须列出「本次已跑 / 本次跳过」，不能把没跑的测试说成通过。
- **UI 自动化必须隔离**：使用 `.tmp/qa6-src`、`.tmp/qa6-data`、`.tmp/qa6-userdata` 沙箱；
  不得读写正式 `data/`。测试窗口优先在后台/独立桌面运行，**不要在用户主桌面反复弹窗闪屏**；
  当前工具做不到虚拟桌面时，先说明限制，由用户决定何时跑，不能静默骚扰。
- **每轮改动都要打包**：`npm run dist:dir`（内部会 build），产物在
  `H:\AICache\Lumenprism\dist\win-unpacked\Lumenprism.exe`；回复里给出该路径和 exe 文件卡片。
  不打包就交付视为未完成；但未获要求不 commit、不 push、不发 Release。
- **隐私脱敏**：源码/注释/README/测试/UI 样例禁止真实内网 IP、真实共享名、用户磁盘路径、真实书名；
  统一用 `192.168.1.x` / `share` / `books`。提交前全仓搜索 `10.`、真实用户名、真实目录。

## 4. 不可改坏的契约（速查）

- **方向命名**：`ttb` = `上下滚动`、`ltr` = `从左向右`、`rtl` = `从右向左`。
  纵向走 `ComicScrollReader`，横向走 `ComicPagerReader`；rtl 在数据层反转页序，不能用 CSS `direction` 凑。
- **自动阅读**：只有 ttb 具备「平滑滚到下一页顶部 → 距末尾 ≤3 页预读下一本 → 到末尾无缝切书」。
  ltr / rtl 只按页翻，到末页停住；自动阅读期间屏蔽「读完切书」的哨兵判定。
- **缩放步长**：阅读器顶栏 `+/−` 每点一次 10%；方向键与滚轮仍为 1%（细调留给拖动/输入）。
  书架卡片大小的 `+/−` 也是 10%（`bumpShelfScale`，50–200%，向下取整到档位）。
- **设置页 dock**：五栏固定顺序 外观 → 阅读 → 插件 → 挂载源 → 数据；
  **非当前栏不挂载**（不能改成「全渲染 + `display:none`」，否则 QA 会假绿）。
- **插件**：目录名 === `plugin.json` 的 `id`；源码包装必须是 IIFE；权限九项；
  路径穿越判定要「先解码再判」；waifu2x 当前只有算法后端，AI 未启用时**不得拿算法结果冒充 AI**。
- **远程挂载**：SMB 共享名可选，路径第一段可作为共享名；共享名不进入共享内路径，重复写要去重。
  实际访问路径固定为 `\\host\share\path`；FTP/WebDAV 的 URL 必须规范化后再交给客户端。
  挂载弹窗用 portal 全屏浮层，不嵌在侧栏里；样例地址统一 `192.168.1.x`。
- **数据**：`data/` 下为 JSON 快照（`library.json` / `progress.json` / `settings.json`），指针在 `bootstrap.json`；
  改数据根只改指针，不删旧目录。

## 5. 本机环境备忘

- 项目、依赖、数据都在 `H:\AICache\Lumenprism`；GPU RTX 3060 12G。
- 需要外网时走系统代理 `127.0.0.1:7897`。
- 启动 Electron 前清掉 `ELECTRON_RUN_AS_NODE` 与 `NODE_OPTIONS`（存在性检查，赋空串无效）。
- 打包前先 `taskkill /F /IM Lumenprism.exe`，否则 `dist/win-unpacked/*.dat` 会被锁（EBUSY）。
- `.bat` 文件内容必须是纯 ASCII（文件名可中文）。
