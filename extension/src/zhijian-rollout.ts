/**
 * Standalone Codex projection. A rollout is an append-only ledger of redacted
 * facts, not a list of agents currently alive in the canvas. No prompts,
 * reasoning, raw tool I/O or encrypted values are kept in the ledger.
 */
import type { Member, Snapshot, TitleChange, TreeEvent, Turn, Usage } from '../../shared/zhijian'
import { createHash } from 'node:crypto'
import { identifyDuty, turnTitle } from './zhijian-titles'
import { activity } from './zhijian-actions'
import { applyStructuralNames } from './zhijian-labels'
import { warning } from './zhijian-warnings'

type Data = Record<string, unknown>
const obj = (v: unknown): Data => v && typeof v === 'object' ? v as Data : {}
const str = (v: unknown) => typeof v === 'string' ? v : ''
const num = (v: unknown) => typeof v === 'number' && v >= 0 && Number.isFinite(v) ? v : undefined
function decode(v: unknown): Data {
  if (typeof v !== 'string') return obj(v)
  try { return obj(JSON.parse(v)) } catch { return {} }
}
const encrypted = '正文已加密'
function clean(value: unknown): string {
  const raw = str(value).trim()
  if (/^gAAAA[A-Za-z0-9_-]{24,}/.test(raw)) return encrypted
  const safe = raw.slice(0, 1300)
    .replace(/(?:gAAAA|[A-Za-z0-9+/_-]{80})[A-Za-z0-9+/_=-]*/g, '〔已隐藏〕')
    .replace(/(?:sk-|gh[pousr]_|github_pat_|Bearer\s+)[\w.-]+/gi, '〔已隐藏〕')
    .replace(/(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi, '〔已隐藏〕')
    .replace(/\/(?:Users|home)\/[^\s,，。；]+/g, '〔本地路径〕')
    .replace(/\s+/g, ' ')
  return safe.length > 550 ? safe.slice(0, 550) + '…' : safe
}

interface Call {
  id: string; time: number; tool: string; action: string; name?: string; text?: string; digest?: string
  inline?: TreeEvent['status']
}
interface Result {
  id: string; time: number; error?: boolean; limit?: boolean; path?: string; thread?: string
  failure?: string; status: NonNullable<TreeEvent['status']>
}
interface Sample extends Usage { last?: {input: number; cached: number; output: number} }
interface Attribution { id?: string; parent?: string; root?: string; model?: string; window?: number }
type Fact = {time: number} & (
  | { kind: 'start'|'context'|'end'|'abort'; turn: Attribution }
  | { kind: 'destination'; call: string; thread: string; path: string }
  | { kind: 'answer'; start: number; end: number; turnId: string }
  | { kind: 'assignment'; title: string; author: string; recipient: string }
  | { kind: 'work'; text: string; final: boolean }
  | { kind: 'received'; path: string; text: string }
  | { kind: 'receipt'; author: string; recipient: string; digest: string }
  | { kind: 'sample'; usage: Sample }
  | { kind: 'bill'; response: string; turn: Attribution; input: number; output: number; cached: number }
  | { kind: 'call'; value: Call }
  | { kind: 'result'; value: Result }
)

// A single call produces both a tool and (sometimes) a domain event. Its ID
// survives replay, output arrival, and later resolution to a member thread.
function eventId(owner: string, kind: string, key: string): string {
  return createHash('sha256').update(JSON.stringify([owner,kind,key])).digest('hex').slice(0,24)
}

// MESSAGE mirrors can carry an opaque encrypted content item. Compare only
// the hash in memory. Neither ciphertext nor the hash goes into the snapshot.
function fingerprint(raw: string) {
  return raw ? createHash('sha256').update(raw).digest('hex') : ''
}

// Only the result envelope may tell us that a send failed. Never expose the
// raw error, match the recipient's message text or infer delivery/read status.
function outcome(p: Data, result: Data, body: string): Pick<Result,'status'|'failure'|'limit'|'error'> {
  const status = str(result.status || p.status).toLowerCase()
  const reason = str(result.error) || str(obj(result.error).message) ||
    (result.error || result.ok === false || result.success === false || status === 'failed' ? str(result.message) : '') || body
  const normalized = reason.trim().replace(/[_-]+/g,' ')
  const limit = /^(?:collab spawn failed: )?(?:agent )?(?:thread|concurrency) limit\b/i.test(normalized)
  let failure: string | undefined
  if (limit) failure = '达到并发上限'
  else if (/^(?:(?:collab )?(?:send\w* )?(?:message )?(?:failed|error):\s*)?(?:live )?(?:agent|recipient|thread|target)\b[^\n]{0,300}\b(?:not found|does not exist|not active|unavailable)\b/i.test(normalized)) {
    failure = '调用时未找到活跃的目标代理'
  } else if (/^(?:aborted|cancelled|canceled)\b/i.test(status || normalized)) failure = '调用已中止'
  else if (result.error || result.ok === false || result.success === false || status === 'failed' || status === 'error' ||
      /^(?:(?:collab )?(?:agent |send |send message |spawn |tool |request |execution )?)?(?:error|failed|failure)\b/i.test(normalized) ||
      /^Process exited with code [1-9]/m.test(body)) failure = '工具调用失败'
  if (failure) return {status:'failed', failure, error:true, limit}
  // Collaboration calls in current desktop rollouts return an empty string.
  // Other versions may return a submission ID or explicit success flag.
  const ok = p.output === '' || result.output === '' || result.success === true || result.ok === true || !!result.submission_id ||
    /^(?:ok|success|completed|sent|queued)$/i.test(status || normalized)
  return {status:ok ? 'ok' : 'unknown', error:false}
}

function fact(type: unknown, p: Data, time: number): Fact | undefined {
  if (type === 'token_usage_record') {
    const usage = obj(p.usage)
    const input = num(usage.input_tokens), output = num(usage.output_tokens)
    if (input === undefined || output === undefined) return
    return { time, kind: 'bill', response: str(p.response_id), input, output,
      cached: num(usage.cached_input_tokens) ?? 0,
      turn: { id: str(p.turn_id), root: str(p.root_turn_id), model: str(p.model) } }
  }
  if (type === 'event_msg' || type === 'turn_context') {
    const a = obj(p.turn_attribution)
    const turn = { id: str(p.turn_id || a.turn_id), parent: str(a.parent_turn_id || p.parent_turn_id),
      root: str(p.root_turn_id || a.root_turn_id), model: str(p.model), window: num(p.model_context_window) }
    if (type === 'turn_context') return { time, kind: 'context', turn }
    if (p.type === 'task_started') return { time, kind: 'start', turn }
    if (p.type === 'task_complete' || p.type === 'turn_aborted') {
      return { time, kind: p.type === 'task_complete' ? 'end' : 'abort', turn }
    }
    if (p.type === 'item_completed') {
      const item = obj(p.item)
      if (item.type === 'SubAgentActivity' && item.kind === 'interacted' && str(item.id) && str(item.agent_thread_id)) {
        // This identifies the addressee, never the outcome or receipt of a message.
        return { time, kind:'destination', call:str(item.id), thread:str(item.agent_thread_id), path:str(item.agent_path) }
      }
      if (item.type === 'AgentMessage' && item.phase === 'final_answer') {
        const start = num(p.started_at_ms), end = num(p.completed_at_ms)
        if (start != null && end != null && start <= end && end <= time) {
          return { time, kind:'answer', start, end, turnId:str(p.turn_id) }
        }
      }
    }
    if (p.type === 'token_count') {
      const info = obj(p.info), total = obj(info.total_token_usage), last = obj(info.last_token_usage)
      const input = num(total.input_tokens), output = num(total.output_tokens)
      if (input === undefined || output === undefined) return
      const context = num(last.input_tokens)
      return { time, kind: 'sample', usage: {
        time, input, cached: num(total.cached_input_tokens) ?? 0, output,
        context, window: num(info.model_context_window),
        last: context !== undefined && num(last.output_tokens) !== undefined ? {
          input: context, cached: num(last.cached_input_tokens) ?? 0, output: Number(last.output_tokens),
        } : undefined,
      } }
    }
    return
  }
  if (type !== 'response_item') return
  const id = str(p.call_id)
  // Desktop injects visualization state as an artificial call pair just
  // before task_started. It is neither work nor part of the preceding task.
  if (id.startsWith('visualization_state_')) return
  if (p.type === 'message' || p.type === 'agent_message') {
    if (p.type === 'message' && p.role !== 'assistant') return
    const content = Array.isArray(p.content) ? p.content.map(x => str(obj(x).text)).join('') : str(p.content)
    if (p.type === 'agent_message') {
      // The child may retain an explicit assignment after the parent's log
      // has lost the original call. Keep only its safe label, never its body.
      if (/^Message Type: NEW_TASK\b/.test(content)) {
        const body = clean(content.split(/\nPayload:\s*/).slice(1).join(' '))
        const label = identifyDuty(undefined,body,[])
        if (label.source === 'assignment' && str(p.author)) return {
          time, kind:'assignment', author:str(p.author), recipient:str(p.recipient), title:label.title,
        }
        return
      }
      // A receiver-side mirror can corroborate a send, never create one.
      if (/^Message Type: MESSAGE\b/.test(content)) {
        const parts = Array.isArray(p.content) ? p.content : []
        const opaque = parts.map(item => str(obj(item).encrypted_content)).find(Boolean)
        const digest = fingerprint(opaque || content.split(/\nPayload:\s*/).slice(1).join(' ').trim())
        if (digest && str(p.author)) return {time, kind:'receipt', author:str(p.author), recipient:str(p.recipient), digest}
        return
      }
      if (!/^Message Type: FINAL_ANSWER\b/.test(content)) return
      const text = clean(content.split(/\nPayload:\s*/).slice(1).join(' '))
      return { time, kind: 'received', path: str(p.author), text: text || '收到最终答复' }
    }
    const text = clean(content)
    if (text) return { time, kind: 'work', text, final: p.phase === 'final_answer' }
  }
  if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'web_search_call') {
    const tool = p.type === 'web_search_call' ? 'WebSearch' : str(p.name).split('.').pop() || 'unknown'
    const args = p.type === 'web_search_call' ? obj(p.action) : decode(p.arguments)
    const value: Call = { id: id || str(p.id) || tool + '-' + time, time, tool: tool.slice(0, 96),
      action:activity(tool, args, str(p.input) || str(args.code)) }
    // Built-in web_search_call is self-contained, unlike function_call.
    if (p.type === 'web_search_call') {
      value.inline = p.status === 'failed' ? 'failed' : p.status === 'completed' ? 'ok' :
        p.status === 'in_progress' || p.status === 'searching' ? 'pending' : 'unknown'
    }
    if (['spawn_agent','followup_task','send_message','send_input'].includes(tool)) {
      value.name = str(tool === 'spawn_agent' ? args.task_name : args.target || args.id || args.agent_id)
      value.text = clean(args.message)
      if (tool !== 'spawn_agent') value.digest = fingerprint(str(args.message).trim())
    }
    return { time, kind: 'call', value }
  }
  if (id && (p.type === 'function_call_output' || p.type === 'custom_tool_call_output')) {
    // Desktop exec uses an array with the host status in the first entry.
    // Never inspect the returned page body or infer a new search from old links.
    if (p.type === 'custom_tool_call_output' && Array.isArray(p.output)) {
      const header = obj(p.output[0])
      if (header.type === 'input_text' && /^Script failed\b/.test(str(header.text))) {
        return { time, kind:'result', value:{id,time,error:true,status:'failed',failure:'脚本执行失败'} }
      }
    }
    // Parse the very small collaboration envelopes only. Tool results can be MBs.
    const raw = str(p.output).slice(0, 2048)
    const data = decode(raw || p.output), body = typeof data.output === 'string' ? data.output : raw
    const result = data.output ? {...data,...decode(body)} : data
    return { time, kind: 'result', value: { id, time, ...outcome(p,result,body),
      path: str(result.task_name || result.agent_path), thread: str(result.agent_id || result.thread_id) } }
  }
}

interface Run extends Attribution {
  id: string; start: number; end?: number; aborted?: boolean; inferred?: boolean
  facts: Fact[]; scope?: string; owner: ZhijianRollout
}
export class ZhijianRollout {
  readonly id: string
  parentId?: string
  path?: string
  depth?: number
  role?: string
  created = 0
  private fork = false
  private forkBoundary?: number
  private seen = new Set<string>()
  private facts: Fact[] = []
  private dirty = false
  constructor(id: string) { this.id = id }

  push(line: string): void {
    const record = decode(line)
    const time = Date.parse(str(record.timestamp))
    if (!Number.isFinite(time)) return
    const p = obj(record.payload)
    if (record.type === 'session_meta') {
      // Full-history forks contain a second session_meta copied from the parent.
      if (p.id && p.id !== this.id) { this.fork = true; return }
      const spawn = obj(obj(obj(p.source).subagent).thread_spawn)
      this.parentId = str(spawn.parent_thread_id || ((p.agent_path || p.thread_source === 'subagent') && p.parent_thread_id)) || undefined
      this.depth = num(spawn.depth) ?? (this.parentId ? undefined : 0)
      this.path = str(spawn.agent_path || p.agent_path) || (this.parentId ? undefined : '/root')
      this.role = str(spawn.agent_role || p.agent_role).slice(0,80) || undefined
      this.created = time
      return
    }
    if (this.fork && p.type === 'thread_settings_applied' && p.thread_id === this.id) {
      this.forkBoundary ??= time
      return
    }
    if ((record.type === 'token_usage_record' || p.type === 'item_completed') && p.thread_id && p.thread_id !== this.id) return
    const f = fact(record.type, p, time)
    if (!f) return
    const key = f.kind === 'call' || f.kind === 'result' ? f.kind + ':' + f.value.id :
      f.kind === 'bill' && f.response ? 'bill:' + f.response : JSON.stringify(f)
    if (this.seen.has(key)) return
    this.seen.add(key)
    if (time < (this.facts.at(-1)?.time ?? 0)) this.dirty = true
    this.facts.push(f)
  }

  runs(): Run[] {
    if (this.dirty) {
      this.facts.sort((a,b) => a.time - b.time)
      this.dirty = false
    }
    const runs: Run[] = []
    // Inherited evidence is stamped with the child's creation time. Stop at the
    // copied interrupt, before the first task actually executed by this child.
    let offset = 0
    if (this.fork && this.parentId) {
      let boundary = this.facts.findIndex(f => f.kind === 'abort')
      if (this.forkBoundary !== undefined) {
        // There can be several earlier aborted turns in a multi-turn fork.
        for (let i = 0; i < this.facts.length && this.facts[i].time <= this.forkBoundary; i++) {
          if (this.facts[i].kind === 'abort') boundary = i
        }
      }
      if (boundary < 0) return []
      offset = this.facts.findIndex((f, i) => i > boundary && f.kind === 'start')
      if (offset < 0) return []
    }
    const firstStart = this.facts.findIndex(f => f.kind === 'start')
    let current: Run | undefined
    for (let i = offset; i < this.facts.length; i++) {
      const f = this.facts[i]
      if (f.kind === 'bill' && f.turn.id && f.turn.id !== current?.id) {
        const prior = runs.find(run => run.id === f.turn.id)
        if (prior) { prior.facts.push(f); continue }
      }
      const beginning = f.kind === 'start' || f.kind === 'context' || f.kind === 'bill'
      if (current?.end != null && f.time > current.end && !beginning &&
          (f.kind === 'call' || f.kind === 'work')) continue
      const id = 'turn' in f && f.turn.id
      if (!current || (beginning && (id ? current.id !== id : f.kind === 'start'))) {
        if (!beginning && !current && i < firstStart) continue
        if (current && current.end === undefined) { current.end = f.time; current.aborted = true }
        current = { owner: this, id: id || 'turn-' + f.time, start: f.time, facts: [], inferred: f.kind !== 'start' }
        runs.push(current)
      }
      if ('turn' in f) {
        if (f.kind === 'start') { current.inferred = false; current.start = f.time }
        current.root ||= f.turn.root
        current.parent ||= f.turn.parent
        current.model ||= f.turn.model
        current.window ||= f.turn.window
        if (f.kind === 'end' || f.kind === 'abort') {
          const matching = !id || current.id === id ? current : runs.find(r => r.id === id)
          if (matching) { matching.end = f.time; matching.aborted = f.kind === 'abort' }
        }
      }
      current.facts.push(f)
    }
    return runs
  }
}

const byTime = (a: {time: number}, b: {time: number}) => a.time - b.time
const byStart = (a: Run,b: Run) => a.start - b.start
function scopedUsage(runs: Run[], selected: Set<Run>, member: Member): void {
  let previous: Sample | undefined
  let input = 0, cached = 0, output = 0
  for (const run of runs) {
    // Newer Codex writes per-response usage, and later a cumulative token_count.
    // Keep one time axis. A delayed snapshot must not move the response forward.
    const billed = run.facts.some(f => f.kind === 'bill')
    let window = run.window
    for (const f of run.facts) {
      if (f.kind === 'bill' && selected.has(run)) {
        input += f.input
        cached += f.cached
        output += f.output
        member.usage.push({ time:f.time, input, cached, output, context:f.input, window })
      }
      if (f.kind !== 'sample') continue
      const u = f.usage
      window = u.window ?? window
      if (!billed && selected.has(run)) {
        const reset = previous && (u.input < previous.input || u.output < previous.output || u.cached < previous.cached)
        const missingBase = !previous && (runs[0] !== run || run.inferred)
        if (missingBase || reset) {
          // A lower bound beats assigning earlier turns' totals to this one.
          member.partial = true
          input += u.last?.input ?? 0
          cached += u.last?.cached ?? 0
          output += u.last?.output ?? 0
        } else {
          input += u.input - (previous?.input ?? 0)
          cached += u.cached - (previous?.cached ?? 0)
          output += u.output - (previous?.output ?? 0)
        }
        member.usage.push({time: u.time, input, cached, output, context: u.context, window})
      }
      previous = u
    }
  }
}

interface Dispatch { run: Run; call: Call; result?: Result; path?: string; child?: ZhijianRollout }
function pathFor(owner: ZhijianRollout, path = ''): string {
  if (!path || path.startsWith('/')) return path
  if (path === 'root' || path.startsWith('root/')) return '/' + path
  return (owner.path || '/root') + '/' + path
}
function match(dispatches: Dispatch[], files: ZhijianRollout[], runs: Map<string,Run[]>): void {
  const used = new Set<string>()
  const available = (d: Dispatch) => files.filter(file => file.parentId === d.run.owner.id && !used.has(file.id))
  // A positive thread ID beats any path or positional clue, even after a rename.
  for (const d of dispatches) {
    if (d.result?.error || !d.result?.thread) continue
    d.child = available(d).find(file => file.id === d.result!.thread)
    if (d.child) used.add(d.child.id)
  }
  // A pending call with no result must not steal a later successful retry.
  for (const d of [...dispatches].sort((a,b) => Number(!!b.result) - Number(!!a.result))) {
    if (d.child || d.result?.error || d.result?.thread) continue
    const candidates = available(d).filter(file => {
      const first = runs.get(file.id)?.[0]
      if (first?.parent && first.parent !== d.run.id) return false
      return d.path && file.path === d.path
    })
    const distance = (file: ZhijianRollout) => Math.abs((file.created || runs.get(file.id)?.[0]?.start || 0) - d.call.time)
    candidates.sort((a,b) => distance(a) - distance(b))
    if (candidates.length && (candidates.length === 1 || distance(candidates[0]) !== distance(candidates[1]))) {
      d.child = candidates[0]
      used.add(d.child.id)
    }
  }
}

/** Reconcile from compact per-file facts. The directory watcher already selected a
 * single family. Never use a display name or an agent_path as a member ID. */
export function project(files: ZhijianRollout[], rootId: string, turn?: string): Snapshot {
  const byId = new Map(files.map(file => [file.id, file]))
  const root = byId.get(rootId)
  if (!root) throw new RangeError('会话不存在')
  files = [...byId.values()].sort((a,b) => a.created - b.created || a.id.localeCompare(b.id))
  const runs = new Map(files.map(f => [f.id, f.runs()]))
  const main = runs.get(rootId)!
  if (!main.length) main.push({owner: root, id:'pending', start:root.created, inferred:true, facts:[]})
  for (const r of main) r.scope = r.id
  const selected = turn ?? main.at(-1)!.id
  if (selected !== 'all' && !main.some(r => r.id === selected)) throw new RangeError('轮次不存在')
  const active = (r: Run) => selected === 'all' || selected === r.scope

  const results = new Map<Call,Result>()
  const destinations = new Map<Call,Extract<Fact,{kind:'destination'}>>()
  const dispatches: Dispatch[] = []
  for (const list of runs.values()) {
    const outputs = new Map<string,Result>()
    const targets = new Map<string,Extract<Fact,{kind:'destination'}>>()
    for (const r of list) for (const f of r.facts) {
      if (f.kind === 'result') outputs.set(f.value.id, f.value)
      if (f.kind === 'destination') targets.set(f.call,f)
    }
    for (const run of list) for (const f of run.facts) {
      if (f.kind !== 'call') continue
      const call = f.value, result = outputs.get(call.id)
      if (result) results.set(call,result)
      const target = targets.get(call.id)
      if (target && target.time >= call.time) destinations.set(call,target)
      if (call.tool === 'spawn_agent') {
        dispatches.push({run, call, result, path:pathFor(run.owner, result?.path || call.name)})
      }
    }
  }
  dispatches.sort((a,b) => byTime(a.call,b.call))
  match(dispatches,files,runs)
  const assigned = new Map(dispatches.filter(d => d.child).map(d => [d.child!.id,d]))
  const attempts = new Map(dispatches.map(d => [d.call,d]))
  const inScope = new Set<Run>()
  const warnings = new Set<string>()
  if (root.parentId || root.depth) warnings.add(warning.parent)
  const scopes = new Map(main.map(r => [r.id, new Set<string>()]))
  const resolving = new Set<Run>()
  function scopeOf(r: Run): string | undefined {
    if (r.scope || resolving.has(r)) return r.scope
    resolving.add(r)
    const parent = runs.get(r.owner.parentId ?? '') ?? []
    const linked = parent.find(p => p.id === r.parent)
    const spawn = assigned.get(r.owner.id)
    // Prefer explicit parent turn over reused root_turn_id in a delegated chat.
    const direct = linked ? scopeOf(linked) : undefined
    const branch = spawn && runs.get(r.owner.id)?.[0] === r ? scopeOf(spawn.run) : undefined
    // A child can arrive before its parent appended the new start. An explicit
    // yet unknown root turn must never leak into a different active task.
    const known = !r.root || main.some(p => p.id === r.root || p.root === r.root)
    const timed = parent.filter(p => p.start <= r.start && (p.end == null || p.end >= r.start)).at(-1)
    r.scope = direct || (r.root && scopes.has(r.root) ? r.root : undefined) || branch ||
      (known ? (timed && scopeOf(timed)) || (main.length === 1 ? main[0].id : undefined) : undefined)
    resolving.delete(r)
    return r.scope
  }
  const included = new Set([rootId])
  for (const file of files) {
    const list = runs.get(file.id)!
    for (const r of list) {
      const scope = scopeOf(r)
      if (scope && file !== root) scopes.get(scope)?.add(file.id)
      if (active(r)) { included.add(file.id); inScope.add(r) }
      if (!scope) warnings.add(warning.turn)
    }
    if (!list.length && (selected === 'all' || main.length === 1)) included.add(file.id)
  }
  for (const d of dispatches) {
    if (d.child && d.run.scope) scopes.get(d.run.scope)?.add(d.child.id)
    if (d.child && active(d.run)) included.add(d.child.id)
  }
  function resolve(run: Run, name: string, time: number, message = false) {
    if (!name) return
    if (byId.has(name)) return name
    const path = pathFor(run.owner,name)
    const candidates = files.filter(file => (file.path || assigned.get(file.id)?.path) === path)
    const local = candidates.filter(file => runs.get(file.id)?.some(r => r.scope === run.scope) ||
      assigned.get(file.id)?.run.scope === run.scope)
    // A path can be addressed before the target is created. A single matching
    // file from this turn identifies the intended destination only. A failed
    // call stays failed. Never borrow an as-yet-unstarted agent from a later turn.
    if (message && local.length === 1) return local[0].id
    const matches = (local.length ? local : candidates).filter(file => file.created <= time)
    if (matches.length === 1) return matches[0].id
    const live = matches.filter(file => runs.get(file.id)?.some(r => r.start <= time && (r.end == null || r.end >= time)))
    if (live.length === 1) return live[0].id
  }

  function destination(run: Run, call: Call) {
    const name = call.name || ''
    const target = destinations.get(call)
    if (!target) return resolve(run,name,call.time,true)
    const file = byId.get(target.thread)
    // A same-named member in another turn cannot stand in for the
    // explicitly recorded thread, even if its file has not arrived yet.
    if (!file) return
    const path = file.path || assigned.get(file.id)?.path
    if (name && byId.has(name) && file.id !== name) return
    if (target.path && path && target.path !== path) return
    return file.id
  }
  // Correlate only exact, unambiguous receiver-side evidence. The same
  // plaintext may appear in several calls. Never pair by proximity alone.
  const receipts = new Map<string,number | null>()
  const sent = new Map<string,TreeEvent | null>()
  const receiptKey = (scope: string, from: string, to: string, digest: string) => JSON.stringify([scope,from,to,digest])
  for (const run of inScope) for (const f of run.facts) {
    if (f.kind !== 'receipt') continue
    if (!run.scope || (f.recipient && f.recipient !== run.owner.path && f.recipient !== run.owner.id)) continue
    // Keep the exact sender reference. A delayed mirror can arrive after
    // a different agent has taken over the path. Do not pick whoever is
    // working at the receipt time.
    if (!byId.has(f.author) && !f.author.startsWith('/')) continue
    const key = receiptKey(run.scope,f.author,run.owner.id,f.digest)
    receipts.set(key,receipts.has(key) ? null : f.time)
  }
  const events: TreeEvent[] = []
  for (const run of inScope) for (const f of run.facts) {
    const from = run.owner.id, {time} = f
    if (f.kind === 'work') {
      events.push({type:'work', id:eventId(from,'work',time + f.text), time, from, text:f.text})
    } else if (f.kind === 'received') {
      const fromId = resolve(run,f.path,time)
      if (fromId && byId.get(fromId)?.parentId === from && included.has(fromId))
        events.push({type:'return', id:eventId(fromId,'return',time + f.text), time, from:fromId, to:from, text:f.text})
    } else if (f.kind === 'call') {
      const c = f.value, result = results.get(c), d = attempts.get(c)
      const message = c.tool === 'send_message' || c.tool === 'send_input' || c.tool === 'followup_task'
      const status = result?.status ?? (run.end == null ? 'pending' : 'unknown')
      const to = message ? destination(run,c) : undefined
      const targetStart = to ? runs.get(to)?.[0]?.start : undefined
      const failure = result?.failure === '调用时未找到活跃的目标代理' && targetStart && targetStart > result.time
        ? '发送时对方尚未启动' : result?.failure
      const inline = c.inline && c.inline !== 'pending' ? c.inline : undefined
      const toolStatus = inline ?? (message || !result ? status : result.error ? 'failed' : 'ok')
      // Missing results are pending only while the owning task is alive.
      // An end without a result caps playback but does not imply success.
      const toolEnd = inline ? time : result?.time ?? run.end
      const unconfirmedDispatch = !!d && !d.child
      if (unconfirmedDispatch && !result) warnings.add(warning.pending)
      events.push({type:'tool', id:eventId(from,'tool',c.id), time, from, text:c.tool, tool:c.tool,
        action:c.action, status:toolStatus, failure, end:toolEnd, error:toolStatus === 'failed',
        ...(unconfirmedDispatch ? {unconfirmedDispatch:true} : {})})
      if (d) {
        if (result?.error) {
          events.push({type:'failed', id:eventId(from,'spawn',c.id), time:result.time, from, targetPath:d.path, error:true, failure:result.failure,
            text:result.limit ? '达到并发上限，派出失败' : '派出失败'})
        } else if (d.child || result) {
          if (!d.child) warnings.add(warning.dispatch)
          events.push({type:'spawn', id:eventId(from,'spawn',c.id), time, from, to:d.child?.id, targetPath:d.path,
            text:c.text || (d.child ? '派出任务' : '等待成员记录')})
        }
      } else if (message) {
        if (to && !result?.error) included.add(to)
        if (!to) warnings.add(warning.recipient)
        const type = c.tool === 'followup_task' ? 'followup' : 'message'
        const event: TreeEvent = {type, id:eventId(from,type,c.id), time, from, to, end:result?.time, status,
          targetPath:c.name, error:result?.error, failure, text:c.text || '未记录正文'}
        events.push(event)
        if (run.scope && to && c.digest && status !== 'failed') {
          for (const sender of new Set([from, run.owner.path])) {
            if (!sender) continue
            const key = receiptKey(run.scope,sender,to,c.digest)
            sent.set(key, sent.has(key) ? null : event)
          }
        }
      }
    }
  }

  const matched = new Map<TreeEvent,number | null>()
  for (const [key,event] of sent) {
    const time = receipts.get(key)
    if (!event || time == null || time < event.time) continue
    const previous = matched.get(event)
    matched.set(event, previous === undefined || previous === time ? time : null)
  }
  for (const [event,time] of matched) if (time != null) event.receivedAt = time

  // A follow-up can address a descendant while its parent is idle. Include
  // the real chain for navigation, but do not import the idle parent's old
  // runs, events, or usage into the selected scope.
  function addAncestors(ids: Set<string>) {
    for (const id of ids) {
      const parent = byId.get(id)?.parentId
      if (parent && parent !== rootId && byId.has(parent)) ids.add(parent)
    }
  }
  addAncestors(included)
  for (const ids of scopes.values()) addAncestors(ids)
  const turns: Turn[] = main.map((r,i) => ({
    id:r.id, start:r.start, end:r.end, members:scopes.get(r.id)!.size,
    title:turnTitle(work([r]),i+1),
  }))
  const members: Member[] = []
  const ordered = files.filter(file => included.has(file.id))
  const order = (f: ZhijianRollout) => f.id === rootId ? -1 : assigned.get(f.id)?.call.time ?? f.created
  ordered.sort((a,b) => order(a) - order(b))
  for (const file of ordered) {
    const {id, parentId, depth} = file
    const all = runs.get(id)!, list = all.filter(active)
    const dispatch = assigned.get(id)
    const path = file.path || dispatch?.path
    const instruction = dispatch && active(dispatch.run) ? dispatch.call :
      events.find(e => e.type === 'followup' && e.to === id && !e.error)
    const assignment = instruction?.text
    const started = list.filter(r => !r.inferred || r.end !== undefined)
    const runsForMember = started.map(({start, end, aborted, facts, id}) => {
      const final = facts.slice().reverse().find((f): f is Extract<Fact, {kind:'answer'}> =>
        f.kind === 'answer' && (!f.turnId || f.turnId === id) && f.start >= start && (end == null || f.end <= end))
      const finalAnswer = final && {start:final.start, end:final.end, recordedAt:final.time}
      return {start, end, aborted, ...(finalAnswer ? {finalAnswer} : {})}
    })
    const missing = !!parentId && !included.has(parentId) || (!parentId && file !== root)
    if (missing) warnings.add(warning.parent)
    const notes = work(list)
    const task = assignment && assignment !== encrypted ? assignment :
      [assignment === encrypted ? '分工原文已加密。' : '', notes[0] ? '工作说明 · ' + notes[0] : ''].join('')
    const member: Member = {
      id, parentId, path, depth, missing, runs:runsForMember, usage:[],
      model:list.at(-1)?.model || undefined,
      title:file === root && !parentId && !depth ? '主代理' : '',
      task:task || undefined,
    }
    if (!member.title) {
      // Only promote information already observed at the playback cursor.
      // Receiver-side NEW_TASK is allowed solely from the actual parent.
      const owner = parentId && byId.get(parentId)
      const cues: {time:number; assignment?:string; note?:string}[] = []
      if (instruction) cues.push({time:instruction.time,assignment})
      let noteCount = 0
      for (const run of list) for (const f of run.facts) {
        if (f.kind === 'assignment' && owner && (f.author === parentId || f.author === owner.path) &&
          (!f.recipient || f.recipient === id || f.recipient === path)) cues.push({time:f.time,assignment:f.title})
        if (f.kind === 'work' && noteCount++ < 12) cues.push({time:f.time,note:f.text})
      }
      const titles: TitleChange[] = []
      const observed: string[] = []
      let explicit: string | undefined
      const first = Math.min(file.created || Infinity, list[0]?.start ?? Infinity, instruction?.time ?? Infinity)
      const record = (time: number) => {
        const { title,source } = identifyDuty(path,explicit,observed,file.role)
        if (!title || source === 'unknown') return
        const previous = titles.at(-1)
        if (previous?.source === source && previous.title === title) return
        if (previous?.time === time) titles.pop()
        titles.push({time,title,source})
      }
      record(Number.isFinite(first) ? first : 0)
      for (const cue of cues.sort(byTime)) {
        if (titles.at(-1)?.source === 'assignment') break
        if (cue.note) observed.push(cue.note)
        else if (cue.assignment) explicit = cue.assignment
        record(cue.time)
      }
      member.titles = titles
    }
    scopedUsage(all,inScope,member)
    if (member.partial) warnings.add(warning.baseline)
    members.push(member)
    if (parentId) for (const [i,r] of list.entries()) {
      const end = r.end
      if (end === undefined || r.aborted) continue
      const received = events.some(e => e.type === 'return' && e.from === id && e.time >= r.start &&
        e.time < (list[i+1]?.start ?? Infinity))
      if (!received) {
        events.push({type:'work', id:eventId(id,'ended',r.id), time:end, from:id, text:'任务已结束，未见回传记录'})
      }
    }
  }
  applyStructuralNames(members,rootId)
  const timeline = Array.from(inScope).sort(byStart)
  const start = timeline[0]?.start ?? root.created
  let end = start
  for (const r of timeline) end = Math.max(end, r.end ?? r.facts.at(-1)?.time ?? r.start)
  for (const e of events) if (e.type === 'return') end = Math.max(end, e.time)
  return {id:rootId, turn:selected, turns, members, events:events.sort(byTime), start, end, warnings:[...warnings]}
}

function work(list: Run[]): string[] {
  const texts: string[] = []
  for (const r of list) for (const f of r.facts) if (f.kind === 'work') texts.push(f.text)
  return texts
}
