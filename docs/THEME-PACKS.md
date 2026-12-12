# 主题插件 v4：主题是「整套风格」，不是「换颜色」

> 颜色归「主题色」（外观里的 accent 预设）。插件里的主题负责其余全部：
> **图标集、字体、造型（圆角 / 描边 / 阴影）、字形档、阅读器菜单结构、统计页结构。**
> 默认仍是内置孟菲斯风格，一根手指都不许动它。

## 1. 契约（已落地，勿改签名）

`apps/desktop/src/shared/pluginApi/theme.ts`：

```ts
interface PluginTheme {
  id: string
  name: LocalizedText
  description?: LocalizedText
  base: 'light' | 'dark' | 'black'
  decor?: 'memphis' | 'none'
  tokens: Partial<Record<ThemeTokenName, string>>   // 颜色令牌（RGB 三元组）
  style?: {
    iconSet?: 'memphis' | 'cyber' | 'clay' | 'y2k' | 'brutal'
    fontSans?: string      // CSS font-family，manifest 已清洗（只收字体名与通用族）
    fontMono?: string
    fontDisplay?: string
    radius?: 'round' | 'sharp' | 'clay' | 'bubble' | 'square'
    border?: 'thick' | 'thin' | 'none' | 'gloss' | 'bold'
    shadow?: 'hard' | 'glow' | 'flat' | 'clay' | 'gloss' | 'sticker'
    typeScale?: 'default' | 'wide' | 'heavy'   // 唯一一个「字」的窄字段：字距 / 字重
  }
  layout?: {
    readerMenu?: 'classic' | 'hud'
    stats?: 'cards' | 'terminal'
  }
}
```

设计原则：**插件不碰 DOM、不塞脚本、不改宿主代码、不塞图片**。它只能在宿主**已经实现好**的
若干套变体里点名。新增一套变体 = 宿主加一个实现 + 在上面这份白名单里加一个名字。
写错 / 写了宿主没实现的档位一律「当没写」，回落内置孟菲斯（`normalizeThemeStyle` /
`normalizeThemeLayout` 已实现）。

五套造型的语义分工（命名就是「这套造型的整体语气」，不是单个属性）：

| 档位 | 含义 | 谁在用 |
| --- | --- | --- |
| `radius: round / sharp / clay / bubble / square` | 圆润卡片 / 近直角 / **黏土**（比 round 更圆，并把标题字号放大一档）/ **Y2K 气泡**（card 34px，比黏土再大一档）/ **粗野**（2px 近直角） | 内置 / 赛博 / 黏土 / Y2K / 粗野 |
| `border: thick / thin / none / gloss / bold` | 2px 硬描边 / 1px 细线 / **不要描边**（黏土靠阴影分界）/ **Y2K 亮暗边**（左上亮、右下暗，不用纯黑实描边）/ **粗野硬边**（2.5px，浅色纯黑、深色纸白） | 内置 / 赛博 / 黏土 / Y2K / 粗野 |
| `shadow: hard / glow / flat / clay / gloss / sticker` | 纸白硬投影 / 霓虹辉光 / 无投影 / **黏土内外双阴影** / **Y2K 电镀**（冷色柔和外投影 + 内高光 + 内暗部 + 主面斜向亮面渐层）/ **粗野贴纸**（右下实心偏移块，无模糊，hover 位移） | 内置 / 赛博 / 赛博 / 黏土 / Y2K / 粗野 |
| `iconSet: memphis / cyber / clay / y2k / brutal` | 细线圆头 1.5 / 方头折线 1.25 / 圆胖气泡 2 / **电镀加粗 2.2**（粗圆描边 + 实心亮面）/ **硬边 2.6**（直角块面、几乎无曲线） | 内置 / 赛博 / 黏土 / Y2K / 粗野 |
| `typeScale: default / wide / heavy` | 内置 / **Y2K 宽体**（标题半粗 + 加字距）/ **粗野粗重**（标题更黑更紧、正文抬一档字重） | 内置 / Y2K / 粗野 |

## 2. 宿主接线（已落地，勿改）

| 位置 | 作用 |
| --- | --- |
| `main/plugins/manifest.ts` | 解析 `contributes.themes[].style / layout`，清洗后进 `PluginTheme` |
| `renderer/src/lib/themeStyle.ts` | 极小外部 store：`useThemeStyle()` / `useThemeStyleValue(key)` / `setThemeStyleFromPlugin()` |
| `renderer/src/lib/useTheme.ts` | 写根属性 `data-lp-icons / lpRadius / lpBorder / lpShadow / lpType / lpReaderMenu / lpStats`，写字体变量 `--lp-font-sans / -mono / -display`，并刷新 themeStyle store |
| `renderer/src/ui/icons.tsx` | `Icon` 按 `iconSet` 查 `ICON_SETS` 表（字形集 + 线宽 + 端点）；`cyber` 用 `icons.cyber.tsx`、`clay` / `y2k` / `brutal` 各有自己的文件，缺名字回落内置 `PATHS` |

内置（无插件主题）时根属性固定为：
`icons=memphis`、`radius=round`、`border=thick`、`shadow=hard`、`reader-menu=classic`、`stats=cards`，
**这六个取值下的观感必须与改动前完全一致**。

示例插件：

- `apps/desktop/resources/plugins/theme-cyberpunk/plugin.json`（v2.0.0，
  `iconSet: cyber` / `radius: sharp` / `border: thin` / `shadow: glow` / `readerMenu: hud` / `stats: terminal`）
- `apps/desktop/resources/plugins/theme-clay/plugin.json`（v1.0.0，
  `iconSet: clay` / `radius: clay` / `border: none` / `shadow: clay`，`layout` 不声明 = 沿用
  classic / cards —— 黏土要变的是造型与字，不额外造一套菜单结构）
- `apps/desktop/resources/plugins/theme-y2k/plugin.json`（v1.0.0，两套 `y2k-light` / `y2k-night`，
  `iconSet: y2k` / `radius: bubble` / `border: gloss` / `shadow: gloss` / `typeScale: wide`，
  字体走本机已有的 Bahnschrift + Cascadia，`decor: none`）
- `apps/desktop/resources/plugins/theme-neo-brutalist/plugin.json`（v1.0.0，两套 `brutal-light` /
  `brutal-night`，`iconSet: brutal` / `radius: square` / `border: bold` / `shadow: sticker` /
  `typeScale: heavy`，`decor: none`）

`theme-sakura` 已删除（resources、data/plugins、`.tmp/*`、dist 全部清掉，plugin-state 里的条目也清了）。

**黏土拟态（claymorphism）的验收口径**：大圆角（全部 11 个圆角令牌都放大，pill 保持全圆）、
厚实的内外双阴影（左上亮、右下暗，深色纸面另给一套色值）、无硬描边、低对比粉彩、
标题字形偏大一档、元素有鼓起的气泡感。五套图标集互不相同（任意两套的路径签名都不得相同）。

**Y2K（电镀 / 糖玻璃）的验收口径**：`bubble` 圆角（card 34px，比黏土再大一档，pill 仍全圆）、
`gloss` 亮暗边（左上亮、右下暗，不用纯黑实描边）、`gloss` 阴影（冷色柔和外投影 + 内高光 +
内暗部，主面上还有一层斜向亮面渐层）、`wide` 字形档、粗圆描边 + 实心亮面的图标集。
**不许用 `backdrop-filter` 冒充糖玻璃**：设计令牌断言把毛玻璃 / 厚材质清零，糖玻璃靠
「半透明底 + 内高光 + 细亮边」表达。

**新粗野主义（neo-brutalism）的验收口径**：`square` 圆角（2px）、`bold` 硬边（2.5px，
浅色纸面纯黑 / 深色纸面纸白）、`sticker` 硬投影（右下实心偏移块，**模糊半径为 0**）、
`heavy` 字形档、直角块面几乎无曲线的图标集；主面**不能**出现渐层，hover / 按下是**位移**
（`translate`）而不是发光或加阴影模糊。

**`lp-c1..c6` 的用法（v3 修正）**：六个彩纸屑色**只做装饰环 / 角标**，不再当图标盘底色。
一级栏图标盘固定 `bg-surface` + `text-ink-900`（唯一保证「前景压在底上读得清」的一对令牌），
六色退到盘外一圈 `ring-c*`。原因：`lp-c*` 会被主题改写成深浅不一的色值（赛博的 `c2` 是深靛），
拿它当底色再叠一个会随主题翻转的前景色，必然出现某套主题里「亮字压亮盘」。
主题作者若要给某块装饰板上色，必须同时提供成对的 on-color，不能只换底色。

## 3. 工作包（并行下派，文件边界互不重叠）

### A. 赛博图标集
- **只改**：`apps/desktop/src/renderer/src/ui/icons.cyber.tsx`
- 把 `IconName`（`ui/types.ts`，**58 个名字**）**全部**重画成赛博造型：直角端点、斜切拐角、
  尽量直线段与折线，不画圆角矩形；语义不变。24 网格、`viewBox 0 0 24 24`，外层 svg
  由 `Icon` 统一处理（cyber 下已切 `strokeLinecap=square` / `strokeLinejoin=miter` /
  `strokeWidth=1.25`），这里只写路径本体；需要实心的局部自己写 `fill="currentColor"`。
- 验收：58 个名字全覆盖；与内置那套的路径签名不得重复；`npm run typecheck` 绿。

### A2. 黏土图标集（v3）
- **只改**：新增 `apps/desktop/src/renderer/src/ui/icons.clay.tsx`（`CLAY_PATHS`）。
- 与赛博正好相反：允许曲线、圆角矩形与 `<circle>`，线宽由 `Icon` 给 2、圆头圆角 +
  块面化的实心形体，做出「圆胖气泡感」。58 个名字全覆盖，缺一个回落内置。
- 验收：58/58；与孟菲斯、与赛博的路径签名都不得相同；`npm run typecheck` 绿。

### A3. Y2K 图标集（v4）
- **只改**：新增 `apps/desktop/src/renderer/src/ui/icons.y2k.tsx`（`Y2K_PATHS`）。
- 线宽由 `Icon` 给 2.2、圆头圆角；粗圆描边 + 块面，至少半数图标带一块 `fill="currentColor"`
  的小亮面（电镀感靠「粗描边 + 一小块实心高光」，不靠颜色）；允许 `<circle>` / `<ellipse>`。
- 验收：58/58；与 memphis / cyber / clay **任意一套**的路径签名都不相同；`npm run typecheck` 绿。

### A4. 粗野图标集（v4）
- **只改**：新增 `apps/desktop/src/renderer/src/ui/icons.brutal.tsx`（`BRUTAL_PATHS`）。
- 线宽由 `Icon` 给 2.6；直角矩形块 / 梯形 / 三角为主，极小圆弧（`rx ≤ 1.5`），整数坐标对齐；
  至少三分之一图标带 `fill="currentColor"` 的实心块，像厚贴纸。
- 验收：58/58；与另外三套的路径签名都不相同；`npm run typecheck` 绿。

### B. 造型三档 + 展示字体（纯 CSS）
- **只改**：`apps/desktop/src/renderer/src/styles.css`
- `[data-lp-radius='sharp']`：改写 `--lp-radius-*` 一整套（直角 / 近直角，pill 也收到 4px）。
- `[data-lp-radius='clay']`（v3）：整套圆角放大（比 round 更圆，pill 保持 999px），
  同时把标题字号放大一档、字重减轻一点。
- `[data-lp-border='thin']`：把组件里写死的 `border-2`（以及 `.border`）收成 1px 细线；
  写死的边框颜色类不动。`[data-lp-border='none']`（v3）：收到 0，用阴影分界。
- `[data-lp-shadow='glow']` / `['flat']` / `['clay']`（v3 新增后者）：改写
  `--lp-shadow-l2 / -l3` 与硬投影工具类（`shadow-hard` 等），glow 用 accent 色的辉光，
  clay 用左上高光 + 右下暗部的内外双阴影（深色纸面另给一套）。
- `[data-lp-radius='bubble'/'square']`、`[data-lp-border='gloss'/'bold']`、
  `[data-lp-shadow='gloss'/'sticker']`、`[data-lp-type='wide'/'heavy']`（v4 新增八档）：
  见本文 §1 的语义表；gloss 档给面加斜向亮面渐层，sticker 档给右下实心偏移块并把
  hover / 按下改成位移，type 档只动字距与字重、不动字号与行高。
- `--lp-font-display`：让标题类（`text-large-title` / `text-title-1..3` / `text-headline`）
  用展示字体；`--lp-font-sans` / `--lp-font-mono` 已由根变量驱动 body 与 `font-mono`，只需确认生效。
- **不许改默认观感**：不带这些属性或取内置值时，画面必须与现在逐像素一致。
- 验收：`npm run build` 绿；内置孟菲斯截图无变化。

### C. 阅读器 HUD 菜单
- **只改**：`apps/desktop/src/renderer/src/features/reader-shell/` 下的文件
  （可新增同目录文件）。
- `useThemeStyleValue('readerMenu') === 'hud'` 时，把「顶栏 + 底部工具条」换成**一条 HUD 指令条**：
  等宽标签、直角细框、按键提示式排布，**功能一个不少**（翻页 / 页码 / 沉浸 / 写页批注 /
  「显示」「识别」「增强」面板 / 目录缩略图书签标注搜索 / 缩放 / 方向 / 单双页 等，
  以现有 `ReaderTopBar.tsx` / `ReaderBottomBar.tsx` / `ReaderPanelHost.tsx` 的实际能力为准）。
- 面板仍由 `ReaderPanelHost` 渲染，320px 停靠列、图钉按 side 记的行为不变。
- 现有 `data-testid` 必须**原样保留**（QA 脚本靠它断言），HUD 里也要有。
- 验收：`npm run typecheck` 绿；classic 结构与行为不变。

### D. 统计页终端结构
- **只改**：`apps/desktop/src/renderer/src/features/pages/StatsScreen.tsx` 及同目录新增的
  `StatsTerminal*.tsx`。
- `useThemeStyleValue('stats') === 'terminal'` 时，统计页换成**终端结构**：等宽字体、
  命令行式分节标题（如 `> 阅读时长`）、文本条形（`████░░░░`）与纯文本表格，
  **逻辑结构**也按终端重排（先总览命令行摘要，再逐项列表），数据口径与卡片版完全一致。
- 现有 `data-testid` 原样保留；卡片版（`cards`）结构与行为不变。
- 验收：`npm run typecheck` 绿。

## 4. 所有工作包的通用硬约束

1. 仓库根 `C:\Users\Administrator\Desktop\Lumenprism`。**只改自己工作包列出的文件**，其它文件一律不动
   （别人在并行改）。
2. 不装依赖、不改全局配置、不动 `data/`、`dist/`、`out/`、`.tmp/`、`node_modules/`。
3. 不新增用户可见文案：**复用现有 i18n key**。确实需要新文案时不要自己改语言包，
   把「key + 四语言文案」写进回报，由主 agent 统一合入四份语言包并跑 `verify:i18n`。
4. 不提交、不打包、不 push。收尾只跑 `npm run typecheck`（B 另跑 `npm run build`）。
5. 回报格式：改了哪些文件、验收命令与结果、遗留问题（测试红就写红，不许粉饰）。
