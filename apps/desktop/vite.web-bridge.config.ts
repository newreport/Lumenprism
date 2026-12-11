import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/**
 * 「局域网 Web 访问」的浏览器桥构建。
 *
 * 入口**仍然是 preload 源码**（`src/preload/index.ts`，一行不改），只是把 `electron`
 * 这个模块 alias 成同目录下的浏览器替身 `src/preload/web/electron.ts`：
 * `contextBridge` → 挂 window，`ipcRenderer` → 同源 HTTP + SSE，`webUtils` → 抛错。
 *
 * 产物必须是**单文件 IIFE**（`out/web/bridge.js`）：它要在 app 脚本之前用普通
 * `<script src>` 注入，ESM 会因为没有 `type="module"` 而不执行。
 *
 * 与桌面端产物完全隔离：`out/main` / `out/preload` / `out/renderer` 由
 * `electron.vite.config.ts` 负责，这条配置只写 `out/web`。
 */
export default defineConfig({
  resolve: {
    alias: {
      // preload 唯一的运行时依赖；`shared/ipc` 等相对导入照常解析
      electron: resolve(__dirname, 'src/preload/web/electron.ts'),
      '@reader/core': resolve(__dirname, '../../packages/core/src/index.ts')
    }
  },
  define: {
    // preload 里有 `platform: process.platform`；浏览器里没有 process，
    // 必须在这里静态替换成 'web'（不能靠运行时垫片，否则产物里会残留 process）
    'process.platform': JSON.stringify('web'),
    'process.env.NODE_ENV': JSON.stringify('production')
  },
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true,
    // 不压缩：产物要能被人读、被 grep（是否残留 require / process）
    minify: false,
    sourcemap: false,
    target: 'es2020',
    modulePreload: false,
    lib: {
      entry: resolve(__dirname, 'src/preload/index.ts'),
      name: '__LP_WEB_BRIDGE__',
      formats: ['iife'],
      fileName: () => 'bridge.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true
      }
    }
  }
})
