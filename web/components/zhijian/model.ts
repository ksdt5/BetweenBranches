import type { Member, Snapshot } from '../../../shared/zhijian'

import { stateLabels, type StateCode } from './semantics'
export { clock, number, date } from './locale'

/** Playback covers the child runs. Use the main timeline when working alone. */
export function timeline(data: Snapshot) {
  const changes = new Map<number, number>()
  let start = Infinity, end = -Infinity
  for (const member of data.members) {
    if (member.id === data.id) continue
    for (const run of member.runs) {
      start = Math.min(start, run.start)
      end = Math.max(end, run.end ?? data.end)
      changes.set(run.start, (changes.get(run.start) ?? 0) + 1)
      if (run.end != null) changes.set(run.end, (changes.get(run.end) ?? 0) - 1)
    }
  }
  if (!changes.size) { start = data.start; end = data.end }
  // The parent can record a result later than the end of the child run.
  // Keep the working span and concurrency intact while replaying that return
  // at its own timestamp. Unrelated main-thread tools never extend this range.
  const workDuration = Math.max(0, end - start)
  if (changes.size) for (const e of data.events) {
    if (e.type === 'return' && e.to && e.from !== data.id) end = Math.max(end, e.time)
  }
  let current = 0, peak = 0
  const steps = [...changes].sort(([a], [b]) => a - b).map(([at, delta]) => {
    current += delta
    peak = Math.max(peak, current)
    return { t: at - start, n: current }
  })
  return { start, workDuration, duration: Math.max(0, end - start), peak, steps }
}

export function atTime(member: Member, at: number) {
  const run = member.runs.findLast(r => r.start <= at)
  const stateCode: StateCode = !run ? 'unknown' : run.end == null || run.end > at ? 'working' : run.aborted ? 'aborted' : 'done'
  const state = stateLabels[stateCode]
  const index = member.usage.findLastIndex(u => u.time <= at)
  const label = member.titles?.findLast(t => t.time <= at)
  return { ...member, ...(label ? {title:label.title, titleSource:label.source} : {}), stateCode, state, lastRun: run, tokens: member.usage[index], samples: index + 1 }
}
export type LiveMember = ReturnType<typeof atTime>

export function totals(members: LiveMember[]) {
  let input = 0, cached = 0, output = 0, samples = 0, working = 0, done = 0, partial = false, cacheUnknown = false
  for (const m of members) {
    working += Number(m.stateCode === 'working')
    done += Number(m.stateCode === 'done')
    partial ||= !!m.partial || !m.samples
    if (!m.tokens) continue
    input += m.tokens.input
    cacheUnknown ||= !!m.tokens.cacheUnknown
    cached += m.tokens.cached
    output += m.tokens.output
    samples += m.samples
  }
  return { input, cached, cacheUnknown, output, samples, working, done, partial }
}

/** Use the whole scope for geometry, including members not yet started during playback.
 * Unknown parents stay separate, with no synthetic edges to the main agent. */
export function layout(data: Snapshot, collapsed: Set<string>, width: number, height: number) {
  const byId = new Map(data.members.map(m => [m.id, m]))
  const children = new Map<string, Member[]>()
  const roots: Member[] = []
  for (const m of data.members) {
    if (!m.parentId || !byId.has(m.parentId) || m.id === data.id) roots.push(m)
    else {
      if (!children.has(m.parentId)) children.set(m.parentId, [])
      children.get(m.parentId)!.push(m)
    }
  }
  type Point = { x: number; y: number; level: number; id: string; parent?: string }
  const points = new Map<string, Point>()
  let leaves = 0, depth = 0
  function visit(m: Member, level: number, parent?: string) {
    if (points.has(m.id)) return
    depth = Math.max(level, depth)
    const point: Point = { id: m.id, parent, x: 0, y: 0, level }
    points.set(m.id, point)
    const first = leaves
    if (!collapsed.has(m.id)) {
      for (const child of children.get(m.id) ?? []) visit(child, level + 1, m.id)
    }
    if (leaves === first) leaves++
    point.x = (first + leaves) / 2
  }
  for (const root of roots) visit(root, 0)
  // A small, shallow family fits at phone width. Wider trees keep their
  // regular pitch and pan instead of shrinking text to thumbnail size.
  const compact = width <= 520 && leaves <= 4 && depth <= 2
  const inset = compact ? 8 : 16
  const anchor = compact ? 42 : 53
  const padding = compact ? 136 : 188
  const tight = width >= 800 && width < 1120 && leaves >= 8
  const pitch = Math.max(compact || tight ? 96 : 112, Math.min(210, (width - 2 * inset) / Math.max(leaves, 1)))
  const row = Math.max(compact ? 124 : 160, Math.min(depth === 1 ? 420 : 290, (height - padding) / Math.max(depth, 1)))
  const size = { width: Math.max(1, leaves) * pitch + 2 * inset, height: padding + row * depth }
  const topByLevel = new Map<number, number>()
  for (const point of points.values()) {
    point.x = point.x * pitch + inset
    point.y = (compact ? 76 : 90) + (depth - point.level) * row
    // A shallow crown only in a single-level tree keeps nested branches clear.
    if (depth === 1 && point.parent) {
      const dx = Math.abs(points.get(point.parent)!.x - point.x)
      const radius = Math.max(pitch, (children.get(point.parent)!.length - 1) * pitch / 2)
      point.y += Math.min(122, (row - 116) * .45, radius * .22) * (dx / radius) ** 1.85
    }
    topByLevel.set(point.level, Math.min(point.y, topByLevel.get(point.level) ?? Infinity))
  }
  return { ...size, points, children, pitch, topByLevel, compact, anchor }
}

export type Scene = ReturnType<typeof layout>
export type Position = NonNullable<ReturnType<Scene['points']['get']>>

/** The direct route is also the delegation stroke. Keep both directions on
 * exactly the same curve so that a reply goes back to its real parent. */
export function route(s: Scene, a: Position, b: Position) {
  const direct = b.parent === a.id || a.parent === b.id
  const dx = b.x - a.x, side = Math.sign(dx)
  if (direct) {
    const parent = b.parent === a.id ? a : b
    const child = parent === a ? b : a
    const delta = child.x - parent.x
    const spread = Math.max(3, (s.children.get(parent.id)?.length ?? 1) - 1)
    const x0 = parent.x + Math.max(-47, Math.min(47, 94 * delta / (s.pitch * spread)))
    const y0 = parent.y - s.anchor, y1 = child.y + s.anchor, dy = y0 - y1
    const points = [[x0, y0], [x0 + delta * .055, y0 - dy * .52],
      [child.x - delta * .04, y1 + dy * .45], [child.x, y1]]
    if (parent !== a) points.reverse()
    const [p, c, d, q] = points
    return { kind: 'direct', d: ['M', ...p, 'C', ...c, ...d, ...q].join(' ') }
  }
  if (a.level === b.level) {
    // Route above leaf labels, below internal labels with children above.
    const internal = s.children.has(a.id) || s.children.has(b.id)
    const v = internal ? 1 : -1
    const x1 = a.x + side * 18, x2 = b.x - side * 18
    const rowY = internal ? Math.max(a.y, b.y) : s.topByLevel.get(a.level)!
    const top = rowY + v * (s.anchor + (s.compact ? 13 : 17) + Math.min(s.compact ? 5 : 14, Math.abs(dx) / 26))
    const bend = v * (s.compact ? 10 : 14)
    return {
      kind: a.parent && a.parent === b.parent ? 'peer' : 'cross',
      d: ['M', x1, a.y + v * s.anchor, 'V', top - bend, 'Q', x1, top, x1 + side * 14, top,
        'H', x2 - side * 14, 'Q', x2, top, x2, top - bend, 'V', b.y + v * s.anchor].join(' '),
    }
  }
  const v = Math.sign(b.y - a.y)
  if (Math.abs(a.level - b.level) === 1) {
    const x1 = a.x + side * (v < 0 ? 41 : 28), x2 = b.x - side * (v < 0 ? 28 : 41)
    const y1 = a.y + s.anchor * v, y2 = b.y - s.anchor * v, bend = (y2 - y1) * .62
    return { kind: 'cross', d: ['M', x1, y1, 'C', x1, y1 + bend, x2, y2 - bend, x2, y2].join(' ') }
  }
  // Skip intervening rows via the nearest outer margin, never through a label.
  const sign = a.x + b.x < s.width ? -1 : 1
  const outer = sign < 0 ? 7 : s.width - 7, inset = outer - sign * 16
  const x1 = a.x + sign * 24, x2 = b.x + sign * 24, y1 = a.y + v * (s.anchor + (s.compact ? 17 : 31)), y2 = b.y - v * (s.anchor + (s.compact ? 17 : 31))
  return { kind: 'cross', d: ['M', x1, a.y + v * s.anchor, 'Q', x1, y1, x1 + sign * 20, y1, 'H', inset,
    'Q', outer, y1, outer, y1 + v * 16, 'V', y2 - v * 16, 'Q', outer, y2, inset, y2,
    'H', x2 + sign * 20, 'Q', x2, y2, x2, b.y - v * s.anchor].join(' ') }
}
