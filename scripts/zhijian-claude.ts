import { ZhijianCatalog } from './zhijian-catalog'
import { applyStructuralNames } from '../extension/src/zhijian-labels'
/**
 * Read-only Claude Code adapter for the standalone tree. The index contains
 * only file identities and revisions. A separate background catalog distills
 * root topics. Only snapshot() hydrates detailed tool and subagent facts.
 */
import { constants, type Stats } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { Member, SessionSummary, Snapshot, TreeEvent, Usage } from '../shared/zhijian'

type Data = Record<string, unknown>
const obj = (v: unknown): Data => v && typeof v === 'object' ? v as Data : {}
const str = (v: unknown) => typeof v === 'string' ? v : ''
const key = (v: unknown) => /^[\w.-]{1,128}$/.test(str(v)) ? str(v) : undefined
const num = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined
const root = '@main'
const toolNames: Record<string, string> = {
  Read:'读取文件', Edit:'编辑文件', Write:'写入文件', Bash:'执行命令', Grep:'搜索文本',
  Glob:'查找文件', Agent:'派出子代理', Task:'派出子代理', Workflow:'执行工作流',
  SendMessage:'发送消息', WebSearch:'网页搜索', WebFetch:'读取网页', TaskOutput:'读取任务结果',
}
function title(value: unknown) {
  // Only use a short, explicit duty. Never fall back to a prompt or command.
  const text = str(value).trim()
  return /^[\u3400-\u9fffA-Za-z0-9 ·、，（）-]{2,36}$/.test(text) && /[\u3400-\u9fff]/.test(text)
    && !/sk-|gh[pousr]_|token|password|secret|bearer/i.test(text) ? text : undefined
}

interface Source { path: string; stat: Stats; revision: string; workflow?: string }
interface Group {
  summary: SessionSummary
  files: Map<string, Source>
  extras: Map<string, Source>
  signature: string
}
async function children(dir: string) {
  return readdir(dir, {withFileTypes:true}).catch(() => [])
}
async function source(path: string, workflow?: string): Promise<Source | undefined> {
  const stat = await lstat(path).catch(() => undefined)
  if (!stat?.isFile()) return
  const revision = [path, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
  return {path, stat, revision, workflow}
}

async function index(directory: string, old: Map<string,Group>) {
  const groups = new Map<string,Group>()
  const folders: [string,string][] = []
  function add(map: Map<string,Source>, name: string, file?: Source) {
    if (file && file.stat.mtimeMs >= (map.get(name)?.stat.mtimeMs ?? -1)) map.set(name,file)
  }
  for (const project of await children(directory)) {
    if (!project.isDirectory()) continue
    const dir = join(directory,project.name)
    for (const entry of await children(dir)) {
      if (entry.isDirectory()) { folders.push([entry.name,join(dir,entry.name)]); continue }
      const raw = /^([\w-]{1,110})\.jsonl$/.exec(entry.name)?.[1]
      if (!entry.isFile() || !raw || raw.startsWith('agent-') || raw === 'journal') continue
      const id = 'claude-' + raw
      if (!groups.has(id)) groups.set(id, {
        summary:{id, runtime:'claude', members:1, updated:0}, files:new Map(), extras:new Map(), signature:'',
      })
      add(groups.get(id)!.files, root, await source(join(dir,entry.name)))
    }
  }
  async function visit(group: Group, dir: string, workflow?: string) {
    for (const entry of await children(dir)) {
      const path = join(dir,entry.name)
      if (entry.isDirectory()) {
        await visit(group,path,/^wf_[\w-]+$/.test(entry.name) ? entry.name : workflow)
        continue
      }
      const match = /^agent-([\w-]+)\.(meta\.json|jsonl)$/.exec(entry.name)
      if (!entry.isFile() || !match) continue
      add(match[2] === 'meta.json' ? group.extras : group.files,match[1],await source(path,workflow))
    }
  }
  // Worktree moves can split a main file and its children across projects.
  for (const [name,path] of folders) {
    const group = groups.get('claude-' + name)
    if (!group) continue
    const dir = join(path,'subagents')
    if ((await lstat(dir).catch(() => undefined))?.isDirectory()) await visit(group,dir)
  }
  for (const [id,g] of groups) {
    if (!g.files.has(root)) { groups.delete(id); continue }
    const files = [...g.files.values(), ...g.extras.values()]
    g.signature = files.map(f => f.revision).sort().join('\n')
    const previous = old.get(id)
    const changed = previous?.signature !== g.signature
    g.summary.updated = Math.max(...files.map(f => Math.floor(f.stat.mtimeMs)),
      (previous?.summary.updated ?? 0) + Number(changed))
    g.summary.members = changed ? g.files.size : previous.summary.members
  }
  return groups
}

interface Call { time:number; id:string; name:string; alias?:string; description?:string; target?:string; workflow?:string }
interface Result { time:number; agent?:string; failure?:string; async?:boolean; workflow?:string; ok?:boolean }
interface Meta { call?:string; depth?:number; parent?:string; description?:string; finished?:boolean; alias?:string }

function metadata(raw: Data): Meta {
  return {
    call:key(raw.toolUseId || raw.parentToolUseID || raw.parentToolUseId),
    depth:num(raw.spawnDepth), parent:key(raw.parentAgentId), description:title(raw.description),
    finished:typeof raw.finished === 'boolean' ? raw.finished : undefined, alias:key(raw.agentName),
  }
}
function failure(value: unknown, failed: boolean) {
  if (!failed) return
  const text = str(value).slice(0,1024)
  if (/permission|denied|not allowed/i.test(text)) return '权限不足或请求被拒绝'
  if (/timeout|timed out/i.test(text)) return '调用超时'
  if (/cancel|aborted|killed/i.test(text)) return '任务已取消'
  return '工具返回失败状态'
}
const isDispatch = (name: string) => name === 'Agent' || name === 'Task'
function content(value: unknown) {
  return Array.isArray(value) ? value.map(v => str(obj(v).text)).join('\n') : str(value)
}

class Ledger {
  first = Infinity
  last = -Infinity
  ended = 0
  model?: string
  partial = false
  meta: Meta = {}
  readonly bills = new Map<string,Usage>()
  readonly calls = new Map<string,Call>()
  readonly outputs = new Map<string,Result>()
  readonly notices = new Map<string,Result>()
  readonly inline = new Map<string,{agent?:string; facts:Ledger}>()

  push(raw: Data) {
    const time = Date.parse(str(raw.timestamp))
    if (!Number.isFinite(time)) return
    if (raw.type === 'progress') {
      const data = obj(raw.data), call = key(raw.parentToolUseID), row = obj(data.message)
      if (data.type !== 'agent_progress' || !call) return
      let item = this.inline.get(call)
      if (!item) this.inline.set(call,item = {facts:new Ledger()})
      item.agent ||= key(data.agentId || row.agentId)
      if (row.type === 'assistant' || row.type === 'user') item.facts.push({...row,timestamp:row.timestamp || raw.timestamp})
      return
    }
    if (raw.type !== 'assistant' && raw.type !== 'user' && raw.type !== 'attachment') return
    const msg = obj(raw.message)
    if (raw.type !== 'assistant') {
      // A queued notification can be replayed as a user record or an attachment.
      // Count only actual transcript deliveries, never queue-operation mirrors.
      const text = content(raw.type === 'attachment' ? obj(raw.attachment).prompt : msg.content).trim()
      if (text.startsWith('<task-notification>')) {
        const id = key(/<tool-use-id>([^<]+)</.exec(text)?.[1])
        const status = /<status>([^<]+)</.exec(text)?.[1]
        if (id && status && !this.notices.has(id)) this.notices.set(id,{
          time, agent:key(/<task-id>([^<]+)</.exec(text)?.[1]),
          failure:failure(status,status !== 'completed'),
        })
      }
      if (raw.type === 'attachment') return
    }
    this.first = Math.min(this.first,time)
    this.last = Math.max(this.last,time)
    this.meta.call ||= key(raw.parentToolUseID || raw.parentToolUseId)
    this.meta.parent ||= key(raw.parentAgentId)
    if (raw.type === 'assistant') {
      this.model = key(msg.model) ?? this.model
      if (msg.stop_reason === 'end_turn' || msg.stop_reason === 'stop_sequence') this.ended = Math.max(time,this.ended)
      // Claude emits multiple blocks for a single API message. The final
      // reading for a given message ID replaces any earlier partial values.
      // https://platform.claude.com/docs/en/build-with-claude/prompt-caching
      const u = obj(msg.usage), mid = key(msg.id)
      const input = num(u.input_tokens), output = num(u.output_tokens)
      const read = num(u.cache_read_input_tokens ?? 0), write = num(u.cache_creation_input_tokens ?? 0)
      if (mid && input != null && output != null && read != null && write != null) {
        const cacheUnknown = u.cache_read_input_tokens == null || u.cache_creation_input_tokens == null
        this.bills.set(mid,{time,input:input + read + write,cached:read,output,
          ...(cacheUnknown ? {cacheUnknown:true} : {context:input + read + write})})
      } else this.partial = true
    }
    if (!Array.isArray(msg.content)) return
    for (const value of msg.content) {
      const b = obj(value)
      if (raw.type === 'assistant' && b.type === 'tool_use') {
        const id = key(b.id), name = key(b.name)
        if (!id || !name || this.calls.has(id)) continue
        const args = obj(b.input)
        const action: Call = {id,name,time}
        if (isDispatch(name)) {
          action.description = title(args.description)
          action.alias = key(args.name)
          action.target = key(args.resume)
        } else if (name === 'SendMessage') action.target = key(args.recipient || args.to || args.target)
        else if (name === 'Workflow') action.workflow = key(args.workflowId || args.runId)
        this.calls.set(id, action)
      }
      if (raw.type === 'user' && b.type === 'tool_result') {
        const id = key(b.tool_use_id)
        if (!id || this.outputs.has(id)) continue
        const result = obj(raw.toolUseResult)
        const text = content(b.content).slice(0,2048)
        let envelope: Data = {}
        if (this.calls.get(id)?.name === 'SendMessage' && text.trimStart().startsWith('{')) {
          try { envelope = obj(JSON.parse(text)) } catch { /* no structured send result */ }
        }
        const status = str(result.status || envelope.status)
        this.outputs.set(id,{
          time, async:result.isAsync === true || status === 'async_launched',
          ok:b.is_error === false || result.success === true || envelope.success === true ||
            /^(?:completed|ok|sent|success|message sent)\b/i.test(status || text.trim()),
          agent:key(result.agentId || /\bagentId: *([\w-]+)/.exec(text)?.[1]),
          workflow:key(result.workflowId || result.runId || /\bRun ID: *(wf_[\w-]+)/.exec(text)?.[1]),
          failure:failure(text,b.is_error === true || result.isError === true || result.success === false ||
            envelope.success === false || !!envelope.error || /^(failed|error|cancelled)$/.test(status)),
        })
      }
    }
  }
}

interface RecordCache { file: Source; offset: number; boundary: string; ledger: Ledger }
const mode = constants.O_RDONLY | constants.O_NOFOLLOW
async function read(file: Source, old?: RecordCache): Promise<RecordCache> {
  if (old?.file.revision === file.revision) return old
  const handle = await open(file.path,mode)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.ino !== file.stat.ino || stat.size < file.stat.size) throw new Error('记录正在更新')
    const boundary = async (offset: number) => {
      const bytes = Buffer.alloc(Math.min(128,offset))
      await handle.read(bytes,0,bytes.length,offset-bytes.length)
      return createHash('sha256').update(bytes).digest('hex')
    }
    const resume = old && old.file.stat.ino === stat.ino && old.file.path === file.path &&
      old.file.stat.size < file.stat.size && old.boundary === await boundary(old.offset)
    const ledger = resume ? old.ledger : new Ledger()
    let offset = resume ? old.offset : 0
    if (offset < file.stat.size) {
      const stream = handle.createReadStream({start:offset,end:file.stat.size-1,autoClose:false,encoding:'utf8'})
      let pending = ''
      for await (const chunk of stream) {
        const lines = (pending + chunk).split('\n')
        pending = lines.pop()!
        for (const line of lines) {
          if (!line.trim()) continue
          try { ledger.push(obj(JSON.parse(line))) } catch { ledger.partial = true }
        }
      }
      offset = file.stat.size
      if (pending.trim()) {
        try { ledger.push(obj(JSON.parse(pending))) }
        catch { offset -= Buffer.byteLength(pending) }
      }
    }
    return {file,ledger,offset,boundary:await boundary(offset)}
  } finally { await handle.close() }
}

interface Agent {
  name:string; ledger:Ledger; meta:Meta; workflow?:string
  parent?:string; dispatch?:Call; returned?:Result
}
function project(group: Group, agents: Map<string,Agent>): Snapshot {
  const id = group.summary.id
  const memberId = (name:string) => name === root ? id : id + '-agent-' + name
  const warnings = new Set<string>()
  const events: TreeEvent[] = []
  const aliases = new Map<string,Set<string>>()
  function alias(name:string, value?:string) {
    if (!value) return
    if (!aliases.has(value)) aliases.set(value,new Set())
    aliases.get(value)!.add(name)
  }
  function attach(child:Agent, parent:string) {
    if (child.name === root || child.name === parent) return
    if (child.parent && child.parent !== parent) { child.parent = undefined; warnings.add('上级记录存在冲突'); return }
    child.parent = parent
  }
  const launches = new Map<string,string>()
  const workflows = new Map<string,string>()
  for (const a of agents.values()) {
    for (const call of a.ledger.calls.values()) {
      const output = a.ledger.outputs.get(call.id)
      if (output?.failure) continue
      if (isDispatch(call.name)) launches.set(call.id,a.name)
      const run = output?.workflow ?? call.workflow
      if (call.name === 'Workflow' && run) workflows.set(run,a.name)
    }
  }
  // Direct identifiers and sidecars take precedence. Sharing a directory, a
  // name, or a time window alone is never treated as evidence of a dispatch.
  for (const a of agents.values()) {
    alias(a.name,a.meta.alias)
    if (a.name === root) continue
    const parent = a.meta.parent === id.slice(7) ? root : a.meta.parent
    const owner = parent || (a.meta.call && launches.get(a.meta.call)) ||
      (a.workflow && workflows.get(a.workflow)) || (a.meta.depth === 1 ? root : undefined)
    if (owner) attach(a,owner)
  }
  for (const a of agents.values()) {
    const from = memberId(a.name)
    for (const c of a.ledger.calls.values()) {
      const result = a.ledger.outputs.get(c.id), note = a.ledger.notices.get(c.id)
      const failure = result?.failure
      const status = failure ? 'failed' : result ? 'ok' : a.ledger.ended >= c.time ? 'unknown' : 'pending'
      const action = Object.hasOwn(toolNames,c.name) ? '正在' + toolNames[c.name] : '正在调用工具'
      const info = {time:c.time,from,id:c.id,end:result?.time,status:status as TreeEvent['status'],failure,error:!!failure}
      events.push({...info,type:'tool',tool:c.name,action,text:action})
      if (!isDispatch(c.name)) continue
      if (failure) {
        events.push({...info,type:'failed',text:failure})
        continue
      }
      const inline = a.ledger.inline.get(c.id)
      const linked = [...agents.values()].filter(t => t.meta.call === c.id)
      const name = result?.agent || inline?.agent || (linked.length === 1 ? linked[0].name : undefined) ||
        note?.agent || c.target || ((inline || result || note) ? 'launch-' + c.id : undefined)
      if (!name || name === a.name) { warnings.add('部分派出尚待确认'); continue }
      let child = agents.get(name)
      if (!child) {
        child = {name,ledger:inline?.facts ?? new Ledger(),meta:{}}
        agents.set(name,child)
      }
      alias(name,c.alias)
      if (!c.target) attach(child,a.name)
      child.dispatch ??= c
      const returned = note ?? (result?.async ? undefined : result)
      child.returned = returned
      events.push({...info,type:c.target ? 'followup' : 'spawn',to:memberId(name),
        text:c.description ?? child.meta.description ?? (c.target ? '继续任务' : '派出子代理')})
      if (returned) {
        events.push({time:returned.time,from:memberId(name),to:from,type:'return',id:c.id + '-return',
          status:returned.failure ? 'failed' : 'ok',failure:returned.failure,error:!!returned.failure,
          text:returned.failure || '已回传任务结果'})
      }
    }
  }
  for (const a of agents.values()) {
    for (const call of a.ledger.calls.values()) {
      if (call.name !== 'SendMessage') continue
      const target = call.target
      const names = target && aliases.get(target)
      const recipient = target && (agents.has(target) ? target : target === id.slice(7) ? root :
        names && names.size === 1 ? [...names][0] : undefined)
      const result = a.ledger.outputs.get(call.id)
      if (!recipient) warnings.add('部分消息未确认收件人')
      events.push({type:'message',from:memberId(a.name),to:recipient ? memberId(recipient) : undefined,
        id:call.id,time:call.time,end:result?.time,error:!!result?.failure,failure:result?.failure,
        status:result?.failure ? 'failed' : result?.ok ? 'ok' :
          result || a.ledger.ended >= call.time ? 'unknown' : 'pending', text:'发送消息'})
    }
  }

  let start = Infinity, end = -Infinity
  const members: Member[] = []
  for (const a of agents.values()) {
    const {ledger,meta,name,returned,dispatch} = a
    const first = Number.isFinite(ledger.first) ? ledger.first : dispatch?.time
    const last = Math.max(ledger.last,returned?.time ?? 0)
    if (first != null) start = Math.min(start,first)
    end = Math.max(end,last)
    const finished = returned?.time ?? (ledger.ended && ledger.ended >= ledger.last ? ledger.ended : undefined)
    const runs: Member['runs'] = []
    if (first != null && finished != null && finished >= first) {
      runs.push({start:first,end:finished,aborted:!!returned?.failure})
    } else if (first != null && meta.finished !== true && (meta.finished === false || Date.now() - Math.max(first,last) < 600000)) {
      runs.push({start:first})
    } else warnings.add('部分记录没有可靠的起止时间')
    const usage: Usage[] = []
    let input = 0, cached = 0, output = 0, cacheUnknown = false
    for (const sample of [...ledger.bills.values()].sort((a,b) => a.time-b.time)) {
      input += sample.input
      cached += sample.cached
      output += sample.output
      cacheUnknown ||= !!sample.cacheUnknown
      usage.push({...sample,input,cached,output,...(cacheUnknown ? {cacheUnknown:true} : {})})
    }
    const seen = new Set<string>([name])
    let p = a.parent
    while (p && !seen.has(p)) { seen.add(p); p = agents.get(p)?.parent }
    if (p) a.parent = undefined
    const missing = name !== root && (!a.parent || !agents.has(a.parent))
    if (missing) warnings.add('部分成员的上级待确认')
    const label = dispatch?.description || meta.description
    members.push({
      id:memberId(name), parentId:a.parent ? memberId(a.parent) : undefined, missing,
      title:name === root ? '主代理' : label?.slice(0,12) || (a.workflow ? '工作流成员' : ''),
      task:label, depth:name === root ? 0 : meta.depth, model:ledger.model,
      runs,usage,partial:ledger.partial || cacheUnknown || !usage.length,
    })
  }
  if (members.some(m=>m.partial)) warnings.add('部分用量记录不完整')
  if (!Number.isFinite(start)) start = group.summary.updated
  const order = (m:Member) => m.id === id ? -1 : m.runs[0]?.start ?? Infinity
  members.sort((a,b) => order(a)-order(b) || a.id.localeCompare(b.id))
  applyStructuralNames(members,id)
  events.sort((a,b) => a.time-b.time)
  for (const e of events) {
    e.id = createHash('sha256').update(JSON.stringify([e.from,e.type,e.id])).digest('hex').slice(0,24)
  }
  return {runtime:'claude',id,turn:'all',turns:[],members,events,start,
    end:Math.max(start,end,events.at(-1)?.time ?? 0),warnings:[...warnings]}
}

async function sidecar(file: Source): Promise<Meta> {
  if (file.stat.size > 256 * 1024) return {}
  const handle = await open(file.path,mode)
  try {
    try { return metadata(obj(JSON.parse(await handle.readFile('utf8')))) }
    catch { return {} }
  } finally { await handle.close() }
}

export class ZhijianClaude {
  private directoryNames = new ZhijianCatalog('claude')
  private groups = new Map<string,Group>()
  private cache = new Map<string,Map<string,RecordCache>>()
  private queue = Promise.resolve()
  private disposed = false
  constructor(private readonly directory = join(homedir(),'.claude','projects')) {}

  private run<T>(fn:()=>Promise<T>) {
    const result = this.queue.then(async () => {
      if (this.disposed) throw new Error('会话索引已关闭')
      const groups = await index(this.directory,this.groups)
      if (this.disposed) throw new Error('会话索引已关闭')
      this.groups = groups
      for (const id of this.cache.keys()) if (!groups.has(id)) this.cache.delete(id)
      return fn()
    })
    this.queue = result.then(()=>{},()=>{})
    return result
  }
  list(): Promise<SessionSummary[]> {
    return this.run(async()=>[...this.groups.values()].map(g=>({...g.summary}))
      .sort((a,b)=>b.updated-a.updated || a.id.localeCompare(b.id)))
  }
  async catalogList():Promise<SessionSummary[]> {
    const rows = await this.run(async()=>{
      return [...this.groups.values()].map(g=>({summary:{...g.summary},file:g.files.get(root)}))
        .sort((a,b)=>b.summary.updated-a.summary.updated || a.summary.id.localeCompare(b.summary.id))
    })
    return this.directoryNames.list(rows)
  }

  snapshot(id:string,turn?:string): Promise<Snapshot> {
    return this.run(async()=>{
      const group = this.groups.get(id)
      if (!group || (turn !== undefined && turn !== 'all')) throw new RangeError('未找到 Claude 会话')
      const old = this.cache.get(id)
      this.cache.delete(id)
      const next = new Map<string,RecordCache>()
      const agents = new Map<string,Agent>()
      for (const [name,file] of group.files) {
        const record = await read(file,old?.get(name))
        next.set(name,record)
        const extra = group.extras.get(name)
        const meta = extra ? await sidecar(extra) : {}
        agents.set(name,{name,workflow:file.workflow,ledger:record.ledger,meta:{
          ...meta,call:meta.call || record.ledger.meta.call,parent:meta.parent || record.ledger.meta.parent,
        }})
      }
      const result = project(group,agents)
      if (this.disposed) throw new Error('会话索引已关闭')
      this.cache.set(id,next)
      if (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value!)
      group.summary.members = result.members.length
      return result
    })
  }
  dispose() {
    this.disposed = true
    this.directoryNames.dispose()
    this.cache.clear()
    this.groups.clear()
  }
}
