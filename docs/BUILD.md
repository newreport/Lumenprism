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
2. **不要把整个项目目录打包发给别人**：`data\` 是 600 MB 量级的真实书库，`bootstrap.json` 是指向它的指针，
   两者都在 `.gitignore` 里，也都会被一起压走。同理，`data\` 不进版本控制意味着它**不受任何备份保护**——
   清理项目目录（`git clean -xdf`、删仓重克隆、清理工具扫到）之前，请先单独备份 `data\`。

## 二、打包

```bash
npm install            # 首次
npm run build          # electron-vite：出 out/main、out/preload、out/renderer
npm run dist           # build + electron-builder（nsis 安装包 + portable 单文件 + 免安装目录）
npm run dist:dir       # 只出免安装目录（不需要 NSIS，最快，适合自测；不产出 portable）
npm run dist:stock     # 兼容构建：不改写 Electron 二进制（杀软误报时用，见下文）
```

Windows 上更省事的方式是双击仓库根的 `打包.bat`（等价于 `npm install` → `npm run build` → `npm run dist`）。

> `build` / `dist` / `dist:dir` / `dist:stock` 都经 `tools/run-with-local-temp.mjs` 把 `TEMP`/`TMP` 指到
> 项目内 `.tmp/build-temp`。原因：系统 `%TEMP%` 被杀软或索引服务占着时，esbuild 删自己的临时文件会报
> `Access is denied`，整个 `npm run build` 直接失败（2026-12-01 实测复现）。构建残留也不再落到用户目录。

### 产物位置表

| 产物 | 路径 | 体积（本机实测，2026-12-01） |
| --- | --- | --- |
| 免安装目录 | `dist\win-unpacked\Lumenprism.exe` | exe 201 MB / 整目录 346 MB |
| NSIS 安装包 | `dist\Lumenprism-0.1.0-setup.exe` | 102 MB（仅 `npm run dist` 产出） |
| 便携单文件 | `dist\Lumenprism-0.1.0-portable.exe` | 仅 `npm run dist` 产出；每次启动要先把自己解压到 `%TEMP%`，所以比目录版慢得多 |
| 兼容构建目录 | `dist-stock\win-unpacked\Lumenprism.exe` | 与官方 `electron.exe` 字节一致（仅 `dist:stock` 产出） |
| 构建中间产物 | `apps/desktop/out/{main,preload,renderer}` | `out/main/index.js` 807 KB；renderer 主包 2.4 MB + pdf.js worker 1.3 MB |

文件名模板：`${productName}-${version}-setup.exe` / `-portable.exe`，版本号取自 `apps/desktop/package.json`。

配置在 `apps/desktop/electron-builder.yml`：

- `productName` / `executableName` 用 ASCII `Lumenprism` —— exe 文件名带中文会在 cmd、快捷方式、
  CI 路径里各处翻车；中文只出现在窗口标题、快捷方式名（`棱光阅读`）和安装界面里。
- `files` 只显式收 `out/**/*` 与 `package.json`，并排除 `out/**/*.map` / `*.d.ts`（对运行没用）；但 electron-builder 会按 `package.json` 的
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
  `Mandatory Label\Low Mandatory Level`；或直接跑 `node tools/fix-artifact-integrity.mjs --check`
  扫整条打包链路（`dist` / `dist-stock` / `out` / `node_modules/electron/dist` / `node_modules/@esbuild`）。
- 修复：`node tools/fix-artifact-integrity.mjs dist`（脚本内部就是
  `icacls <dir> /setintegritylevel (OI)(CI)Medium /T`，**改完会复查，仍有 Low 就以非零码退出**）。
- `npm run dist` / `dist:dir` / `dist:stock` 已经内置这一步，放在打包与写指针之后。
- 普通 Medium IL 的开发机上这一步是幂等的空操作。

**2026-12-12 实测补充（几个容易踩空的点）**：

1. **同一个 Low IL 目录会连带影响开发模式**。`node_modules\electron\dist` 里只有 `electron.exe`
   本身是 Medium，同目录的 `d3dcompiler_47.dll` / `vk_swiftshader.dll` / `dxcompiler.dll` /
   `dxil.dll` 若也是 Low，`npm run dev` 会整个起不来（事件日志 Id 6 明确报「blocked from loading
   the low-integrity binary」）。所以修复范围要带上 `node_modules/electron/dist` 与 `node_modules/@esbuild`，
   `--check` 默认就扫这些。
2. **修复必须在 Medium 完整性的终端里跑**。在 Low IL 的沙箱 / 远程会话里执行 `icacls /setintegritylevel`
   会「返回成功但一个文件都没改」—— 早期版本的脚本用 `stdio: 'ignore'` 吞掉了输出，
   于是打印「已修正」而实际仍是 Low。现在的脚本会复查并如实报错，不会再假绿。
3. **显式 Low 标签改不动，继承来的才行**。icacls 回显里 `(I)` 表示继承；打包产物继承自 Low IL 的工作目录，
   改父目录即可修复。人手用 `icacls /setintegritylevel Low` 造出来的**显式** Low 文件
   （回显无 `(I)`）需要管理员的 SeRelabel 权限，普通账号改不了 —— 脚本会如实报警。
4. `icacls` 的输出排版不能按行解析：`Mandatory Label\...` 那一行**自己不带路径**，
   下一条路径常常直接接在它的行尾。脚本内部按「最近出现的前一个路径」归属，
   并且**必须传绝对路径**（传相对路径时 icacls 回显的也是相对路径，会识别不到）。
5. 这类「双击没反应也没有弹窗」的现象**不是杀毒软件报毒**，别去加白名单 —— 白名单对
   Code Integrity Guard 的拦截无效。判断依据是事件日志里有没有 Id 6。

### 「打包成功但应用起不来」—— better-sqlite3 的 ABI 不匹配（最常见）

这是比低完整性更常见、也更隐蔽的一类：**exe 存在、文件齐全、双击有反应**（能看到
`[data] source=...` 启动日志），但主进程在加载数据库时立刻退出，**退出码 0、没有窗口、
没有错误弹窗**。控制台里是：

```
[main] 启动失败：Error: The module '...\app.asar.unpacked\node_modules\better-sqlite3\
build\Release\better_sqlite3.node' was compiled against a different Node.js version
using NODE_MODULE_VERSION 130. This version of Node.js requires NODE_MODULE_VERSION 140.
```

**根因**：`.node` 文件按运行时 ABI 编译，一份只能给一种运行时用。`npm install` 装下来的是
**Node** 版；Electron 39.8.10 要的是 **ABI 140**（不是早期文档里写的 130）。打包前不切换，
打进 asar 的就是 Node 版。

**为什么脚本原来会装错**：`tools/sqlite-binaries.mjs` 早期把 ABI 数字写死在注释里，
手工从镜像取包时照着注释选了 `electron-v130`，装上去运行时 dlopen 直接失败。

**现在的处理**（脚本已改，不要再手工落位）：

- `npm run sqlite:electron` 会**向 Electron 本体查询**它真实的 `process.versions.modules`，
  不再写死数字；
- GitHub 预编译下载失败（socket hang up / 超时）时自动回退到 npmmirror 的同版本同 ABI 包；
- 装完**用 Electron 真的加载一次模块并跑一条 SQL**，加载不了就以非零码退出、打包中止。

**`打包.bat` 必须走完整链路**。它原来直接调 `npm run dist -w @lumenprism/desktop`，
**绕过了** ABI 切换、便携指针和完整性修复 —— 这就是「打包也不对」的原因。现在七步是：
装依赖 → 杀进程 → 清产物 → 构建 → **切 ABI** → 打包 + 写指针 + 修完整性 → **真启动验证**。

**验证产物真的能起来**：`npm run qa:exe`。它启动 `dist\win-unpacked\Lumenprism.exe`，
要求进程存活、bootstrap 跑完、**窗口真的画出来**（通过 CDP 查到渲染页、标题为「棱光 · 阅读」）、
没有模块加载错误、数据根落在临时目录。「打包成功」不等于「能启动」，只有这一步能证明。

`启动.bat` 现在也带两道闸门：产物里缺 `better_sqlite3.node`、或 exe 带 Low Mandatory Level
标签时，它不会闷头 `start`，而是提示重新打包并回退到开发模式。
注意完整性闸门**不能用 `findstr` 判断** —— `icacls` 输出是 UTF-16，`findstr` 会报
「采用 Unicode 格式」并一律返回 errorlevel 1，闸门等于没有；现在改用 PowerShell 的
`Select-String`，两条路径都实测过。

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
    lumenprism.db         ← SQLite 生产库（书库 / 进度 / 标签 / 合集 / 设置）
    settings.json         ← 设置的兼容副本
    plugins\              ← 插件（内置插件首启播种到这里）
    cache\                ← 缓存根（可改位置）
      covers\<bookId>.jpg  ← 封面缩略图（400px JPEG）
      remote\              ← 远程源首页图
    backups\              ← 迁移前的自动留档
```

完整结构（含标记文件、SQLite 表、迁移六步）见 [STORAGE.md](STORAGE.md)。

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

兼容存量用户：老版本把指针放在 `%APPDATA%\@lumenprism\desktop\bootstrap.json`。**应用名固定为 `Lumenprism`
之后这个路径不再被读取**（现在读的是 `%APPDATA%\Lumenprism\bootstrap.json`）——只有旧指针的用户升级后会
落到程序目录 `data\`，看到空书架；把旧指针里的 `dataDir` 抄进程序目录的 `bootstrap.json` 即可。
这是已知债，见 [STORAGE.md §九](STORAGE.md)。

## 四、常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| 双击 bat 闪一下就没了 | 说明命令报错后窗口闭了。直接在这个目录开 cmd 跑 `npm run build` 看完整报错 |
| **双击 exe 一点就没**（进程秒退、退出码 0、无任何日志） | 环境里有 `ELECTRON_RUN_AS_NODE`（**存在性检查**，空字符串也算）。打包已用 fuses 关掉这个后门，若仍复现说明 exe 是 fuses 生效前打的，重新 `npm run dist`。开发模式请用 `env -u ELECTRON_RUN_AS_NODE npx electron apps/desktop` |
| `app` is undefined / 启动即退出 | 同上，`ELECTRON_RUN_AS_NODE=1` 在环境里。`启动.bat` 已清；手工跑请用 `env -u ELECTRON_RUN_AS_NODE npx electron apps/desktop` |
| 打包卡在下载 electron / nsis | 用上面的镜像变量重试，或先 `npm run dist:dir` 验证应用侧没问题 |
| 书库空了 | 数据目录换了。看设置页「数据位置」的路径与指针文件内容，指针指到旧目录就会读旧的（不会删除任何文件） |
| 程序装在 `C:\Program Files` 下，数据写不进去 | 安装目录只读时自动退回 `%APPDATA%\Lumenprism`，设置页会显示「系统目录」与一条提示（`warning`） |
| `npm run build` 在 vite 的 esbuild-transpile 阶段报 `Access is denied` | 系统 `%TEMP%` 被占用。`build` / `dist*` 脚本已经把 TEMP/TMP 指到 `.tmp/build-temp`；若你是手工跑 `electron-vite build`，先设 `$env:TMP` / `$env:TEMP` 到项目内目录 |
| **双击 exe 很慢才出窗口** | 先看运行日志（设置 → 运行日志，或 `%APPDATA%\Lumenprism\logs\main.log`）里的 `[startup]` 两行。排查步骤见下文 §五 |
| 中文路径 | exe 名是 ASCII，数据目录用中文路径没问题（内部一律 `path.resolve` + UTF-8 读写）；但**别把仓库放在**需要管理员权限的目录里，构建会失败 |
| 想彻底重来 | 关掉应用，删掉 `<程序目录>\data\`（或你自定义的那个目录）即可；`bootstrap.json` 可以保留 |

## 五、启动慢 / 点了没反应：怎么查

启动链路的顺序与规矩见 [architecture.md §2「启动链路」](architecture.md)。排查只看三个证据：

1. **运行日志里的两行 `[startup]`**：`主进程装配完成` 与 `窗口首帧就绪`（都是自进程启动起的毫秒数）。
   - 装配完成 < 500 ms、首帧 < 1 s：正常（2026-12-01 本机 3677 张旧封面的库：首次 1.2 s、之后 0.5 s）。
   - 装配完成很大（秒级到分钟级）：某一步在建窗口前做了重 IO。曾经的最大祸首是「每次启动全量复制旧封面」
     （10.2 s），已改为一次性迁移（见第 3 条）；若 `[cache] 旧封面迁移完成：…` 行的用时异常大，查杀软是否在逐个扫描新文件。
   - 装配完成正常但首帧很晚：渲染层首屏问题（通常是书库加载），不是本文范围，用 CDP 看 `#root` 挂载时间。
2. **是不是 portable 单文件**：它每次启动要先把约 200 MB 解压到 `%TEMP%`，比目录版慢得多；分发优先给 `win-unpacked` 目录或安装包。
3. **标记文件在不在**：`<缓存根>\.legacy-covers-migrated.json` 在，就说明旧封面迁移只做一次；
   不在且 `<数据根>\covers` 非空，就是这次启动在做迁移（首次或上次有失败）。迁移失败的文件下次启动会增量补，
   已成功的会被跳过，代价只有一次 readdir。

「点了没反应」多半是慢的副作用：用户等不及又双击一次，第二个实例拿不到单实例锁就退出；
主实例若还在 bootstrap（窗口没建），旧版本会把这次事件直接丢掉。现在会等窗口出现后恢复并聚焦。
若连 `[startup]` 都没有输出，说明进程根本没跑到 bootstrap —— 回到 §四 的 `ELECTRON_RUN_AS_NODE` 与低完整性两条。

## 六、验收脚本

```bash
npm run typecheck
npm run build
npm run verify:core && npm run verify:store && npm run verify:scan    # 逐条跑，别用复合的 verify
npm run verify:app-lock && npm run verify:perf
npm run qa:app-lock && npm run qa:startup
npm run dist       # 出三个 Windows 产物
npm run qa:exe     # 打包产物能不能真的启动（12 项）
```

`verify:*` 的完整命令与覆盖范围见 [TESTING.md](TESTING.md)；默认只跑本次改动相关的项，**上面这段是发版 / 用户明确要求全量时才跑**。
`verify:schema` 现在除了比对 `docs/schema.sql` 与 `sqliteStore.ts` 的 DDL 文本，还会用旧库做一次迁移演练；
它依赖 `better-sqlite3` 的 Node ABI，打包切到 Electron ABI 后先 `npm run sqlite:node`，否则这一项会 SKIP。
复合的 `npm run verify` 会被安全策略拦截，必须一条一条跑；`verify:i18n` 在改了任何 UI 文案时必跑。
GUI / Electron 验收在 Windows 虚拟桌面 2 里跑，不在用户当前桌面弹窗。

`verify-store.ts` 覆盖数据根解析（含默认 / 指针 / 回退）、schema v1→v2、六步迁移与指针切换，
只在系统临时目录里跑，不碰真实书库。

### Windows CI

`.github/workflows/ci.yml` 在 `windows-latest` 上依次跑：
`npm ci` → `typecheck` → `build` → `sqlite:electron` → `verify:perf`（跳过启动项）→ `qa:startup` → `qa:app-lock`。
`tools/qa-startup-smoke.cjs` 只在看到 `[startup] 窗口首帧就绪` 后退出 0，超时或提前退出都会打印日志尾部。
CI 只做 Windows 构建与启动冒烟，不产出安装包；安装包走 `release.yml` 的 Windows 链。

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
