import type { Snapshot, TreeEvent } from '../../../shared/zhijian'
import type { LiveMember } from './model'
import { actionCode, type ActionCode } from './semantics'

export type Exchange = {
  key: string; time: number; from: string; to: string
  kind: 'message' | 'followup' | 'return'
  receivedAt?: number
}

/** A resolved target alone is not evidence of communication. The first
 * corroborating record may appear on the receiver before the tool result. */
export function exchanges(events: TreeEvent[]) {
  const out: Exchange[] = []
  for (const e of events) {
    if (e.type !== 'message' && e.type !== 'followup' && e.type !== 'return') continue
    if (!e.to || e.to === e.from || e.error || e.failure) continue
    if (e.status !== 'ok' && !(e.type === 'return' && e.status == null)) continue
    const key = e.type + ':' + (e.id || [e.from, e.to, e.time].join(':'))
    const receivedAt = e.receivedAt != null && e.receivedAt >= e.time ? e.receivedAt : undefined
    const time = e.type === 'return' ? e.time : Math.min(e.end ?? e.time, receivedAt ?? Infinity)
    out.push({ key, kind: e.type, from: e.from, to: e.to, time, receivedAt })
  }
  return out.sort((a, b) => a.time - b.time)
}

export function actions(members: Map<string, LiveMember>, events: TreeEvent[], at: number, minDuration = 0) {
  const codes = new Map<string, ActionCode>()
  for (const e of events) {
    if (e.type !== 'tool' || e.time > at) continue
    // Ignore sub-frame calls during playback to avoid flashing labels. When
    // paused, still show exactly what was running at the requested instant.
    if (e.end != null && e.end - e.time < minDuration) continue
    const m = members.get(e.from)
    if (m?.stateCode !== 'working' || !m.lastRun || m.lastRun.start > e.time) continue
    if (e.end != null ? e.end > at : e.status === 'pending') {
      const code = actionCode(e)
      if (code) codes.set(e.from, code)
    }
  }
  return codes
}

type Entry = Omit<Exchange, 'kind' | 'receivedAt'>
type Dispatch = Entry & { kind: 'spawn' }
type Fact = Exchange | Dispatch | (Entry & { kind: 'complete' }) | (Entry & { kind: 'receipt'; source: Exchange })

// The arrow ledger remains strictly about exchanges. Dispatches, receipt marks
// and successful run endings are separate, independently timed animation cues.
export function milestones(data: Snapshot, ledger: Exchange[]): Fact[] {
  const facts: Fact[] = [...ledger]
  for (const e of ledger) if (e.receivedAt != null && e.kind !== 'return') {
    facts.push({ ...e, key: 'receipt:' + e.key, kind: 'receipt', source: e, time: e.receivedAt })
  }
  const byId = new Map(data.members.map(m => [m.id, m]))
  for (const e of data.events) {
    if (e.type !== 'spawn' || !e.to || e.error || e.failure || (e.status && e.status !== 'ok')) continue
    const child = byId.get(e.to)
    if (!child || child.parentId !== e.from || !byId.has(e.from) || !child.runs.length) continue
    // A real child and matching parent establish a dispatch, never a tool call alone.
    facts.push({ key: 'spawn:' + e.to, kind: 'spawn', from: e.from, to: e.to,
      time: Math.max(e.time, child.runs[0].start) })
  }
  for (const m of data.members) for (const r of m.runs) {
    if (r.end != null && !r.aborted) facts.push({ key: 'complete:' + m.id + ':' + r.start,
      kind: 'complete', from: m.id, to: m.id, time: r.end })
  }
  return facts.sort((a,b) => a.time - b.time)
}

export interface Frame {
  enabled: boolean
  scope?: string
  start?: number
  at: number // Infinity follows the live history
  speed: number
  now: number
  end: number
}

/** Keep just the advancing edge of the timeline. Refresh, seek, reconnect
 * and returning from a background tab establish a baseline, never a burst. */
export class SignalClock {
  reset = false
  private seen = new Set<string>()
  private last?: Frame
  private emitted = -Infinity

  advance<T extends Fact>(all: T[], f: Frame) {
    const prev = this.last
    this.last = f
    const live = f.at === Infinity
    const gap = f.now - (prev?.now ?? f.now)
    const reset = !prev?.enabled || !f.enabled || prev.scope !== f.scope || live !== (prev.at === Infinity) ||
      gap < 0 || (!live && gap > 1000) ||
      (!live && (f.at < prev.at || f.at - prev.at > (gap + 250) * Math.max(prev.speed, f.speed)))
    this.reset = reset
    if (reset) {
      this.seen.clear()
      this.emitted = -Infinity
    }
    if (!f.enabled) return [] as T[]
    // Pressing play from the latest frame rewinds exactly to the first
    // child start. Its dispatch is the only cue allowed on that boundary.
    const rewind = prev?.at === Infinity && prev.scope === f.scope && f.at === f.start
    const fresh: T[] = []
    for (const e of all) {
      if (!live && e.time > f.at) continue
      if (this.seen.has(e.key)) continue
      this.seen.add(e.key)
      if (reset || !prev) {
        if (rewind && e.kind === 'spawn' && e.time === f.at) fresh.push(e)
        continue
      }
      if (live ? e.time >= f.now - 5000 && e.time <= f.now + 1000 : e.time > prev.at) fresh.push(e)
    }
    // Coalesce fast-forward traffic; elapsed real time controls the visual rate.
    if (!live && f.speed > 8 && f.at !== f.end && f.now - this.emitted < 380) return []
    if (fresh.length) this.emitted = f.now
    if (!live && f.speed > 8) {
      const last = fresh.findLast(e => e.kind !== 'receipt' && e.kind !== 'complete')
      return last ? [last] : fresh.slice(-1)
    }
    return fresh.slice(-10)
  }
}

export type Letter = (Exchange | Dispatch) & {
  launch: number; duration: number; leg: 'send' | 'full' | 'arrival'
}
export type Effect = {
  id: string; key: string; kind: 'send' | 'receive' | 'complete' | 'start'
  launch: number; duration: number; handoff?: boolean
}
export type DeliveryPlan = { letters: Letter[]; effects: Effect[] }

export function prune(plan: DeliveryPlan, now: number): DeliveryPlan {
  return {
    letters: plan.letters.filter(l => l.launch + l.duration > now),
    effects: plan.effects.filter(e => e.launch + e.duration > now),
  }
}

/** Plan on a wall clock, so network batching and accelerated replay never
 * multiply the speed of the glyph. An unacknowledged send fades in transit.
 * A later observed receipt can finish the last leg without a second send. */
export function enqueue(plan: DeliveryPlan, events: Fact[], frame: Frame): DeliveryPlan {
  const { now, at } = frame
  const { letters, effects } = prune(plan, now)
  const fast = at !== Infinity && frame.speed > 8
  let stagger = 0
  for (const item of events) {
    if (item.kind === 'complete') {
      effects.push({ id: item.to, key: item.key, kind: 'complete', launch: now, duration: 1280 })
      continue
    }
    const e = item.kind === 'receipt' ? item.source : item
    const index = letters.findIndex(l => l.key === e.key)
    const old = letters[index]
    let letter: Letter
    if (item.kind === 'receipt') {
      if (old && old.leg !== 'send') continue
      if (old && now - old.launch <= old.duration * .6) letter = { ...old, leg: 'full' }
      else letter = { ...e, leg: 'arrival', launch: now, duration: 540 }
      if (old) letters.splice(index, 1)
    } else {
      if (old) continue
      const full = e.kind === 'return' || e.kind === 'spawn' || (e.receivedAt != null && e.receivedAt <= at)
      const launch = now + Math.min(stagger, 300)
      stagger += 150
      letter = { ...e, launch, duration: fast ? 950 : 1340, leg: full ? 'full' : 'send' }
      effects.push({ id: e.from, kind: 'send', key: 'out:' + e.key, launch, duration: 620 })
    }
    letters.push(letter)
    if (letter.leg !== 'send') {
      const handoff = e.kind === 'return'
      effects.push({ id: e.to, kind: e.kind === 'spawn' ? 'start' : 'receive', handoff,
        key: 'in:' + e.key, launch: letter.launch + Math.round(letter.duration * .86), duration: handoff ? 1020 : 800 })
    }
  }
  return { letters: letters.slice(-3), effects: effects.slice(-12) }
}
