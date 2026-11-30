# 启动、打包与数据位置

> 三条命令能回答的三个问题：怎么跑起来、exe 在哪里、我的数据存在哪。

## 一、三种启动方式

| 方式 | 适合谁 | 怎么做 |
| --- | --- | --- |
| 双击 `启动.bat`（仓库根） | 只想用，不想敲命令 | 有打包产物就直接开 exe；没有就自动装依赖、构建、以开发模式启动 |
| `npm run dev` | 改代码、要热更新 | `npm install` 之后在仓库根执行 |
| 直接双击打包后的 exe | 分发给别人 | `dist\win-unpacked\Lumenprism.exe`，或安装包 / 便携单文件 exe |

`启动.bat` 内部做了两件容易被忽略的事：

1. `cd /d "%~dp0"` —— 双击 bat 时工作目录是「当前目录」而不是脚本所在目录，不切的话找不到 `package.json`；
2. 清掉 `ELECTRON_RUN_AS_NODE` 与 `NODE_OPTIONS` —— 有些环境/工具会注入这两个变量，一旦存在，`electron` 会以**纯 Node** 方式运行，直接报 `app is undefined`。

> bat 文件内容刻意保持纯 ASCII（文件名叫中文没关系）：cmd 默认代码页是 936/GBK，
> 保存成 UTF-8 的中文 `echo` 会变成乱码，甚至把后面的 `)` 、`goto` 一起吃掉。

**分发时的两条铁律**：

1. **只发 `dist\` 里的三个产物**（`win-unpacked\Lumenprism.exe` / `*-setup.exe` / `*-portable.exe`）。
   它们不含任何书库数据（asar 里只有 `out/**` 与 `package.json`）。
2. **不要把整个项目目录打包发给别人**：`data\` 是 250 MB 真实书库，`bootstrap.json` 是指向它的指针，
   两者都在 `.gitignore` 里，也都会被一起压走。同理，`data\` 不进版本控制意味着它**不受任何备份保护**——
   清理项目目录（`git clean -xdf`、删仓重克隆、清理工具扫到）之前，请先单独备份 `data\`。

## 二、打包

```bash
npm install            # 首次
npm run build          # electron-vite：出 out/main、out/preload、out/renderer
npm run dist           # build + electron-builder（nsis 安装包 + portable 单文件）
npm run dist:dir       # 只出免安装目录（不需要 NSIS，最快，适合自测）
npm run dist:stock     # 兼容构建：不改写 Electron 二进制（杀软误报时用，见下文）
```

Windows 上更省事的方式是双击仓库根的 `打包.bat`（等价于 `npm install` → `npm run build` → `npm run dist`）。

### 产物位置表

| 产物 | 路径 | 体积（本机实测，v0.1.0） |
| --- | --- | --- |
| 免安装目录 | `dist\win-unpacked\Lumenprism.exe` | exe 180 MB / 整目录 272 MB |
| NSIS 安装包 | `dist\Lumenprism-0.1.0-setup.exe` | 84 MB |
| 便携单文件 | `dist\Lumenprism-0.1.0-portable.exe` | 77 MB |
| 兼容构建目录 | `dist-stock\win-unpacked\Lumenprism.exe` | 与官方 `electron.exe` 字节一致（仅 `dist:stock` 产出） |
| 构建中间产物 | `apps/desktop/out/{main,preload,renderer}` | `out/main/index.js` 约 170 KB |

文件名模板：`${productName}-${version}-setup.exe` / `-portable.exe`，版本号取自 `apps/desktop/package.json`。

配置在 `apps/desktop/electron-builder.yml`：

- `productName` / `executableName` 用 ASCII `Lumenprism` —— exe 文件名带中文会在 cmd、快捷方式、
  CI 路径里各处翻车；中文只出现在窗口标题、快捷方式名（`棱光阅读`）和安装界面里。
- `files` 只显式收 `out/**/*` 与 `package.json`；但 electron-builder 会按 `package.json` 的
  `dependencies` **自动**再带上生产依赖。asar 里仍有 `@reader/core` 与 `fflate` 的冗余副本
  （它们已被 electron-vite 内联进 `out/main/index.js`），这是刻意保留的：整体排除
  `node_modules/**` 会让「开发版正常、打包版崩」变成隐性故障，代价远大于这点体积。
- 反过来，**安装期专用**的文件必须显式排除（见 `files` 里的 `!` 规则）：
  - `better-sqlite3` 的 `src/`、`deps/`（含 `sqlite3.c`、`download.sh`）、gyp 与对象文件；
    运行期只需要 `lib/`、`package.json` 和 `build/Release/better_sqlite3.node`。
  - `prebuild-install` 及其下载/解包依赖（`tar-fs`、`node-fetch`、`rc` 等）。它们只在
    `npm install` 时用，运行期从不 `require`；留在成品里既占体积，也容易被杀软按
    「下载器 / dropper」启发式误判。
  改完 `files` 后务必 `npm run dist:dir` 再确认 `resources/app.asar.unpacked` 里只剩
  `better-sqlite3` 的 `lib/` + `.node`。
- renderer 侧 pdfjs 的 worker 是构建产物（`out/renderer/assets/pdf.worker.*.mjs`），
  被 `out/**/*` 覆盖，无需 `asarUnpack`。
- `devDependencies.electron` 写的是**精确版本**（`39.8.10`，不是 `^39.8.10`）：
  electron-builder 需要下载「某个具体版本」的平台二进制，拿范围号无法解析，会直接报
  `Electron version "^33.0.2" is a range, not a fixed version`。升级 electron 时记得同步改这里。
  39.8.10 对应 Chromium 142 —— 界面里的苹果连续曲线圆角（`corner-shape: squircle`）依赖
  Chromium ≥139，降到 38 以下会静默退回正圆弧角（`@supports` 整块跳过，不碎版）。
- `electronFuses` 关掉了三个二进制级后门：
  - `runAsNode: false` —— **`ELECTRON_RUN_AS_NODE` 是存在性检查**，只要它在环境里存在
    （哪怕是空字符串），Electron 就以纯 Node 模式启动：不显示窗口、进程秒退、退出码 0、
    无任何日志。用户在自己电脑上双击 exe 就是「一点就没」，且查不到任何报错。
    `启动.bat` 里的 `set "ELECTRON_RUN_AS_NODE="` 只是双保险 —— 那只对 bat 生效，
    用户直接双击 exe 就绕过去了，所以必须在二进制层面关掉。
  - `enableNodeOptionsEnvironmentVariable: false` —— `NODE_OPTIONS` 会被注入主进程，
    等于给任意代码执行留了口子。
  - `enableNodeCliInspectArguments: false` —— 禁止 `--inspect` 附加调试。
- 应用图标在 `build/icon.ico`（256×256 起，含 16–256 多档），`win.icon` 指着它；
  `build/icon.png` 作为运行时窗口 / 任务栏图标随 `extraResources` 进
  `resources/icon.png`，兼容构建（跳过 PE 资源编辑）也能显示正确图标。

### 杀软误报与「兼容构建」

electron-builder 打出来的 exe 是**未签名**的 Electron 外壳。部分国产杀软（火绒 / 360 等）
的启发式会把「被改写过的 Electron 二进制」或「带下载器的安装目录」误判成病毒
（常见报法：`Virus/W64.Expiro`、`Trojan:Win32/Wacatac`）。项目提供两层应对：

1. **默认构建**：尽量保持干净 —— 装图标与版本信息、剥掉安装期源码/下载器；
   二进制仍会写入 fuses 与 asar 完整性资源。
2. **兼容构建**：`apps/desktop/electron-builder.stock.yml`。
   - `signAndEditExecutable: false` + `electronFuses: null` + `disableAsarIntegrity: true`
   - `electronDist` 直接复用 `node_modules/electron/dist`，不重新下载
   - 产物 `dist-stock\win-unpacked\Lumenprism.exe` 与官方 `electron.exe`
     **SHA-256 完全一致**（可用 `Get-FileHash` 对比），静态启发式看到的是原版 Electron。
   - 代价：失去 `runAsNode: false` 等二进制级开关，exe 属性里的产品名/图标退回 Electron；
     窗口与任务栏图标由 `resources/icon.png` 在运行时补上，应用名由
     `app.setName('Lumenprism')` 固定。

```powershell
# 兼容构建（AV 误报时用这一个）
cd apps\desktop
..\..\node_modules\.bin\electron-builder.cmd --config electron-builder.stock.yml --dir
# 产物：dist-stock\win-unpacked\Lumenprism.exe
```

**根治办法是代码签名**。electron-builder 原生读环境变量
`CSC_LINK`（pfx 路径或 base64）与 `CSC_KEY_PASSWORD`；有证书后
`npm run dist:dir` 会自动签名，SmartScreen 与「未知发布者」提示也会消失。
没有证书时，给最终用户的最短路径是：杀软弹窗里选「信任 / 恢复并加入白名单」，
或把整个 `win-unpacked` 目录加入排除项 —— 这两步必须由用户自己完成，安装脚本
不会也不应该去改系统的安全设置。

### 低完整性构建环境（「打不开 / 像被杀毒拦截」的另一个真凶）

比杀软误报更隐蔽的一种情况：**构建环境本身是 Low IL（低完整性）**，electron-builder
写出的 exe 会继承 `Mandatory Label\Low Mandatory Level`。Windows 的 Exploit
Protection / Code Integrity Guard 打开「阻止低完整性映像」时，双击 exe 会**直接被
系统拦下**，事件日志里能看到：

```
Microsoft-Windows-Security-Mitigations/KernelMode  Id 6
Process '...\Lumenprism.exe' was blocked from loading the low-integrity binary ...
```

这不是病毒，也不是 Defender 的检出；Defender 服务甚至可能是关闭的。

- 自检：`icacls dist\win-unpacked\Lumenprism.exe` 看最后一行是不是
  `Mandatory Label\Low Mandatory Level`。
- 修复：`node tools/fix-artifact-integrity.mjs dist/win-unpacked`（脚本内部就是
  `icacls <dir> /setintegritylevel (OI)(CI)Medium /T`）。
- `npm run dist` / `dist:dir` / `dist:stock` 已经内置这一步，放在打包与写指针之后。
- 普通 Medium IL 的开发机上这一步是幂等的空操作；没有 SeRelabel 权限时会打
  warn 但**不阻断打包**——那种机器通常本来就不需要改。

### 下载慢 / 下载失败

Electron 二进制与 NSIS 工具链都在 GitHub 上，国内经常拉不动，用镜像：

```bash
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
npm run dist -w @lumenprism/desktop
```

PowerShell 里对应 `$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"`。
只想验证「能不能打包」时用 `npm run dist:dir`：这一步只需要 electron 二进制，不需要 NSIS。

> 本机实测（2026-11）：不设镜像也能跑通，electron 二进制 + `7zip-win-x64` +
> `nsis-3.0.4.1` + `nsis-resources-3.4.1` 均正常下载。镜像照样留着，
> 网络差或走代理的环境大概率用得上。

## 三、数据存在哪（默认就在程序目录）

**默认：`<程序目录>\data\`。** 也就是

| 场景 | 程序目录 | 数据落点 |
| --- | --- | --- |
| `dist\win-unpacked\Lumenprism.exe` | `dist\win-unpacked` | `dist\win-unpacked\data\` |
| 安装后的 exe | 安装目录 | 安装目录下的 `data\` |
| 便携单文件 `-portable.exe` | **exe 所在目录** | 与 exe 同级的 `data\` |
| 开发期（`npm run dev`） | 仓库根 | `<仓库根>\data\` |

便携单文件要特别注意：它运行时会先把自身解压到 `%TEMP%`，
所以程序目录取的是 electron-builder 注入的 `PORTABLE_EXECUTABLE_DIR`，
而不是 `dirname(app.getPath('exe'))`（那会落在临时目录、重启就失联）。见 `resolveAppDir()`。

目录内容：

```
<程序目录>\
  Lumenprism.exe
  bootstrap.json          ← 指针文件：只记 dataDir，允许用户手改
  data\                   ← 数据根
    library.json          ← 书库快照（schema v2，4MB 量级）
    covers\<bookId>.jpg    ← 封面缩略图（400px JPEG）
    backups\              ← 迁移前的自动留档
```

### 换位置的三条路（按优先级从高到低）

1. **环境变量** `LUMENPRISM_DATA_DIR=D:\LumenData`
   优先级最高，写了指针也压不过它。相对路径按程序目录解析。适合脚本、绿色启动器。
   生效期间设置页的迁移按钮会隐藏（迁移了也没意义）。
2. **手改指针文件** `<程序目录>\bootstrap.json`：

   ```json
   { "version": 1, "dataDir": "D:\\LumenData", "migratedFrom": null }
   ```

   改完重启即生效；目录不存在会被创建，不可用（盘没插、权限变了）则回退默认位置并给出提示，
   **指针本身不会被改写**。
3. **设置 → 本地数据**：
   - 「更改数据位置」→ 选一个空目录，走六步迁移（校验 → 留档 → 落盘 → 复制 → 校验 → 切指针）；
   - 「搬到程序目录」→ 把数据搬回 `<程序目录>\data`，同一条迁移流程；
   - 迁移只复制，**旧目录一个字节都不删**。

兼容存量用户：老版本把指针放在 `%APPDATA%\@lumenprism\desktop\bootstrap.json`，
它依然会被读取（优先级低于便携指针）。这种情况下启动时**不会**新建便携指针，
否则下次启动就会跳到 `data\`、把用户的既有数据「甩掉」。

解析优先级与容错细节见 `docs/STORAGE.md` 与 `apps/desktop/src/main/store/dataRoot.ts`。

## 四、常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| 双击 bat 闪一下就没了 | 说明命令报错后窗口闭了。直接在这个目录开 cmd 跑 `npm run build` 看完整报错 |
| **双击 exe 一点就没**（进程秒退、退出码 0、无任何日志） | 环境里有 `ELECTRON_RUN_AS_NODE`（**存在性检查**，空字符串也算）。打包已用 fuses 关掉这个后门，若仍复现说明 exe 是 fuses 生效前打的，重新 `npm run dist`。开发模式请用 `env -u ELECTRON_RUN_AS_NODE npx electron apps/desktop` |
| `app` is undefined / 启动即退出 | 同上，`ELECTRON_RUN_AS_NODE=1` 在环境里。`启动.bat` 已清；手工跑请用 `env -u ELECTRON_RUN_AS_NODE npx electron apps/desktop` |
| 打包卡在下载 electron / nsis | 用上面的镜像变量重试，或先 `npm run dist:dir` 验证应用侧没问题 |
| 书库空了 | 数据目录换了。看设置页「数据位置」的路径与指针文件内容，指针指到旧目录就会读旧的（不会删除任何文件） |
| 程序装在 `C:\Program Files` 下，数据写不进去 | 安装目录只读时自动退回 `%APPDATA%\@lumenprism\desktop`，设置页会显示「系统目录」与一条提示（`warning`） |
| 中文路径 | exe 名是 ASCII，数据目录用中文路径没问题（内部一律 `path.resolve` + UTF-8 读写）；但**别把仓库放在**需要管理员权限的目录里，构建会失败 |
| 想彻底重来 | 关掉应用，删掉 `<程序目录>\data\`（或你自定义的那个目录）即可；`bootstrap.json` 可以保留 |

## 五、验收脚本

```bash
npm run typecheck
npm run build
npm run verify:core && npm run verify:store && npm run verify:scan    # 逐条跑，别用复合的 verify
npm run dist       # 出三个 Windows 产物
npm run qa:exe     # 打包产物能不能真的启动（12 项）
```

`verify:*` 一共 23 条（清单与各自覆盖范围见 [architecture.md §6](architecture.md) 与根 README）。
复合的 `npm run verify` 会被安全策略拦截，必须一条一条跑；`verify:i18n` 在改了任何 UI 文案时必跑。

`verify-store.ts` 覆盖数据根解析（含默认 / 指针 / 回退）、schema v1→v2、六步迁移与指针切换，
只在系统临时目录里跑，不碰真实书库。

### `npm run qa:exe`：为什么打包产物要单独验

**构建通过 ≠ 能跑。** 有些缺陷只在运行时暴露，typecheck / build / verify 全都看不出来：

| 缺陷 | 为什么静态检查看不出来 | 运行时表现 |
| --- | --- | --- |
| `webdav@5` 顶层 `import` | 构建成功，产物里是 `require('webdav')` | `ERR_REQUIRE_ESM`，应用完全起不来 |
| `ELECTRON_RUN_AS_NODE` 后门 | 编译期无感知 | 进程秒退、退出码 0、无日志，像「exe 坏了」 |
| 依赖没进 asar | 打包日志不报错 | 点了某个功能才崩 |

`tools/qa-exe-launch.cjs` 跑 `dist\win-unpacked\Lumenprism.exe`，做 12 项断言：

1. **脏环境能启动** —— 故意保留 `ELECTRON_RUN_AS_NODE=1` 与 `NODE_OPTIONS`，模拟「用户双击 exe」；
2. **fuse 位** —— 直接读 exe 里的 fuse wire，断言 `RunAsNode` / `NODE_OPTIONS` 确实是「禁用」；
3. **webdav 走动态 import** —— 在 asar 二进制里断言 `await import("webdav")` 存在且 `require("webdav")` 为零；
4. **进程存活**；
5. **渲染窗口真的画出来了** —— 通过 CDP 查 `/json/list`，页面标题必须是「棱光 · 阅读」
   （只判进程存活的话，主进程崩了但残留进程还活着也会误判为通过）；
6. **React 真的挂载了** —— CDP `Runtime.evaluate` 读 `#root` 的子节点数，不能只是空壳页面；
7. **主进程 bootstrap 跑完了** —— stdout 里有 `[data] source=` 与 `[cache] cacheDir=`；
8. **没有模块加载错误** —— 输出里不出现 `ERR_REQUIRE_ESM` / `Cannot find module`；
9. **数据根落在临时目录** —— 绝对不碰用户真实书库。

> CDP 目标标题在页面刚建时还是 `index.html`，要等 React 挂载后才变成真标题；
> DOM 挂载还要再晚一拍。这两个断言都得**轮询重试**，查一次就下结论会误判。

### 关于进程枚举

Windows 11 已经移除了 `wmic.exe`（`spawnSync wmic.exe ENOENT`）。
`tasklist` 的输出是 **GBK**，直接当 UTF-8 读会乱码，得用 `new TextDecoder('gbk')` 解。
不过本脚本最终**不依赖进程枚举**做判据 —— 直接看子进程有没有退出即可，
枚举只作辅助信息打印（Electron 是多进程，数量对不上）。
