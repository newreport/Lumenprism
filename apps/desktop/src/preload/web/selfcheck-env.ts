/**
 * 自检脚本的假运行时：必须在 `./electron`（以及经 alias 引入的 `../index`）**之前**求值，
 * 因为桥在模块初始化时就会读全局装 DOM 补丁。
 *
 * 只提供桥真正用到的那几样：window / document / fetch / EventSource，
 * 外加三个可被 `installDomUrlRewrite` 打补丁的假构造器（img / Element / XHR）。
 */

export interface FakeResponse {
  ok: boolean
  status: number
  url: string
  redirected: boolean
  text(): Promise<string>
}

export function makeResponse(status: number, url: string, body: string): FakeResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    redirected: false,
    text: async () => body
  }
}

export interface NetCall {
  url: string
  init?: Record<string, unknown>
}

export const net = {
  calls: [] as NetCall[],
  handler: (async (url: string): Promise<FakeResponse> =>
    makeResponse(200, url, '{"ok":true,"value":null}')) as (
    url: string,
    init?: unknown
  ) => Promise<FakeResponse>
}

type DomHandler = (event?: unknown) => void

const docHandlers = new Map<string, Set<DomHandler>>()

/** 记下每次注册（类型 + options），自检用它断言「error 监听走捕获阶段」。 */
export const documentRegistrations: Array<{ type: string; options?: unknown }> = []

export const fakeDocument = {
  fullscreenElement: null as unknown,
  documentElement: {
    /** 渲染层 applyLocale() 会同步语言；自检靠它验证桥的离线文案跟着界面走。 */
    lang: 'zh-Hans',
    dataset: { locale: 'zh-Hans' } as Record<string, string | undefined>,
    async requestFullscreen(): Promise<void> {
      fakeDocument.fullscreenElement = { tag: 'root' }
      fireDocument('fullscreenchange')
    }
  },
  async exitFullscreen(): Promise<void> {
    fakeDocument.fullscreenElement = null
    fireDocument('fullscreenchange')
  },
  addEventListener(type: string, listener: DomHandler, options?: unknown): void {
    documentRegistrations.push({ type, options })
    let set = docHandlers.get(type)
    if (set === undefined) {
      set = new Set<DomHandler>()
      docHandlers.set(type, set)
    }
    set.add(listener)
  },
  removeEventListener(type: string, listener: DomHandler): void {
    docHandlers.get(type)?.delete(listener)
  }
}

export function fireDocument(type: string, event?: unknown): void {
  const set = docHandlers.get(type)
  if (set === undefined) return
  for (const handler of Array.from(set)) handler(event)
}

export const navigations: string[] = []

export const fakeWindow: Record<string, unknown> & {
  location: { href: string; pathname: string; replace(url: string): void }
} = {
  location: {
    href: 'http://192.168.1.10:8080/library',
    pathname: '/library',
    replace(url: string): void {
      navigations.push(url)
      fakeWindow.location.pathname = url
      fakeWindow.location.href = `http://192.168.1.10:8080${url}`
    }
  },
  addEventListener(): void {
    /* 桥只在卸载时用，这里不模拟 */
  },
  removeEventListener(): void {
    /* 同上 */
  }
}

/* ── 可被打补丁的假 DOM 构造器 ──────────────────────────────────────────── */

export class FakeElement {
  readonly attrs: Record<string, string> = {}

  setAttribute(name: string, value: string): void {
    this.attrs[name] = value
  }
}

export class FakeImage extends FakeElement {
  private value = ''

  get src(): string {
    return this.value
  }

  set src(next: string) {
    this.value = next
  }
}

export class FakeXhr {
  opened: unknown[] = []

  open(...args: unknown[]): void {
    this.opened = args
  }
}

/* ── 假 EventSource ─────────────────────────────────────────────────────── */

type SourceHandler = (event: { data: string }) => void

export class FakeEventSource {
  static instances: FakeEventSource[] = []

  readyState = 1
  closed = false
  private readonly handlers = new Map<string, Set<SourceHandler>>()

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: SourceHandler): void {
    let set = this.handlers.get(type)
    if (set === undefined) {
      set = new Set<SourceHandler>()
      this.handlers.set(type, set)
    }
    set.add(listener)
  }

  close(): void {
    this.closed = true
    this.readyState = 2
  }

  emit(data: string): void {
    const set = this.handlers.get('message')
    if (set === undefined) return
    for (const handler of Array.from(set)) handler({ data })
  }

  emitError(): void {
    const set = this.handlers.get('error')
    if (set === undefined) return
    for (const handler of Array.from(set)) handler({ data: '' })
  }
}

/* ── 安装到全局 ─────────────────────────────────────────────────────────── */

const g = globalThis as unknown as Record<string, unknown>

g.window = fakeWindow
g.document = fakeDocument
g.Element = FakeElement
g.HTMLImageElement = FakeImage
g.XMLHttpRequest = FakeXhr
g.EventSource = FakeEventSource
g.fetch = (input: unknown, init?: unknown): Promise<FakeResponse> => {
  const url = typeof input === 'string' ? input : String(input)
  net.calls.push({ url, init: init as Record<string, unknown> | undefined })
  return Promise.resolve(net.handler(url, init))
}
