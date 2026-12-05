# 版本、打包与发布

> 面向「要把这一版交出去」的人。日常开发只看 [BUILD.md](BUILD.md)；
> 本文管的是版本号怎么定、包怎么发、发完怎么核对。

## 一、版本号

- 语义化版本 `MAJOR.MINOR.PATCH`。当前 `0.1.0`，处于 `0.x`：**minor 可带破坏性变更**，
  patch 只修缺陷。
- **两处必须一致**：根 `package.json` 与 `apps/desktop/package.json` 的 `version`。
  不一致时 Release 工作流会在第一步直接失败（这是刻意的闸门，别绕过）。
- 版本号只在**真的发版时**改。平时的功能提交继续挂在 `0.1.0` 上不会触发新 Release，
  因为 `v0.1.0` 这个 tag 已经存在。

## 二、发布是自动的

工作流在 `.github/workflows/release.yml`，`windows-latest`，Node 20。

| 触发 | 行为 |
| --- | --- |
| push 到 `main` | 读根 `package.json` 的版本号，拼成 `v<version>`；**tag 已存在就整体跳过**（不构建、不发包）；不存在就构建并创建 Release |
| push `v*` tag | 直接按该 tag 发布，不看 tag 是否已存在（可用于补发 / 重发） |
| 手动 `workflow_dispatch` | 同 `main` 的判定逻辑 |

发版时的工作流步骤：`npm ci` → `npm run typecheck` → `npm run dist` →
上传 `dist/*.exe` 与 `dist/*.blockmap` → `softprops/action-gh-release` 创建 Release
（`generate_release_notes: true`，自动附上自上个 tag 以来的提交摘要）。

两条容易踩的坑：

1. **`npm ci` 要求 `package-lock.json` 与 `package.json` 同步**。只改 `package.json`
   忘了更新 lock，CI 第一步就红；本地先跑一次 `npm install` 或 `npm ci --dry-run` 再推。
2. **同一个提交别同时推 main 和 tag**：`main` 的推送若发现 tag 已存在会跳过，
   但顺序反过来会先发一次 `main` 的包、再用 tag 发第二次。要打 tag 发布，
   就只推 tag，或者先推 main 等它跳过后再推 tag。

## 三、发布前检查清单

按顺序做，任何一项红都不发版：

```bash
npm ci                        # 依赖与 lock 是否同步
npm run typecheck             # core + desktop + tools
```

`verify:*` **逐条跑**（复合的 `npm run verify` 会被安全策略拦截），至少覆盖本次改动对应的项；命令选择见 [TESTING.md](TESTING.md)。GUI / Electron 验收在 Windows 虚拟桌面 2 里跑，不要在用户当前桌面弹窗。

```bash
npm run verify:core && npm run verify:store && npm run verify:scan
npm run verify:i18n           # 改了 UI 文案就必跑
npm run verify:mount          # 改了远程挂载（SMB / FTP / WebDAV）就必跑，并加跑 npm run qa:mount
npm run verify:theme && npm run verify:vertical && npm run verify:gestures
npm run verify:pdf && npm run verify:ingest
```

```bash
npm run dist:dir              # 免安装目录，最快验证打包链
npm run qa:exe                # 打包产物真的能启动（CDP 断言 + fuse 位）
```

然后：

1. 更新 [CHANGELOG.md](../CHANGELOG.md)，把「未发布」整段改成新版本号与日期。
2. 同时改两个 `package.json` 的 `version`。
3. 提交（`chore(release): 0.2.0`），push `main`，等 Actions 出 Release。
4. 到 Releases 页面核对：exe 两个（setup / portable）、文件大小合理、Release notes 里
   包含本批次的提交。

> 国内网络下 Actions 拉 Electron / NSIS 可能超时；工作流里没有配镜像。
> 真卡住时先在本地 `npm run dist` 出包，再手动把 `dist/*.exe` 传到 Release（见下一节）。

## 四、不经过 CI 的手动发布

```bash
npm run dist                  # NSIS 安装包 + Portable 单文件 + 免安装目录
gh release create v0.2.0 dist/Lumenprism-0.2.0-setup.exe dist/Lumenprism-0.2.0-portable.exe \
  --title "Lumenprism v0.2.0" --generate-notes --latest
```

- 打 tag 不是必须的：Release 存在而 tag 不存在时，推送 main 仍会再发一次。
  手动发布时**把 tag 也推上去**（`git push origin v0.2.0`），否则下次 push main 会重复发包。
- 仓库是**私有**的：Releases 里的文件需要登录有权限的 GitHub 账号才能下载，
  对外分发时不要只贴 Release 链接。

## 五、杀软、签名与「打不开」

- 产物是**未签名**的 Electron 外壳。部分国产杀软会误报（`Virus/W64.Expiro`、
  `Trojan:Win32/Wacatac` 之类），处理办法与兼容构建见 [BUILD.md §二](BUILD.md#杀软误报与兼容构建)。
- 在**低完整性（Low IL）**环境里构建出来的 exe 会被系统的 Exploit Protection 拦下，
  表现为「双击没反应」；`npm run dist` 已内置 `tools/fix-artifact-integrity.mjs` 修复。
- 根治是代码签名：给 CI / 本地提供 `CSC_LINK` 与 `CSC_KEY_PASSWORD` 即可自动签名，
  SmartScreen 的「未知发布者」也会消失。**证书不要进仓库**，用仓库 Secrets。

## 六、回滚

- 发错了版本：先在 Releases 里把该 Release 标成 draft 或删除，再删远端 tag
  （`git push origin :refs/tags/v0.2.0`）。**已经被用户下载的包收不回来**，
  所以破坏性变更必须同时给数据迁移方案。
- 数据兼容：升级可以改库结构，降级不保证。发布说明里要写清「升级前先备份 `data/`」。
- 版本号**不回退**：发错的号直接废弃，下一个版本继续往上加，避免 tag 与包内容错位。
