/**
 * Web 模式判定：浏览器里由桥注入 `window.__LP_WEB__ === true`。
 *
 * 只认这个标记，不做 UA 嗅探 —— UA 会把 iPad、带桌面 UA 的手机浏览器、
 * 甚至改了 UA 的桌面浏览器判错，而「是不是浏览器里跑」这件事桥说了算。
 *
 * 不在全局 `Window` 上声明 `__LP_WEB__`：preload 侧的类型声明由别的层维护，
 * 两处同名属性类型不一致会触发 TS2717。这里做一次窄断言即可。
 */
export function isWebMode(): boolean {
  return (window as Window & { __LP_WEB__?: boolean }).__LP_WEB__ === true
}
