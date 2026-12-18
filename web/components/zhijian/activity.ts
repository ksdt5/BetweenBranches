import type { Snapshot } from '../../../shared/zhijian'
import { milestoneLabels as labels, taskCode, taskLabel, type ActionCode } from './semantics'

export interface Moment {
  kind: 'spawn' | 'message' | 'receive' | 'return' | 'complete' | 'failed' | 'followup' | 'tool'
  time: number
  from: string
  to?: string
  action?: string
  id: string
}
type Contact = { id: string; sent: number; received: number }
export interface Insight {
  tools: number
  searches: number
  seconds: number
  sent: number
  received: number
  dispatched: number
  expected: number
  settled: number
  unconfirmed: boolean
  returned: number
  handoffs: number
  awaitingFollowup: boolean
  reopened?: boolean
  completed: number
  latest?: Moment
  taskCode?: ActionCode
  task?: string
  contact?: Contact
}

export function isCollected(info: Insight) {
  return info.expected > 0 && info.settled === info.expected && !info.unconfirmed
}

function newest(a: Moment, b: Moment) {
  return b.time - a.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** A pure projection at an absolute cursor. All three clocks (call, result
 * and receiver record) are independent. A receiver record never means read. */
export function activity(data: Snapshot, at: number) {
  const members = new Map<string, Insight>()
  const people = new Map(data.members.map(m => [m.id, m]))
  const tasks = new Map<string, Map<ActionCode, number>>()
  const links = new Map<string, Map<string, Contact>>()
  const recent: Moment[] = []
  const dispatched = new Set<string>()
  const handoffAt = new Map<string,number>(), assignedAt = new Map<string,number>()
  const seen = new Set<string>()
  let sent = 0, received = 0, failed = 0
  const cursor = at === Infinity ? data.end : at

  function remember(m: Moment, ...ids: (string | undefined)[]) {
    for (const id of ids) {
      const person = id && members.get(id)
      if (person && (!person.latest || newest(m, person.latest) < 0)) person.latest = m
    }
    // Keep only 20 moments, without sorting the full event ledger each frame.
    if (recent.length === 20 && newest(m, recent[19]) >= 0) return
    let i = recent.length
    while (i && newest(m, recent[i-1]) < 0) i--
    recent.splice(i, 0, m)
    if (recent.length > 20) recent.pop()
  }
  function contact(id: string, other: string | undefined, kind: 'sent' | 'received') {
    if (!other || id === other || !people.has(other)) return
    let neighbors = links.get(id)
    if (!neighbors) links.set(id, neighbors = new Map())
    const row = neighbors.get(other) ?? { id:other, sent:0, received:0 }
    row[kind]++
    neighbors.set(other, row)
  }

  for (const m of data.members) {
    const insight: Insight = {tools:0, searches:0, seconds:0, sent:0, received:0, dispatched:0,
      expected:0, settled:0, unconfirmed:false, returned:0, handoffs:0, awaitingFollowup:false, completed:0}
    members.set(m.id, insight)
    let elapsed = 0, until = -Infinity
    const runs = m.runs.length > 1 ? [...m.runs].sort((a,b) => a.start-b.start) : m.runs
    for (const run of runs) {
      if (run.start > cursor) break
      const stop = Math.min(cursor, run.end ?? cursor)
      elapsed += Math.max(0, stop - Math.max(run.start, until))
      until = Math.max(until, stop)
      if (run.end == null || run.end > at || run.end < run.start || run.aborted) continue
      insight.completed++
      remember({kind:'complete', time:run.end, from:m.id, action:labels.complete, id:'complete:' + m.id + ':' + run.start})
    }
    insight.seconds = Math.floor(elapsed / 1000)
  }

  for (let i = 0; i < data.events.length; i++) {
    const e = data.events[i]
    if (e.time > at || e.type === 'work') continue
    const {from,to} = e
    const who = members.get(from)
    if (!who) continue
    const id = e.id ?? 'event:' + i
    // Older projections can use a single call ID for a tool and its message.
    const key = e.type + ':' + id
    if (seen.has(key)) continue
    seen.add(key)
    const time = Math.max(e.time, e.end ?? e.time)
    const error = !!(e.error || e.failure || e.status === 'failed' || e.type === 'failed')

    // While a direct request is unresolved, the previous result is still
    // historical evidence, but cannot establish that all work is in.
    if (e.type === 'followup' && (time > at || (!error && e.status !== 'ok')) &&
        (!to || !people.has(to) || people.get(to)?.parentId === from)) who.unconfirmed = true

    if (e.type === 'tool') {
      if (e.unconfirmedDispatch && (!error || time > at)) who.unconfirmed = true
      if (e.end == null || time > at || error || e.status !== 'ok') continue
      const code = taskCode(e)
      if (code === undefined) continue
      who.tools++
      if (code === 'searchWeb') who.searches++
      if (code) {
        let counts = tasks.get(from)
        if (!counts) tasks.set(from, counts = new Map())
        counts.set(code, (counts.get(code) ?? 0) + 1)
      }
      continue
    }
    if (error) {
      if (time > at) continue
      if (e.type === 'message') failed++
      const action = e.type === 'message' ? labels.messageFailed : e.type === 'followup' ? labels.followupFailed :
        e.type === 'return' ? labels.returnFailed : labels.spawnFailed
      remember({kind:'failed',from,to,id,time,action},from)
      continue
    }
    if (e.type === 'message') {
      if (from === to) continue
      // The recipient can log its copy before the sender's tool returns.
      // Only a normal return counts as a successful send. A receipt has
      // its own timestamp, even when the sending side is still pending.
      if (e.status === 'ok' && time <= at) {
        sent++
        who.sent++
        contact(from,to,'sent')
        const sentAt = e.receivedAt != null && e.receivedAt >= e.time && e.receivedAt < time ? e.time : time
        remember({kind:'message',from,to,id,time:sentAt,action:labels.message},from)
      }
      const receiver = to && members.get(to)
      if (to && receiver && e.receivedAt != null && e.receivedAt >= e.time && e.receivedAt <= at) {
        received++
        receiver.received++
        contact(to,from,'received')
        remember({kind:'receive',from,to,id:id + ':receive',time:e.receivedAt,action:labels.receive},to)
      }
      continue
    }
    if (e.type === 'followup') {
      if (time <= at && e.status === 'ok') {
        remember({kind:'followup',from,to,id,time,action:labels.followup},from)
        // A previous turn's member can have an assignment without a new
        // spawn. A reply can precede the tool result, so use the call time.
        if (to && people.get(to)?.parentId === from)
          assignedAt.set(to,Math.max(assignedAt.get(to) ?? -Infinity,e.time))
        else if (!to || !people.has(to)) who.unconfirmed = true
      }
      continue
    }
    if (!to || !people.has(to) || to === from) {
      if (e.type === 'spawn') who.unconfirmed = true
      continue
    }
    if (e.type === 'spawn') {
      const child = people.get(to)!
      if (dispatched.has(to)) continue
      if (child.parentId !== from || (e.status && e.status !== 'ok')) {
        who.unconfirmed = true
        continue
      }
      // A synchronous Claude dispatch can return only after the entire child
      // run. The child's start proves the handoff earlier than the tool result.
      const confirmed = Math.max(e.time, child.runs[0]?.start ?? Infinity)
      if (!Number.isFinite(confirmed) || confirmed > at) { who.unconfirmed = true; continue }
      dispatched.add(to)
      assignedAt.set(to,Math.max(assignedAt.get(to) ?? -Infinity,confirmed))
      who.dispatched++
      remember({kind:'spawn',from,to,id,time:confirmed,action:labels.spawn},from,to)
    } else if (e.type === 'return' && people.get(from)?.parentId === to &&
        time <= at && (e.status == null || e.status === 'ok')) {
      // Count distinct direct children, retaining every follow-up return.
      members.get(to)!.handoffs++
      if (!handoffAt.has(from)) members.get(to)!.returned++
      handoffAt.set(from,Math.max(handoffAt.get(from) ?? -Infinity,time))
      remember({kind:'return',from,to,id,time,action:labels.return},from,to)
    }
  }

  for (const [id,counts] of tasks) {
    let best = 0
    for (const [code,n] of counts) {
      const score = code === 'runCommand' ? 0.5 : n
      if (score > best) {
        const member = members.get(id)!
        member.taskCode = code
        member.task = taskLabel(code)
        best = score
      }
    }
  }
  // Match identities, not just counts. Returning twice still counts as one
  // person in the header. A restart only reopens that person's progress.
  for (const m of data.members) {
    const parent = m.parentId && members.get(m.parentId)
    if (!parent) continue
    const assigned = assignedAt.get(m.id), last = handoffAt.get(m.id)
    if (assigned == null) {
      // An unpaired return or run is evidence of work, not a new dispatch.
      if (last != null || m.runs.some(r=>r.start <= at)) parent.unconfirmed = true
      continue
    }
    parent.expected++
    if (last == null) continue
    if (assigned > last || m.runs.some(r => r.start > last && r.start <= at)) {
      parent.awaitingFollowup = true
      members.get(m.id)!.reopened = true
    } else parent.settled++
  }
  function ancestor(parent: string, child: string) {
    let next = people.get(child)?.parentId
    for (let steps=0; next && steps < people.size; steps++) {
      if (next === parent) return true
      next = people.get(next)?.parentId
    }
    return false
  }
  for (const [id,neighbors] of links) {
    let best = -1, hasPeer = false
    for (const row of neighbors.values()) {
      const peer = !ancestor(id,row.id) && !ancestor(row.id,id)
      const score = row.sent + row.received
      if ((peer && !hasPeer) || (peer === hasPeer && score > best)) {
        members.get(id)!.contact = row
        hasPeer = peer
        best = score
      }
    }
  }
  return {members,recent,sent,received,failed}
}
