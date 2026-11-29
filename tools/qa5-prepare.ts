/**
 * 冒烟准备（第五组）：造一个**完全独立的沙箱**。
 *
 * 为什么不复用 .tmp/qa-data：
 * 第五组要真跑「重命名 / 移动 / 删除」，这些操作会改磁盘上的原文件。
 * qa-data 里的 benzi / mh / xs 指向 G:\sync 的真实书库，动不得。
 *
 * 所以这里把 fixtures 复制到 .tmp/qa5-src，在副本上建一个全新的数据根
 * .tmp/qa5-data（只挂载 qa5-src 一个源），所有破坏性操作都发生在副本里。
 *
 * 运行：npx tsx tools/qa5-prepare.ts（从仓库根）
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { LibraryStore, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { Scanner } from '../apps/desktop/src/main/library/scanner'

function copyDir(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) copyDir(src, dst)
    else fs.copyFileSync(src, dst)
  }
}

async function main(): Promise<void> {
  const REPO = process.cwd()
  const SRC = path.join(REPO, '.tmp', 'qa5-src')
  const DATA = path.join(REPO, '.tmp', 'qa5-data')

  // 每次都重建，保证冒烟起点一致
  fs.rmSync(SRC, { recursive: true, force: true })
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })

  copyDir(path.join(REPO, 'fixtures'), SRC)
  console.log('素材副本已就位:', SRC)

  const coverStub = {
    pathOf: async (): Promise<string | null> => null,
    ensure: async (): Promise<boolean> => false,
    remove: async (): Promise<void> => undefined,
    ingest: async (): Promise<string | null> => null,
    stats: async (): Promise<{ count: number; bytes: number }> => ({ count: 0, bytes: 0 })
  }

  const providers = new Map<string, ReturnType<typeof createLocalProvider>>()
  const getProvider = (source: { uri: string }): ReturnType<typeof createLocalProvider> => {
    let provider = providers.get(source.uri)
    if (provider === undefined) {
      provider = createLocalProvider(source.uri)
      providers.set(source.uri, provider)
    }
    return provider
  }

  const store = new LibraryStore(DATA)
  const scanner = new Scanner({
    store,
    getProvider,
    coverService: coverStub as never,
    emit: () => undefined
  })

  const sourceId = sourceIdFor('local', SRC)
  store.addSource({ id: sourceId, kind: 'local', label: '沙箱', uri: SRC, createdAt: Date.now() })

  const result = await scanner.scan(sourceId)
  console.log(
    `扫描：comic=${result.comic} novel=${result.novel} unsupported=${result.unsupported}`
  )
  store.flush()

  // 预置两个标签（一个顶级 + 一个子级）和一个合集，让 UI 一进来就有内容可看
  const parent = store.createTag('冒烟父级', null)
  if (parent !== null) {
    const child = store.createTag('冒烟子级', parent.id)
    console.log('预置标签:', parent.name, '/', child?.name ?? '(子级创建失败)')
  }
  const books = store.listBooksOfSource(sourceId)
  const firstBook = books[0]
  if (firstBook !== undefined && parent !== null) {
    const tagged = store.updateMeta(firstBook.id, { tagIds: [parent.id] })
    console.log('预置挂载:', tagged?.title, '→ 冒烟父级')
  }
  const comicIds = books.filter((b) => b.kind === 'comic').map((b) => b.id)
  const novelIds = books.filter((b) => b.kind === 'novel').map((b) => b.id)
  const mixed = [...comicIds.slice(0, 2), ...novelIds.slice(0, 2)]
  if (mixed.length > 0) {
    const collection = store.createCollection('预置混合合集', mixed, null, '漫画+小说混搭')
    console.log('预置合集:', collection?.name, `${mixed.length} 本`)
  }
  store.flush()

  console.log('QA_SRC  =', SRC)
  console.log('QA_DATA =', DATA)
  console.log('书数:', store.listBooks().length, '标签:', store.listTags().length, '合集:', store.listCollections().length)
}

void main()
