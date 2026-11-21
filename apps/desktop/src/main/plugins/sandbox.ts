/**
 * D1 沙箱：在主进程的 `node:vm` 里跑零依赖 CommonJS 插件（REQ-11.5 / REQ-11.6）。
 *
 * 为什么是 `node:vm` 而不是 vm2 / isolated-vm：
 *  - vm2 作者已停止维护，历史逃逸 CVE 密集，引入等于把风险装进安装包；
 *  - isolated-vm 是原生模块，必须按 Electron 的 ABI 重编译（本项目已经为 better-sqlite3
 *    这类问题写过一次 README「只在用户机器上炸」的说明），坚决不再引入。
 *  - 官方文档明确写了 `vm` **不是安全边界**。所以这一层的定位是「能力白名单 + 错误隔离 +
 *    超时保护」，而**不是**「防住恶意代码」—— 真正的信任边界由 REQ-11.19 的告知来兜底。
 *
 * 为什么入口必须是 CJS：Electron 33 的 `vm.SourceTextModule` 是 `undefined`（实测），
 * `vm.Script` 遇到 `import` 语句直接抛 `Cannot use import statement outside a module`。
 *
 * 沙箱里**只有**三个全局：`module` / `exports` / `console`。
 * 不注入 require / process / fetch / Buffer —— 需要这些的插件属于 D2（utilityProcess）。
 */

import * as vm from 'node:vm'
import type { PluginErrorCode } from '../../shared/pluginApi'

/** 默认执行超时。插件是「插件」不是「主程序」，5 秒还没跑完说明写法有问题。 */
export const DEFAULT_PLUGIN_TIMEOUT_MS = 5000

/** 超时上限：再大就等于没超时（用户会以为应用卡死了）。 */
const MAX_PLUGIN_TIMEOUT_MS = 60000

/**
 * 插件模块实例：`module.exports = (api) => ({ activate, deactivate, commands })` 的产物。
 *
 * `commands` 用 `Record<string, fn>` 而不是数组：命令 id 是插件自己起的名字，
 * 宿主只需按 id 查表；用数组就得自己维护索引，还会允许重名。
 */
export interface PluginModuleInstance {
  activate?(): void | Promise<void>
  deactivate?(): void | Promise<void>
  commands?: Record<string, (payload: unknown) => unknown | Promise<unknown>>
}

/** 宿主侧的插件错误：带**可识别 code**，让渲染层能决定「提示授权 / 回落原图 / 显示失败」。 */
export class PluginHostError extends Error {
  readonly code: PluginErrorCode

  constructor(code: PluginErrorCode, message: string) {
    super(message)
    this.name = 'PluginHostError'
    this.code = code
  }
}

/**
 * 权限被拒。
 *
 * 单独一个子类而不是复用 `PluginHostError('permission')`：调用方（apiBridge / manager）
 * 需要能 `instanceof PluginPermissionError` 精确区分「权限不够」与其它失败，
 * 而 REQ-13.2 要求权限拒绝**不静默、可识别**。
 */
export class PluginPermissionError extends PluginHostError {
  readonly permission: string

  constructor(permission: string) {
    super('permission', `插件未获得「${permission}」权限，请在 设置 → 插件 → 权限 中授权后重试`)
    this.name = 'PluginPermissionError'
    this.permission = permission
  }
}

/**
 * 取可读 message。
 *
 * 必须兼容**跨 realm** 的错误对象：插件里抛出的 Error 属于沙箱那个 realm，
 * 在宿主里 `instanceof Error` 是 `false`（每个 realm 有自己的 Error 构造器）。
 * 只看 `instanceof` 会把插件错误显示成 "undefined"，用户完全无从判断。
 */
function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.length > 0) return message
  }
  return String(error)
}

/** 统一把「沙箱里抛出来的任何东西」转成宿主错误（带 code），供上层的 IPC 契约使用。 */
function normalizeError(error: unknown): PluginHostError {
  if (error instanceof PluginHostError) return error
  // Node 的 vm 超时错误带这个 code；它跨 realm 未必 instanceof Error，所以按字段判断
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  if (code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
    return new PluginHostError('timeout', '插件执行超时，已被宿主中断')
  }
  return new PluginHostError('threw', messageOf(error))
}

/** 日志参数转文本。插件可能传对象，JSON 化失败就退回 String，绝不让日志本身抛错。 */
function formatLogArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === 'string') return arg
      if (arg instanceof Error) return arg.message
      try {
        return JSON.stringify(arg)
      } catch {
        return String(arg)
      }
    })
    .join(' ')
}

export interface LoadD1Options {
  /** 插件入口源码（已从磁盘读出的字符串）。 */
  code: string
  /** 仅用于错误堆栈与日志定位，通常是 `<pluginId>/index.cjs`。 */
  filename: string
  /**
   * 宿主给的能力对象（白名单方法，见 apiBridge.ts）。
   *
   * 这里给的是**默认值**：正常路径上 manager 会在调 factory 时显式传入，
   * 显式实参优先 —— 重载插件时宿主会换一份新的 api 对象，不能让它吃闭包里那份旧的。
   */
  api: unknown
  /** 执行超时，默认 `DEFAULT_PLUGIN_TIMEOUT_MS`。 */
  timeoutMs?: number
  /** console 转发出口。不传则打到主进程 console（带 `[plugin]` 前缀）。 */
  onConsole?: (level: 'info' | 'warn' | 'error', message: string) => void
}

/**
 * 加载一个 D1 插件模块。
 *
 * 返回 `factory` 而不是直接返回实例：宿主需要**先建好实例再调 activate**，
 * 并且要在失败时把「工厂炸了」与「activate 炸了」区分开（两者的用户提示不一样）。
 *
 * `dispose()` 之后 factory 与实例方法一律抛错 —— 禁用/重载插件后，任何仍持有旧实例的
 * 定时器或回调都必须立刻失效，否则会出现「已经关掉的插件还在写配置」。
 */
export function loadD1Module(opts: LoadD1Options): {
  factory: (api: unknown) => PluginModuleInstance
  dispose(): void
} {
  const timeoutMs = Math.min(
    Math.max(1, Math.round(opts.timeoutMs ?? DEFAULT_PLUGIN_TIMEOUT_MS)),
    MAX_PLUGIN_TIMEOUT_MS,
  )

  let disposed = false
  const assertAlive = (): void => {
    if (disposed) throw new PluginHostError('invalid', '插件已被卸载，无法再执行')
  }

  // ── 沙箱全局：只有这三个 ────────────────────────────────────────────────
  //
  // 用 `Object.create(null)` 做上下文底板：避免插件通过 `globalThis.__proto__` 摸到宿主
  // Object.prototype（同一个进程里，原型链污染是真实风险）。
  const sandboxModule: { exports: unknown } = { exports: {} }
  const sandboxConsole = {
    log: (...args: unknown[]) => emit('info', args),
    warn: (...args: unknown[]) => emit('warn', args),
    error: (...args: unknown[]) => emit('error', args),
  }
  const sandboxGlobal = Object.assign(Object.create(null) as Record<string, unknown>, {
    module: sandboxModule,
    exports: sandboxModule.exports,
    console: sandboxConsole,
  })

  function emit(level: 'info' | 'warn' | 'error', args: unknown[]): void {
    const message = formatLogArgs(args)
    if (opts.onConsole !== undefined) {
      opts.onConsole(level, message)
      return
    }
    if (level === 'error') console.error(`[plugin:${opts.filename}] ${message}`)
    else if (level === 'warn') console.warn(`[plugin:${opts.filename}] ${message}`)
    else console.info(`[plugin:${opts.filename}] ${message}`)
  }

  const context = vm.createContext(sandboxGlobal, {
    name: opts.filename,
    // wasm 一律禁用：D1 是「零依赖轻插件」，谁能跑 wasm 谁就该走 D2（REQ-11.18）
    codeGeneration: { strings: true, wasm: false },
  })

  // 包装成「一个接收 (module, exports, console) 的函数，**并立即调用它**」：
  // 这样插件源码里的 `module.exports = ...` 落在我们手里的 module 上，
  // 而 `console` 是形参，插件没有别的办法拿到宿主 console。
  //
  // 为什么是 IIFE（立刻调用）而不是只返回函数、之后由宿主 `wrapped(module, exports, console)`：
  //  - timeout 只作用于 `runInContext` 这一步。若把调用放到之后，插件**顶层**的死循环
  //    （`while(true){}`）就跑在超时保护之外，宿主直接被拖死；
  //  - 只返回函数再调用的写法还有一个隐蔽 bug：`wrapped(api)` 会把 api 当成形参 `module`
  //    传进去，插件里的 `module.exports = ...` 就写到了 api 对象上。
  const wrapper = `(function (module, exports, console) {\n'use strict';\n${opts.code}\n;return module.exports\n})(module, exports, console)`

  let script: vm.Script
  try {
    script = new vm.Script(wrapper, { filename: opts.filename })
  } catch (error) {
    // 语法错误在这里就暴露（不执行任何用户代码），原因直接透出，便于插件作者定位
    throw new PluginHostError('invalid', `插件入口语法错误：${messageOf(error)}`)
  }

  let wrapped: unknown
  try {
    // 超时只作用于「脚本执行」这一层：模块顶层死循环（while(true){}）会在这里被中断。
    wrapped = script.runInContext(context, { timeout: timeoutMs })
  } catch (error) {
    throw normalizeError(error)
  }

  if (typeof wrapped !== 'function') {
    throw new PluginHostError(
      'invalid',
      '插件入口必须导出 CommonJS 工厂函数：module.exports = (api) => ({ activate, deactivate, commands })',
    )
  }

  /**
   * 给实例包一层守卫：卸载后失效 + 错误归一化 + Promise 拒绝也归一化。
   *
   * 为什么不直接返回原实例：`commands` 是插件 realm 里的函数，宿主调用时抛出的错误
   * 跨 realm 没有 `instanceof Error`，不归一化就会变成 "插件执行失败：undefined"。
   */
  function guardCall(fn: (...args: unknown[]) => unknown, args: unknown[]): unknown {
    assertAlive()
    let result: unknown
    try {
      result = fn(...args)
    } catch (error) {
      throw normalizeError(error)
    }
    if (result !== null && typeof result === 'object' && typeof (result as { then?: unknown }).then === 'function') {
      return Promise.resolve(result).catch((error: unknown) => {
        throw normalizeError(error)
      })
    }
    return result
  }

  function guardInstance(instance: PluginModuleInstance): PluginModuleInstance {
    const guarded: PluginModuleInstance = {}

    if (typeof instance.activate === 'function') {
      const activate = instance.activate.bind(instance)
      guarded.activate = () => guardCall(activate, []) as void | Promise<void>
    }
    if (typeof instance.deactivate === 'function') {
      const deactivate = instance.deactivate.bind(instance)
      guarded.deactivate = () => guardCall(deactivate, []) as void | Promise<void>
    }
    if (instance.commands !== undefined && instance.commands !== null) {
      const commands: Record<string, (payload: unknown) => unknown | Promise<unknown>> = {}
      for (const key of Object.keys(instance.commands)) {
        const command = instance.commands[key]
        if (typeof command !== 'function') continue
        const bound = command.bind(instance)
        commands[key] = (payload: unknown) =>
          guardCall(bound as (...args: unknown[]) => unknown, [payload])
      }
      guarded.commands = commands
    }

    return guarded
  }

  const factory = (api: unknown = opts.api): PluginModuleInstance => {
    assertAlive()
    let instance: unknown
    try {
      // 用「运行期传进来的 api」而不是闭包里的 opts.api：重载插件时宿主会换一份新 api
      instance = (wrapped as (value: unknown) => unknown)(api)
    } catch (error) {
      throw normalizeError(error)
    }
    if (typeof instance !== 'object' || instance === null) {
      throw new PluginHostError('invalid', '插件工厂必须返回一个对象：{ activate, deactivate, commands }')
    }
    return guardInstance(instance as PluginModuleInstance)
  }

  return {
    factory,
    dispose(): void {
      if (disposed) return
      disposed = true
      // 清空 module.exports 引用：让宿主不再意外持有插件内部对象图（GC 友好）
      sandboxModule.exports = undefined
    },
  }
}
