import { createRoot } from 'react-dom/client'
import App from './App'
import { applyBootTheme } from './lib/useTheme'
import './styles.css'

const container = document.getElementById('root')
if (!container) {
  throw new Error('找不到 #root 挂载点')
}

// 首帧之前先按系统明暗上色：深色系统用户不会每次启动都先闪一帧白。
applyBootTheme()

createRoot(container).render(<App />)
