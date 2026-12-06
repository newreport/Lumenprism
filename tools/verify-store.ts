/**
 * 独立复核脚本：验证数据根解析、schema v1→v2、六步迁移与指针切换。
 * 不属于产品代码，运行方式：
 *   npx esbuild tools/verify-store.ts --bundle --platform=node --format=esm --outfile=.tmp/verify-store.mjs && node .tmp/verify-store.mjs
 * 只会写系统临时目录，不碰真实书库（只读取真实 library.json 当样本）。
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDataRoot, writeDataRoot } from '../apps/desktop/src/main/store/dataRoot'
import { migrateDataRoot } from '../apps/desktop/src/main/store/migrateStore'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import { defaultSettings, sanitizeSettings } from '../apps/desktop/src/main/store/settingsStore'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-store-'))
const U = path.join(ROOT, 'userData')
const A = path.join(ROOT, 'dataA')
const B = path.join(ROOT, 'dataB')
fs.mkdirSync(U, { recursive: true })
fs.mkdirSync(path.join(A, 'covers'), { recursive: true })

const real = path.join(process.env['APPDATA'] as string, '@lumenprism', 'desktop', 'library.json')
const snapshot = JSON.parse(fs.readFileSync(real, 'utf8'))
// 只取前 40 本，够验证计数与路径改写
snapshot.books = snapshot.books.slice(0, 40)
snapshot.sources = snapshot.sources.slice(0, 4)
snapshot.version = 1
const coverDir = path.join(A, 'covers')
for (let i = 0; i < 5; i += 1) {
  fs.writeFileSync(path.join(coverDir, `cover${i}.jpg`), Buffer.alloc(1024, i))
}
snapshot.books[0].coverPath = path.join(coverDir, 'cover0.jpg')
fs.writeFileSync(path.join(A, 'library.json'), JSON.stringify(snapshot), 'utf8')

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

/* ───────────────────────── P3：3D 书库设置清洗 ───────────────────────── */
//
// 两个新枚举都属于「未知值退回默认」，不是猜最接近的档位：
// 手改 settings.json 写成 "ultra" 时，静默变成 high 比直接回 medium 更难排查。

const sceneDefaults = defaultSettings()
check(
  'P3 shelfSceneQuality 默认 medium',
  sceneDefaults.shelfSceneQuality === 'medium',
  sceneDefaults.shelfSceneQuality
)
check(
  'P3 explodedGroupBy 默认 auto',
  sceneDefaults.explodedGroupBy === 'auto',
  sceneDefaults.explodedGroupBy
)

const scenePreserved = sanitizeSettings({
  shelfSceneQuality: 'high',
  explodedGroupBy: 'series'
})
check(
  'P3 设置清洗保留合法值',
  scenePreserved.shelfSceneQuality === 'high' && scenePreserved.explodedGroupBy === 'series',
  `${scenePreserved.shelfSceneQuality} / ${scenePreserved.explodedGroupBy}`
)

const sceneInvalid = sanitizeSettings({
  shelfSceneQuality: 'ultra',
  explodedGroupBy: 'publisher'
})
check(
  'P3 未知枚举退回默认',
  sceneInvalid.shelfSceneQuality === 'medium' && sceneInvalid.explodedGroupBy === 'auto',
  `${sceneInvalid.shelfSceneQuality} / ${sceneInvalid.explodedGroupBy}`
)

const sceneWrongType = sanitizeSettings({
  shelfSceneQuality: 3,
  explodedGroupBy: null
})
check(
  'P3 类型不符退回默认',
  sceneWrongType.shelfSceneQuality === 'medium' && sceneWrongType.explodedGroupBy === 'auto',
  `${String(sceneWrongType.shelfSceneQuality)} / ${String(sceneWrongType.explodedGroupBy)}`
)

const sceneMissing = sanitizeSettings({})
check(
  'P3 缺字段补齐默认',
  sceneMissing.shelfSceneQuality === 'medium' && sceneMissing.explodedGroupBy === 'auto',
  `${sceneMissing.shelfSceneQuality} / ${sceneMissing.explodedGroupBy}`
)

const allDimensions = ['auto', 'directory', 'tag', 'collection', 'author', 'series'] as const
check(
  'P3 explodedGroupBy 六个合法值全部保留',
  allDimensions.every((value) => sanitizeSettings({ explodedGroupBy: value }).explodedGroupBy === value)
)

const allQualities = ['low', 'medium', 'high'] as const
check(
  'P3 shelfSceneQuality 三个合法值全部保留',
  allQualities.every((value) => sanitizeSettings({ shelfSceneQuality: value }).shelfSceneQuality === value)
)

/**
 * 从 `libraryStore.ts` 源码读出当前的 `SNAPSHOT_VERSION`。
 *
 * ★ 为什么不用硬编码 5 / 6：
 *   schema 版本每加一个字段就要 +1（v3 progress 分离 / v5 标签树与合集 / v6 coverAspect …）。
 *   断言里写死版本号 ⇒ **每次升 schema 都会红一轮**，
 *   而那个红不是「行为坏了」，只是「实现变了、断言没跟上」——
 *   于是人开始习惯性地改断言，这是典型的「断言与实现重复维护」陷阱。
 *
 *   做法：从源码正则抓常量，抓不到就**报错**（不要静默退回某个默认值 ——
 *   那正是「断言悄悄失效」的开始）。
 */
function readSnapshotVersionFromSource(): number {
  // 本脚本被 esbuild 打成 ESM，`__dirname` 不可用 ⇒ 从 import.meta.url 反解。
  // bundle 产物在 `.tmp/verify-store.mjs`，仓库根 = 上两级。
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.join(here, '../apps/desktop/src/main/store/libraryStore.ts'),
    path.join(here, '../../apps/desktop/src/main/store/libraryStore.ts')
  ]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    const src = fs.readFileSync(candidate, 'utf8')
    const m = /const\s+SNAPSHOT_VERSION\s*=\s*(\d+)/.exec(src)
    if (m !== null) return Number(m[1])
  }
  console.log(
    'FAIL 读取 SNAPSHOT_VERSION :: 未找到 libraryStore.ts（尝试了 ' +
      candidates.map((c) => path.basename(path.dirname(c))).join(' / ') +
      '）'
  )
  process.exitCode = 1
  return -1
}

// 1) 默认解析
const initial = resolveDataRoot(U)
check('default root', initial.dataDir === U && !initial.isCustom, initial.dataDir)

// 2) 指向 A
writeDataRoot(U, A, null)
const pointed = resolveDataRoot(U)
check('pointer -> A', pointed.dataDir === A && pointed.isCustom, pointed.dataDir)

// 3) schema v1 -> vN
//    v3 拆出 progress.json、新增 meta 覆盖表与 groupPath
//    v5 新增多级标签树（tags）与合集（collections）
//    v6 新增 coverAspect（书籍封面首图宽高比，REQ-18.3）
//
// ★ 版本号**从源码读**，不写死 —— 升 schema 时这条断言不该跟着改
//   （写死的话每次升版本都会红一轮，是典型的「断言与实现重复维护」陷阱）。
const SNAPSHOT_VERSION_EXPECTED = readSnapshotVersionFromSource()
const store = new LibraryStore(A)
check(
  'schema upgraded',
  store.schemaVersion === SNAPSHOT_VERSION_EXPECTED,
  `got=${String(store.schemaVersion)} want=${String(SNAPSHOT_VERSION_EXPECTED)}`
)
store.flush()
const afterMigrate = JSON.parse(fs.readFileSync(path.join(A, 'library.json'), 'utf8'))
const firstBook = afterMigrate.books[0]
check('coverPath relative', typeof firstBook.coverPath === 'string' && !path.isAbsolute(firstBook.coverPath), String(firstBook.coverPath))
check(
  'version field matches schema',
  afterMigrate.version === SNAPSHOT_VERSION_EXPECTED,
  `got=${String(afterMigrate.version)} want=${String(SNAPSHOT_VERSION_EXPECTED)}`
)
check('books preserved', afterMigrate.books.length === 40, String(afterMigrate.books.length))
// v3 语义：books 落盘不带 progress（进 progress.json），normalizeBook 补齐 groupPath/tags 等新字段
check('progress stripped from books', !('progress' in firstBook), JSON.stringify(Object.keys(firstBook).slice(-4)))
check('v3 fields normalized', typeof firstBook.groupPath === 'string' && Array.isArray(firstBook.tags), `${firstBook.groupPath} / ${firstBook.tags.length} tags`)
// v5 语义：标签树与合集都要落盘，且书籍带 tagIds
check('tags array present', Array.isArray(afterMigrate.tags), JSON.stringify(afterMigrate.tags))
check('collections array present', Array.isArray(afterMigrate.collections), JSON.stringify(afterMigrate.collections))
check('tagIds normalized', Array.isArray(firstBook.tagIds), JSON.stringify(firstBook.tagIds))

// 3b) v5 标签树：多级、环检测、级联清理
const topTag = store.createTag('题材', null)
const subTag = store.createTag('热血', topTag?.id ?? null)
const deepTag = store.createTag('战斗', subTag?.id ?? null)
check('tag created', topTag !== null && subTag !== null && deepTag !== null, `${topTag?.name} / ${subTag?.name} / ${deepTag?.name}`)
check('tag path', store.tagPath(deepTag!.id) === '题材 / 热血 / 战斗', store.tagPath(deepTag!.id))
// 同父同名：幂等 —— 返回已存在的那个节点（用户输入已存在的标签名时，
// 最自然的期望是「挂上它」而不是报错）
const dupTag = store.createTag('热血', topTag!.id)
check('dup tag is idempotent', dupTag !== null && dupTag.id === subTag!.id, dupTag?.id ?? 'null')
// 挂到自身后代：拒绝（防环）
const cycleTag = store.renameTag(topTag!.id, '题材2', deepTag!.id)
check('cycle rejected', cycleTag === null, 'null')
// 书籍挂多标签
const tagged = store.updateMeta(firstBook.id, { tagIds: [topTag!.id, subTag!.id] })
check('book multi-tag', tagged !== null && tagged.tagIds.length === 2, JSON.stringify(tagged?.tagIds))
// 删父标签：子标签提升到父级，书籍引用同步清理
store.deleteTag(topTag!.id)
const afterDelete = store.getBook(firstBook.id)
check('tag ref cleaned', afterDelete !== null && afterDelete.tagIds.length === 0, JSON.stringify(afterDelete?.tagIds))
const survived = store.listTags().find((tag) => tag.id === subTag!.id)
check('child promoted to root', survived !== undefined && survived.parentId === null, `${survived?.parentId}`)

// 3c) v5 合集：跨源混搭 + 规则自动收集
const collection = store.createCollection('混合合集', [firstBook.id])
check('collection created', collection !== null && collection.bookIds.length === 1, JSON.stringify(collection))
const renamed = store.updateCollection(collection!.id, { name: '混合合集2' })
check('collection renamed', renamed !== null && renamed.name === '混合合集2', renamed?.name ?? 'null')
const autoCollection = store.createCollection('自动合集', [], { kind: 'kind', value: 'comic' })
check('auto collection rule', autoCollection !== null && autoCollection.rule?.kind === 'kind', JSON.stringify(autoCollection?.rule))

// 3d) 修改挂载源：source id 不变，旧地址下的书目必须清掉（否则书架留下打不开的幽灵）
const editSourceId = 'src-edit-test'
store.addSource({
  id: editSourceId,
  kind: 'smb',
  label: '旧目录',
  uri: 'smb://192.168.1.10/share/benzi',
  createdAt: 1700000000000,
})
const movedBook = {
  ...firstBook,
  id: 'book-edit-test',
  sourceId: editSourceId,
  relPath: '60/旧书.zip',
  uri: 'lp://smb/60/旧书.zip',
  title: '旧书'
}
store.upsertBooks([movedBook])
const removedByEdit = store.updateSource(editSourceId, {
  uri: 'smb://192.168.1.10/share/benzi/60',
  label: '新目录',
})
const edited = store.getSource(editSourceId)
check('编辑挂载源：source id 不变', edited !== null && edited.id === editSourceId, edited?.id ?? 'null')
check('编辑挂载源：uri 已替换', edited?.uri === 'smb://192.168.1.10/share/benzi/60', edited?.uri ?? 'null')
check('编辑挂载源：显示名已替换', edited?.label === '新目录', edited?.label ?? 'null')
check('编辑挂载源：createdAt 保留', edited?.createdAt === 1700000000000, String(edited?.createdAt))
check('编辑挂载源：旧索引被清空', removedByEdit.length === 1 && store.listBooksOfSource(editSourceId).length === 0, `removed=${removedByEdit.length}`)
check('编辑挂载源：旧书从书库消失', store.getBook('book-edit-test') === null)
check('编辑挂载源：lastScanAt 归零（等待重扫）', edited?.lastScanAt === undefined, String(edited?.lastScanAt))

// 3e) 漫画页尺寸缓存：写入带文件身份，换文件后整本作废
const sizeBookId = firstBook.id
store.writePageSizes(sizeBookId, 'rev-a', [
  { pageIndex: 0, width: 1200, height: 1800 },
  { pageIndex: 1, width: 1200, height: 1800 },
])
const cachedSizes = store.readPageSizes(sizeBookId)
check(
  '页尺寸缓存：写入后可读且带 revision',
  cachedSizes.revision === 'rev-a' && cachedSizes.sizes.length === 2,
  JSON.stringify(cachedSizes)
)
store.writePageSizes(sizeBookId, 'rev-b', [{ pageIndex: 0, width: 800, height: 600 }])
const replacedSizes = store.readPageSizes(sizeBookId)
check(
  '页尺寸缓存：revision 变化时旧页整本清掉',
  replacedSizes.revision === 'rev-b' &&
    replacedSizes.sizes.length === 1 &&
    replacedSizes.sizes[0]?.width === 800,
  JSON.stringify(replacedSizes)
)
store.deletePageSizes([sizeBookId])
check(
  '页尺寸缓存：删书 / 换文件可整本清理',
  store.readPageSizes(sizeBookId).sizes.length === 0,
  JSON.stringify(store.readPageSizes(sizeBookId))
)

// 4) 迁移 A -> B
let lastPhase = ''
const result = await migrateDataRoot({
  fromDir: A,
  toDir: B,
  onProgress: (p) => { lastPhase = p.phase }
})
check('migrate ok', result.ok, JSON.stringify({ files: result.copiedFiles, bytes: result.copiedBytes, phase: lastPhase }))
check('B library exists', fs.existsSync(path.join(B, 'lumenprism.db')))
check('B covers copied', fs.readdirSync(path.join(B, 'covers')).length === 5, String(fs.readdirSync(path.join(B, 'covers')).length))
check('A backup created', result.backupFile !== null && fs.existsSync(result.backupFile), result.backupFile ?? 'null')
check('A untouched', fs.existsSync(path.join(A, 'library.json')) && fs.readdirSync(path.join(A, 'covers')).length === 5)

// 5) 切指针到 B
writeDataRoot(U, B, A)
const now = resolveDataRoot(U)
check('pointer -> B with origin', now.dataDir === B && now.migratedFrom === A, `${now.dataDir} <- ${now.migratedFrom}`)

// 6) 目标已有书库 -> 拒绝
let rejected = ''
try {
  await migrateDataRoot({ fromDir: B, toDir: B, onProgress: () => undefined })
} catch (e) { rejected = (e as Error).message }
check('reject same dir', rejected.length > 0, rejected)
let rejected2 = ''
try {
  await migrateDataRoot({ fromDir: B, toDir: A, onProgress: () => undefined })
} catch (e) { rejected2 = (e as Error).message }
check('reject existing library', rejected2.includes('已存在书库数据'), rejected2)
check('B stays intact', fs.existsSync(path.join(B, 'lumenprism.db')))

// 7) 指针目标不可用 -> 回退默认且不覆写指针
const cfgPath = path.join(U, 'bootstrap.json')
const blocker = path.join(ROOT, 'blocker')
fs.writeFileSync(blocker, 'not a directory', 'utf8')
fs.writeFileSync(cfgPath, JSON.stringify({ version: 1, dataDir: path.join(blocker, 'nested'), migratedFrom: null }), 'utf8')
const before = fs.readFileSync(cfgPath, 'utf8')
const fallback = resolveDataRoot(U)
check('fallback on missing dir', fallback.dataDir === U && fallback.warning !== null, String(fallback.warning))
check('pointer not overwritten', fs.readFileSync(cfgPath, 'utf8') === before)

console.log('TEMP', ROOT)
store.close()
fs.rmSync(ROOT, { recursive: true, force: true })

