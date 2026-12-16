/** preload 通过 contextBridge 暴露为 window.reader */
/** B6：AI 助手的一次任务类型。B13 增加章节思维导图。 */
export type AiTask = 'translate' | 'summarize' | 'ask' | 'mindmap'

/** B13：三种接口协议。Ollama 不需要 key；Anthropic 与 OpenAI 的请求/响应都不同。 */
export type AiProvider = 'openai' | 'ollama' | 'anthropic'

/**
 * 一次外部 AI 请求。
 *
 * `text` 是**用户确认外发的那段文本**（选区 / 全书 / PDF 全文），由渲染层准备；
 * 主进程不再回读书籍，避免「用户确认的是 A，实际发的是 B」。
 */
export interface AiCompleteRequest {
  requestId: string
  task: AiTask
  text: string
  /** ask 模式的问题；translate / summarize 忽略 */
  question?: string
  /** 展示给模型的书名 / 章节名，帮助指代；可为空 */
  bookTitle?: string
  chapterTitle?: string
  /** 外发范围的人类可读说明（如「全书 12.3 万字」） */
  scopeLabel?: string
}

export type AiCompleteResult =
  | { ok: true; content: string; model: string; usage?: { promptTokens?: number; completionTokens?: number } }
  | { ok: false; error: string; cancelled?: boolean }

/** 只给渲染层「有没有 key」，永不回传 key 本身。 */
export interface AiStatus {
  enabled: boolean
  hasKey: boolean
  configured: boolean
  provider: AiProvider
  baseUrl: string
  model: string
  /** 从 baseUrl 解析出的主机名，用于确认框展示「发到哪里」；非法 URL 为 null */
  providerHost: string | null
}
