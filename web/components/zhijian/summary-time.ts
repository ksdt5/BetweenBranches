import type { Snapshot } from '../../../shared/zhijian'

// Recompute compact summaries at event boundaries and at most once per
// second between them. A frame never observes an event ahead of its cursor.
export function activityBoundaries(data: Snapshot) {
  const times = new Set<number>()
  for (const e of data.events) {
    times.add(e.time)
    if (e.end != null) times.add(e.end)
    if (e.receivedAt != null) times.add(e.receivedAt)
  }
  for (const m of data.members) for (const label of m.titles || []) times.add(label.time)
  for (const m of data.members) for (const run of m.runs) {
    times.add(run.start)
    if (run.end != null) times.add(run.end)
  }
  return [...times].sort((a,b) => a-b)
}

export function summaryTime(times: number[], at: number) {
  if (!Number.isFinite(at)) return at
  let l = 0, r = times.length
  while (l < r) {
    const i = (l + r) >>> 1
    if (times[i] <= at) l = i + 1
    else r = i
  }
  return Math.max(times[l-1] ?? -Infinity, Math.floor(at / 1000) * 1000)
}
