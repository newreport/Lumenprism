/**
 * 封面抽取队列（渲染层）。
 *
 * 大库（3000+ ZIP/CBZ）里每张卡片进入视口都会请求 `covers.ensure`。主进程
 * 一次解一个压缩包，几十张卡同时进视口时并发请求会把主进程打满，表现就是
 * 滚动掉帧。这里做一层小并发闸门：仍然按进入视口的顺序抽，但最多同时 3 个，
 * 滚动时把 CPU/IO 留给合成与输入。
 *
 * 同一本书的并发请求合并成一个 Promise，避免重复解包。
 */

const MAX_CONCURRENT = 3

interface QueueTask {
  id: string
  resolve(value: boolean): void
  reject(reason: unknown): void
}

const queue: QueueTask[] = []
const inFlight = new Map<string, Promise<boolean>>()
let active = 0

function pump(): void {
  while (active < MAX_CONCURRENT && queue.length > 0) {
    const task = queue.shift()
    if (task === undefined) return
    active += 1
    void window.reader.covers
      .ensure(task.id)
      .then(task.resolve, task.reject)
      .finally(() => {
        active -= 1
        pump()
      })
  }
}

/** 抽一本封面；并发受控，同一本书复用同一个请求。 */
export function ensureBookCover(bookId: string): Promise<boolean> {
  const running = inFlight.get(bookId)
  if (running !== undefined) return running
  const promise = new Promise<boolean>((resolve, reject) => {
    queue.push({ id: bookId, resolve, reject })
    pump()
  })
  inFlight.set(bookId, promise)
  void promise.finally(() => inFlight.delete(bookId)).catch(() => undefined)
  return promise
}
