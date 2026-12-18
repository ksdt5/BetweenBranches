import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Snapshot, TreeEvent } from '../../../shared/zhijian'
import { Icon } from './icons'
import { layout, route, type LiveMember } from './model'
import { actions } from './motion'
import { actionLabel, nodeAction } from './semantics'
import type { Filter, Point } from './events'
import { isCollected, type Moment } from './activity'
import { Deliveries, Feedback, useDelivery } from './delivery'
import { Journal, Brief, durationLabel, type Summary } from './brief'

function canAnimate() {
  return !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
function subscribeMotion(update: () => void) {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  media.addEventListener('change', update)
  document.addEventListener('visibilitychange', update)
  return () => {
    media.removeEventListener('change', update)
    document.removeEventListener('visibilitychange', update)
  }
}

interface Props {
  target?: Point
  group?: Set<string>
  branch?: string
  filter: Filter
  jumpMoment: (m:Moment) => void
  jumpPoint: (p:Point) => void
  recentPoints?: Point[]
  data: Snapshot
  summary: Summary
  start: number
  members: Map<string, LiveMember>
  events: TreeEvent[] // active tool intervals at the playhead only
  selected?: string
  preview?: string
  at: number
  playing: boolean
  online: boolean
  speed: number
  choose: (id?: string) => void
  names: Map<string, string>
}

export function Graph({ target, group, branch, filter, jumpMoment, jumpPoint, recentPoints, data, summary, start, members, events, selected, preview, choose, names, at, playing, online, speed }: Props) {
  const available = useSyncExternalStore(subscribeMotion, canAnimate, () => false)
  const motion = available && (at === Infinity ? online : playing)
  const { ledger, signals, feedback } = useDelivery(data, motion, at, speed, filter, group, branch)
  const toolActions = useMemo(() => actions(members, events, at, playing ? 400 * speed : 0), [members, events, at, playing, speed])
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [collapsed, collapse] = useState(new Set<string>())
  const [manualZoom, setZoom] = useState<number>()
  useLayoutEffect(() => {
    const el = ref.current!
    const resize = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    resize.observe(el)
    return () => resize.disconnect()
  }, [])
  // Searching and stepping can select an invisible descendant. Reveal its
  // actual ancestry before drawing any arrows, never use the root as a proxy.
  const parents = useMemo(() => new Map(data.members.map(m => [m.id,m.parentId])), [data.members])
  const reveal = playing ? undefined : target
  useLayoutEffect(() => {
    collapse(previous => {
      if (!previous.size) return previous
      const next = new Set(previous)
      const seen = new Set<string>()
      for (let id of [selected,branch,reveal?.from,reveal?.to]) {
        while (id && !seen.has(id)) {
          seen.add(id)
          id = parents.get(id)
          if (id) next.delete(id)
        }
      }
      if (branch) next.delete(branch)
      return next.size === previous.size ? previous : next
    })
  }, [parents,selected,branch,reveal?.key])
  const scene = useMemo(() => layout(data, collapsed, size.width, size.height), [data, collapsed, size])
  const fit = Math.min(1, size.width / scene.width, size.height / scene.height)
  const minZoom = scene.compact ? .8 : size.width < 650 ? 1 : selected && size.width >= 900 ? .79 : .86
  // A paused cross-branch event should show both people on small screens
  // when a slight automatic adjustment can fit them. Manual zoom wins.
  const source = reveal && scene.points.get(reveal.from)
  const dest = reveal?.to && members.has(reveal.to) ? scene.points.get(reveal.to) : undefined
  const pairWidth = source && dest ? Math.abs(source.x - dest.x) + Math.min(192, scene.pitch - 5) : 0
  const pairZoom = pairWidth && !selected && size.width < 650 ? Math.max(.85, (size.width - 8) / pairWidth) : 1
  const zoom = manualZoom ?? Math.min(pairZoom, Math.max(minZoom, fit))
  const w = Math.max(scene.width * zoom, size.width), h = Math.max(scene.height * zoom, size.height)
  const originX = (w - scene.width * zoom) / 2, originY = (h - scene.height * zoom) / 2
  const root = scene.points.get(data.id)
  const rootY = h - size.height < 110 ? (h - size.height) / 2 : h - size.height
  const focus = selected ? scene.points.get(selected) : undefined
  const centerPoint = focus ?? (source && dest && pairWidth * zoom <= size.width - 5
    ? {x:(source.x + dest.x) / 2, y:(source.y + dest.y)/2} : source) ?? scene.points.get(branch ?? '') ?? root
  const x = originX + (centerPoint?.x ?? 0) * zoom, y = originY + (centerPoint?.y ?? 0) * zoom
  // A width change can also move the journal, causing a second height-only resize.
  // Keep the active group framed through both layout passes. Live events and
  // playback ticks must never pull the viewport away from a manual pan.
  useLayoutEffect(() => {
    const el = ref.current!
    if (!size.width) return
    let center = x
    if (manualZoom == null && !selected && !branch && !reveal && size.width < 650 && w > size.width) {
      const workers = [...scene.points.values()].filter(p => p.parent && members.get(p.id)?.stateCode === 'working')
        .map(p => originX + p.x * zoom)
      if (workers.length && workers.every(px => Math.abs(px-x) > size.width/2 - 25)) {
        const mid = (Math.min(...workers) + Math.max(...workers)) / 2
        center = workers.some(px => Math.abs(px-mid) < size.width/2 - 25) ? mid : workers[0]
      }
    }
    el.scrollTo(center - size.width / 2, selected || reveal || branch ? y - size.height / 2 : rootY)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, manualZoom, selected, collapsed, branch, reveal?.key])

  const path = new Set<string>()
  for (let point = selected && scene.points.get(selected); point; point = point.parent && scene.points.get(point.parent)) {
    path.add(point.id)
  }
  const peers = new Map<string, Set<'in' | 'out'>>()
  if (selected && focus) {
    for (const e of ledger) {
      if (e.kind === 'return' || e.time > at) continue
      // Focusing a failed/pending row suppresses even the other successful
      // sends between this pair. No direction is asserted for that attempt.
      if (preview && e.key !== 'message:' + preview) continue
      const other: string | undefined = e.from === selected ? e.to : e.to === selected ? e.from : undefined
      if (!other || other === selected || !members.has(other) || !scene.points.has(other)) continue
      if (!peers.has(other)) peers.set(other, new Set())
      peers.get(other)!.add(e.from === selected ? 'out' : 'in')
    }
  }
  const inEvent = (id:string) => !!target && (target.from === id || target.to === id)
  const visible = [...scene.points.values()].filter(p => members.has(p.id))
  const overflow = w > size.width + 1 || h > size.height + 1
  const changeZoom = (scale: number) => setZoom(Math.min(2, Math.max(.25, scale)))
  return <section className="ef-graph" data-motion={motion} data-dock={size.width < 860 || w > size.width + 1 || !!(manualZoom && zoom > 1) || !root || scene.points.size === 1 || Math.abs((root?.x ?? 0) - scene.width/2) > 4} aria-label="分工关系">
    <div className="ef-viewport" ref={ref} data-overflow={overflow}
      onPointerDown={e => {
        if (e.button || e.pointerType !== 'mouse' || (e.target as HTMLElement).closest('button')) return
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, y: e.clientY, top: el.scrollTop, left: el.scrollLeft }
      }}
      onPointerMove={e => {
        const d = drag.current
        if (d) e.currentTarget.scrollTo(d.left - e.clientX + d.x, d.top - e.clientY + d.y)
      }}
      onPointerUp={e => {
        const d = drag.current
        if (d && Math.hypot(d.x - e.clientX, d.y - e.clientY) < 4) choose()
        drag.current = null
      }}
      onLostPointerCapture={() => { drag.current = null }}>
      <div style={{ width: w, height: h, position: 'relative', overflow: 'clip' }}>
        <div style={{ position: 'absolute', left: originX, top: originY, width: scene.width, height: scene.height,
          transform: 'scale(' + zoom + ')', transformOrigin: '0 0' }}>
          <svg width={scene.width} height={scene.height} className="ef-lines" aria-hidden>
            <defs>
              <marker id="ef-tip" refX="8" refY="5" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
                <path d="M1 1L8 5 1 9Z" fill="var(--ef-accent)" />
              </marker>
            </defs>
            {visible.map((p, i) => {
              const parent = p.parent && scene.points.get(p.parent)
              if (!parent || !members.has(parent.id)) return null
              const { d } = route(scene, parent, p)
              return <g key={p.id} className={path.has(p.id) || branch === p.id ? 'ef-highlight' :
                group ? group.has(p.id) ? '' : 'ef-faded' : selected ? 'ef-faded' : ''}>
                <path d={d} className="ef-branch" fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" />
                <circle cx={p.x} cy={p.y + scene.anchor} r={2.6} fill="currentColor" />
                {motion && (!group || group.has(p.id)) && members.get(p.id)?.stateCode === 'working' &&
                  <path d={d} pathLength={100} className="ef-stream" style={{ animationDelay: (-i * .7 % 4) + 's' }} />}
              </g>
            })}
            {focus && [...peers].map(([id, directions]) => {
              const link = route(scene, focus, scene.points.get(id)!)
              return <path key={id} d={link.d} className="ef-link" data-single={!!preview} data-route={link.kind}
                markerEnd={directions.has('out') ? 'url(#ef-tip)' : undefined}
                markerStart={directions.has('in') ? 'url(#ef-tip)' : undefined} />
            })}
            <Deliveries scene={scene} members={members} signals={signals}/>
          </svg>
          {visible.map(p => {
            const member = members.get(p.id)!
            const main = p.id === data.id && !member.parentId && !member.depth
            const direct = scene.children.get(p.id)?.filter(c => members.has(c.id)).length ?? 0
            const title = names.get(p.id)!
            const code = toolActions.get(p.id)
            const action = actionLabel(code, 'active') || undefined
            const insight = summary.members.get(p.id)
            const compact = scene.compact || scene.pitch < 136
            const elapsed = !main && durationLabel(insight?.seconds ?? 0, compact)
            const working = member.stateCode === 'working'
            const collected = main && !!insight && isCollected(insight)
            const state = !p.parent && !main ? '上级待确认'
              : collected ? '已收齐 ' + insight.handoffs + ' 份'
              : main && working && insight?.expected
                ? (insight.expected === insight.dispatched ? '已派出 ' : '已分工 ') + insight.expected + ' 人'
                : member.state
            const caption = nodeAction(code, collected, compact && !main, scene.compact)
            const folded = collapsed.has(p.id)
            return <div key={p.id} className="ef-node" style={{
              left: p.x, top: p.y, height: scene.anchor * 2 - 7,
              width: main && (direct > 1 || scene.points.size === 1) ? (scene.compact ? 170 : 214) : Math.min(192, scene.pitch - 5),
            }} data-dispatched={insight?.dispatched} data-returned={insight?.returned} data-handoffs={insight?.handoffs}
              data-expected={insight?.expected} data-settled={insight?.settled}
              data-collected={collected} data-acknowledge={feedback.get(p.id)?.handoff}
              data-branch={!!direct} data-root={main} data-action-code={code} data-state={member.stateCode} data-action={action} data-compact={compact} data-mini={scene.compact} data-active={working}
              data-path={path.has(p.id) || branch === p.id} data-in-group={group?.has(p.id)}
              data-review={inEvent(p.id)} data-focused={branch === p.id}
              data-muted={!inEvent(p.id) && !path.has(p.id) && !peers.has(p.id) && (group ? !group.has(p.id) : !!selected)}>
              <button className="ef-label" title={action ? title + ' · ' + action : title} aria-pressed={selected === p.id}
                onClick={() => choose(selected === p.id ? undefined : p.id)}>
                <strong>{title}</strong>
                <span className="ef-state"><i /><span>{caption || state}</span>
                  {!caption && !!elapsed && !working && scene.pitch >= 109 && <time>{elapsed}</time>}
                </span>
                <Brief info={insight} collected={collected} main={main} names={names} compact={compact} mini={scene.compact} />
              </button>
              <Feedback effect={feedback.get(p.id)} />
              {direct > 0 && <button className="ef-fold" aria-expanded={!folded} title={(folded ? '展开' : '折叠') + '下属'}
                aria-label={(folded ? '展开' : '折叠') + title + '的下属'}
                onClick={() => {
                  const next = new Set(collapsed)
                  if (folded) next.delete(p.id)
                  else {
                    next.add(p.id)
                    if (path.has(p.id) && p.id !== selected) choose()
                  }
                  collapse(next)
                }}>
                <span>{direct}</span><Icon name={folded ? 'up' : 'down'} size={13} />
              </button>}
            </div>
          })}
          {scene.points.size === 1 && collapsed.size === 0 && <p className="ef-solo">尚未记录到子代理</p>}
        </div>
      </div>
    </div>
    <Journal {...{recentPoints, jumpMoment, jumpPoint}} root={data.id} moments={summary.recent} names={names} start={start} />
    <div className="ef-tools">
      {overflow && <button title="定位主代理" aria-label="定位主代理"
        onClick={() => ref.current?.scrollTo(originX + (root?.x ?? 0) * zoom - size.width / 2, rootY)}>
        <Icon name="locate" size={17} />主代理</button>}
      <button title="缩小" aria-label="缩小" onClick={() => changeZoom(zoom - .15)}><Icon name="minus" /></button>
      <button title="恢复默认缩放" aria-label="恢复默认缩放" onClick={() => setZoom(undefined)}>{Math.round(zoom * 100)}%</button>
      <button title="放大" aria-label="放大" onClick={() => changeZoom(zoom + .15)}><Icon name="plus" /></button>
      <button title="适应窗口" aria-label="适应窗口" onClick={() => setZoom(Math.max(.05, fit))}><Icon name="fit" size={17} /></button>
    </div>
  </section>
}
