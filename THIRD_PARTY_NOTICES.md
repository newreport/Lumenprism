# 第三方依赖声明（Third-Party Notices）

Lumenprism（`@reader/core`、`@lumenprism/desktop` 及根工作区）以
**GNU Affero General Public License v3.0（仅版本 3，`AGPL-3.0-only`）** 发布，
完整许可证文本见 [LICENSE](LICENSE)。

本文件列出仓库**直接依赖**的名称、实际安装版本、许可与来源仓库。
版本取自当前 `node_modules`（与 `package-lock.json` 一致）；`package.json`
中的 semver 范围是声明区间，实际安装版本以 lockfile 为准。

> MIT / ISC / Apache-2.0 / BSD 等宽松许可的完整文本与版权声明，均位于
> 各包目录下的 `LICENSE` / `LICENSE.md`（或 `package.json` 的 `license`
> 字段指向的文件、源码文件头部），例如 `node_modules/<包名>/LICENSE`。
> 本表只列直接依赖；传递依赖的许可与版权声明同样位于 `node_modules`
> 中对应包的目录内。

## 一、运行时直接依赖（dependencies）

| 包名 | 安装版本 | 许可 | 来源 |
| --- | --- | --- | --- |
| `@marsaud/smb2` | 0.18.0 | MIT | https://github.com/marsaud/node-smb2 |
| `@pdf-lib/fontkit` | 1.1.1 | MIT | https://github.com/Hopding/fontkit |
| `@react-three/fiber` | 8.18.0 | MIT | https://github.com/pmndrs/react-three-fiber |
| `7z-wasm` | 1.2.0 | LGPL-2.1-or-later + unRAR 限制（见下文全文） | https://github.com/use-strict/7z-wasm |
| `basic-ftp` | 6.2.6 | MIT | https://github.com/patrickjuchli/basic-ftp |
| `better-sqlite3` | 12.11.1 | MIT | https://github.com/WiseLibs/better-sqlite3 |
| `chmkit` | 1.3.1 | MIT | https://github.com/fwx5618177/chm-kit |
| `djvu-rs` | 0.46.0 | MIT | https://github.com/matyushkin/djvu-rs |
| `fast-xml-parser` | 5.12.1 | MIT | https://github.com/NaturalIntelligence/fast-xml-parser |
| `fflate` | 0.8.3 | MIT | https://github.com/101arrowz/fflate |
| `js-md4` | 0.5.0 | MIT | https://github.com/emn178/js-md4 |
| `jsdom` | 25.0.1 | MIT | https://github.com/jsdom/jsdom |
| `msedge-tts` | 2.1.1 | MIT | https://github.com/Migushthe2nd/MsEdgeTTS |
| `node-unrar-js` | 2.0.2 | MIT | https://github.com/YuJianrong/node-unrar.js |
| `ntlm` | 0.1.3 | 源码头部 ISC 风格宽松许可（见下文说明） | https://github.com/tcr/node-ntlm |
| `pdf-lib` | 1.17.1 | MIT | https://github.com/Hopding/pdf-lib |
| `ppt-to-text` | 1.0.1 | Apache-2.0 | https://github.com/JaredYe04/ppt-to-text |
| `three` | 0.187.0 | MIT | https://github.com/mrdoob/three.js |
| `webdav` | 5.11.0 | MIT | https://github.com/perry-mitchell/webdav-client |
| `yauzl` | 3.4.0（`apps/desktop` 直接依赖；根 `node_modules` 另含 electron `extract-zip` 传递的 2.10.0，仅 dev） | MIT | https://github.com/thejoshwolfe/yauzl |
| `yazl` | 3.3.1 | MIT | https://github.com/thejoshwolfe/yazl |
| `@types/better-sqlite3` | 9.6.0 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |

说明：

- `yauzl` 在 `apps/desktop/package.json` 中声明为 `^3.4.0`，
  `package-lock.json` 与 `apps/desktop/node_modules/yauzl` 均解析为 **3.4.0**
  （运行时直接依赖，无 `dev` 标记）。根 `node_modules/yauzl@2.10.0`
  （lockfile 标记 `dev: true`）是 electron 打包链 `extract-zip@2.0.1`
  的传递依赖，与应用运行时使用的 3.4.0 并存；`tools/verify-backup.ts`
  等根级脚本经 Node 解析到根目录的 2.10.0，二者均使用兼容的回调式 API。
  若后续要统一为单一主版本，需由主线程执行 `npm install` / overrides
  并重新验证备份恢复与 electron 打包，本批次不改动依赖树。
- `pdfjs-dist` 虽在 `devDependencies` 中声明，但会被打包进渲染进程，
  见下表。

## 二、构建 / 界面 / 类型依赖（devDependencies，部分随安装包分发）

| 包名 | 安装版本 | 许可 | 来源 |
| --- | --- | --- | --- |
| `@tailwindcss/typography` | 0.5.20 | MIT | https://github.com/tailwindlabs/tailwindcss-typography |
| `@tanstack/react-virtual` | 3.14.32 | MIT | https://github.com/TanStack/virtual |
| `@types/node` | 22.20.5 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react` | 18.3.31 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react-dom` | 18.3.7 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/yauzl` | 3.4.0（`apps/desktop` 直接 devDependency；根目录 2.10.3 为 `extract-zip` 可选传递依赖） | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/yazl` | 3.3.1 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@vitejs/plugin-react` | 4.7.0 | MIT | https://github.com/vitejs/vite-plugin-react |
| `autoprefixer` | 10.6.2 | MIT | https://github.com/postcss/autoprefixer |
| `class-variance-authority` | 0.7.1 | Apache-2.0 | https://github.com/joe-bell/cva |
| `clsx` | 2.1.1 | MIT | https://github.com/lukeed/clsx |
| `electron` | 39.8.10 | MIT | https://github.com/electron/electron |
| `electron-builder` | 26.18.0 | MIT | https://github.com/electron-userland/electron-builder |
| `electron-vite` | 2.3.0 | MIT | https://github.com/alex8088/electron-vite |
| `framer-motion` | 11.18.2 | MIT | https://github.com/motiondivision/motion |
| `pdfjs-dist` | 4.10.38 | Apache-2.0 | https://github.com/mozilla/pdf.js |
| `postcss` | 8.5.33 | MIT | https://github.com/postcss/postcss |
| `react` | 18.3.1 | MIT | https://github.com/facebook/react |
| `react-dom` | 18.3.1 | MIT | https://github.com/facebook/react |
| `tailwind-merge` | 2.6.2 | MIT | https://github.com/dcastil/tailwind-merge |
| `tailwindcss` | 3.4.19 | MIT | https://github.com/tailwindlabs/tailwindcss |
| `tailwindcss-animate` | 1.0.7 | MIT | https://github.com/tailwindlabs/tailwindcss-animate |
| `typescript` | 5.9.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `vite` | 5.4.21 | MIT | https://github.com/vitejs/vite |
| `zustand` | 4.5.7 | MIT | https://github.com/pmndrs/zustand |

## 三、特殊许可

### 1. `7z-wasm` 1.2.0（LGPL-2.1-or-later + unRAR restriction）

`7z-wasm` 的 `package.json` 未使用标准 SPDX 字段，而是声明
`"license": "SEE LICENSE IN License.txt"`。其 `License.txt` 明确：

- `7zz.*.js`、`7zz.wasm`：**GNU LGPL + unRAR restriction**；
- 其余文件：**GNU LGPL**；
- LGPL 版本为 “version 2.1 of the License, or (at your option) any later
  version”，即 **LGPL-2.1-or-later**。

AGPL-3.0 与 LGPL-2.1-or-later 兼容（LGPL-2.1+ 可升级到 GPLv3，而 AGPL-3.0 与 GPLv3 兼容，§13 之外的条款相同）。
以下为 `node_modules/7z-wasm/License.txt` 与
`node_modules/7z-wasm/unRarLicense.txt` 的原文（逐字附入）：

#### License.txt

```text
  7-Zip
  ~~~~~
  License for use and distribution
  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

  7-Zip Copyright (C) 1999-2015 Igor Pavlov.

  Licenses for files are:

    1) 7zz.*.js, 7zz.wasm: GNU LGPL + unRAR restriction
    2) All other files:  GNU LGPL

  The GNU LGPL + unRAR restriction means that you must follow both
  GNU LGPL rules and unRAR restriction rules.


  Note:
    You can use 7-Zip on any computer, including a computer in a commercial
    organization. You don't need to register or pay for 7-Zip.


  GNU LGPL information
  --------------------

    This library is free software; you can redistribute it and/or
    modify it under the terms of the GNU Lesser General Public
    License as published by the Free Software Foundation; either
    version 2.1 of the License, or (at your option) any later version.

    This library is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
    Lesser General Public License for more details.

    You can receive a copy of the GNU Lesser General Public License from
    http://www.gnu.org/


  unRAR restriction
  -----------------

    The decompression engine for RAR archives was developed using source
    code of unRAR program.
    All copyrights to original unRAR code are owned by Alexander Roshal.

    The license for original unRAR code has the following restriction:

      The unRAR sources cannot be used to re-create the RAR compression algorithm,
      which is proprietary. Distribution of modified unRAR sources in separate form
      or as a part of other software is permitted, provided that it is clearly
      stated in the documentation and source comments that the code may
      not be used to develop a RAR (WinRAR) compatible archiver.


  --
  Igor Pavlov
```

#### unRarLicense.txt

```text
 ******    *****   ******   unRAR - free utility for RAR archives
 **   **  **   **  **   **  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
 ******   *******  ******    License for use and distribution of
 **   **  **   **  **   **   ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
 **   **  **   **  **   **         FREE portable version
                                   ~~~~~~~~~~~~~~~~~~~~~

      The source code of unRAR utility is freeware. This means:

   1. All copyrights to RAR and the utility unRAR are exclusively
      owned by the author - Alexander Roshal.

   2. The unRAR sources may be used in any software to handle RAR
      archives without limitations free of charge, but cannot be used
      to re-create the RAR compression algorithm, which is proprietary.
      Distribution of modified unRAR sources in separate form or as a
      part of other software is permitted, provided that it is clearly
      stated in the documentation and source comments that the code may
      not be used to develop a RAR (WinRAR) compatible archiver.

   3. The unRAR utility may be freely distributed. No person or company 
      may charge a fee for the distribution of unRAR without written
      permission from the copyright holder.

   4. THE RAR ARCHIVER AND THE UNRAR UTILITY ARE DISTRIBUTED "AS IS".
      NO WARRANTY OF ANY KIND IS EXPRESSED OR IMPLIED.  YOU USE AT 
      YOUR OWN RISK. THE AUTHOR WILL NOT BE LIABLE FOR DATA LOSS, 
      DAMAGES, LOSS OF PROFITS OR ANY OTHER KIND OF LOSS WHILE USING
      OR MISUSING THIS SOFTWARE.

   5. Installing and using the unRAR utility signifies acceptance of
      these terms and conditions of the license.

   6. If you don't agree with terms of the license you must remove
      unRAR files from your storage devices and cease to use the
      utility.

      Thank you for your interest in RAR and unRAR.


                                            Alexander L. Roshal
```

### 2. `ntlm` 0.1.3（源码头部宽松许可）

`ntlm@0.1.3` 的 `package.json` **没有 `license` 字段**（也没有
`licenses` 数组）。其 `lib/ntlm.js`、`lib/common.js`、`lib/smbhash.js`
等源码文件头部均带有同一段许可声明。该文本是 **ISC 许可证标准条款**
（与 MIT 同属宽松许可；交接说明中曾称 “MIT”，实际以源码头部文本为准），
版权声明为 `Copyright (C) 2012 Joshua M. Clulow <josh@sysmgr.org>`。
以下为 `node_modules/ntlm/lib/ntlm.js` 文件头部原文：

```js
/*
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * Copyright (C) 2012  Joshua M. Clulow <josh@sysmgr.org>
 */
```

## 四、其他说明

- 本项目自身代码（含 `packages/core`、`apps/desktop`、`tools` 等）
  以 AGPL-3.0-only 发布；`@reader/core` 是工作区内部包，不是第三方依赖。
- 若某依赖的许可文本与本文件的摘要存在出入，以该包随附的
  `LICENSE` / 源码头部声明为准。
