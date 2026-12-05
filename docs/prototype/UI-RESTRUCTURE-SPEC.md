# 棱光 · 阅读 —— 整体原型重构方案 v2（交接文档）

> 版本 v2 · 2026-12-05 · 状态：待评审 → 可直接开工（v1 已作废，本文整体替换）
>
> **给谁看**：接手实施的 AI / 开发者。本文是唯一输入，按「第 7 章 实施交接」逐条落地即可，不需要再读聊天记录。
> **依据**：现有代码功能（第 1 章给了代码证据），不是凭空重画。**所有现有能力都必须保留**，只是换位置、分层级、换视觉。
> **配套**：[index.html](./index.html) 是可点击原型（浏览器直接打开，零依赖）。画面以它为准，尺寸、颜色、归并规则以本文为准。
> **v2 相对 v1 的变化**：① 视觉整体换成孟菲斯风格；② 标题栏只留 logo + 应用名 + 窗口按钮，搜索下沉到各页；③ 一级菜单从「书库 / 书源 / 工具 / 设置」改为「书库 / 续读 / 笔记 / 统计 / 设置」，常用的在一级，不常用的收进「⋯」；④ 设置按功能归并为 5 组 28 叶子，叶子 id 全部改为 `组.项` 命名；⑤ 功能清单按 i18n 词条全量盘点补齐。
> 本文与代码冲突时以代码为准；实施时同步更新 `AGENTS.md` §5 与 `docs/architecture.md`（清单见 7.8）。

---

## 0. 范围、约定与原型怎么点

| 项 | 内容 |
| --- | --- |
| 做什么 | 应用框架（极简标题栏 + 一级图标栏 + 二级菜单）、孟菲斯视觉基座、书库四种显示格式、管理书源、网络书库、续读、笔记、统计（目标 / 成就 / 记录）、书库体检、设置（5 组 28 叶子）、阅读器（三态 / 顶底栏 / 左右停靠面板 / 更多菜单）、弹窗与菜单 |
| 不做什么 | 不换技术栈（仍 Electron 39 + React 18 + TS + Tailwind）；不动 `packages/core` 的解析 / 分页 / 方向规则；不动数据库表结构；不做账号 / 云服务 |
| 新增依赖 | 仅为 3D 显示格式引入 `three` + `@react-three/fiber`，必须懒加载（见 4.3.6） |
| 术语 | **分组方式** = 现有 `ShelfViewMode`（平铺 / 目录 / 标签 / 合集）；**显示格式** = `DirectoryLayout`（网格 / 列表 / 3D 书架 / 爆炸书库）；**三态** = 阅读器的 沉浸 / 工具态 / 面板态；**常用 / 不常用** = 一级露出 / 收进「⋯」菜单的两层 |
| 隐私口径 | 文档、源码、测试里一律 `192.168.1.x` / `D:\library` / `样例书名`，不出现真实地址、路径、书名 |

**原型操作**

- 左下角黄色「?」是**原型导览**（不属于产品界面），点一下列出全部 29 个状态，点名称直达。
- 地址栏 hash 直达：`index.html#rail=library&sub=all&view=grid`、`#rail=settings&leaf=read.novel`、`#reader=novel&chrome=tools&panel=right&rtab=disp`、`#reader=comic&panel=left&navtab=th`、`#reader=pdf&panel=right&rtab=crop`。
  参数：`rail`（library / continue / notes / stats / settings）· `sub`（二级条目）· `view`（grid / list / 3d / boom）· `leaf`（设置叶子）· `reader`（comic / novel / pdf）· `chrome`（immersive / tools）· `panel`（left / right）· `navtab`（toc / th / bm / ann / se）· `rtab`（disp / ai / dict / tts / ocr / img / map / tr / ann / crop / flow）。
- 书卡片：单击打开阅读器，**右键**出书本菜单；阅读器里点画面中央切换 沉浸 / 工具态；`Esc` 逐层退出（弹窗 → 菜单 → 面板 → 沉浸 → 退出阅读器）。
- 原型里的控件只是静态示意（分段 / 开关能点，但不持久化），3D 是 CSS 示意，数据是样例。

---

## 1. 页面现存问题（按区域，代码证据不变）

### 1.1 左侧边栏

| # | 位置（代码证据） | 现状 | 问题与影响 |
| --- | --- | --- | --- |
| S1 | `features/shell/AppSidebar.tsx` L206–L239 | 「分类」区里混放 全部 / 收藏 / 漫画 / 小说 / 标签 / 合集 六个平级入口 | 标签、合集是「组织方式」不是「书的类型」，没有层级 |
| S2 | 同文件 L241–L260 | 另有一个「标签」区，只列前 6 个标签 | 与 S1 重复，第 7 个起看不见 |
| S3 | 同文件 L262–L285 | 「挂载源」区排在分类下，混入三个添加操作 | 「书从哪来」与「看哪些书」混在一列 |
| S4 | `AppSidebar.tsx` L159–L170、`LibraryHeader.tsx` L78–L85、`Toolbar.tsx` L231–L258 | 搜索框出现 3 次，且靠 `window.dispatchEvent('lp:shelf-search')` 同步 | 隐式耦合、占空间 |
| S5 | `LibraryHeader.tsx` L71–L77、`Toolbar.tsx` L273–L295、`AppSidebar.tsx` L221–L236 | 视图切换出现 3 次 | 同上 |
| S6 | `store/slices/route.ts` L14、L19；`AppShell.tsx` L199–L217 | 统计、体检是 `settings` 路由下的 section，整页浮层盖在压暗的书库上 | 独立功能被塞进设置 |
| S7 | `AppTitleBar.tsx` L36–L55 与 `Toolbar.tsx` L464–L484 | 统计、体检各有 2 个入口；标题栏菜单里还有一排功能 | 用户反馈：「最上边放那么多突兀的东西，很费眼睛」 |
| S8 | 全部管理页 | 现有视觉：细灰线 + 低对比 + 小圆角，按钮、卡片、侧栏缺少统一语言 | 用户反馈：「太丑、太复古」 |

### 1.2 书库主页面

| # | 位置 | 现状 | 问题与影响 |
| --- | --- | --- | --- |
| L1 | `Toolbar.tsx` L228–L498 | 第一行挤了 12 组控件 | 1000px 宽时换行成两三行，把书架往下顶 |
| L2 | `Toolbar.tsx` L500–L677 | 类型 / 格式 / 标签三行胶囊 | 标签（导航）以筛选形式出现，与侧栏重复 |
| L3 | `ShelfCoverFlow.tsx`、`ShelfSpine.tsx` | CSS 伪 3D，只在目录视图下可用 | 不是真 3D，不能转视角、书多了卡 |

### 1.3 设置页

| # | 位置 | 现状 | 问题与影响 |
| --- | --- | --- | --- |
| P1 | `SettingsView.tsx` L509–L989 | 「阅读」一栏约 480 行 JSX 的长滚动页，11 张卡片 | 找一个开关要滚很久；「目录名规则」「AI」与「翻页方向」同层级 |
| P2 | `SettingsView.tsx` L1175–L1215 | 「数据」栏叠了 缓存 / 备份 / 同步 / 应用锁 / 朗读 / 笔记导出 / OPDS / 日志 / 关于 | 互不相关叠在一页；「朗读」既在阅读栏又在数据栏 |
| P3 | `SettingsView.tsx` L1240–L1260 | 页头有「全部重扫」 | 书源相关操作出现在所有设置页页头 |
| P4 | `SettingsDock.tsx` L12、L35–L66 | 一级只有 5 个，没有二级 | — |

### 1.4 阅读器（反馈最集中）

| # | 位置 | 现状 | 问题与影响 |
| --- | --- | --- | --- |
| R1 | `features/reader-shell/ReaderShell.tsx` L1176–L1644 | 漫画顶栏一行 10 组控件 | 窗口窄时挤压、重叠；切方向时整排位移 |
| R2 | 同文件 L1395–L1598 | 「布局」菜单从顶栏下拉，**盖在画面上** | 调页间距时看不到被遮住的页 |
| R3 | 同文件 L1654–L1663 | 「增强」面板浮在内容区右上角 | 同上；与布局菜单叠在一起 |
| R4 | 同文件 L1674–L1881 | 底栏悬浮盖内容 | 上下各遮一条 |
| R5 | `reader/novel/NovelReaderChrome.tsx` L98–L279 | 小说顶栏 10 组控件 | 同 R1 |
| R6 | 同文件 L480–L489 | 「Aa」面板是右上角弹出层 | 调字号时正文被遮 |
| R7 | 同文件 L135–L180、`NovelToc.tsx` L179 | 目录是右侧抽屉 | 导航应在左侧；与右侧 Aa 面板左右夹击 |
| R8 | 漫画 | 没有目录 / 缩略图导航 | 几百页的漫画难回到某一页 |

---

## 2. 整体思路

一句话：**顶栏让路、导航分层、常用露出、设置归并、视觉孟菲斯、阅读区不装饰。**

1. **顶栏让路**：标题栏只剩 logo + 应用名 + 拖拽区 + 三个窗口按钮。原先放在标题栏的搜索、统计、体检、菜单全部下沉到各自页面。
2. **导航分层**：一级图标栏 5 项 = 用户每天用的（书库 / 续读 / 笔记 / 统计 / 设置）；二级菜单随一级切换；管理类页面（书源 / 网络书库 / 体检）是书库下的二级条目。
3. **常用露出、不常用收起**：每个页面顶部只放 3–5 个常用控件，其余全部进页头右侧「⋯」弹出菜单。菜单同一时刻只有一个，不会叠层。
4. **设置归并**：按「相似合并、无关分开」把设置重组为 5 组 28 叶子；每个叶子只讲一件事，页内再分 1–3 张卡片。
5. **视觉孟菲斯**：奶油底 + 纸白卡 + 2px 墨黑描边 + 硬投影 + 高饱和几何贴纸；装饰只出现在框架（一级栏点阵、主内容区底纹、标题贴纸），卡片内部干净。
6. **阅读区不装饰**：阅读器画布保持纯色（漫画深灰、小说米黄），工具栏是纸白描边卡；面板停靠挤压正文，不遮挡。

### 2.1 信息架构总览

```
┌ 标题栏 48px ─ ◉ 棱光 · 阅读 ────────────（拖拽区）────────── — ▢ ✕ ┐
├ 一级 78 ┬ 二级 236 ┬──────────────── 主内容区 ─────────────────────────┤
│ 书库   │ 浏览      │  页头：标题 + 一句话      搜索 · 排序 · 格式 · ⋯   │
│ 续读   │ 整理      │  筛选条：类型 · 标签 · 合集 · 书源 · 格式 · 已选    │
│ 笔记   │ 来源      │  内容：网格 / 列表 / 3D 书架 / 爆炸书库             │
│ 统计   │ 维护      │                                                       │
│ 设置   │ (按一级变)│                                                       │
│   ( ? )│          │                                                       │
```

| 一级（图标底色 / 选中态） | 二级菜单 | 对应页面 |
| --- | --- | --- |
| **书库**（coral / sun） | 浏览：全部书籍 / 漫画 / 小说 / 收藏 / 已归档；整理：标签 ▸（树）/ 合集 ▸（树）；来源：各书源 / 管理书源 / 网络书库；维护：书库体检 | 书库页、管理书源页、网络书库页、书库体检页 |
| **续读**（sun / sun） | 在读 / 连续阅读队列 / 最近读完 | 续读页 |
| **笔记**（mint / sun） | 全部标注 / 高亮 / 笔记 / 页批注 / 摘录卡；导出到：Notion / Obsidian / Anki | 笔记页、导出页 |
| **统计**（sky / sun） | 概览 / 阅读目标 / 成就 / 阅读记录 | 统计页 |
| **设置**（lilac / sun） | 外观 ▸ / 阅读 ▸ / 智能与扩展 ▸ / 书库 ▸ / 数据与安全 ▸（共 28 叶子） | 设置叶子页 |

> 选中态统一为 `sun`（`c2`）填充；图标底色只在未选中时显示，代码以此为准。

**归并原则**（评审时若要调整，按这三条判）

- 一个功能只属于一个一级 + 一个二级，任何入口不得重复出现。
- 「看哪些书」（浏览 / 整理）与「书从哪来」（来源）分开；「维护」只放低频的体检。
- 设置只放「全局默认值」；实例操作（挂载、添加书库、编辑信息）放到对应页面。

---

## 3. 孟菲斯视觉规范（设计基座）

### 3.1 令牌（Tailwind `theme.extend` + CSS 变量）

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `bg` | `#FBF5E9` 奶油 | 主内容区底色 |
| `paper` | `#FFFFFF` 纸白 | 卡片、面板、弹窗、二级栏、标题栏 |
| `cream` | `#F3EAD8` | 一级栏底、悬停底、滑杆轨道 |
| `ink` / `ink-2` / `ink-3` | `#141414` / `#55524D` / `#8C877E` | 描边与主文字 / 次文字 / 说明 |
| `dash` | `#E6DCC8` | 虚线分割 |
| `c1` coral | `#FF6B6B` | 一级「书库」、选中态贴纸、危险按钮 |
| `c2` sun | `#FFD23F` | 一级「续读」、二级选中底、滑杆填充、主 KPI |
| `c3` mint | `#3BCEAC` | 一级「笔记」、开关开启态、成功 |
| `c4` sky | `#4D96FF` | 一级「统计」、信息 |
| `c5` lilac | `#C77DFF` | 一级「设置」、多选胶囊选中 |
| `c6` tangerine | `#FF9F1C` | 警告、扫描中 |
| `shadow-hard` | `4px 4px 0 #141414` | 卡片、弹窗、选中的一级项（3px） |
| `shadow-hard-sm` | `2px 2px 0 #141414` | 小控件、滑杆拇指、二级选中项 |

深色模式（现有明暗枚举里的深色 / 纯黑）只换中性色：`bg #1B1A1F`、`paper #26242B`、`cream #2F2D35`、`ink #F3EEE4`、`ink-2 #B8B2A8`、`ink-3 #857F75`，描边与硬投影改用 `ink`；六个强调色不变。米黄模式 = `bg #F6EFDD`、`paper #FFFDF7`，其余同浅色。

### 3.2 形态规则

| 元素 | 规格 |
| --- | --- |
| 描边 | 所有卡片 / 按钮 / 输入 / 分段 / 开关 **2px `ink` 实线**，不用 1px 灰线 |
| 圆角 | 按钮与输入框 999（胶囊）；方形输入 10；卡片与弹窗 18；一级项 18；二级条目 12；图标按钮 圆 |
| 投影 | 只有两档硬投影，**不用模糊阴影**（弹窗可用 `8px 8px 0` 一档） |
| 按钮 | 主按钮 = `ink` 填充白字；次按钮 = 纸白描边；强调 = c2 / c3 / c4 填充；危险 = c1 填充。悬停 `translate(-1px,-1px)` + 出现 3px 硬投影；按下回位。每屏主按钮 ≤ 2 |
| 分段控件 | 胶囊外框，选项间 2px 竖线，选中 `ink` 填充 |
| 开关 | 48×26，关 `#E9E2D3`，开 `c3`，拇指白底描边 |
| 滑杆 | 12px 高胶囊，左段 c2 填充，拇指 24px 白底描边 + 小硬投影 |
| 卡片 | 纸白 + 描边 + 硬投影，内边距 18–24；卡片内**不再套描边卡**（内层用虚线分割） |
| 贴纸 | 页标题右侧一枚 22px 几何形（圆 / 方 / 菱 / 三角，轻微旋转 12–14°），颜色对应当前一级；每页只有一枚 |
| 图标 | Lucide 线性 2px（现有），尺寸 14 / 16 / 18 / 20 四档，不混用填充图标 |

### 3.3 底纹与装饰（「不费眼」的硬规则）

- 底纹只允许出现在 **两个地方**：一级栏（点阵，`ink` 10% 透明，12px 网格）和主内容区（200px 平铺、5 个几何形、透明度 32–60%，稀疏）。卡片、面板、弹窗、设置页内容、阅读画布**一律纯色**。
- 同一视口内，彩色几何贴纸 ≤ 3 处（页标题 1 + 区块标题前的小方块）。
- 阅读器：画布零装饰；顶底栏纸白描边；左右面板纸白；只有「当前目录项」「当前页缩略图」用 c2 填充。
- 动效：120ms 位移 / 投影过渡；书架进场、一级悬停上浮 2px；`reduceMotion` 开启时全部关闭。

### 3.4 字号与排版

| 用途 | 字号 / 字重 |
| --- | --- |
| 页面主标题（+ 贴纸） | 28 / 800 |
| 区块标题（`.st`） | 17 / 800，前置 10px 几何块 |
| 卡片标题 / 弹窗标题 | 16 / 700 |
| 正文、表格、表单、按钮 | 14 / 13（按钮 13 / 700） |
| 辅助说明、计数 | 12–13 / `ink-3` |
| KPI 大数字 | 34 / 800，等宽 |

字体栈：`MiSans, HarmonyOS Sans SC, PingFang SC, Microsoft YaHei UI, Segoe UI, system-ui`；数字一律 `tabular-nums`。

### 3.5 栅格与尺寸

标题栏 48 · 一级栏 78（项 60×62，图标 30）· 二级栏 236（条目高 40，子条目 34，分组标题 12px 字距 1px）· 主内容区内边距 `26px 30px 90px` · 卡片网格间距 16 · 页头下距 18 · 窗口 < 1000px：二级栏变为点一级后弹出的浮层；< 760px：一级栏只剩图标。

---

## 4. 分区详细方案

### 4.1 书库页（默认页）

```
页头   [标题 ○][一句话说明]        [🔍 搜索书名、作者、标签] [排序 ▾] [网格|列表|3D|爆炸] [⋯]
筛选条 (类型 ▾)(标签 ▾)(合集 ▾)(书源 ▾)(格式 ▾)  [× 连载中]
── 全部书籍才有 ──
▶ 继续阅读 · 在读 6 本                                   [全部 →]
[卡][卡][卡][卡][卡][卡]   ← 横向 304px 宽卡片条
▶ 全部书籍 · 按目录分组 · 30 本                           [平铺 / 分组]
[网格 / 列表 / 3D / 爆炸 四选一]
```

| 控件 | 规则 |
| --- | --- |
| 标题 | 当前二级条目名（全部书籍 / 标签 · xx / 书源 · xx）；副标题一句话：总数 / 体积 / 待确认类型数 |
| 搜索 | 页头唯一搜索框（`Ctrl/Cmd + K` 聚焦它）；删除侧栏与工具条的搜索 |
| 排序 | 一个下拉（现有 8 档），方向在菜单顶部切换 |
| 显示格式 | 四段分段（图标 + 文字），任何分组方式下都可切换 |
| **⋯ 菜单（不常用）** | 选择（批量操作）· 导入文件… · 全库搜索 · 重新扫描全部书源 · 书库体检（计数）· 管理书源 |
| 筛选条 | 五个下拉胶囊（类型 / 标签 / 合集 / 书源 / 格式），已选条件显示为可删除 token；**一行放不下时收进「更多筛选」** |
| 继续阅读条 | 仅「全部书籍」+ 网格 / 列表时出现；横向卡片 304px，含封面、书名、作者、页数、进度、第 x 页、「继续阅读」 |
| 分组 / 平铺 | 区块标题右侧切换（现有 `ShelfViewMode`） |

### 4.2 二级菜单细则

| 区 | 内容 | 规则 |
| --- | --- | --- |
| 浏览 | 全部书籍 1,284 · 漫画 · 小说 · 收藏 · 已归档 | 右侧计数等宽；选中 = c2 填充 + 描边 + 小硬投影 |
| 整理 | **标签**（树，可多级，右侧计数 9；底部「+ 新建标签」）· **合集**（树，手动 / 自动（按作者 / 按状态）；底部「+ 新建合集」） | 标签树沿用 `TagNode.parentId`；合集列表来自现有 `collections` |
| 来源 | 每个书源一项（本地 / SMB / WebDAV / FTP，右侧书数）· 管理书源 · 网络书库 | 书源条目带状态点（在线 / 扫描中 / 失败） |
| 维护 | 书库体检（红角标 = 待处理数） | — |

### 4.3 四种显示格式

| 格式 | 实现 | 状态 |
| --- | --- | --- |
| 网格 | 现有 `ShelfVirtualGrid` / `BookCard` | 保留；卡片改孟菲斯样式 |
| 列表 | `ShelfList` 升级为规范表格（书名 / 作者 / 分组 / 格式 / 页数 / 大小 / 最近阅读 / 进度 / 操作） | 改造 |
| 3D 书架 | three.js 真渲染，机位：平视（书脊成排）/ 封面流 | 新增，替代 `ShelfCoverFlow` + `ShelfSpine` |
| 爆炸书库 | 按维度（目录 / 标签 / 合集 / 作者 / 系列）聚合成「书堆」，拉近炸开 | 新增 |

**决策 D1**：现有 `coverflow` / `spine` 持久化值读取时迁移为 `shelf3d`；机位 `shelf3dCamera` 默认 `front`。

#### 4.3.1 网格
封面 2:3，左上角收藏心标，右上角格式标签，底部进度条；按目录分组时每组前有「分组标题行 + 数量」。

#### 4.3.2 列表
表头可点排序；数字列右对齐等宽；行高 44；进度列 60px 迷你条 + 百分比；> 300 行虚拟滚动。

#### 4.3.3 3D 书架
- 书按当前排序立在层板上，书脊宽 26–48 / 高 96–124（以书 id 哈希取值，确定性）；层板左侧立牌显示分组名与数量。
- 交互：滚轮 / 拖拽横向移动；`Ctrl + 滚轮` 缩放 0.6–2.5×；悬停抽出 12px 并出信息卡；单击打开；拖拽 > 4px 不算单击；`←/→` 移焦点、`Enter` 打开；右键书本菜单。
- 机位分段（右上角）：平视 / 封面流。封面流下 `←/→` 切换、`Enter` 打开、`Esc` 回书架。
- 克制：环境光 + 一盏方向光，无泛光 / 粒子 / 动态阴影。

#### 4.3.4 爆炸书库
- 页头下方一行「聚合维度」分段（目录 / 标签 / 合集 / 作者 / 系列）+ 全部展开 / 全部收起；默认跟随当前分组方式（`explodedGroupBy = 'auto'`）。
- 每组一个「书堆」：有机圆角 blob（按 id 哈希从 4 种圆角模板选），颜色取色板，中间显示数量，下方名称；堆按确定性螺旋布局不重叠，面积 ∝ √n。
- 交互：滚轮拉近 / 单击 = 炸开成单本（350ms 插值）；拖拽平移；单击堆 = 筛选；双击 = 进入；`Esc` 收起；搜索时不含匹配项的堆淡化到 15%。

#### 4.3.5 降级与性能预算
| 项 | 规则 |
| --- | --- |
| 降级触发 | 无 WebGL2 / 上下文丢失 2 次 / 连续 2 秒帧时间 > 40ms → 切回网格，一次性提示 |
| 无 WebGL 等价物 | 爆炸书库 → DOM 矩形树图（面积 = 书数，点击下钻，面包屑返回） |
| 预算 | 5,000 本实例化渲染帧 ≤ 16ms；绘制调用 < 200；纹理内存 ≤ 256MB |
| 首帧 | 3D 模块 `React.lazy`，默认格式仍是网格，`verify:perf` 启动预算不变 |
| 生命周期 | 离开书库或打开阅读器时卸载 Canvas；`frameloop="demand"` |

#### 4.3.6 技术要点
- 依赖 `three` + `@react-three/fiber`（不引入 drei）。
- 纯函数下沉 `packages/core/src/util/shelf3dLayout.ts` + `tools/verify-shelf3d.ts`（注册 `verify:shelf3d`）：`layoutShelf3d`、`layoutClusters`（黄金角螺旋）、`explodeOffset`、`treemap`；断言：确定性、无重叠、数量守恒、20,000 元素 < 50ms。
- 渲染：一个 `InstancedMesh`；书脊文字 `CanvasTexture` 图集；封面经 `window.reader.coverUrl(id)` 懒加载，LRU 512 张 / 256px；未到时用书名哈希纯色。
- DOM 钩子：`data-lp-shelf3d="ready|fallback|off"`、`data-lp-shelf3d-count`、`data-lp-shelf3d-focus`。

### 4.4 管理书源页（书库 → 来源 → 管理书源）

- 页头右侧两个按钮：「挂载本地目录」「挂载远程目录」（主）。
- 每个书源一张横向卡：类型图标圆片（颜色按类型）· 名称 · 类型与路径 · 状态标签（在线 / 扫描中 412 / 980 / 连接失败 · 重试）· 书数 · 上次扫描；操作：重新扫描 / 暂停 / 重试连接 · 修改 · 浏览 · ⋯（打开目录 / 重新扫描 / 修改 / 移除书源）。
- 末尾一张虚线「添加书源」卡（本地 / SMB / FTP / WebDAV）。
- 挂载弹窗：类型分段（本地 / SMB / FTP / WebDAV）+ 显示名称 / 服务器地址 / 共享名 / 用户名 / 密码 / 域；「将挂载到：…」提示；凭据只走 `credentialStore`（契约不变）。改到这些文件必跑 `verify:mount` + `qa:mount`。

### 4.5 网络书库页

- 左列：已添加的网络书库卡（Komga / Kavita / OPDS / LANraragi / Suwayomi，地址、规模、在线状态，「浏览目录」/ ⋯ 移除）；虚线「添加网络书库」卡 → 弹窗（类型胶囊 + 名称 / 地址 / 账号，「下载到」提示）。
- 右列：**下载队列**（排队中 / 下载中 % / 已暂停 / 失败 · 重试 / 已完成；行内 继续 / 暂停 / 移除；顶部显示「下载到：本地 · 我的书库」）。
- 页头右侧：「打开书库」「添加网络书库」。默认行为（下载目标、并发、在线优先、预缓存页数）在 `lib.net` 叶子。

### 4.6 续读页（一级「续读」）

| 二级 | 内容 |
| --- | --- |
| 在读 | 页头（搜索框）+ 大卡片网格（300px 起），每卡：封面、书名、作者、页数、几天前、进度、第 x / y 页、「继续阅读」 |
| 连续阅读队列 | 「队列范围」分段（仅同分组 / 整个队列）+ 清空队列；可拖拽排序列表（⠿ 序号 封面 标题 进度条 ▶ ×）。规则不变：**顺序在打开书那刻冻结**；范围默认在 `read.common` |
| 最近读完 | 同「在读」的卡片网格 |

### 4.7 笔记页（一级「笔记」）

- 页头：搜索书名 / 原文 / 笔记。
- 工具行：类型分段（全部 / 高亮 / 下划线 / 笔记 / 页批注）· 五色色条筛选 · 书籍下拉 · 章节下拉 · 「导出」。
- 列表卡：类型标签（色底）· 书名 · 页码 · 时间 · 原文引用（浅底）· 我的笔记；行内「跳到原文 / 编辑笔记 / 生成摘录卡」。点卡片跳到阅读器对应位置。
- **摘录卡**（二级 `card`）：顶部说明「选中文字 → 右键 → 生成摘录卡」；三张模板示意卡（底色不同）+ 保存 PNG / 复制图片。模板与尺寸在导出页配置。
- **导出到**（二级 `export`）四张卡：Notion（开关 / Token（密码框）/ 父页面 ID / 立即导出）· Obsidian（库目录 / 附原文链接 / 文件组织 / 导出）· Anki / Yomitan（格式 / 字段 / 导出）· 摘录卡模板（模板 / 尺寸 / 附书名页码 / 预览）。每次导出都询问目标，不静默上传。

### 4.8 统计页（一级「统计」）

| 二级 | 内容 |
| --- | --- |
| 概览 | 时间范围分段（7 / 30 / 365）；5 个 KPI 卡（今日阅读 / 累计阅读 / 连续阅读 / 已读完 / 标注与笔记）；阅读热力图（182 格，5 档色阶 `#F1E9D8 → #FF6B6B`）；每周时长柱状（14 根，本周高亮）；今日目标环 + 习惯三行；按类型分布条 + 「查看成就」；最近会话 + 「全部」 |
| 阅读目标 | KPI（今日 / 本周 / 连续达标）；每日目标滑杆（15–180 分钟）· 每周目标（1–20 小时）· 提醒开关 · 保存；本周打卡环 + 周一到周日圆点 |
| 成就 | 12 枚徽章网格，已解锁描边卡 + 对勾，未解锁降透明 |
| 阅读记录 | 会话表（日期 / 书名 / 时长 / 读了多少 / 设备），跨设备合并倒序 |

图表用原生 SVG / CSS Grid，不引入图表库。数据来自现有 `reading:stats` / `reading:goal`。

### 4.9 书库体检页（书库 → 维护）

- KPI：书目总数 / 待处理问题 / 元数据缺口 / 可释放空间。
- 页签分段：全部 / 疑似重复 / 文件缺失 / 不支持的文件 / 元数据缺口（带计数）。
- 每类一个区块：区块标题（几何图标）+「全选本组」；问题行：类型图标 · 缩略图 · 书名（重复组显示两本）· 原因 · 页数大小 · 行内动作（编辑信息 / 重新定位 / 标记为不支持 / 去补全 / 选择保留哪本 / 删除）。
- **默认只报告不删除**；「删除」仅重复组出现，红色 + 二次确认（说明删磁盘原文件不可恢复、默认保留每组第一本）。规则沿用 `health.ts`。

### 4.10 设置（一级「设置」）

#### 4.10.1 归并原则

- **相似的合并**：所有「让内容自己走 / 念出来 / 帮眼睛」的进 `read.*`；所有「要模型、要插件、要外部服务」的进 `smart.*`；所有「书从哪来、怎么识别、怎么对待磁盘文件」的进 `lib.*`；所有「本机数据放哪、怎么保、怎么锁」的进 `data.*`。
- **无关的分开**：朗读从「数据」栏拆出到 `read.audio`；AI 与词典拆成 `smart.ai` / `read.aids`；OPDS 服务端从「互操作」拆到 `lib.share`；笔记导出配置搬到「笔记 → 导出到」，设置里只留一个入口叶子 `smart.export`。
- **每个叶子一句话说明**，页内 1–3 张卡片，每卡 ≤ 5 个控件；实例操作（挂载、添加书库、编辑信息）不在设置里。
- 二级栏顶部有「搜索设置项」：按叶子名与控件标签过滤，点击直达并高亮 2 秒。
- 「非当前叶子不挂载」沿用（防 QA 假绿），`data-pane-key` 写叶子 id。

#### 4.10.2 设置树（5 组 28 叶子）

| 组（贴纸色） | 叶子 id | 页名 | 内容（← 现有来源） |
| --- | --- | --- | --- |
| 外观（coral） | `look.theme` | 主题与颜色 | 明暗（跟随系统 / 浅色 / 米黄**默认** / 深色 / 纯黑）· 主题色 10 色 · 阅读器跟随主题色 · 强调色用途 · 进度条用主题色 ← 现有主题 / `accentColor` |
| | `look.font` | 字体与语言 | 界面语言（← `LanguageSection`）· 阅读字体库（内置 / 已导入，导入 .ttf / .otf ← `FontLibrarySection`） |
| | `look.shelf` | 书库显示 | 默认视图 · 分组方式 · 卡片大小 50–200% · 记住各视图排序 · 封面清晰度 / 宽度上限 / 体积上限 · 远程第一页做封面 · 3D 画质 · 进入相机动画 |
| | `look.motion` | 动效 | 翻页动画默认（无 / 滑动 / 淡入 / 仿真）· 翻页粒子 · 减弱动效 `reduceMotion` · 书架进场 · 侧栏动画 |
| 阅读（sun） | `read.common` | 通用 | 跨本连续阅读范围 `continuousScope` · 读完自动接下一本 · 最后一本提示 · 自动记住位置 · 读完判定（自动 / 手动）· 读完保留 3 天 · 快捷键一览 |
| | `read.comic` | 漫画 | 方向（上下 / 左→右 / 右→左，rtl 数据层反转）· 单双页 · 首页单独 · 跨页拆分 · 页间距 / 中缝 · 纵向宽度 · 亮度 · 暖色 · 自动翻页间隔 |
| | `read.novel` | 小说 | 滚动 / 分页 · 横排 / 竖排 · 分页单双页 · 阅读方式 · 字号 · 正文字体 · 主题（浅 / 米黄 / 护眼绿 / 深色）· 行距 · 页边距 · 对齐 · 翻页动画 · 自动滚动间隔 |
| | `read.pdf` | PDF | 默认缩放 · 记住每文档缩放 · 多标签页 · 批注颜色 · 打开时显示批注列表 · PDF 工具入口 |
| | `read.audio` | 朗读与有声 | 朗读方式（系统 / 本地音频 / 在线合成）· 音色 · 语速 0.5–3× · 有声轨自动关联与列表 ← `TtsSettingsSection` / `AudioHub` |
| | `read.auto` | 自动阅读 | 启用（F5）· 滚动间隔 · 到底自动下一章；提示：只有 ttb 有跨本无缝切书 |
| | `read.aids` | 辅助阅读 | 划词查词 · 划词翻译（需 AI）· 本地词典目录（StarDict / MDX，离线）· 仿生阅读 · 段落聚焦 · 阅读标尺 ← `AiDictionarySection` 词典部分 + 按书偏好默认值 |
| | `read.rules` | 文本与目录规则 | 替换净化（全局 / 仅本书，正则）· 章节识别规则 · 目录名识别（书名 / 作者 / 卷号）· 保存并重新扫描 ← `ReaderTextRulesSection` + `folderNamePattern` |
| 智能与扩展（sky） | `smart.ai` | AI 助手 | 接口协议（OpenAI 兼容 / Anthropic / Ollama）· 地址 · 模型 · API Key（`credentialStore`）· 启用 · 发送前询问 · 批量翻译预算 ← AI 部分 |
| | `smart.img` | 图像增强 | 启用 · 算法 / AI 增强 · 放大 · 降噪 · 效果对照 ← `ImageEnhanceSettings` |
| | `smart.ocr` | 文字识别 | 启用漫画 OCR · 识别语言 · 识别后自动翻译气泡（需 AI） |
| | `smart.plugins` | 插件 | 已安装列表（类型 / 版本 / 开关 / 设置 / 权限）· 九项权限 · 打开目录 / 重新加载 ← `PluginSettingsSection` |
| | `smart.export` | 笔记导出 | 一个入口：前往「笔记 → 导出到」 |
| 书库（mint） | `lib.scan` | 扫描与分类 | 自动识别漫画 / 小说 · 存疑先进「待确认」· 分类器版本 · 全部重新扫描；提示挂载在「书库 → 管理书源」 |
| | `lib.net` | 网络书库 | 下载到 · 同时下载数 · 下载后自动扫描 · 在线优先 · 预缓存页数 |
| | `lib.share` | 共享服务 | 只读 OPDS 服务端：启用 · 绑定地址 · 端口 · 用户名 · 口令 · 启动 ← `InteropSettingsSection` |
| | `lib.files` | 文件操作 | 删除连原文件 · 批量删除二次确认 · 移动限同挂载点 · 拖拽导入目标 · 保留压缩包 ← `verify:fileops` 对应设置 |
| 数据与安全（lilac） | `data.loc` | 数据位置 | 当前位置 · 搬回程序目录 · 更换（只改指针不删旧目录）← `DataSection` |
| | `data.cache` | 缓存 | 封面缓存 / 远程第一页缓存（可再生）· 数据库（不可删）· 缓存目录 ← `CacheSection` |
| | `data.backup` | 备份与恢复 | 快照列表（恢复 / 下载 / 删除）· 立即备份 · 上传快照 · 本地保留份数 ← `BackupSection` |
| | `data.sync` | 多设备同步 | WebDAV 开关与账号 · 同步哪些（进度 / 书签 / 标注 / 记录 / 偏好）· 启动后同步 · 立即同步 / 测试 ← `SyncSection` |
| | `data.lock` | 应用锁 | 启动 PIN 锁 · 修改 PIN · 立即锁定 · 关闭 ← `AppLockSection` |
| | `data.logs` | 运行日志 | 只看警告 / 错误 · 自动刷新 · 日志窗 · 导出 / 打开目录 / 清空 ← `LogSection` |
| | `data.about` | 关于 | 版本 · schema · 分类器 · 移动端说明 · 快捷键一览 · 检查更新 |

叶子页结构：面包屑「设置 › 组 › 叶子」→ 页头（页名 + 一句话）→ 卡片（卡片标题 17px 前置几何块）→ 行（左标签 + 说明，右控件）。**不再有页头「全部重扫」**。

### 4.11 阅读器

#### 4.11.1 三态

| 状态 | 触发 | 表现 |
| --- | --- | --- |
| 沉浸 | 打开书；或点画面中央 | 无工具栏，画布铺满 |
| 工具态 | 点画面中央（沿用中间 40% 点击分区） | 顶栏 48 + 底栏 48 **占据预留带**，画布上下各让出一条，不遮挡 |
| 面板态 | 工具态下点顶栏「目录 / Aa / 工具」或「⋯」菜单里的面板项 | 左或右停靠面板 320px，画布收窄；**同一时刻最多一个面板** |

规则：只能 沉浸 ↔ 工具态 ↔ 面板态；`Esc` 逐层退出；切换时**当前页必须保持可见**（横向翻页沿用「铺窗口 → 写 scrollLeft → 校验重试」落位，纵向保持当前页锚点）；有面板时点画面只收面板不翻页。

#### 4.11.2 顶栏（固定槽位，三种格式一致）

```
[‹] 书名 · 第 12 / 186 页 · 已读 6%                         [⚑] | [☰ 目录] [Aa] [⋯]
                                                              漫画 / 小说            PDF：[⚒ 工具] [⋯]
```

| 槽位 | 内容 |
| --- | --- |
| 左 | 返回书架；书名 + 页码 / 章节 + 百分比 |
| 右组 | 书签当前页（B）· 目录面板开关（`T`）· 显示面板开关 `Aa`（小说 / 漫画）；PDF 为「工具」开关（`crop` 图标）· **⋯ 更多** |

顶栏只有 4–5 个按钮，**不再放方向三段、自动阅读胶囊、布局、增强、搜索、AI 等图标**，这些全部进面板或「⋯」。

#### 4.11.3 「⋯ 更多」菜单（按格式）

| 格式 | 常用（前 4 项） | 更多 |
| --- | --- | --- |
| 漫画 | 书内搜索（左面板）· 标注与笔记（左面板）· 书签当前页 · 全屏 | 文字识别（右）· 图像增强（右）· 生成摘录卡 · AI 助手（右）· 批量翻译（右） |
| 小说 | 书内搜索 · 标注与笔记 · 书签当前页 · 全屏 | 朗读（右）· 词典（右）· AI 助手（右）· 生成摘录卡 · 章节思维导图（右）· 批量翻译（右）· 导出到 Anki |
| PDF | 标注与批注（右）· 书签当前页 · 全屏 · 整理页面（右） | 工作流 合并 / 拆分（右）· AI 助手（右）· 生成摘录卡 |

每项右侧标注停靠位置（左 / 右），底部固定一项「阅读设置 → 对应叶子」。菜单宽 240，点外部或 `Esc` 关闭。

#### 4.11.4 底栏

`[‹] 12 / 186 ━━━●━━━━━ [›]  (小说：▶ 朗读)  [− 100% +]  提示：点击画面显隐工具栏`

- 进度条可拖动跳页；书签刻度 + 章节刻度。
- 缩放步长沿用契约：按钮 10%，滚轮 / 方向键 1%。
- 小说多一个「朗读」按钮（打开右面板 `tts`）。
- 底栏只有导航 / 进度 / 朗读 / 缩放，**没有**自动阅读、方向、搜索等图标；自动阅读 = `F5`，或在 `read.auto` 开启后底栏进度条左侧出现 ▶ / ⏸ 一枚按钮（仅 ttb）。

#### 4.11.5 左面板（导航，页签：目录 / 缩略图 / 书签 / 标注 / 搜索）

| 页签 | 内容 |
| --- | --- |
| 目录 | 卷分组折叠；章号 + 标题 + 页数；当前章 c2 填充并自动滚到可见；多卷缩进 |
| 缩略图 | 4 列网格，当前页高亮；按需解码（漫画 / PDF 新增能力） |
| 书签 | 列表（页码 + 摘要 + 删除） |
| 标注 | 本书的高亮 / 批注列表，点击跳转 |
| 搜索 | 输入框 + 命中数 + 命中列表（`Enter` 下一处）← 现有 `NovelSearchPanel` / PDF 搜索 |
| 底部 | 阅读进度 % · 已读 x / y |

#### 4.11.6 右面板（工具 / 显示）

页签随格式：

| 格式 | 页签 |
| --- | --- |
| 漫画 | 显示（方向 / 版式 / 画面）· 识别（OCR）· 增强 |
| 小说 | 显示（字体 / 排版 / 主题 / 翻页）· AI · 词典 · 朗读；从「⋯」打开时追加 导图 / 翻译 页签 |
| PDF | 显示（显示 / 批注 / 工具）· 批注 · 整理 · 工作流 |

「显示」子页签：

- 漫画：方向（三段）｜宽度 · 单双页 · 中缝 · 页间距 · 首页单独 · 跨页拆分｜亮度 · 暖色 · 图像增强入口 · 文字识别入口
- 小说：字号预设 + 滑杆 · 字体 · 字体库｜横竖排 · 行距 · 页边距 · 对齐 · 单双页｜主题｜滚动 / 分页 · 翻页动画 · 自动滚动间隔。底部：`仅对这本书生效` 开关 + 「设为默认」（写按书偏好 `preferences.ts` / 写全局）
- PDF：缩放 · 多标签页 · 显示批注列表｜批注颜色｜整理页面入口 · 工作流入口

其它右面板内容沿用现有组件：`AiPanel`（问答 / 摘要 / 翻译，未启用显示「AI 未开启」）、`DictionaryPanel`（离线）、`AudioHub`（语速 / 音色 / 开始 / 暂停）、`ComicOcrDialog`（语言 / 翻译气泡 / 结果列表）、`ImageEnhanceSettings`、`MindMapDialog`（结构图 + 复制 Markdown / 下载 .md）、`BatchTranslateDialog`（范围 / 章节进度 / 预算提示）、PDF 整理（缩略图拖拽 / 旋转 / 拆分 / 保存副本）、工作流（合并 / 拆分 / 导出选中页 / 压缩 / 覆盖开关）。

右面板右上角「固定」图钉：固定后回到沉浸态仍保留；默认不固定。

### 4.12 弹窗、菜单、反馈

- **弹窗**只用于确认破坏性操作与表单：编辑信息（书名 / 作者 / 系列合集 / 卷号 / 类型胶囊 / 阅读状态 / 评分 / 标签 / 路径）、挂载书源、添加网络书库、新建标签、新建合集（名称 / 收集方式 / 上级）、确认删除。顶部色带 + 标题 + 关闭；底部 取消 / 主按钮右对齐，危险按钮在左。
- **菜单**（⋯ / 筛选胶囊 / 书本右键）：宽 240（导览 300），纸白描边 + 硬投影，分组小标题，项 = 图标 + 文字 + 右侧说明；点外部 / `Esc` 关闭；自动避开视口边缘。
- **书本菜单**：打开 · 编辑信息 · 收藏 ─ 改判为漫画 / 小说 · 移动到… · 换一张封面… ─ 归档 · 删除…（→ 确认弹窗）。
- Toast 右下 3.5 秒；错误用 c1，仅用于语义。空状态 / 错误态都有文案 + 一个下一步按钮。

---

## 5. 常用 / 不常用分层表（验收对照）

| 页面 | 一级露出（常用） | 收进「⋯」或二级（不常用） |
| --- | --- | --- |
| 书库 | 搜索 · 排序 · 四格式 · 五个筛选 · 继续 / 分组切换 | 选择 · 导入文件 · 全库搜索 · 重新扫描全部 · 体检 · 管理书源 |
| 书库二级 | 全部 / 漫画 / 小说 / 收藏 | 标签树 / 合集树（折叠）· 书源列表 · 管理书源 · 网络书库 · 体检 |
| 续读 | 在读卡片（直接打开） | 队列调整 · 最近读完 |
| 笔记 | 类型分段 · 颜色 · 书 / 章 · 导出 | 摘录卡模板 · 导出目标配置 |
| 统计 | 概览 | 目标编辑 · 成就 · 阅读记录 |
| 设置 | 5 组（当前组展开） | 28 叶子（非当前组折叠）· 叶子内「更多」卡片 |
| 阅读器顶栏 | 返回 · 书签 · 目录 · Aa / 工具 | ⋯ 菜单内全部工具 |
| 阅读器底栏 | 上/下一页 · 进度 · 缩放 ·（小说）朗读 | 自动阅读（F5 / 设置） |
| 右面板 | 显示 | AI · 词典 · 朗读 · 识别 · 增强 · 导图 · 翻译 · 整理 · 工作流 |

---

## 6. 标准化设计规范（管理页严格执行）

1. **间距**：4 / 8 / 12 / 16 / 18 / 24 / 30；页面左右 30，卡片内 18–24，卡片间距 16，行间距 16，图标与文字 8。
2. **一个入口 + 状态可读**：同类图标按钮 > 3 个合并为「入口 + 菜单」；工具态 / 面板态 / 降级都要能在 DOM 上读到。
3. **让位不遮挡**：边看边调的控件一律停靠挤压，不盖内容；只有「看完即走」的确认框 / 菜单才浮层。
4. **色彩克制**：强调色只用于 选中态 / 贴纸 / 一个主 KPI / 语义状态；卡片内部大面积纸白。
5. **表格**：表头 36px / 500；行高 44；数字右对齐等宽；操作列固定右。
6. **键盘与焦点**：全部可聚焦；焦点环 2px `ink`；`Esc` 只关最上层。

---

## 7. 实施交接

### 7.1 路由与状态模型

```ts
// store/slices/route.ts
export type SettingsLeafId =
  | 'look.theme' | 'look.font' | 'look.shelf' | 'look.motion'
  | 'read.common' | 'read.comic' | 'read.novel' | 'read.pdf' | 'read.audio' | 'read.auto' | 'read.aids' | 'read.rules'
  | 'smart.ai' | 'smart.img' | 'smart.ocr' | 'smart.plugins' | 'smart.export'
  | 'lib.scan' | 'lib.net' | 'lib.share' | 'lib.files'
  | 'data.loc' | 'data.cache' | 'data.backup' | 'data.sync' | 'data.lock' | 'data.logs' | 'data.about'

export type Rail = 'library' | 'continue' | 'notes' | 'stats' | 'settings'

export type Route =
  | { name: 'library'; scope: LibraryScope }            // 书库页 / 管理书源 / 网络书库 / 体检 由 scope.kind 区分
  | { name: 'continue'; view: 'reading' | 'queue' | 'done' }
  | { name: 'notes'; view: 'all' | 'highlight' | 'note' | 'pageNote' | 'card' | 'export' }
  | { name: 'stats'; view: 'overview' | 'goals' | 'achievements' | 'sessions' }
  | { name: 'settings'; leaf: SettingsLeafId }
  | { name: 'reader'; bookId: string }

export type LibraryScope =
  | { kind: 'all' | 'comic' | 'novel' | 'favorites' | 'archived' }
  | { kind: 'tag' | 'collection' | 'source'; id: string }
  | { kind: 'sources' | 'netcat' | 'health' }           // 三个管理页
```

- 兼容：旧的 `pushRoute({ name: 'settings', section: 'stats' | 'health' })` 在 `pushRoute` 内映射为 `stats` / `library(scope=health)`；旧的 `appearance.* / reading.* / plugins.* / sources.* / data.*` 叶子 id 用一张迁移表映射到新 id，改完调用点后删除。
- 新增 slice `libraryScope`：现有 `currentSourceId` / `activeTag` / `onlyFavorites` / `showArchived` / `shelfKind` 改为由它派生（保留字段名，写入入口只有一个）。删除 `lp:shelf-search` / `lp:shelf-filter` 自定义事件。
- 新增 slice `readerChrome`：

```ts
type ReaderChrome = {
  state: 'immersive' | 'tools' | 'panel'
  panel: null
    | { side: 'left'; tab: 'toc' | 'thumbs' | 'bookmarks' | 'annotations' | 'search' }
    | { side: 'right'; tab: 'display' | 'ai' | 'dictionary' | 'tts' | 'ocr' | 'enhance' | 'mindmap' | 'translate' | 'pdfNotes' | 'pdfOrganize' | 'pdfFlow'; dispTab?: number }
  pinned: boolean
}
```

把 `ReaderShell` 的 `chrome / comicLayoutOpen / enhanceOpen` 与 `NovelReader` 的 `settingsOpen / annotationsOpen / tocOpen / searchOpen` 等本地状态迁入；`viewForRoute`、`ViewMode` 不变。

### 7.2 视觉基座（先做，所有页面跟随）

| 位置 | 做什么 |
| --- | --- |
| `tailwind.config` | `theme.extend.colors` 增加第 3.1 节令牌；`boxShadow` 增加 `hard` / `hard-sm` / `hard-lg`；`borderRadius` 保持默认值但约定使用集合 |
| 全局 CSS | `:root` 变量（含深色 / 米黄映射，跟随现有明暗枚举）；`[data-theme]` 切换只换中性色；一级栏点阵与主内容区底纹用 `data:image/svg+xml`，写成两个 utility class（`.bg-dots`、`.bg-confetti`），禁止在组件内手写 |
| 基础组件 | `Button`（pri / y / m / b / r / sm）、`Segmented`、`Toggle`、`Slider`、`Chip`、`Token`、`Card`、`IconButton`、`Popover`（硬投影 + 避边）、`Modal`（色带 + 底栏）各一个，放 `src/ui/`；页面只组合 |
| 图标 | 沿用 Lucide；一级栏五个图标固定 `book / play / note / chart / sliders` |
| 阅读器 | 只换顶底栏与面板外壳样式，画布样式不动 |

### 7.3 组件映射（改哪里）

| 新组件 / 文件 | 来源 | 说明 |
| --- | --- | --- |
| `features/shell/AppTitleBar.tsx`（重写） | 现有 | 只留 logo / 名称 / 拖拽区 / 窗口按钮；删除搜索、前进后退、统计 / 体检菜单 |
| `features/shell/AppRail.tsx` + `AppSubSidebar.tsx` | 拆 `AppSidebar.tsx` | 一级 5 项；二级按 `route.name` 渲染五套：`LibrarySub` / `ContinueSub` / `NotesSub` / `StatsSub` / `SettingsTree` |
| `features/library/sub/TagTreeNav.tsx`、`CollectionNav.tsx`、`SourcesNav.tsx` | `AppSidebar.tsx` 相关段、`TagPanel.tsx`、`CollectionPanel.tsx`、`SourceSidebar` | 树形导航；`TagPanel` / `CollectionPanel` 的编辑功能保留为弹窗 |
| `features/library/LibraryHeader.tsx`（重写）+ `LibraryFilterBar.tsx` | `LibraryHeader.tsx`、`Toolbar.tsx` | 页头 4 控件 + ⋯ 菜单；单行筛选条；删除 `Toolbar.tsx` |
| `features/library/ContinueStrip.tsx` | 新增 | 「继续阅读」横向卡片条（复用续读卡片） |
| `features/library/ShelfList.tsx` | 现有 | 规范表格 |
| `features/library/shelf3d/*`、`packages/core/src/util/shelf3dLayout.ts`、`tools/verify-shelf3d.ts` | 新增 | 3D 书架 / 爆炸书库 / 矩形树图降级 |
| `screens/ContinueScreen.tsx` | 新增 | 在读 / 队列（拖拽排序复用现有队列逻辑）/ 读完 |
| `screens/NotesScreen.tsx` + `NotesExportScreen.tsx` | `AnnotationsDialog.tsx`、`ExcerptCardDialog.tsx`、`AnkiExportDialog.tsx`、`InteropSettingsSection` 导出部分 | 升为页面；导出配置从设置搬来 |
| `screens/StatsScreen.tsx` | `components/ReadingStatsDialog.tsx` | 升为页面，四视图；`variant="page"` 分支移除 |
| `screens/HealthScreen.tsx` | `components/LibraryHealthDialog.tsx` | 升为页面；KPI + 页签 + 分组列表 |
| `screens/SourcesScreen.tsx`、`NetcatScreen.tsx` | `SettingsView` 的 `renderSources()`、`CatalogDialog.tsx`、`RemoteMountDialog.tsx` | 升为页面；弹窗复用 |
| `SettingsView.tsx`（壳）+ `components/settings/SettingsTree.tsx` + `SettingsLeafPage.tsx` | `SettingsView.tsx`、`SettingsDock.tsx` | 壳只管树 + 叶子；现有 Section 组件原样挂入叶子（只搬位置） |
| `features/reader-shell/ReaderTopBar.tsx`、`ReaderBottomBar.tsx`、`ReaderPanelHost.tsx`、`ReaderMoreMenu.tsx` | `ReaderShell.tsx` L1176–L1881、`NovelReaderChrome.tsx` | 三种阅读器共用外壳；面板宿主按 `readerChrome.panel` 挂载 |
| `reader/novel/NovelToc.tsx`、`reader/shared/*Panel` | 现有 | 作为左 / 右面板内容挂入 `ReaderPanelHost` |
| `components/BookMenu.tsx`（书本菜单）、`EditBookDialog` | 现有书本菜单 + `BookInfoDialog` | 菜单样式统一 |

### 7.4 设置项变更（五处一起改：`AppSettingsPayload` → IPC 白名单 → `settingsStore` 清洗 → store 初值与 `load()` → 控件）

| 设置项 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `directoryLayout` | 扩展枚举 | `'grid'` | 新增 `'shelf3d'`、`'exploded'`；读取时把 `coverflow` / `spine` 迁移为 `shelf3d` |
| `shelf3dCamera` | `'front' \| 'flow'` | `'front'` | 3D 书架机位 |
| `shelf3dQuality` | `'low' \| 'medium' \| 'high'` | `'medium'` | 纹理尺寸与每帧纹理加载数 |
| `explodedGroupBy` | `'auto' \| 'directory' \| 'tag' \| 'collection' \| 'author' \| 'series'` | `'auto'` | 爆炸书库聚合维度 |
| `readerFollowAccent` | `boolean` | `true` | 阅读器是否跟随主题色（`look.theme`） |

每项在 `verify:store`（清洗与夹紧）与 `verify:shelf`（旧值迁移）补断言。

### 7.5 DOM 验收钩子（只读）

| 钩子 | 取值 |
| --- | --- |
| `data-rail` | `library` / `continue` / `notes` / `stats` / `settings` |
| `data-sub-item` | 书库：`all` / `comic` / `novel` / `favorites` / `archived` / `tag:<id>` / `collection:<id>` / `source:<id>` / `sources` / `netcat` / `health`；续读：`reading` / `queue` / `done`；笔记：`all` / `highlight` / `note` / `pageNote` / `card` / `export`；统计：`overview` / `goals` / `achievements` / `sessions`；设置：叶子 id |
| `data-pane-key` | 设置叶子 id |
| `data-lp-shelf-format` | `grid` / `list` / `shelf3d` / `exploded` |
| `data-lp-shelf3d` | `ready` / `fallback` / `off` |
| `data-lp-reader-chrome` | `immersive` / `tools` / `panel` |
| `data-lp-reader-panel` | `none` 或 `left:toc` / `left:thumbs` / `left:bookmarks` / `left:annotations` / `left:search` / `right:display` / `right:ai` / `right:dictionary` / `right:tts` / `right:ocr` / `right:enhance` / `right:mindmap` / `right:translate` / `right:pdfNotes` / `right:pdfOrganize` / `right:pdfFlow` |
| `data-lp-menu` | 当前打开的菜单名（`libmore` / `rdmore` / `book` / `filter`…），同一时刻最多一个 |

现有 `data-testid` 保留原名（`reader-zoom-increase`、`comic-direction-inline-*`、`pdf-panel-toggle` 等），只是搬到新容器。

### 7.6 文案（i18n）

- 新增与改名的全部文案走 `apps/desktop/src/shared/i18n`，四份语言包（`en` / `zh-Hans` / `zh-Hant` / `ja`）一起补，跑 `npm run verify:i18n`。
- 对外文案：「挂载源」统一改为「书源」（键名 `sources.*` 不改）；「连续阅读」统一为「续读」。
- 本文所有页面名、控件名即中文初稿；原型里每张卡片的说明句可直接作 `help` 文案。

### 7.7 快捷键（变化部分）

| 键 | 作用 | 范围 |
| --- | --- | --- |
| `Ctrl/Cmd + K` | 聚焦**当前页面**的搜索框（书库 / 续读 / 笔记 / 统计记录 / 设置搜索） | 全局（语义从「标题栏搜索」改为「当前页搜索」） |
| `Ctrl/Cmd + ,` | 打开设置（上次所在叶子） | 全局（新增） |
| `Alt + 1…5` | 切换一级 | 全局（新增） |
| `T` | 左面板 目录 | 阅读器（新增） |
| `A` | 右面板 显示 | 阅读器（新增；与现有键位冲突时以现有为准并登记） |
| `B` | 书签当前页 | 阅读器（现有） |
| `F5` | 自动阅读开关 | 阅读器（现有） |
| `Esc` | 菜单 → 面板 → 沉浸 → 退出阅读器 | 阅读器（现有语义） |
| `←/→`、`Enter` | 3D 书架焦点移动 / 打开 | 书库 3D 格式 |

### 7.8 需要同步更新的文档与契约

- `AGENTS.md` §5「设置页 dock 五栏固定顺序」一行改为：「一级 5 项固定顺序 书库 → 续读 → 笔记 → 统计 → 设置；设置 5 组 28 叶子（id 见本文 4.10.2）；非当前二级 / 叶子不挂载」。
- `docs/architecture.md` §2（`App.tsx` / `SettingsView.tsx` / `reader/` / `screens/`）与 §5 契约表。
- `components/SettingsDock.tsx` 顶部关于栏目顺序的注释。
- `CHANGELOG.md`：按阶段记录（顶栏瘦身、孟菲斯视觉、统计 / 体检 / 笔记升为页面、「挂载源 → 书源」改名、设置重组）。

### 7.9 测试与验收

**必跑现有闸门**（逐条，不跑复合 `npm run verify`）：`typecheck`、`verify:i18n`、`verify:store`、`verify:shelf`、`verify:reading`、`verify:direction`、`verify:perf`（先 `build`，关闭运行中的 Lumenprism）、`qa6:small`、`qa:startup`；改到远程挂载相关文件加 `verify:mount` + `qa:mount`；改到文件操作加 `verify:fileops`。
**新增**：`verify:shelf3d`。

**需同步修改的现有测试**：
- `qa-harness6` O-3b / O-3c：设置页断言从「一级栏」改为「组 + 叶子」，`openSettingsPane(wc, key)` 接受新叶子 id。
- 依赖 `stats-open` / `health-open` / `open-annotations` 的用例：改为点一级 + 二级条目。
- 依赖 `layout-toggle`、`shelf-size-slider` / `shelf-size-control` 的用例：改为页头新容器。
- 书架搜索用例：输入框改为书库页头。
- 标题栏 `Ctrl+K` 用例：断言目标改为当前页搜索框。

**新增验收清单**（真 Electron）：
1. 框架：标题栏只有 logo / 名称 / 窗口按钮；每个功能入口在 DOM 中只出现一次；`data-rail` / `data-sub-item` 与路由一致；窗口 1000px 时二级栏为浮层。
2. 书库：窗口 1000px 时页头 + 筛选条总高 ≤ 96px 且不换行；四格式两两切换后排序与筛选保持；「⋯」菜单同一时刻最多一个（`data-lp-menu` 唯一）。
3. 3D：无 WebGL 自动降级并只提示一次；5,000 本帧时间 ≤ 16ms；打开阅读器后 Canvas 已卸载。
4. 爆炸书库：切换维度后堆数 = 分组数；搜索后不匹配堆 15%；`Esc` 收起。
5. 设置：28 叶子都能到达；非当前叶子不在 DOM；旧叶子 id 与旧 `coverflow` / `spine` 值加载后已迁移。
6. 阅读器：三种格式下进入工具态后视口顶部那一页仍可见；同一时刻 DOM 中最多一个面板；面板开 / 关后页码不变；`Esc` 逐层退出；窗口 800px 时顶栏槽位无重叠（`getBoundingClientRect` 两两不相交）。
7. 独立页面：从一级进入续读 / 笔记 / 统计 / 体检 / 书源 / 网络书库，`route.name` 与 `scope.kind` 正确，返回键回到进入前页面。
8. 视觉：卡片 / 按钮 / 输入描边均为 2px 实线；投影无模糊（`box-shadow` 不含非零 blur）；阅读画布区域无 `background-image`；深色模式下描边与投影颜色随 `ink` 切换（截图对照）。

### 7.10 分期计划

| 阶段 | 内容 | 完成标志 |
| --- | --- | --- |
| **P0 视觉基座 + 框架** | 令牌与全局样式；`src/ui/*`；标题栏瘦身；`AppRail` / `AppSubSidebar`；路由扩为 5 一级 + `libraryScope`；书库页头与筛选条合并；删除重复入口与自定义事件 | 清单 1、2（非 3D）、8 通过；`qa6:small` 绿 |
| **P1 页面 + 设置树** | 续读 / 笔记（含导出）/ 统计（四视图）/ 体检 / 管理书源 / 网络书库 升为页面；设置改为 5 组 28 叶子（只搬位置，拆分朗读 / AI 与词典 / OPDS 三处）；叶子 id 迁移表 | 清单 5、7 通过；`verify:i18n` / `verify:store` / `verify:mount` 绿 |
| **P2 阅读器** | 三态模型；共用顶栏 / 底栏；`ReaderPanelHost`；左面板五页签（含漫画 / PDF 缩略图）；右面板各工具；⋯ 菜单；书本菜单 | 清单 6 通过；`qa:pdf`、`qa:gestures`、`qa:vertical`、`qa:pdf-workflow` 绿 |
| **P3 3D** | `shelf3dLayout` + `verify:shelf3d`；3D 书架；爆炸书库；矩形树图降级；设置项与迁移 | 清单 2（3D）、3、4、5（迁移）通过；`verify:perf` 启动预算不变 |

每阶段结束 `npm run dist:dir` 并给出 `dist\win-unpacked\Lumenprism.exe`（打包前先 `taskkill /F /IM Lumenprism.exe`）。

### 7.11 风险与对策

| 风险 | 对策 |
| --- | --- |
| 孟菲斯风格在深色 / 低分屏上描边过重 | 深色模式描边用 `ink`（浅色）且 2px 不变；在 `look.theme` 保留「减弱装饰」开关（关闭底纹与贴纸，描边与投影保留） |
| 装饰过量重新变得「费眼」 | 3.3 节硬规则 + 清单 8 自动化断言；任何新增底纹 / 贴纸必须登记到 3.3 |
| 面板开 / 关导致横向翻页器丢页 | 沿用落位流程并接入 resize 路径；清单 6「页码不变」钉住 |
| 工具态让位后纵向滚动跳动 | 以切换前视口顶部那一页为锚点重设 `scrollTop` |
| 设置搬迁导致「改了不生效」 | 每个叶子搬迁后跑对应 QA；新增设置项严格五处一起改 |
| 叶子 id 迁移遗漏 | 迁移表集中在 `route.ts` 一处；`grep` 旧 id 为零后删表 |
| three 使首屏变慢 | 懒加载；默认格式网格；`verify:perf` 预算不变 |
| 测试假绿 | 坚持「非当前栏 / 叶子不挂载」；helper 显式检查 `__error__` |
| 3D 卡顿 | 降级规则 + 画质档 + `frameloop="demand"` |

---

## 8. 本次设计能力提升点

1. **把「常用 / 不常用」做成结构而不是感觉**：第 5 章的分层表是验收依据——每个页面顶部露出 ≤ 5 个控件，其余进「⋯」；菜单同一时刻只有一个，所以永远不会叠层。
2. **视觉先立基座再画页面**：孟菲斯令牌 + 10 个基础组件先行（P0），页面只组合；装饰被限制在两个区域并由清单 8 断言，避免「好看但费眼」。
3. **设置按动词归并**：看的（`read`）、要模型的（`smart`）、书从哪来（`lib`）、本机数据（`data`）、长什么样（`look`）——每个叶子一句话说清，找设置不再靠记忆位置。

