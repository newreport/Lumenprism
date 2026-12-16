// 样式必须先于组件模块进入产物：先基础，再按「字体 → 控件矩阵 → 阅读氛围 → 主题卡片」
// 的顺序叠加。五份都是纯 CSS，后加载的同特异性规则胜出；四份主题补丁一律只挂
// 非默认档位（sharp / clay / bubble / square …），默认档（round/thick/hard/default）
// 一条不匹配 —— 内置孟菲斯逐像素不变。谁都不许再在组件里 import 这几份 CSS，
// 否则顺序会被模块图打乱。
import './styles.css'
import './styles/type.css'
import './styles/theme-controls.css'
import './styles/reader-ambience.css'
import './styles/theme-gallery.css'
// 响应式基座永远最后：只改布局尺寸与断点行为，必须压过主题补丁（见文件头）。
// 三棵树（第十八批）：`responsive.css` 只保留公共底座（安全区 / 滚动 / 热区）。
// mobile / tablet 的九份树样式分别由各自 lazy 壳层动态 import，Vite 会按 chunk 拆包；
// 桌面首屏不再解析触控树 CSS。AppRoot 的 lazy 骨架使用内联关键样式，避免 CSS 到达前闪白。
import './styles/responsive.css'
// 触控树按钮四档尺度仍作为共享基础样式静态加载；选择器只命中 mobile/tablet 作用域。
import './styles/button-scale.css'

import { createRoot } from 'react-dom/client'
import App from './App'
import { applyBootTheme } from './lib/useTheme'
import { applyBootTier } from './lib/useLayoutTier'
import { installRuntimeLogBridge } from './lib/runtimeLogBridge'
import { installViewportMetrics } from './lib/viewportMetrics'

const container = document.getElementById('root')
if (!container) {
  throw new Error('找不到 #root 挂载点') // i18n:locked 开发期启动错误，只进控制台不面向用户
}

// 首帧之前先按系统明暗上色：深色系统用户不会每次启动都先闪一帧白。
applyBootTheme()

// 首帧之前先把布局档位写上：手机上不会先出一帧桌面布局再跳成标签栏。
applyBootTier()

// 首帧之前把可视视口高度与安全区实测写进 CSS 变量（`--lp-vh` / `--lp-safe-*`）。
// 手机上一条 vh/dvh 都不许用：浏览器地址栏收起 / 展开时 `100vh` 不跟着变，
// 而 vivo 自带浏览器还会谎报 `env(safe-area-inset-top)`，两者都会在顶部留一条空隙。
installViewportMetrics()

// 界面侧的报错（console.error / 未捕获异常）汇进主进程的运行日志，出问题时能对着看
installRuntimeLogBridge()

createRoot(container).render(<App />)
