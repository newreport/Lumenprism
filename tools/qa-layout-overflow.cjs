/**
 * qa-layout-overflow —— 第十八批起由三树统一矩阵接管。
 *
 * 旧稿是「双树时代」的 11 视口脚本：medium 档实际落在 mobile 树，且只覆盖 8 屏，
 * 无法验证平板第三棵树。第十八批把它推倒，统一由 `tools/qa-matrix-v18.cjs` 执行：
 *  - compact → mobile 15 屏；medium → tablet 全部 15 屏；expanded → desktop 关键 7 屏；
 *  - 每屏保留旧脚本的全部硬断言：可点×文字重叠、命中 elementFromPoint、横向溢出，
 *    并新增 [data-lp-tree] 唯一 / 只挂当前屏 / tofu / i18n key 泄漏 / 按钮文字截断 /
 *    DOM 最大深度 / 多余 wrapper 上限 / 切档卸载旧树；
 *  - 4 语言 × 12 视口，结果 .tmp/v18-matrix/report.json，截图 docs/screenshots/v18-matrix/。
 *
 * 兼容旧环境变量：LP_OVF_VIEWPORT / LP_OVF_LOCALES / LP_OVF_TREE / LP_OVF_SHOTS=0
 * （未设置时等价于运行完整三树矩阵）。
 */
const path = require('node:path')

if (process.env.LP_OVF_VIEWPORT && !process.env.LP_MATRIX_VIEWPORT) {
  process.env.LP_MATRIX_VIEWPORT = process.env.LP_OVF_VIEWPORT
}
if (process.env.LP_OVF_LOCALES && !process.env.LP_MATRIX_LOCALES) {
  process.env.LP_MATRIX_LOCALES = process.env.LP_OVF_LOCALES
}
if (process.env.LP_OVF_TREE && !process.env.LP_MATRIX_TREE) {
  process.env.LP_MATRIX_TREE = process.env.LP_OVF_TREE
}
if (process.env.LP_OVF_SHOTS === '0' && !process.env.LP_MATRIX_SHOTS) {
  process.env.LP_MATRIX_SHOTS = '0'
}
process.env.LP_MATRIX_OUT = process.env.LP_MATRIX_OUT || '.tmp/overflow/report.json'

require(path.join(__dirname, 'qa-matrix-v18.cjs'))