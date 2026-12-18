import type { Tab } from './locale'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Snapshot, TreeEvent } from '../../../shared/zhijian'
import type { Moment } from './activity'
import { advance, branchMembers, reviewPoints, filterPoints, neighbor, type Filter, type Point } from './events'
import { preciseTime } from './records'

interface Input {
  data: Snapshot
  at: number
  start: number
  duration: number
  names: Map<string,string>
  marker: string | undefined
  initialBranch?: string
  initialFilter?: Filter
  playing: boolean
  play: (v:boolean) => void
  set: (t:number|null, pointKey?:string) => void
  inspect: (id?:string, tab?:Tab, eventId?:string) => void
}

function latestIndex(points: Point[], at: number) {
  let lo = 0, hi = points.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    if (points[m].time <= at) lo = m + 1
    else hi = m
  }
  return lo - 1
}

export function caption(p: Point, names: Map<string,string>) {
  const from = names.get(p.from) || '成员'
  const to = p.to && names.get(p.to)
  const pair = to && p.from !== p.to ? from + ' → ' + to : from
  return pair + ' · ' + p.label
}

export function useReview({ data, at, start, duration, names, marker, initialBranch,
    initialFilter, playing, play, set, inspect }: Input) {
  const checkReceipts = data.runtime !== 'claude'
  const [filter, change] = useState<Filter>(!checkReceipts && initialFilter === 'missing' ? 'all' : initialFilter ?? 'all')
  const [branch, focus] = useState(initialBranch)
  const [skip, setSkip] = useState(false)
  const group = useMemo(() => branch && data.members.some(m => m.id === branch)
    ? branchMembers(data, branch) : undefined, [data, branch])
  const all = useMemo(() => reviewPoints(data,start,duration), [data,start,duration])
  const points = useMemo(() => filterPoints(all, filter, group), [all, filter, group])
  const scoped = !!group || filter !== 'all'
  const indices = useMemo(() => new Map(points.map((p, i) => [p.key,i])), [points])
  const exact = marker && indices.get(marker)
  const index = typeof exact === 'number' && points[exact].time <= at ? exact : latestIndex(points,at)
  const point = points[index]
  const key = point?.time === at ? point.key : undefined
  const prev = neighbor(points,at,key,-1)
  const next = neighbor(points,at,key,1)
  const first = points[0]?.time ?? start
  const last = points.at(-1)?.time ?? start
  const min = Math.min(0, first - start)
  // Keep the original child clock for ordinary playback. Review may also
  // step to a real task preceding the first child or a later message.
  const playStart = scoped ? Math.max(min, first - start - 700) : 0
  const playEnd = scoped ? last - start : duration
  const tick = useCallback((t:number, delta:number) => skip
    ? advance(points, t + start, delta, start + playEnd) - start : t + delta,
    [points, skip, start, playEnd])

  function jumpTo(p:Point | undefined, time = p?.time) {
    if (time == null) return
    play(false)
    inspect()
    set(time - start, p?.key)
  }
  function step(d:-1|1) {
    const p = d === -1 ? prev : next
    if (p) jumpTo(p)
  }
  function openPoint() {
    if (!point) return
    jumpTo(point)
    const e = point.event
    const tab = !e ? 'overview' : e.type === 'message' ? 'messages' : e.type === 'tool' ? 'tools' : 'records'
    inspect(point.from, tab, e?.id)
  }
  function enter(id?:string) {
    focus(id)
    inspect()
    play(false)
  }
  function setFilter(v: Filter) {
    change(v)
    play(false)
  }
  function jumpMoment(m:Moment) {
    const p = points.findLast(p => p.time <= m.time && p.from === m.from &&
      (p.key === m.id || (p.event?.id && (p.event.id === m.id || p.event.id + ':receive' === m.id)) ||
       (p.kind === m.kind && p.time === m.time && p.to === m.to)))
    jumpTo(p, m.time)
  }
  function jumpRecord(e:TreeEvent) {
    // A detail timestamp is the call itself, even if it was opened from
    // an evidence milestone that occurred later. Seek back to its real time.
    const p = all.find(p => p.event === e && p.time === e.time)
    if (scoped && (!p || !indices.has(p.key))) change('all')
    if (group && !group.has(e.from) && !(e.to && group.has(e.to))) focus(undefined)
    jumpTo(p,e.time)
  }
  useEffect(() => {
    function keydown(e:KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing ||
          (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || document.querySelector('dialog[open]')) return
      if (e.target instanceof Element && !e.target.closest('.ef-event-next,.ef-event-prev') &&
          e.target.closest('input, textarea, select, button, a, [contenteditable], [role=slider], [role=textbox]')) return
      const p = e.key === 'ArrowLeft' ? prev : next
      if (p) { e.preventDefault(); jumpTo(p) }
    }
    window.addEventListener('keydown',keydown)
    return () => window.removeEventListener('keydown',keydown)
  }, [prev,next,set,play,inspect,start])
  // No future names, counts or outcomes in a paused summary. The two arrows
  // remain useful even immediately before the first matching event.
  const current = point ? preciseTime(point.time,start) + '　' + caption(point,names)
    : points.length ? '尚未到达首条事件' : '当前范围没有匹配事件'
  const position = at === Infinity ? String(points.length) + ' 条' : '第 ' + (index + 1) + ' 条'
  return {
    group, branch, enter, filter, point, points, index, jumpMoment, jumpRecord, jumpTo, scoped,
    playback: { filter, checkReceipts, setFilter, step, prev:!!prev, next:!!next, current, hasPoint:!!point,
      openPoint, pointTime:point?.time, position: index < 0 ? '0 条' : position,
      branch: group && branch ? (names.get(branch) || '所选成员') : undefined,
      clearBranch: () => enter(), skip, setSkip, advance:tick, min, playStart, playEnd },
    target: at !== Infinity && point && (marker === point.key || (playing && at - point.time < 1200)) ? point : undefined,
  }
}
