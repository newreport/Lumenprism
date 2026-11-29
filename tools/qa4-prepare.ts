/**
 * 冒烟准备：把真实 library.json 复制成 .tmp/qa-data（副本数据根），
 * 并在副本库里挂载本机配置的测试漫画目录 + 扫描（zip 封面懒抽，coverService 用 stub 不落盘）。
 * 绝不碰 H:\AICache\Lumenprism\data —— 用户实例正在运行。
 *
 * 运行：esbuild bundle 后 node（从仓库根目录执行）。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createLocalProvider } from '../apps/desktop/src/main/providers/localProvider'
import { LibraryStore, sourceIdFor } from '../apps/desktop/src/main/store/libraryStore'
import { Scanner } from '../apps/desktop/src/main/library/scanner'

async function main(): Promise<void> {
const REPO = process.cwd()
const QA_DATA = path.join(REPO, '.tmp', 'qa-data')
const REAL_LIBRARY = path.join(REPO, 'data', 'library.json')

fs.mkdirSync(QA_DATA, { recursive: true })
fs.mkdirSync(path.join(QA_DATA, 'covers'), { recursive: true })
if (!fs.existsSync(path.join(QA_DATA, 'library.json'))) {
  fs.copyFileSync(REAL_LIBRARY, path.join(QA_DATA, 'library.json'))
  console.log('library.json 已复制到副本数据根')
} else {
  console.log('副本 library.json 已存在，跳过复制')
}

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

const store = new LibraryStore(QA_DATA)
const scanner = new Scanner({
  store,
  getProvider,
  coverService: coverStub as never,
  emit: () => undefined
})

/**
 * 真实样本根（可选）：`LUMEN_QA_LIBRARY=<书库根>`，其下需有 benzi 目录。
 * 源码里不写死本机路径 —— 未设置时直接退出，避免往空路径挂源。
 */
const LIB_ROOT = process.env['LUMEN_QA_LIBRARY'] ?? ''
if (LIB_ROOT === '') {
  console.log('SKIP qa4-prepare :: 未设置 LUMEN_QA_LIBRARY（指向含 benzi 的样本书库根）')
  process.exit(0)
}
const BENZI = path.join(LIB_ROOT, 'benzi')
const benziSourceId = sourceIdFor('local', BENZI)
if (store.getSource(benziSourceId) === null) {
  store.addSource({ id: benziSourceId, kind: 'local', label: 'benzi', uri: BENZI, createdAt: Date.now() })
  console.log('benzi 已挂载到副本库')
} else {
  console.log('benzi 已存在于副本库')
}

// 全源重扫：真实库还带着 v2 时代的判定，借这次冒烟把 mh / xs 也升到 v4
for (const source of store.listSources()) {
  const started = Date.now()
  try {
    const result = await scanner.scan(source.id)
    console.log(
      `${source.label}: comic=${result.comic} novel=${result.novel} unsupported=${result.unsupported} ms=${Date.now() - started}`
    )
  } catch (error) {
    console.log(`${source.label}: 扫描失败 ${String(error)}`)
  }
}
store.flush()
console.log(`副本库总数: ${store.listBooks().length}`)
console.log(`QA_DATA = ${QA_DATA}`)
}

void main()
