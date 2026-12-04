/**
 * 本地音频音轨：书籍 ↔ 用户磁盘音频文件的绑定。
 *
 * 设计取舍：
 *  - 音频本体**不入库**，SQLite 里也不存 BLOB。库里只留一个很小的侧车 JSON
 *    （dataDir/audio-tracks.json），记录绝对路径与展示元信息；
 *  - 渲染层永远拿不到绝对路径，只拿 lpaudio:// 地址，由主进程按 id 解析；
 *  - 移除一条记录只删元数据，绝不删用户磁盘上的音频；
 *  - 路径不存在 / 文件被移走时，list 直接过滤掉，不把死链抛给播放器。
 */

import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { audioTrackUrl, type AudioTrack } from '../../shared/ipc'

const AUDIO_FILE = 'audio-tracks.json'
const AUDIO_VERSION = 1
const MAX_TRACKS_PER_BOOK = 50
const MAX_TRACKS_TOTAL = 500
const AUDIO_EXTENSIONS = new Set(['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus', '.webm'])

interface StoredTrack {
  id: string
  name: string
  path: string
  mediaType: string
  size: number
  addedAt: number
  duration: number
}

interface AudioFile {
  version: number
  books: Record<string, StoredTrack[]>
}

function mediaTypeForAudio(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.mp3') return 'audio/mpeg'
  if (ext === '.m4a') return 'audio/mp4'
  if (ext === '.aac') return 'audio/aac'
  if (ext === '.flac') return 'audio/flac'
  if (ext === '.wav') return 'audio/wav'
  if (ext === '.ogg') return 'audio/ogg'
  if (ext === '.opus') return 'audio/ogg'
  if (ext === '.webm') return 'audio/webm'
  return 'application/octet-stream'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export class AudioTrackService {
  private readonly filePath: string
  private readonly tempPath: string
  private books: Record<string, StoredTrack[]> = {}

  constructor(dataDir: string) {
    this.filePath = path.join(path.resolve(dataDir), AUDIO_FILE)
    this.tempPath = `${this.filePath}.tmp`
    this.load()
  }

  private load(): void {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as unknown
      if (!isPlainObject(parsed) || !isPlainObject(parsed['books'])) return
      for (const [bookId, list] of Object.entries(parsed['books'])) {
        if (!Array.isArray(list)) continue
        const tracks: StoredTrack[] = []
        for (const item of list) {
          if (!isPlainObject(item)) continue
          const id = item['id']
          const file = item['path']
          if (typeof id !== 'string' || typeof file !== 'string') continue
          tracks.push({
            id,
            name: typeof item['name'] === 'string' ? item['name'] : path.basename(file),
            path: path.resolve(file),
            mediaType:
              typeof item['mediaType'] === 'string'
                ? item['mediaType']
                : mediaTypeForAudio(file),
            size: typeof item['size'] === 'number' && Number.isFinite(item['size']) ? item['size'] : 0,
            addedAt:
              typeof item['addedAt'] === 'number' && Number.isFinite(item['addedAt'])
                ? item['addedAt']
                : 0,
            duration:
              typeof item['duration'] === 'number' && Number.isFinite(item['duration'])
                ? Math.max(0, item['duration'])
                : 0,
          })
        }
        this.books[bookId] = tracks
      }
    } catch {
      // 文件不存在是正常情况；坏档按空侧车处理，不阻塞阅读
      this.books = {}
    }
  }

  private save(): boolean {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const payload: AudioFile = { version: AUDIO_VERSION, books: this.books }
      fs.writeFileSync(this.tempPath, JSON.stringify(payload), 'utf8')
      fs.renameSync(this.tempPath, this.filePath)
      return true
    } catch (error) {
      console.warn('[audio] 写入音轨侧车失败：', error)
      return false
    }
  }

  list(bookId: string): AudioTrack[] {
    const tracks = this.books[bookId] ?? []
    const alive = tracks.filter((track) => {
      try {
        return fs.statSync(track.path).isFile()
      } catch {
        return false
      }
    })
    if (alive.length !== tracks.length) {
      this.books[bookId] = alive
      this.save()
    }
    return alive.map((track) => this.toPublic(bookId, track))
  }

  /** 只接受用户通过系统选择器选中的文件；路径由主进程校验，不接受渲染层任意路径。 */
  add(bookId: string, files: readonly string[]): AudioTrack[] {
    const total = Object.values(this.books).reduce((sum, list) => sum + list.length, 0)
    const current = this.books[bookId] ?? []
    if (current.length >= MAX_TRACKS_PER_BOOK) {
      throw new Error(`单本书最多绑定 ${MAX_TRACKS_PER_BOOK} 条音轨`)
    }
    if (total >= MAX_TRACKS_TOTAL) throw new Error(`音轨总数最多 ${MAX_TRACKS_TOTAL} 条`)

    const existingPaths = new Set(current.map((track) => track.path.toLowerCase()))
    const next = [...current]
    for (const file of files) {
      if (next.length >= MAX_TRACKS_PER_BOOK) break
      if (total + next.length - current.length >= MAX_TRACKS_TOTAL) break
      const absolute = path.resolve(file)
      const ext = path.extname(absolute).toLowerCase()
      if (!AUDIO_EXTENSIONS.has(ext)) {
        throw new Error(`不支持的音频格式：${path.basename(absolute)}`)
      }
      if (existingPaths.has(absolute.toLowerCase())) continue
      let stat: fs.Stats
      try {
        stat = fs.statSync(absolute)
      } catch {
        throw new Error(`音频文件不存在：${path.basename(absolute)}`)
      }
      if (!stat.isFile()) throw new Error(`不是普通文件：${path.basename(absolute)}`)
      const track: StoredTrack = {
        id: randomUUID(),
        name: path.basename(absolute),
        path: absolute,
        mediaType: mediaTypeForAudio(absolute),
        size: stat.size,
        addedAt: Date.now(),
        duration: 0,
      }
      next.push(track)
      existingPaths.add(absolute.toLowerCase())
    }
    this.books[bookId] = next
    this.save()
    return this.list(bookId)
  }

  remove(bookId: string, trackId: string): AudioTrack[] {
    const current = this.books[bookId] ?? []
    this.books[bookId] = current.filter((track) => track.id !== trackId)
    this.save()
    return this.list(bookId)
  }

  update(bookId: string, trackId: string, patch: { duration?: number; name?: string }): AudioTrack[] {
    const current = this.books[bookId] ?? []
    this.books[bookId] = current.map((track) => {
      if (track.id !== trackId) return track
      return {
        ...track,
        duration:
          typeof patch.duration === 'number' && Number.isFinite(patch.duration)
            ? Math.max(0, patch.duration)
            : track.duration,
        name:
          typeof patch.name === 'string' && patch.name.trim().length > 0
            ? patch.name.trim().slice(0, 200)
            : track.name,
      }
    })
    this.save()
    return this.list(bookId)
  }

  /** 协议处理器用：按 book + track id 找回真实文件。 */
  resolve(bookId: string, trackId: string): { path: string; mediaType: string; size: number } | null {
    const track = (this.books[bookId] ?? []).find((item) => item.id === trackId)
    if (track === undefined) return null
    try {
      const stat = fs.statSync(track.path)
      if (!stat.isFile()) return null
      return { path: track.path, mediaType: track.mediaType, size: stat.size }
    } catch {
      return null
    }
  }

  private toPublic(bookId: string, track: StoredTrack): AudioTrack {
    return {
      id: track.id,
      bookId,
      name: track.name,
      mediaType: track.mediaType,
      size: track.size,
      addedAt: track.addedAt,
      duration: track.duration,
      url: audioTrackUrl(bookId, track.id),
    }
  }
}
