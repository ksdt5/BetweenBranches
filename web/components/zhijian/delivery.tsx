import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Snapshot } from '../../../shared/zhijian'
import { route, timeline, type LiveMember, type Scene } from './model'
import { enqueue, exchanges, milestones, prune, SignalClock, type DeliveryPlan, type Effect, type Letter } from './motion'
import './delivery.css'
import type { Filter } from './events'

const empty: DeliveryPlan = { letters: [], effects: [] }

export function useDelivery(data: Snapshot, enabled: boolean, at: number, speed: number, filter: Filter, group?: Set<string>, branch?: string) {
  const ledger = useMemo(() => exchanges(data.events), [data.events])
  const facts = useMemo(() => milestones(data, ledger).filter(f => {
    if (group && !group.has(f.from) && !group.has(f.to)) return false
    if (filter === 'tasks') return f.kind === 'spawn' || f.kind === 'followup'
    if (filter === 'messages') return f.kind === 'message' || (f.kind === 'receipt' && f.source.kind === 'message')
    if (filter === 'returns') return f.kind === 'return'
    return filter === 'all'
  }), [data, ledger, filter, group])
  const { start, duration } = useMemo(() => timeline(data), [data])
  const scope = [data.id,data.turn,filter,branch].join(':')
  const [clock] = useState(() => new SignalClock())
  const [plan, update] = useState(empty)
  useLayoutEffect(() => {
    const frame = { now: Date.now(), enabled, at, end: start + duration, speed, scope, start }
    const fresh = clock.advance(facts, frame)
    const reset = clock.reset
    if (fresh.length) update(old => enqueue(reset ? empty : old, fresh, frame))
    else if (reset) update(empty)
  }, [facts, enabled, at, start, duration, speed, scope, clock])

  // Wake only at effect boundaries. The tree does not re-render at display Hz.
  const now = Date.now()
  const feedback = new Map<string, Effect>()
  let next = Infinity
  for (const effect of plan.effects) {
    if (effect.launch > now) next = Math.min(next, effect.launch)
    else if (effect.launch + effect.duration > now) {
      const current = feedback.get(effect.id)
      if (effect.kind === 'complete' || (current?.kind !== 'complete' && !current?.handoff)) feedback.set(effect.id, effect)
      next = Math.min(next, effect.launch + effect.duration)
    }
  }
  for (const l of plan.letters) next = Math.min(next, l.launch + l.duration)
  useLayoutEffect(() => {
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => update(old => prune(old, Date.now())), Math.max(1, next - Date.now()))
    return () => clearTimeout(timer)
  }, [next, plan])
  return { ledger, signals: enabled ? plan.letters : [], feedback: enabled ? feedback : new Map<string, Effect>() }
}

interface Props { scene: Scene; members: Map<string, LiveMember>; signals: Letter[] }
export function Deliveries({ scene, members, signals }: Props) {
  return <>{signals.map(letter => {
    const a = scene.points.get(letter.from), b = scene.points.get(letter.to)
    if (!a || !b || !members.has(a.id) || !members.has(b.id)) return null
    const { kind, d } = route(scene, a, b)
    return <Flight key={letter.key} letter={letter} kind={kind} d={d} />
  })}</>
}

function Flight({ letter, kind, d }: { letter: Letter; kind: string; d: string }) {
  const path = useRef<SVGPathElement>(null)
  const envelope = useRef<SVGGElement>(null)
  const group = useRef<SVGGElement>(null)
  useLayoutEffect(() => {
    const rail = path.current!, glyph = envelope.current!, layer = group.current!
    const distance = rail.getTotalLength()
    // Sample the actual SVG curve (including any bends) by arc length. Keep the
    // seal upright, with just a small tilt instead of spinning at tight corners.
    let id: number
    function move() {
      const t = Math.min(1, Math.max(0, (Date.now() - letter.launch) / letter.duration))
      const p = t * .34 + t * t * (3 - 2 * t) * .66
      const fraction = letter.leg === 'arrival' ? .70 + p * .30 : p
      const a = rail.getPointAtLength(distance * fraction)
      const b = rail.getPointAtLength(Math.min(distance, distance * fraction + 4))
      const angle = (b.x - a.x) * -1.4
      const end = letter.leg === 'send' ? .82 : 1
      const alpha = Math.min(1, t / .11, Math.max(0, end - p) / .12)
      // Slightly grow from the sending port, then settle into the receiver.
      const scale = .58 + .42 * alpha
      glyph.setAttribute('transform', 'translate(' + a.x + ' ' + a.y + ') rotate(' + angle + ') scale(' + scale + ')')
      layer.style.opacity = String(alpha)
      if (t < 1 && p < end) id = requestAnimationFrame(move)
    }
    move()
    return () => cancelAnimationFrame(id)
  }, [d, letter])
  return <g ref={group} className="ef-letter" data-kind={letter.kind} data-route={kind} data-leg={letter.leg} opacity="0">
    <path ref={path} d={d} className="ef-mail-path" pathLength={100}
      markerEnd={letter.leg !== 'send' && kind !== 'direct' ? 'url(#ef-tip)' : undefined} />
    <g ref={envelope} className="ef-envelope" strokeLinejoin="round" strokeLinecap="round">
      {letter.kind === 'return' ? <g className="ef-result-page">
        <path d="M-8 -15H3L12 -6V12Q12 15 9 15H-9Q-12 15 -12 12V-12Q-12 -15 -8 -15Z"
          fill="currentColor" stroke="var(--ef-paper)" strokeWidth="2.3"/>
        <path d="M2 -14V-7Q2 -5 4 -5H11Z" fill="var(--ef-paper)" opacity=".82"/>
        <path d="M-5.3 2.4L-1.4 6.3L5.6 -.7" fill="none" stroke="var(--ef-paper)" strokeWidth="2.4"/>
      </g> : <g className="ef-mail">
        <rect x="-14" y="-10" width="28" height="20" rx="3.5" fill="var(--ef-pane)" stroke="var(--ef-paper)" strokeWidth="4" />
        <rect x="-14" y="-10" width="28" height="20" rx="3.5" fill="var(--ef-soft)" stroke="currentColor" strokeWidth="1.5" />
        <path d="M-13 8L-3 -1Q0 -3 3 -1L13 8" fill="var(--ef-pane)" stroke="currentColor" strokeWidth="1.25" />
        <path d="M-13 -8L-2 1Q0 3 2 1L13 -8" fill="var(--ef-pane)" stroke="currentColor" strokeWidth="1.65" />
        <circle cx="0" cy="1" r="2.45" fill="currentColor" />
      </g>}
    </g>
  </g>
}

export function Feedback({ effect }: { effect?: Effect }) {
  if (!effect) return null
  return <span key={effect.key} aria-hidden className="ef-feedback" data-effect={effect.kind} data-handoff={effect.handoff}
    style={{ animationDuration: effect.duration + 'ms' }}>
    {effect.kind === 'complete' && <svg viewBox="-16 -16 32 32" width="32" height="32">
      <path className="ef-check-rays" d="M0 -12V-15M8 -8L11 -11M12 0H15M8 8L11 11M-8 -8L-11 -11"
        fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
      <circle r="9.5" fill="currentColor" stroke="var(--ef-paper)" strokeWidth="1.5" />
      <path className="ef-check-stroke" d="M-4 0L-1 3L4 -3" pathLength={1} fill="none" stroke="var(--ef-paper)"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>}
  </span>
}
