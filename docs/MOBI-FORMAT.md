# MOBI 容器格式 · 权威技术事实（批次 7 · REQ-19）

> 本文是 **实测 + oracle 字节级验证** 的结论，不是推测。
> oracle = Python `mobi` 库 0.4.1（calibre `ebooks/mobi/reader/` 的忠实移植），
> 安装：`pip install mobi`。本文所有"实测"数据均与 oracle 逐字节比对通过。
>
> ⚠️ **Calibre 是 GPLv3 —— 只能参考算法，不得复制代码。**

---

## 0. 一句话结论

| 样本 | 形态 | 判定依据 |
|---|---|---|
| `D:\library\xs\[完结][西尾维新]世界系列1-4\Ni Wo De Beng Huai Shi Jie  - Xi Wei Wei Xin.mobi` | **小说型** | EXTH 无 `book-type=comic`；正文有 `<guide>` 7 章；5 张插图 |
| `D:\library\mh\[完结][冬目景]昨日之歌\[Vol.moe][昨日之歌]第01卷.mobi` | **漫画型** | EXTH `book-type=comic` + `fixed-layout=true` + `1072x1448`；正文 229 个 `<img recindex>`，无章节 |

**用户说「昨日之歌是漫画」是对的。** 早期"它是日文小说夹插图"的推测已被 EXTH 实证推翻。

---

## 1. 容器结构

### 1.1 PalmDB 头（78 字节）

| 偏移 | 长度 | 含义 |
|---|---|---|
| `0x00` | 32 | name（**不可信**，实测被改写为 `WHXM_-_U01V` 之类 ⇒ **书名一律取文件名**） |
| `0x3C` | 8 | ident = type(4) + creator(4)，MOBI 为 `BOOK` + `MOBI` ⇒ `BOOKMOBI` |
| `0x4C` | 2 | `numRecords`（u16） |
| `0x4E` | — | **记录信息表基址 = 78（十进制）**，8 字节/条 |

★ **记录表基址是 `0x4E`（78），不是 `0x52` / `0x56`。** 这是最容易错的一处。
与 calibre `section_offset(n) = 78 + n * 8` 一致。

记录表每条 8 字节：**offset(u32 BE) + attrs(u8) + uid(u24)**。

### 1.2 MOBI 头（= section 0 的完整字节）

MOBI 头从 PalmDB 头之后开始，**含 PalmDOC 头 16 字节**。

| 偏移 | 长度 | 含义 | 实测(S1/S2) |
|---|---|---|---|
| `0x00` | 2 | `compression` | 2 = PalmDOC LZ77 |
| `0x08` | 2 | `textRecordCount` | 128 / 6 |
| `0x0A` | 2 | `recordSize` | 4096 |
| `0x0C` | 2 | `encryptionType` | 0（无 DRM） |
| `0x10` | 4 | magic `MOBI` | — |
| `0x14` | 4 | `headerLength` | 264 |
| `0x18` | 4 | `type` | 2 |
| `0x1C` | 4 | `codepage` | 65001 (UTF-8) |
| `0x54` | 4 | `fullNameOffset` | — |
| `0x58` | 4 | `fullNameLength` | — |
| `0x5C` | 4 | `locale` | — |
| `0x68` | 4 | `mobiVersion` | 6 |
| `0x6C` | 4 | `firstImageIndex` | 133 / 11 |
| `0x70` | 8 | `huffOffset` / `huffNumber`（DH 压缩用） | — |
| `0x80` | 4 | `exthFlag`（**bit 0x40 ⇒ 有 EXTH**） | — |
| `0xF2` | 2 | `extraFlags` | 3 |
| `0xF4` | 4 | `ncxIndex` | 130 / 8 |

### 1.3 EXTH

- **位置** = `section0Start + 16 + headerLength`
  （calibre `headers.py`: `self.exth_offset = self.length + 16`）
- **长度** = 在 `exthOffset + 4` 处读 u32，再**向上对齐到 4 字节边界**：`((len + 3) >> 2) << 2`
- **布局**：magic(4) + length(4) + count(4) + 条目…
  - 条目 = `id(u32) + size(u32) + data(size-8 字节)`
  - `size` **含** id 和 size 自身这 8 字节
- 常用 id：100=author / 101=publisher / 103=简介 / 104=ISBN / 106=出版日期 /
  116=StartOffset / 121=Mobi8-Boundary / **122=fixed-layout** / 123=book-type /
  **124=orientation-lock** / **125=count-of-resources** / **126=original-resolution** /
  201=CoverOffset / 202=ThumbOffset / 503=title / 524=语言

> ★ **这张表曾经错位过一格**（把 fixed-layout 写成 125、original-resolution 写成 124），
> 后果是「拿一个数字去比 `'true'`」⇒ 该字段**永远读不出来**，而
> `book-type=comic` 先命中，把问题完全遮住（假绿结构）。
> 编号以 calibre `src/calibre/ebooks/mobi/reader/headers.py` 的 EXTH 常量
> 与两本样本的实测 dump 双向核对为准，**不要凭记忆填**。

**实测 EXTH（S2 昨日之歌）**：
```
Creator=冬目景  Published=2018  Publisher=volmoe.com
book-type=comic   fixed-layout=true   orientation-lock=portrait
original-resolution=1072x1448   zero-gutter=true  zero-margin=true
Content-Language-Tag=zh-CN   primary-writing-mode=horizontal-lr
Metadata-Record-Offset=231   Embedded-Record-Count=233
CoverOffset=230   ThumbOffset=232   HasFakeCover=0
Mobi8-Boundary-Section=248    Title=昨日之歌 - 第01卷
```

---

## 2. ★ PalmDOC LZ77 解压（compression = 2）

**这是本批次最容易写错的地方。三个坑，每个都会导致正文大面积乱码。**

```ts
function decompressPalmDoc(data: Uint8Array): Uint8Array {
  const out: number[] = []
  let p = 0
  const n = data.length
  while (p < n) {
    const c = data[p++]
    if (c >= 1 && c <= 8) {
      // 复制接下来 c 个字面字节
      for (let k = 0; k < c && p < n; k++) out.push(data[p++])
    } else if (c < 128) {
      // 0x00 和 0x09..0x7F 都是**单字节字面量**
      out.push(c)
    } else if (c >= 192) {
      // ★★★ 关键分支：0xC0..0xFF → 输出 空格(0x20) + (c ^ 0x80)
      out.push(0x20)
      out.push(c ^ 0x80)
    } else {
      // 0x80..0xBF → 两字节回溯引用
      if (p >= n) break
      const code = (c << 8) | data[p++]!
      const m = (code >> 3) & 0x07ff       // ★ 11 位掩码
      const len = (code & 7) + 3
      if (m > len) {
        const start = out.length - m
        for (let k = 0; k < len; k++) out.push(out[start + k] ?? 0)
      } else {
        for (let k = 0; k < len; k++) {
          const idx = out.length - m
          out.push(out[idx] ?? 0)
        }
      }
    }
  }
  return Uint8Array.from(out)
}
```

### ★★★★ 四个坑

| # | 错误写法 | 正确写法 | 症状 |
|---|---|---|---|
| 1 | 缺 `c >= 192` 分支 | 必须有，输出 `" " + (c ^ 0x80)` | UTF-8 中文全乱码，零字节率 23.66% |
| 2 | 距离掩码 `& 0x3ff`（10 位） | `& 0x07ff`（**11 位**） | 回溯距离错位 → 乱码 + 距离越界 |
| 3 | `c == 0` → 输出 8 个零 | `c == 0` 是**单字节字面量 0x00** | 插入多余零字节，HTML 标签被撕碎 |
| 4 | `(data[p++] << 8) \| c` | **`(c << 8) \| data[p++]`** | 回溯标记字节在**高位**、下一字节在低位。写反 ⇒ 距离算错 ⇒ 越界 ⇒ 塞零字节 |

★ **坑 4 最阴险**：症状与「裁尾逻辑写错」几乎一样（正文零字节、HTML 标签被撕碎），
我因此绕了一大圈才定位 —— 因为**裁尾根本没问题**。
⇒ 排查这类问题时，**先怀疑字节序与掩码，再怀疑裁尾**。

**回溯的两种情形必须按 Python 负索引语义实现**：
- `m > len` ⇒ 等价 `o[-m : n-m]`（切片复制，不重叠）
- `m <= len` ⇒ 等价逐字节 `o[-m : -m+1]`（**允许重叠**，每次重新取 `out[out.length-m]`）

### 末尾数据裁剪（`extraFlags`）

**每条文本记录解压前**都要先裁尾（不是解压之后）：

```ts
function trimTrailingEntries(data: Uint8Array, extraFlags: number): Uint8Array {
  let flags = extraFlags
  const multibyte = flags & 1
  let trailers = 0
  while (flags > 1) { if (flags & 2) trailers++; flags = flags >> 1 }
  let d = data
  for (let i = 0; i < trailers; i++) {
    // 读最后 4 字节，7 位一组变长整数；遇高位 0x80 则重置
    let num = 0
    for (const v of d.subarray(Math.max(0, d.length - 4))) {
      if (v & 0x80) num = 0
      num = (num << 7) | (v & 0x7f)
    }
    d = d.subarray(0, d.length - num)
  }
  if (multibyte) {
    const num = (d[d.length - 1] & 3) + 1
    d = d.subarray(0, d.length - num)
  }
  return d
}
```

---

## 3. ★ 图片索引映射

### 正文里的图片引用字段是 **`recindex="N"`**

```html
<img recindex="00002" alt="Comic Book Images"/>
```

- ❌ **`recindex=` 会零命中** —— 这是**早期解压算法错误**造成的假象（缺 `c>=192` 分支导致字节被撕碎）。
  正确解压后，`recindex=` 正常命中。
- ⚠️ `cindex=` 是 `recindex=` 的**子串**，所以用 `/cindex="(\d+)"/` 也能"碰巧"命中，但**语义上应写 `recindex`**。

### 映射公式（已 100% 验证）

```
绝对记录下标 = recindex + firstResourceIndex - 1
```

实测：
```
[S2] abs = firstresource(11) + recindex - 1  → 229/229 命中图片 ✓ 全中
   映射后绝对下标 12..240 连续=✓
[S1] abs = firstresource(133) + recindex - 1 → 5/5 命中图片 ✓ 全中
   映射后绝对下标 133..137 连续=✓
```

### ⚠️ 封面偏移的公式**差 1**

```
封面绝对记录下标 = firstResourceIndex + coverOffset      ← 不加 -1
```

实测：
- S2：`firstresource=11`, `coverOffset=230` → 绝对记录 **241**（JPEG 169,656 B）✓
- S1：`firstresource=133`, `coverOffset=5` → 绝对记录 **138** ✓

**为什么差 1**：`recindex` 是「相对资源区第几个」，`coverOffset` 是「相对资源区的字节/索引偏移但从 0 起算且指向另一套编号」——
实测 S2 的 rec 240 是 **GIF**（`47 49 46 38`），rec 241 才是 JPEG。
⇒ **判「是图片」时必须同时接受 JPEG / PNG / GIF / BMP**，只认 `FFD8FF` 会漏。

---

## 4. 文本记录与章节

### 4.1 小说型（S1）

解压后正文 = **521,097 B，零字节 0 个**，结构：

```html
<html><head><guide>
  <reference title="问题篇"     type="text"  filepos=0000000556 />
  <reference title="问题篇注释" type="text"  filepos=0000214498 />
  <reference title="侦察篇"     type="text"  filepos=0000219315 />
  <reference title="侦察篇注释" type="text"  filepos=0000429033 />
  <reference title="解答篇"     type="text"  filepos=0000431161 />
  <reference title="ENDING"     type="text"  filepos=0000439980 />
  <reference title="后记"       type="text"  filepos=0000439998 />
</guide></head><body>...
```

⇒ **小说型 TOC = HTML 的 `<guide>` 段**，共 7 项。`filepos` 是正文内字节偏移。

正文里 **5 张插图**，`recindex` = 1..5（连续）→ 绝对记录 133..137（全是 JPEG）。

### 4.2 漫画型（S2）

解压后正文 = **24,396 B，零字节 0 个**，结构：

```html
<html><head><guide><reference title="Start Reading" type="start"  filepos=0000000108 /></guide></head><body>
<div align="center"> <div> <img recindex="00002" alt="Comic Book Images"/> </div> </div>  <mbp:pagebreak/>
... recindex 从 00002 连续递增到 00230 ...
```

⇒ **229 张图**，`recindex` 严格连续递增，**无缺失**。
`<guide>` 只有一条 `type="start"`，**不是章节列表**。

### 4.3 记录表分布（S2 实测）

```
rec 0        BOOKMOBI 头
rec 1..6     文本记录
rec 7        INDX (1 B)
rec 8..9     INDX
rec 10       正文 2756 B（含 "第 001 頁"… 目录清单，末尾 "olmoe@180711"）
rec 11       FONT
rec 12..240  ★ 图片（229 张）
rec 241      JPEG 169,656 B  ← EXTH CoverOffset=230 指向
rec 242      RESC（KF8 资源索引）
rec 243      JPEG 9,400 B    ← EXTH ThumbOffset=232 指向
rec 244      FLIS
rec 245      FCIS
rec 246      CMET
rec 247      BOUNDARY
rec 248..    KF8 半部
```

⇒ **图片提取完全不需要解析 KF8 INDX**：图片是记录表里的裸文件。

---

## 5. 类型嗅探（以内容为准，不以用户目录为准）

| 证据 | 强度 | 结论 |
|---|---|---|
| EXTH 123 `book-type` = `comic` | 强 | 漫画型 |
| EXTH 125 `fixed-layout` = true | 强 | 漫画型 |
| `<img recindex>` ≥ 50 且无 `<guide>` 章节 | 强 | 漫画型 |
| `<guide>` 章节数 ≥ 2 | 强 | 小说型 |

S2 走前两条，S1 走第四条。

**扫描期不许整包解压**（41–97 MB）—— 扫描期只读 EXTH（廉价证据），
分不清时降级为"打开时再定"，但**不许整读**。

---

## 6. 内存策略（硬约束）

- 单文件 41–97 MB ⇒ **禁止 `readAll`**
- 必须走 `packages/core/src/provider.ts:47` 的 `RangeReader`
- 记录表：一次读前 ~8 KB 拿到全部 section offset
- 文本记录：**逐条按需解压**（不要一次解压 128 条）
- 图片记录：**按需读单条**

---

## 7. 已知未解 / 风险

| 项 | 状态 |
|---|---|
| S1 `<guide>` 的 `filepos` 基准（相对整段正文 or 相对首条记录） | **未验证**。稳妥做法：按整段正文起点=0 定位；若对不上，减去首条文本记录的解压起点偏移 |
| `.azw3` 97 本（BOUNDARY=-1，正文以 `<?xml version="1.0" encoding="UTF-8"?>` 开头 = 整本 KF8 XHTML） | 本批次最低要求是**不再判「不支持」**；KF8 完整解析（XHTML+CSS+INDX）列为 P1 |
| HUFF/CDIC（compression = 0x4448）解压 | 本批两个样本都是 compression=2，未触发。算法已从 calibre `huffcdic.py` 拿到，但**未实测** |
| 存量 206 本（109 mobi + 97 azw3）重扫 | 需 **递增 `classifierVersion`**，否则增量扫描不重判 |

---

## 8. 复现命令（oracle）

```bash
pip install mobi
python -c "
import mobi, os, tempfile
tmpd = tempfile.mkdtemp(); os.chdir(tmpd)
mobi.extract(r'D:\library\books\sample.mobi')
"
```
产出 EPUB，可直接 diff 本项目的解压结果。

**验证脚本**：`tools/verify-mobi.ts`（`npm run verify:mobi`）


## 5. 纯 PalmDOC（.prc / .pdb）

老式电子书站导出的 `.prc` 大多数没有 MOBI 头：PalmDB 的 type+creator 是 `TEXtREAd`，
记录 0 就是 16 字节 PalmDOC 头，正文是记录 1..N。

- 判定：`palmDocContainer.ts` 的 `palmIdentOf()` 直接看 offset 60 的 8 字节，
  `TEXtREAd` 走 PalmDOC 分支，`BOOKMOBI` 仍走 MOBI 分支；
  扩展名 `.prc` / `.pdb` 只是先验，文件头优先。
- 压缩：`1`（不压缩）与 `2`（PalmDOC LZ77，复用 `palmdoc.ts`）支持；
  `17480`（HUFF/CDIC）与带 DRM 的文件明确拒绝，不输出乱码。
- 没有 EXTH，就没有封面与 guide 目录：正文交给通用文本装配线（编码探测 + 「第 N 章」切章），
  也不做漫画判定 —— 纯 PalmDOC 没有可寻址的图片记录表，硬判 comic 会打开即失败。
- 验收：`tools/verify-formats.ts` 的 A 组（内存构造的 PRC，不依赖本机书库）。