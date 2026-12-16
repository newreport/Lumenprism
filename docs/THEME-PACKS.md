# 主题插件：主题是「整套风格」

> 当前有效结论摘要：主题 = 颜色令牌 + 图标集 + 字体档 + 造型档（圆角/描边/阴影/字形）+ 布局档（阅读器菜单/统计页）+ 阅读氛围 + 控件级语汇；**插件只能点名宿主已实现的档位，不碰 DOM/脚本/图片**；默认孟菲斯观感不许变。本文件只保留仍生效的契约与硬规则，历史批次细节见 CHANGELOG。

## 1. 契约（勿改签名）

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
    fontSans?: string       // CSS font-family，manifest 已清洗（只收字体名与通用族）
    fontMono?: string
    fontDisplay?: string
    radius?: 'round' | 'sharp' | 'clay' | 'bubble' | 'square'
    border?: 'thick' | 'thin' | 'none' | 'gloss' | 'bold'
    shadow?: 'hard' | 'glow' | 'flat' | 'clay' | 'gloss' | 'sticker'
    typeScale?: 'default' | 'wide' | 'heavy'  // 字距/字重档
  }
  layout?: {
    readerMenu?: 'classic' | 'hud'
    stats?: 'cards' | 'terminal'
  }
}
```

- 写错或宿主未实现的档位一律「当没写」，回落内置孟菲斯（`normalizeThemeStyle` / `normalizeThemeLayout`）。
- 五套造型语义：

| 档位 | 含义 |
| --- | --- |
| `radius: round / sharp / clay / bubble / square` | 圆润 / 近直角 / 黏土更圆+标题大一档 / Y2K 气泡（card 34px）/ 粗野 2px 近直角 |
| `border: thick / thin / none / gloss / bold` | 2px 硬描边 / 1px 细线 / 无描边 / Y2K 亮暗边（白昼走 ink-900 两档透明度）/ 粗野 2.5px 硬边 |
| `shadow: hard / glow / flat / clay / gloss / sticker` | 硬投影 / 霓虹辉光 / 无投影 / 黏土内外双阴影 / Y2K 电镀（冷色外投影+内高光+内暗部+亮渐层）/ 粗野贴纸实心偏移 |
| `iconSet: memphis / cyber / clay / y2k / brutal` | 细线圆头 1.5 / 方头折线 1.25 / 圆胖气泡 2 / 电镀粗圆 2.2 / 硬边直角块面 2.6 |
| `typeScale: default / wide / heavy` | 内置 / Y2K 标题半粗+加字距 / 粗野更黑更紧+正文抬一档 |

任意两套图标集的路径签名不得相同；`theme-sakura` 已物理删除。

## 2. 内置主题与插件清单

- 内置 8 套：赛博朋克（cyber-neon / 对应亮暗）、黏土、Y2K（y2k-light / y2k-night）、粗野（brutal-light / brutal-night），注册于 `shared/themePacks/builtinThemes.ts`，资源在 `resources/plugins/theme-*/plugin.json`（播种副本 `data/plugins/` 必须逐字段一致，`verify:theme` 守门）。
- 内置主题无插件时根属性固定：`icons=memphis`、`radius=round`、`border=thick`、`shadow=hard`、`reader-menu=classic`、`stats=cards`，观感与改动前一致。
- 「主题 / 内置主题」卡片墙：列为手机 2 列、平板（`data-lp-density=landscape/portrait`）按平板档、桌面 6 列；卡片等高、标签钉底、窄列允许标签换行。
- 另有一组「主题色」accent 预设（10 套）与「跟随主题色」内置色；accent 只影响强调色，不替代主题风格。

## 3. 宿主接线

| 位置 | 作用 |
| --- | --- |
| `main/plugins/manifest.ts` | 解析 `contributes.themes[].style / layout`，清洗后进 `PluginTheme` |
| `renderer/src/lib/themeStyle.ts` | 极小外部 store：`useThemeStyle()` / `useThemeStyleValue(key)` / `setThemeStyleFromPlugin()` |
| `renderer/src/lib/useTheme.ts` | 写根属性 `data-lp-icons/lpRadius/lpBorder/lpShadow/lpType/lpReaderMenu/lpStats` 与字体变量 `--lp-font-sans/-mono/-display`；换肤时打 `html[data-lp-theming='1']`（双 rAF 后摘除），期间 `styles.css` 关闭过渡 |
| `renderer/src/ui/icons.tsx` | `Icon` 按 `iconSet` 查 `ICON_SETS`（字形集+线宽+端点）；缺名字回落内置 `PATHS` |
| `styles/` | 造型档/字体档/控件级矩阵全部走 `data-lp-*` 根属性选择器；默认孟菲斯不动 |

## 4. 字体与 `applyThemeVarsToElement`

- 排版三档（展示/正文/等宽）不是三套字族：8 套内置主题共享 5 个字体常量（正文 sans、等宽 mono、展示 condensed/soft/heavy），差异由标题档+字重/字距/行高/数字变体表达；孟菲斯默认无 `font` 字段。
- `applyThemeVarsToElement(el, theme)` 可把某主题的 CSS 变量应用到子树（主题卡片预览/局部容器），不改全局根属性。

## 5. 硬规则（违反会红或回归）

1. **`corner-shape` 留在静态 `*` 规则**：`corner-shape` 非继承，写到 `:root` 传不到卡片/按钮；当前静态规则只在样式解析时匹配一次、不读 `data-lp-*`，换肤不重算。例外只有 `[data-lp-corner='round']` 与 `.rounded-full`（同在 `@supports` 块内）。
2. **Y2K gloss 描边白昼不能用白高光**：白昼 `--lp-gloss-hi/lo` = `ink-900` 0.88 / 0.62；深色 = 纸白 0.95 亮边 + `--lp-shadow-color` 0.4 暗边；玻璃内高光只在 `[data-lp-shadow='gloss']`（`--lp-gloss-in`）与亮渐层，不靠描边发白。浅色纸面上描边必须满足图形对比度 3.0（输入边框/开关边界/拇指由 `qa-theme-plugin` 判定）。
3. **不许用 `backdrop-filter` 冒充糖玻璃/毛玻璃**：设计令牌断言把毛玻璃/厚材质清零；糖玻璃靠半透明底+内高光+细描边。
4. **accent 前景派生**：WCAG 亮度选近黑 `16 16 18` 或纸白 `255 255 255`（平手取深）→ 只产 `--accent-contrast`；实心 accent 底上的文字（按钮、选中页签/分段、Chip、选中图标按钮、色板胶囊）用它；文字阈值 4.5，图形阈值 3.0（`ACCENT_TEXT_CONTRAST_MIN` / `ACCENT_GRAPHIC_CONTRAST_MIN`），非 accent 控件颜色仍来自 ink/surface/c3 等令牌并由探针量渲染比值。
5. **不改默认孟菲斯**：任何主题改动后 `verify:theme`、`qa-theme-plugin` 的孟菲斯像素/对比断言必须绿；下调阈值、跳断言不算修复。
6. **改插件清单要同步播种副本**：`resources/plugins/theme-*/plugin.json` 与 `data/plugins/` 逐字一致。
7. **触控样式边界**：主题相关新增 CSS 同样遵守 `html[data-lp-tree='mobile'|'tablet']` 作用域、`!important=0`、无 `vh/dvh`。

## 6. 验证

- `npm run verify:theme`：内置主题/插件清单字段、字体、token、对比度、孟菲斯基线。
- `npm run verify:ui-kit`、`npm run verify:control-coverage`：控件与设计令牌覆盖。
- `npm run verify:design-tokens`：毛玻璃/厚材质清零等设计令牌断言。
- `node tools/qa-run-electron.cjs tools/qa-theme-plugin.cjs`：真实渲染对比度/主题插件探针（发版前或主题改动后跑）。
- 换肤性能口径与第十八批实测见 [PERF.md](PERF.md)。