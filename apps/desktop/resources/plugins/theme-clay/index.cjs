'use strict'

// 主题插件不需要可执行逻辑：它只在 manifest 里点名宿主**已经实现好**的整套风格
// （图标集 / 字体 / 圆角 / 描边 / 阴影 / 阅读器菜单结构 / 统计页结构）并覆盖颜色令牌，
// 绘制完全由宿主完成 —— 插件不碰 DOM、不塞脚本。
// 保留这个文件是因为 manifest 的 `main` 必须存在且是带扩展名的 CJS（见 shared/pluginApi/types.ts），
// 且宿主会真的 require 它，导出的必须是一个函数（空实现即可）。
module.exports = () => ({})
