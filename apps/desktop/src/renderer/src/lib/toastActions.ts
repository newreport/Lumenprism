/**
 * toast 动作注册表。
 *
 * 全局 store 只存可序列化的数据，不能塞函数；提示条上的「撤销 / 重试」这类
 * 动作改为「登记一个 id，store 只存 id」，渲染层点按后再回表取函数。
 * 执行或关掉即释放，避免长会话里把闭包一直挂着（闭包往往还拽着组件状态）。
 */
const ACTIONS = new Map<string, () => void>()
let seq = 0

export function registerToastAction(run: () => void): string {
  seq += 1
  const id = `toast-action-${seq}`
  ACTIONS.set(id, run)
  return id
}

/** 执行并释放；返回 false 表示这条 action 已过期（被关掉或已执行过）。 */
export function runToastAction(id: string): boolean {
  const run = ACTIONS.get(id)
  if (run === undefined) return false
  ACTIONS.delete(id)
  run()
  return true
}

export function releaseToastAction(id: string): void {
  ACTIONS.delete(id)
}
