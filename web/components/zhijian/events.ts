import { actionLabel, isMirrored } from './semantics'
import type { Member, Snapshot, TreeEvent } from '../../../shared/zhijian'

export type Filter = 'all' | 'tasks' | 'messages' | 'returns' | 'issues' | 'missing'
export type Point = {
  key: string
  time: number
  from: string
  to?: string
  event?: TreeEvent
  kind: string
  label: string
  issue?: boolean
  missing?: boolean
}

function stamp(n?: number): n is number {
  return Number.isSafeInteger(n)
}

// A restart in a later round does not move the review point for this message.
function runAt(member: Member | undefined, time: number) {
  let current: Member['runs'][number] | undefined
  for (const run of member?.runs ?? []) {
    if (stamp(run.start) && run.start <= time && (!current || current.start < run.start)) current = run
  }
  return current
}

const order: Record<string, number> = {
  spawn: 0, followup: 1, tool: 2, message: 3, result: 4, receive: 5, complete: 6,
  abort: 7, return: 8, failed: 9, unknown: 10, missing: 11,
}

/** Absolute event times. The caller chooses a display window. In particular
 * do not move a real receipt onto the sender's clock or clamp a delayed reply
 * to the end of its author's work. Labels contain no transcript text. */
export function buildPoints(data: Snapshot): Point[] {
  const people = new Map(data.members.map(m => [m.id, m]))
  const points = new Map<string, Point>()
  for (const m of data.members) for (const r of m.runs) {
    if (!stamp(r.start) || !stamp(r.end) || r.end < r.start) continue
    const key = 'run:' + m.id + ':' + r.start
    points.set(key, {key, time:r.end, from:m.id, ...(r.aborted
      ? {kind:'abort', label:'任务中止', issue:true}
      : {kind:'complete', label:'完成任务'})})
  }

  // The parser provides stable per-owner call IDs. For legacy rows lacking
  // IDs, number only ties, so an unrelated late insert won't shift every key.
  const ties = new Map<string, number>()
  const rows = new Map<string, TreeEvent>()
  for (const e of data.events) {
    if (!stamp(e.time) || e.type === 'work') continue
    const base = e.type + ':' + e.from + ':'
    if (e.id) rows.set(base + e.id, e)
    else {
      const group = base + '@' + e.time + ':' + (e.to ?? '')
      const index = ties.get(group) ?? 0
      ties.set(group, index + 1)
      rows.set(group + ':' + index, e)
    }
  }
  for (const [id, e] of rows) {
    const {from, to, time, type} = e
    const target = to ? people.get(to) : undefined
    const failed = type === 'failed' || e.status === 'failed' || !!e.error || !!e.failure
    const end = stamp(e.end) && e.end >= time ? e.end : undefined
    const result = end ?? time
    const add = (kind: string, when: number, label: string, issue = false) => {
      const key = kind + ':' + id
      points.set(key, {key, time:when, from, to, kind, label, event:e,
        ...(issue ? {issue:true} : {}), ...(kind === 'missing' ? {missing:true} : {})})
    }
    if (type === 'tool') {
      if (isMirrored(e)) continue
      if (!failed || result > time) add('tool', time, actionLabel(e,'base') || '调用工具')
      if (failed) add('failed', result, e.failure === '调用已中止' ? '工具调用中止' : '工具调用失败', true)
      continue
    }

    if (type === 'message' && (!failed || result > time)) add('message', time, '发起发送')
    if (failed) {
      add('failed', result, type === 'message' ? '发送失败' : type === 'followup' ? '追加任务失败'
        : type === 'return' ? '交回失败' : '派出失败', true)
      continue
    }
    if (type === 'message' && to && to !== from && stamp(e.receivedAt) && e.receivedAt >= time) {
      add('receive', e.receivedAt, '接收端有记录')
    }
    if (e.status === 'pending') continue
    if (e.status === 'unknown') {
      // A send with no result becomes unknown only once its run has ended.
      const known = end ?? runAt(people.get(from), time)?.end
      if (stamp(known) && known >= time) add('unknown', known, type === 'message' ? '发送结果未知'
        : type === 'followup' ? '追加结果未知' : type === 'return' ? '交回结果未知' : '派出结果未知', true)
      continue
    }
    if (type === 'message') {
      if (e.status !== 'ok') continue
      // Avoid two almost identical stops for fast synchronous calls.
      if (!target) {
        add('unknown',result,'收件人待核对',true)
        continue
      }
      if (result - time >= 500) add('result', result, '发送调用返回')
      if (data.runtime === 'claude' || to === from || e.receivedAt != null) continue
      const run = runAt(target, time)
      if (run && stamp(run.end) && run.end >= run.start) {
        // This is a review of the available evidence, never a delivery failure.
        add('missing', Math.max(result, run.end), '暂无接收端记录', true)
      }
    } else if (type === 'spawn') {
      const started = target?.runs[0]?.start
      if (target?.parentId === from && stamp(started)) add('spawn', Math.max(time, started), '派出任务')
    } else if (type === 'followup' && e.status === 'ok') {
      add('followup', result, '追加任务')
    } else if (type === 'return' && to && people.get(from)?.parentId === to) {
      add('return', result, '交回结果')
    }
  }
  return [...points.values()].sort((a,b) => a.time - b.time || order[a.kind] - order[b.kind] ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

// Main-only work before delegation or after the last handoff is still
// available in the coordinator's details, outside the collaboration ruler.
export function reviewPoints(data: Snapshot, start: number, duration: number) {
  const points = buildPoints(data)
  if (!data.members.some(m => m.id !== data.id && m.runs.length)) return points
  return points.filter(p => p.from !== data.id || (p.time >= start && p.time <= start + duration)
    || (p.kind !== 'tool' && p.kind !== 'complete'))
}

export function branchMembers(data: Snapshot, id: string): Set<string> {
  const children = new Map<string, string[]>()
  for (const m of data.members) if (m.parentId) {
    const row = children.get(m.parentId) ?? []
    row.push(m.id)
    children.set(m.parentId, row)
  }
  const group = new Set([id])
  // Set iteration visits newly added descendants once, even on corrupt cycles.
  for (const parent of group) for (const child of children.get(parent) ?? []) group.add(child)
  return group
}

export function filterPoints(points: Point[], filter: Filter, group?: Set<string>): Point[] {
  if (filter === 'all' && !group) return points
  return points.filter(p => {
    if (group && !group.has(p.from) && !(p.to && group.has(p.to))) return false
    const type = p.event?.type ?? p.kind
    switch (filter) {
      case 'all': return true
      case 'issues': return !!p.issue
      case 'missing': return !!p.missing
      case 'tasks': return type === 'spawn' || type === 'failed' || type === 'followup'
      case 'messages': return type === 'message'
      case 'returns': return type === 'return'
    }
  })
}

function upperBound(points: Point[], time: number) {
  let lo = 0, hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (points[mid].time <= time) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function neighbor(points: Point[], at: number, key: string | undefined, direction: -1 | 1): Point | undefined {
  const next = upperBound(points, at)
  let prev = next - 1
  while (prev >= 0 && points[prev].time === at) {
    if (points[prev].key === key) return points[prev + direction]
    prev--
  }
  return points[direction > 0 ? next : prev]
}

/** Compress only the middle of long gaps. No tick, even at high speed, may
 * pass the next event. The slider continues to represent unmodified log time. */
export function advance(points: Point[], at: number, delta: number, end: number): number {
  if (at >= end || !(delta > 0)) return Math.min(at, end)
  const index = upperBound(points, at)
  const next = Math.min(points[index]?.time ?? end, end)
  const previous = points[index - 1]?.time
  const lead = previous == null ? at : previous + 1000
  const tail = next - 1000
  let proposed = at + delta
  if (next - (previous ?? at) >= 6000 && at < tail && proposed >= lead) {
    proposed = tail + (proposed - Math.max(at, lead))
  }
  return Math.min(proposed, next)
}
