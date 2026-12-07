/**
 * 拖拽导入 + 运行日志 + 磁盘占用三段 —— node 直跑，不开 Electron。
 *
 * 覆盖：
 *   A  导入的纯规则：扩展名 / 重名让路 / 结果话术 / 「在不在书库里」
 *   B  真拷贝：文件进书库、重名另起名字、同名同大小跳过、书库里的不重复拷、不支持的格式失败、文件夹合并
 *   C  运行日志：格式 / 尾部 / 轮转 / 清空 / 导出 / console 接管
 *   D  IPC 五处同步（通道常量 / 主进程 handler / preload / 类型 / 数据占用三字段）
 *   E  静态接线：拖放蒙层挂在应用根上、日志段在设置页、界面报错桥在入口
 *
 * 运行：npm run verify:ingest
 */

import {
  describeImport,
  extensionOfName,
  isImportableFileName,
  isInsideDir,
  planImportName,
  relativePath,
  summarizeImport,
  type ImportEntryResult
} from '@reader/core'
import { BookImporter } from '../apps/desktop/src/main/library/importer'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import {
  LOG_ROTATE_BYTES,
  RuntimeLog,
  formatLogLine,
  renderConsoleArg
} from '../apps/desktop/src/main/store/runtimeLog'
import { IPC } from '../apps/desktop/src/shared/ipc'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Scanner } from '../apps/desktop/src/main/library/scanner'

const REPO = path.resolve(import.meta.dirname, '..')
const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf8').replace(/\r\n/g, '\n')

let failures = 0
let passes = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
    return
  }
  failures += 1
  console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
}

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-ingest-'))
const entry = (partial: Partial<ImportEntryResult>): ImportEntryResult => ({
  source: 'x',
  status: 'copied',
  relPath: '',
  copiedFiles: 0,
  copiedBytes: 0,
  skippedFiles: 0,
  message: '',
  ...partial
})

/* ── A 纯规则 ─────────────────────────────────────────────────────────── */
check('A1 扩展名小写', extensionOfName('Book.CBZ') === 'cbz' && extensionOfName('noext') === '' && extensionOfName('.gitkeep') === '')
check('A2 能收的格式', isImportableFileName('a.cbz') && isImportableFileName('b.pdf') && isImportableFileName('c.txt') && isImportableFileName('d.PNG'))
check('A3 不能收的格式', !isImportableFileName('setup.exe') && !isImportableFileName('notes') && !isImportableFileName('x.cbz.tmp'))
check(
  'A3b ★ 带目录的路径只取文件名尾段（目录名里的点不算扩展名）',
  extensionOfName('资料夹.v2/无扩展名') === '' && isImportableFileName('D:\\书\\第1卷.cbz') && !isImportableFileName('D:\\a.b\\readme')
)
check('A4 不重名就不改名', planImportName('书.cbz', ['别的.cbz']) === '书.cbz')
check('A5 重名另起 (2) (3)', planImportName('书.cbz', ['书.cbz']) === '书 (2).cbz' && planImportName('书.cbz', ['书.cbz', '书 (2).cbz']) === '书 (3).cbz')
check('A6 大小写不敏感（Windows）', planImportName('Book.CBZ', ['book.cbz']) === 'Book (2).CBZ')
check('A7 没扩展名的也另起名字', planImportName('README', ['README']) === 'README (2)')
check('A8 扩展名不会被切开', planImportName('v1.2.cbz', ['v1.2.cbz']) === 'v1.2 (2).cbz')

const inLibrary = summarizeImport([entry({ status: 'skipped' })])
check('A9 整项跳过不算失败', inLibrary.failed === 0 && inLibrary.skipped === 1)
const allFailed = describeImport(summarizeImport([entry({ status: 'failed', message: 'x' })]))
check('A10 全部失败 → 口气是 error，不说「导入完成」', allFailed.tone === 'error' && !allFailed.text.includes('导入 '), allFailed.text)
const ok = describeImport(summarizeImport([entry({ copiedFiles: 3, copiedBytes: 5 * 1024 * 1024 })]))
check('A11 成功 → success 并带数量与体积', ok.tone === 'success' && ok.text.includes('3 个文件') && ok.text.includes('5.0 MB'), ok.text)
const partial = describeImport(summarizeImport([entry({ copiedFiles: 1 }), entry({ status: 'failed' })]))
check('A12 有失败 → info 并点出几项失败', partial.tone === 'info' && partial.text.includes('1 项失败'), partial.text)
const dup = describeImport(summarizeImport([entry({ copiedFiles: 0, skippedFiles: 4 })]))
check('A13 文件都有了 → info，不说成功也不说失败', dup.tone === 'info' && dup.text.includes('已经有了'), dup.text)
check('A14 空结果 → info', describeImport(summarizeImport([])).tone === 'info')

check('A15 在目录里：自身 / 子路径', isInsideDir('/a/b', '/a/b') && isInsideDir('/a/b/c/d.cbz', '/a/b'))
check('A16 不在目录里：前缀相同但不是子路径', !isInsideDir('/a/bc', '/a/b') && !isInsideDir('/x', '/a/b'))
check('A17 分隔符混用与尾部斜杠', isInsideDir('C:\\lib\\sub\\', 'C:/lib', true) && relativePath('C:\\lib\\sub\\x.cbz', 'C:/lib', true) === 'sub/x.cbz')
check('A18 大小写敏感平台不混', !isInsideDir('/A/B', '/a/b') && relativePath('/a/b', '/x') === '')

/* ── B 真拷贝 ──────────────────────────────────────────────────────────── */
const SRC_ID = 'src-ingest'
const libraryDir = path.join(TEMP, 'library')
fs.mkdirSync(path.join(libraryDir, '已有', 'sub'), { recursive: true })
fs.writeFileSync(path.join(libraryDir, '已有', '书.cbz'), 'SAME-SIZE')
fs.writeFileSync(path.join(libraryDir, '已有', 'sub', '书.cbz'), 'OLD')
fs.writeFileSync(path.join(libraryDir, '重名.cbz'), 'AAAA')
const outside = path.join(TEMP, 'outside')
fs.mkdirSync(path.join(outside, '已有', 'sub'), { recursive: true })
fs.mkdirSync(path.join(outside, '空文件夹'), { recursive: true })
fs.writeFileSync(path.join(outside, '新书.cbz'), 'NEW')
fs.writeFileSync(path.join(outside, '重名.cbz'), 'BBBBB')
fs.writeFileSync(path.join(outside, '已有', '书.cbz'), 'SAME-SIZE')
fs.writeFileSync(path.join(outside, '已有', 'sub', 'p001.png'), 'PNG')
fs.writeFileSync(path.join(outside, '已有', 'sub', '书.cbz'), 'DIFFERENT')
fs.writeFileSync(path.join(outside, 'setup.exe'), 'MZ')

const store = new LibraryStore(path.join(TEMP, 'data'))
store.addSource({ id: SRC_ID, kind: 'local', label: '测试', uri: libraryDir, createdAt: Date.now() })
const scanCalls: string[] = []
const fakeScanner = {
  async scan(sourceId: string): Promise<{ sourceId: string }> {
    scanCalls.push(sourceId)
    return { sourceId }
  }
} as unknown as Scanner
const importer = new BookImporter(store, fakeScanner)

const first = await importer.importPaths([
  path.join(outside, '新书.cbz'),
  path.join(outside, '已有'),
  path.join(outside, 'setup.exe'),
  path.join(libraryDir, '已有', '书.cbz')
])
check('B1 目标是第一个本地源', first.sourceId === SRC_ID && first.targetDir === libraryDir)
check('B2 新文件拷进去', first.entries[0]?.status === 'copied' && fs.readFileSync(path.join(libraryDir, '新书.cbz'), 'utf8') === 'NEW')
check('B3 原件留在原地（是拷不是移）', fs.existsSync(path.join(outside, '新书.cbz')))
check('B4 文件夹合并：拷新的、跳过已有的', first.entries[1]?.status === 'merged' && first.entries[1]?.copiedFiles === 2 && first.entries[1]?.skippedFiles === 1, JSON.stringify(first.entries[1]))
check(
  'B5 合并结果：同名同大小没动、同名不同大小另起名字、新文件进去了',
  fs.readFileSync(path.join(libraryDir, '已有', '书.cbz'), 'utf8') === 'SAME-SIZE' &&
    fs.readFileSync(path.join(libraryDir, '已有', 'sub', '书 (2).cbz'), 'utf8') === 'DIFFERENT' &&
    fs.readFileSync(path.join(libraryDir, '已有', 'sub', 'p001.png'), 'utf8') === 'PNG'
)
check('B6 不支持的格式：失败并说明原因', first.entries[2]?.status === 'failed' && first.entries[2]?.message.includes('.exe'), first.entries[2]?.message)
check('B7 拖的是书库里的东西：跳过，不长副本', first.entries[3]?.status === 'skipped' && !fs.existsSync(path.join(libraryDir, '书 (2).cbz')))
check('B8 汇总口径一致', first.summary.copiedFiles === 3 && first.summary.failed === 1 && first.summary.skipped === 1)
check('B9 拷了东西就重扫一次', scanCalls.length === 1 && scanCalls[0] === SRC_ID)

// 再拖：同一本书（同名同大小）跳过；同名不同大小的另起名字
const again = await importer.importPaths([path.join(outside, '新书.cbz'), path.join(outside, '重名.cbz'), path.join(outside, '已有')])
check('B10 同一本书拖第二次：零拷贝', again.entries[0]?.status === 'skipped' && again.entries[0]?.skippedFiles === 1 && !fs.existsSync(path.join(libraryDir, '新书 (2).cbz')))
check('B11 同名不同大小：另起名字，不盖掉旧的', again.entries[1]?.relPath === '重名 (2).cbz' && fs.readFileSync(path.join(libraryDir, '重名.cbz'), 'utf8') === 'AAAA' && fs.readFileSync(path.join(libraryDir, '重名 (2).cbz'), 'utf8') === 'BBBBB')
check('B11b 文件夹第二次：零拷贝', again.entries[2]?.status === 'skipped' && again.entries[2]?.copiedFiles === 0)
check('B12 这一批拷了一个文件 → 重扫一次', scanCalls.length === 2 && again.summary.copiedFiles === 1)
// 第三次：让过路的那个「重名 (2).cbz」也认得出来，不再攒 (3)
const third = await importer.importPaths([path.join(outside, '重名.cbz'), path.join(outside, '已有')])
check('B12b 让过路的文件再拖一次：零拷贝，不长出 (3)', third.summary.copiedFiles === 0 && !fs.existsSync(path.join(libraryDir, '重名 (3).cbz')) && !fs.existsSync(path.join(libraryDir, '已有', 'sub', '书 (3).cbz')), JSON.stringify(third.entries))
const nothing = await importer.importPaths([path.join(outside, '空文件夹'), path.join(outside, '新书.cbz')])
check('B13 一批里一个新文件都没有：不重扫', nothing.summary.copiedFiles === 0 && nothing.scan === null && scanCalls.length === 2, JSON.stringify(nothing.summary))
check('B14 空文件夹：跳过并说明原因', nothing.entries[0]?.status === 'skipped' && nothing.entries[0]?.message.includes('没有文件'))
// 清掉上面两本，避免后面的断言受影响
fs.rmSync(path.join(libraryDir, '新书.cbz'), { force: true })
fs.rmSync(path.join(libraryDir, '新书 (2).cbz'), { force: true })

const emptyStore = new LibraryStore(path.join(TEMP, 'data-empty'))
let noSourceMessage = ''
try {
  await new BookImporter(emptyStore, fakeScanner).importPaths([path.join(outside, '新书.cbz')])
} catch (error) {
  noSourceMessage = error instanceof Error ? error.message : String(error)
}
check('B14 没有本地源：抛可读的中文错误', noSourceMessage.includes('添加一个本地文件夹'), noSourceMessage)
store.addSource({ id: 'src-remote', kind: 'smb', label: 'NAS', uri: 'smb://nas/x', createdAt: Date.now() })
let remoteMessage = ''
try {
  await importer.importPaths([path.join(outside, '新书.cbz')], 'src-remote')
} catch (error) {
  remoteMessage = error instanceof Error ? error.message : String(error)
}
check('B15 远程源只读：拒绝导入', remoteMessage.includes('远程挂载是只读的'), remoteMessage)
check('B16 指定不存在的源：报错', await importer.importPaths([], 'nope').then(() => false, () => true))
check('B17 远程源不会被当成默认目标', (await importer.importPaths([])).sourceId === SRC_ID)

/* ── C 运行日志 ────────────────────────────────────────────────────────── */
check('C1 一行的格式', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} W hello$/.test(formatLogLine('warn', 'hello', new Date(2026, 10, 30, 8, 51, 27, 123))), formatLogLine('warn', 'hello', new Date(2026, 10, 30, 8, 51, 27, 123)))
const multi = formatLogLine('error', 'a\nb', new Date(0))
check('C2 多行每行都带前缀（方便 grep）', multi.split('\n').every((line) => / E [ab]$/.test(line)), multi)
check('C3 Error 带堆栈', renderConsoleArg(new TypeError('boom')).includes('TypeError: boom') && renderConsoleArg({ a: 1 }) === '{"a":1}' && renderConsoleArg('s') === 's')
const circular: Record<string, unknown> = {}
circular.self = circular
check('C4 循环引用不炸', typeof renderConsoleArg(circular) === 'string')

const logsDir = path.join(TEMP, 'logs')
const log = new RuntimeLog(logsDir)
await log.install()
log.write('info', '第一行')
log.write('error', '第二行')
const tail = await log.tail(10)
check('C5 构造后立刻 write 也不会丢（目录先建好）', fs.existsSync(path.join(logsDir, 'main.log')) && tail.join('\n').includes('第一行') && tail.join('\n').includes(' E 第二行'), tail.join(' | '))
check('C6 tail(n) 取最后 n 行且封顶 500', (await log.tail(1)).length === 1 && (await log.tail(9999)).length <= 500)
const exported = path.join(TEMP, 'export.log')
await log.exportTo(exported)
check('C7 导出是整份当前日志', fs.readFileSync(exported, 'utf8').includes('第一行') && fs.readFileSync(exported, 'utf8').includes('日志开始'))

// 单条消息会被截断（上限 4000 字），所以轮转要靠「很多条」来触发
for (let index = 0; index < 600; index += 1) log.write('info', 'x'.repeat(3900))
await log.flush()
check('C8 超限轮转成 main.1.log', fs.existsSync(path.join(logsDir, 'main.1.log')) && fs.statSync(path.join(logsDir, 'main.log')).size < LOG_ROTATE_BYTES)
log.write('info', '轮转后的第一行')
check('C9 轮转后继续写到新文件', (await log.tail(5)).some((line) => line.includes('轮转后的第一行')))
const before = await log.tail(1)
log.write('info', 'y'.repeat(5000))
check('C10 超长单条被截断', (await log.tail(1))[0]?.includes('已截断') === true && (await log.tail(1))[0] !== before[0])

console.error('console 接管测试')
await log.flush()
check('C11 主进程 console.error 被接进日志', (await log.tail(3)).some((line) => line.includes(' E console 接管测试')))
log.uninstall()
console.error('卸载后不记')
await log.flush()
check('C12 uninstall 后不再记', !(await log.tail(3)).some((line) => line.includes('卸载后不记')))

const rotatedAtStart = new RuntimeLog(path.join(TEMP, 'logs-start'))
fs.mkdirSync(path.join(TEMP, 'logs-start'), { recursive: true })
fs.writeFileSync(path.join(TEMP, 'logs-start', 'main.log'), 'z'.repeat(LOG_ROTATE_BYTES + 1))
await rotatedAtStart.install()
await rotatedAtStart.flush()
check('C13 上次留下的超限文件在启动时轮转', fs.existsSync(path.join(TEMP, 'logs-start', 'main.1.log')) && fs.statSync(path.join(TEMP, 'logs-start', 'main.log')).size < LOG_ROTATE_BYTES)
await rotatedAtStart.clear()
check('C14 清空后只剩一条标记', (await rotatedAtStart.tail(100)).length === 1 && !fs.existsSync(path.join(TEMP, 'logs-start', 'main.1.log')))

/* ── D IPC 五处同步 ────────────────────────────────────────────────────── */
const ipcSrc = read('apps/desktop/src/shared/ipc.ts')
const mainSrc = read('apps/desktop/src/main/ipc/ingest.ts')
const preloadSrc = read('apps/desktop/src/preload/index.ts')
check('D1 通道常量', ['libraryImport', 'logTail', 'logExport', 'logClear', 'logWrite', 'logDir'].every((key) => ipcSrc.includes(`${key}: '`)))
check('D2 主进程 handler', ['libraryImport', 'logTail', 'logExport', 'logClear', 'logWrite', 'logDir'].every((key) => mainSrc.includes(`IPC.${key},`)))
check('D3 preload 暴露', preloadSrc.includes('importPaths(paths: string[], targetSourceId?: string)') && preloadSrc.includes("webUtils.getPathForFile(file)") && preloadSrc.includes('IPC.logTail'))
check('D4 类型：importPaths / logs / pathForFile', /importPaths\(paths: string\[\], targetSourceId\?: string\): Promise<ImportResult>/.test(ipcSrc) && /pathForFile\(file: File\): string/.test(ipcSrc) && /logs: \{[\s\S]*?write\(level: 'info' \| 'warn' \| 'error', message: string\): void/.test(ipcSrc))
check('D5 数据占用三字段', ['libraryBytes: number', 'databaseBytes: number', 'backupBytes: number'].every((field) => ipcSrc.includes(field)))
const dataSrc = read('apps/desktop/src/main/ipc/data.ts')
check('D6 dataInfo 真的算了三段', dataSrc.includes('book.sizeBytes') && dataSrc.includes('DATABASE_FILE') && dataSrc.includes('backupBytes,'))
check('D7 装配：ingest 域被注册、日志与导入器在 bootstrap 里建', read('apps/desktop/src/main/ipc/index.ts').includes('registerIngestHandlers(context, ipc, ingest)') && /new BookImporter\(store, scanner\), runtimeLog/.test(read('apps/desktop/src/main/index.ts')))
check('D8 日志在 bootstrap 第一步就装（后面的启动日志都能留下）', /const userDataDir = app\.getPath\('userData'\)\n\s*\/\/[^\n]*\n\s*const runtimeLog = new RuntimeLog/.test(read('apps/desktop/src/main/index.ts')))

/* ── E 静态接线 ────────────────────────────────────────────────────────── */
const appSrc =
  read('apps/desktop/src/renderer/src/App.tsx') +
  '\n' +
  read('apps/desktop/src/renderer/src/features/shell/AppShell.tsx')
const dropSrc = read('apps/desktop/src/renderer/src/components/DropImportZone.tsx')
check('E1 拖放蒙层挂在应用根上（阅读器里也生效）', appSrc.includes('<DropImportZone />'))
check('E2 drop / dragover 都 preventDefault（否则 Electron 会导航到被拖进来的文件）', /const onDrop = async \(event: DragEvent\): Promise<void> => \{[\s\S]{0,200}event\.preventDefault\(\)/.test(dropSrc) && /const onDragOver = \(event: DragEvent\): void => \{[\s\S]{0,200}event\.preventDefault\(\)/.test(dropSrc))
check('E3 只认来自系统的文件（dataTransfer.types 含 Files）', dropSrc.includes(".includes('Files')"))
check('E4 dragenter / dragleave 用计数器（子元素间穿行不闪烁）', dropSrc.includes('depthRef.current += 1') && dropSrc.includes('Math.max(0, depthRef.current - 1)'))
check('E5 导入后刷新书架并按结果报 toast', dropSrc.includes('await refreshBooks()') && dropSrc.includes('describeImport(result.summary)'))
check('E6 记住上次选的导入目标', dropSrc.includes("localStorage.getItem(TARGET_KEY)") && dropSrc.includes("localStorage.setItem(TARGET_KEY"))
const settingsSrc = read('apps/desktop/src/renderer/src/SettingsView.tsx')
const dataLeavesSrc = read('apps/desktop/src/renderer/src/features/settings/DataLeaves.tsx')
check(
  'E7 日志段在设置页「数据」里',
  settingsSrc.includes('SettingsLeafPane') &&
    read('apps/desktop/src/renderer/src/features/settings/SettingsLeafPane.tsx').includes(
      './DataLeaves'
    ) &&
    dataLeavesSrc.includes('<LogSection />')
)
const bridgeSrc = read('apps/desktop/src/renderer/src/lib/runtimeLogBridge.ts')
check('E8 界面报错桥：console.error / warn + 未捕获异常 + Promise 拒绝', bridgeSrc.includes("console.error =") && bridgeSrc.includes("window.addEventListener('error'") && bridgeSrc.includes("window.addEventListener('unhandledrejection'"))
check('E9 界面报错有限流（不让死循环刷爆 IPC）', bridgeSrc.includes('MAX_PER_SECOND = 40') && bridgeSrc.includes('sent >= MAX_PER_SECOND'))
check('E10 报错桥在入口装上', read('apps/desktop/src/renderer/src/main.tsx').includes('installRuntimeLogBridge()'))
const dataSection = read('apps/desktop/src/renderer/src/components/DataSection.tsx')
check('E11 数据卡片里是两条独立占用条（旧堆叠条与两张桶卡已删）', dataSection.includes('<StorageBar') && dataSection.includes('storage-bar-library') && dataSection.includes('storage-bar-data') && dataSection.includes('data-bytes={props.total}') && dataSection.includes('storage-segment-${segment.key}') && ['comic', 'novel', 'unsupported', 'covers', 'database', 'backups'].every((key) => dataSection.includes(`key: '${key}'`)) && !dataSection.includes('<UsageBar') && !dataSection.includes('<StorageBucket'))
const logSection = read('apps/desktop/src/renderer/src/components/LogSection.tsx')
check('E12 日志段四个动作都在', ['log-refresh', 'log-export', 'log-clear', 'log-open-dir'].every((key) => logSection.includes(key)))

// 库还握着数据库文件：先关再删，否则 Windows 上是 EBUSY
store.close()
emptyStore.close()
try {
  fs.rmSync(TEMP, { recursive: true, force: true })
} catch (error) {
  console.log(`INFO 临时目录没清掉（不影响结果）：${error instanceof Error ? error.message : String(error)}`)
}
console.log(`\n═══ 结果：${passes} 通过 / ${failures} 失败 ═══`)
process.exit(failures > 0 ? 1 : 0)
