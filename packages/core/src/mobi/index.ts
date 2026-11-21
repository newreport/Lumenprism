/**
 * MOBI 容器解析的公共出口。
 *
 * 分层（自上而下）：
 *   index   → 对外契约
 *   text    → 正文 / 目录 / 类型嗅探
 *   cover   → 封面记录定位
 *   header  → PalmDB 记录表、MOBI 头、EXTH
 *   palmdoc → 解压与裁尾（纯函数）
 *   image   → 资源记录是不是图片
 *   decode  → 编码解码（UTF-8 / windows-1252 手写实现）
 *   types   → 字段偏移与接口
 */

export * from './types'
export * from './decode'
export * from './image'
export * from './palmdoc'
export * from './header'
export * from './text'
export * from './cover'
