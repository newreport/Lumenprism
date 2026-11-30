import { createRoot } from 'react-dom/client'
import App from './App'
import { applyBootTheme } from './lib/useTheme'
import { installRuntimeLogBridge } from './lib/runtimeLogBridge'
import './styles.css'

const container = document.getElementById('root')
if (!container) {
  throw new Error('找不到 #root 挂载点') // i18n:locked 开发期启动错误，只进控制台不面向用户
}

// 首帧之前先按系统明暗上色：深色系统用户不会每次启动都先闪一帧白。
applyBootTheme()

// 界面侧的报错（console.error / 未捕获异常）汇进主进程的运行日志，出问题时能对着看
installRuntimeLogBridge()

createRoot(container).render(<App />)
