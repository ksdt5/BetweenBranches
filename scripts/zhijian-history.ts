/**
 * Read-only Codex history for the standalone app. A scan refreshes the directory
 * index and reads headers of changed files. catalogList() separately derives
 * root topics. Only snapshot() hydrates the group's event streams. Never
 * derive a filesystem path from a browser-supplied ID.
 */
import { constants, type Stats } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ZhijianCatalog } from './zhijian-catalog'
import { DirectoryScan } from './zhijian-scan'
import { fingerprint, readLines } from './zhijian-lines'
import { ZhijianRollout, project } from '../extension/src/zhijian-rollout'
import { warning } from '../extension/src/zhijian-warnings'
import type { SessionSummary, Snapshot } from '../shared/zhijian'

interface Header { id: string; parent?: string; child: boolean }
interface FileInfo { path: string; stat: Stats; header?: Header }
interface Group { summary: SessionSummary; files: FileInfo[] }
interface Progress {
  file: FileInfo
  parser: ZhijianRollout
  offset: number
  fingerprint: string
  skipped: boolean
}

const READ_ONLY = constants.O_RDONLY | constants.O_NOFOLLOW
const MAX_HEADER_BYTES = 1024 * 1024
const MAX_OPEN_GROUPS = 4

async function* paths(dir: string, depth = 0): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (depth === 3) {
      if (entry.isFile() && /^rollout-[\w-]+\.jsonl$/.test(entry.name)) yield join(dir, entry.name)
    } else if (entry.isDirectory() && (depth ? /^\d{2}$/ : /^\d{4}$/).test(entry.name)) {
      yield* paths(join(dir, entry.name), depth + 1)
    }
  }
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value)
}

function parseHeader(bytes: Buffer): Header | undefined {
  const { type, payload } = JSON.parse(bytes.toString('utf8'))
  const id = payload?.id ?? payload?.session_id
  if (type !== 'session_meta' || !isId(id)) return
  const role = payload.source?.subagent
  const spawn = role?.thread_spawn
  // Permission reviews and internal helper tasks can also have a top-level
  // parent_thread_id. They are neither independent chats nor spawned agents.
  if (payload.thread_source === 'guardian_review' || (role != null && !spawn)) return
  const child = !!spawn || payload.thread_source === 'subagent' ||
    (!!payload.agent_path && isId(payload.parent_thread_id))
  const parent = spawn?.parent_thread_id ?? (child ? payload.parent_thread_id : undefined)
  return { id, child, parent: isId(parent) ? parent : undefined }
}

async function readHeader(path: string): Promise<Header | undefined> {
  const file = await open(path, READ_ONLY)
  try {
    const chunks: Buffer[] = []
    for (let pos = 0; pos < MAX_HEADER_BYTES;) {
      const buf = Buffer.allocUnsafe(32768)
      const { bytesRead } = await file.read(buf, 0, buf.length, pos)
      if (!bytesRead) break
      const block = buf.subarray(0, bytesRead)
      const end = block.indexOf(10)
      chunks.push(end < 0 ? block : block.subarray(0, end))
      if (end >= 0) break
      pos += bytesRead
    }
    try { return parseHeader(Buffer.concat(chunks)) }
    catch { return undefined } // Empty or incomplete header. Retry after the next write.
  } finally { await file.close() }
}

function sameFile(a: Stats, b: Stats): boolean {
  return a.ino === b.ino && a.dev === b.dev && a.birthtimeMs === b.birthtimeMs
}

async function inspect(path: string, old?: FileInfo): Promise<FileInfo | undefined> {
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || !stat.size) return
    if (old && sameFile(old.stat, stat) && old.stat.size === stat.size &&
        old.stat.mtimeMs === stat.mtimeMs && old.stat.ctimeMs === stat.ctimeMs) return old
    return { path, stat, header: await readHeader(path) }
  } catch { return undefined } // Removed, rotated, or temporarily inaccessible.
}

/** Resolve every ancestor chain anew on each scan, including late arrivals.
 * A missing parent leaves the highest known child independently selectable. */
function groupFiles(files: Iterable<FileInfo>, previous: Map<string, Group>) {
  const byId = new Map<string, FileInfo>()
  for (const file of files) {
    const id = file.header?.id
    if (!id) continue
    const old = byId.get(id)
    if (!old || file.stat.mtimeMs > old.stat.mtimeMs ||
        (file.stat.mtimeMs === old.stat.mtimeMs && file.path < old.path)) byId.set(id, file)
  }

  const roots = new Map<string, string>()
  const groups = new Map<string, Group>()
  for (const [id, file] of byId) {
    let root = id
    const seen = new Set<string>()
    while (!roots.has(root)) {
      seen.add(root)
      const parent = byId.get(root)?.header?.parent
      if (!parent || !byId.has(parent)) break
      if (seen.has(parent)) {
        const chain = [...seen]
        root = chain.slice(chain.indexOf(parent)).sort()[0]
        break
      }
      root = parent
    }
    root = roots.get(root) ?? root
    for (const item of seen) roots.set(item, root)
    let group = groups.get(root)
    if (!group) {
      const summary: SessionSummary = { id: root, updated: 0, members: 0 }
      if (byId.get(root)?.header?.child) summary.orphan = true
      groups.set(root, group = { summary, files: [] })
    }
    group.files.push(file)
    group.summary.members++
    group.summary.updated = Math.max(group.summary.updated, Math.floor(file.stat.mtimeMs))
  }
  for (const [root, group] of groups) {
    group.files.sort((a, b) => a.path.localeCompare(b.path))
    const old = previous.get(root)
    if (!old) continue
    // An older backfilled file or two writes in the same millisecond must also
    // invalidate the group's client revision, without resetting it on every poll.
    const changed = old.files.length !== group.files.length ||
      old.files.some((file, i) => file !== group.files[i])
    group.summary.updated = Math.max(group.summary.updated, old.summary.updated + Number(changed))
  }
  return { roots, groups }
}

async function ingest(file: FileInfo, old?: Progress): Promise<Progress> {
  if (old?.file === file) return old
  const handle = await open(file.path, READ_ONLY)
  try {
    const stat = await handle.stat()
    if (!sameFile(stat, file.stat) || stat.size < file.stat.size) {
      throw new Error('会话记录正在变化，请稍后重试')
    }
    const resume = old && sameFile(file.stat, old.file.stat) && file.stat.size > old.file.stat.size &&
      old.fingerprint === await fingerprint(handle, old.offset)
    const state: Progress = resume ? { ...old, file } : {
      file, parser: new ZhijianRollout(file.header!.id), offset: 0, fingerprint: '', skipped: false,
    }
    await readLines(handle, file.stat.size, state, line => state.parser.push(line))
    state.fingerprint = await fingerprint(handle, state.offset)
    return state
  } finally { await handle.close() }
}

export class ZhijianHistory {
  private directoryNames = new ZhijianCatalog('codex')
  private index = new Map<string, FileInfo>()
  private catalog = groupFiles([], new Map())
  private cache = new Map<string, Map<string, Progress>>()
  private queue = Promise.resolve()
  private disposed = false

  private readonly directoryScan: DirectoryScan
  constructor(private readonly directory = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')) {
    this.directoryScan = new DirectoryScan(directory)
  }

  // Serialize concurrent tab refreshes so each parser sees a given byte once.
  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      if (this.disposed) throw new Error('会话索引已关闭')
      return operation()
    })
    this.queue = result.then(() => {}, () => {})
    return result
  }

  private scan = async () => {
    const next = new Map<string, FileInfo>()
    const pending: Promise<void>[] = []
    for await (const path of paths(this.directory)) {
      pending.push(inspect(path, this.index.get(path)).then(file => { if (file) next.set(path, file) }))
      if (pending.length === 16) await Promise.all(pending.splice(0))
    }
    await Promise.all(pending)
    if (this.disposed) throw new Error('会话索引已关闭')
    this.index = next
    this.catalog = groupFiles(next.values(), this.catalog.groups)
    for (const id of this.cache.keys()) if (!this.catalog.groups.has(id)) this.cache.delete(id)
  }

  list(conditional = false): Promise<SessionSummary[]> {
    return this.run(async () => {
      await this.directoryScan.refresh(this.scan,conditional)
      return [...this.catalog.groups.values()].map(group => ({ ...group.summary }))
        .sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id))
    })
  }

  async catalogList(conditional = false):Promise<SessionSummary[]> {
    const rows = await this.run(async()=>{
      await this.directoryScan.refresh(this.scan,conditional)
      return [...this.catalog.groups.values()].map(g=>({summary:{...g.summary},file:g.files.find(f=>f.header?.id===g.summary.id)}))
        .sort((a,b)=>b.summary.updated-a.summary.updated || a.summary.id.localeCompare(b.summary.id))
    })
    return this.directoryNames.list(rows)
  }

  snapshot(id: string, turn?: string): Promise<Snapshot> {
    return this.run(async () => {
      await this.directoryScan.refresh(this.scan)
      const root = this.catalog.roots.get(id)
      const group = root && this.catalog.groups.get(root)
      if (!root || !group) throw new RangeError('未找到会话')
      const old = this.cache.get(root)
      // Discard partial parser mutations if a file rotates during hydration.
      this.cache.delete(root)
      const current = new Map<string, Progress>()
      for (const file of group.files) {
        const key = file.header!.id
        current.set(key, await ingest(file, old?.get(key)))
      }
      if (this.disposed) throw new Error('会话索引已关闭')
      this.cache.set(root, current)
      if (this.cache.size > MAX_OPEN_GROUPS) this.cache.delete(this.cache.keys().next().value!)
      const states = [...current.values()]
      const parsers = states.map(s => s.parser)
      let result: Snapshot
      try { result = project(parsers, root, turn ?? (id !== root ? 'all' : undefined)) }
      catch (err) {
        // If an orphan acquired its parent, the child's old turn ID may no
        // longer be a top-level turn. Validate it against the original file
        // before reopening the complete group so the child stays visible.
        if (id === root || !(err instanceof RangeError) || !turn) throw err
        project([current.get(id)!.parser], id, turn)
        result = project(parsers, root, 'all')
      }
      if (states.some(s => s.skipped)) result.warnings.push(warning.oversized)
      if (group.summary.orphan && !result.warnings.includes(warning.parent)) {
        result.warnings.push(warning.parent)
      }
      return result
    })
  }

  dispose() {
    this.disposed = true
    this.directoryScan.dispose()
    this.directoryNames.dispose()
    this.index.clear()
    this.catalog.groups.clear()
    this.catalog.roots.clear()
    this.cache.clear()
  }
}
