import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import type { BookItem } from '@reader/core'

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-probe-'))
const DATA = path.join(TEMP, 'data')
fs.mkdirSync(DATA, { recursive: true })
const store = new LibraryStore(DATA)
store.addSource({ id: 'src1', kind: 'local', label: 'x', uri: TEMP, createdAt: Date.now() })

const mk = (id: string): BookItem => ({
  id, sourceId: 'src1', uri: `lp://local/${id}`, relPath: `${id}.cbz`, title: id,
  format: 'cbz', kind: 'comic', confidence: 1, needsConfirm: false, evidence: [],
  overridden: false, sizeBytes: 1, mtime: 0, groupPath: '', tags: [], tagIds: [],
  author: null, series: null, seriesIndex: null, pageCount: 1, coverPath: null,
  addedAt: Date.now(), progress: null,
})
store.upsertBooks([mk('b1'), mk('b2')])
store.saveProgress('b1', { permille: 500, pageIndex: 5, charOffset: 0 })
store.flush()
const pfile = path.join(DATA, 'progress.json')
console.log('AFTER FLUSH:', fs.readFileSync(pfile, 'utf8'))
store.removeBooks(['b1'])
await new Promise((r) => setTimeout(r, 800))
console.log('AFTER removeBooks+800ms:', fs.readFileSync(pfile, 'utf8'))
console.log('ORPHAN PRESENT?', fs.readFileSync(pfile, 'utf8').includes('b1'))
