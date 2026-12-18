import { categories, dateTime, text } from './locale'
import { useId, useLayoutEffect, useRef } from 'react'
import type { Filter } from './events'
import { clock, timeline } from './model'
import { preciseTime } from './records'
import { Icon } from './icons'
import './playback.css'

interface Props {
  speed: number
  setSpeed: (value: number) => void
  playing: boolean
  play: (value: boolean) => void
  value: number | null
  set: (t: number | null) => void
  range: ReturnType<typeof timeline>
  min: number
  playStart?: number
  playEnd: number
  advance: (at: number, delta: number) => number
  filter: Filter
  checkReceipts: boolean
  setFilter: (f: Filter) => void
  step: (direction: -1 | 1) => void
  prev: boolean
  next: boolean
  current: string
  pointTime?: number
  hasPoint: boolean
  openPoint: () => void
  position: string
  branch?: string
  clearBranch: () => void
  skip: boolean
  setSkip: (v: boolean) => void
}

// The item caption always uses the start of the chart as zero. For an
// off-chart cursor, describe its distance from the nearest end of the rail.
function boundary(offset: number, duration: number) {
  if (offset >= 0 && offset <= duration) return
  const before = offset < 0
  const distance = preciseTime(Math.abs(before ? offset : offset - duration), 0)
  return {
    short: before ? '协作前' : '协作后',
    label: (before ? '协作起点 −' : '协作终点 +') + distance,
    hint: (before ? '早于协作起点 ' : '晚于协作终点 ') + distance + '。事件时间从协作起点算起，负值表示更早。',
  }
}

function EventBar({ filter, checkReceipts, setFilter, step, prev, next, current, hasPoint, openPoint, position,
  branch, clearBranch, skip, setSkip, playing, pointTime, range }: Props) {
  const caption = useId()
  const [full, short] = categories[filter]
  const timing = hasPoint && current.match(/^[−-]?\d+:\d\d(?::\d\d)?\.\d{3}/)?.[0]
  const outside = pointTime == null ? undefined : boundary(pointTime - range.start, range.duration)
  return <div className="ef-events" role="group" aria-label="事件导航">
    <label className="ef-event-filter" data-active={filter !== 'all'} title={full}>
      <span>{full}</span><span>{short}</span><Icon name="down" size={15} />
      <select aria-label={text.filter} value={filter} onChange={e => setFilter(e.target.value as Filter)}>
        {Object.entries(categories).map(([key, [text]]) => key === 'missing' && !checkReceipts ? null :
          <option key={key} value={key}>{key === 'missing' ? '　仅缺接收记录' : text}</option>)}
      </select>
    </label>
    <button className="ef-event-prev" aria-label={text.previous} title={text.previous} disabled={!prev}
      onClick={() => step(-1)}><Icon name="down" size={18} /></button>
    <span className="ef-event-index" title={position}>{position}</span>
    <button className="ef-event-next" aria-label={text.next} title={text.next} disabled={!next}
      onClick={() => step(1)}><Icon name="down" size={18} /></button>
    <button className="ef-event-current" aria-label={text.current} aria-describedby={caption}
      disabled={!hasPoint} onClick={openPoint}
      title={hasPoint ? current + (outside ? ' · ' + outside.hint : '') + ' · 查看详情' : current}>
      <span id={caption} aria-live={playing ? 'off' : 'polite'}>
        {timing ? <><span className="ef-event-time">{timing}{outside && ' · ' + outside.short}</span>{current.slice(timing.length)}</> : current}
      </span>
      {hasPoint && <Icon name="down" size={14} />}
    </button>
    {branch && <button className="ef-event-branch" aria-label="退出分支" title={branch + ' · 退出分支'} onClick={clearBranch}>
      <Icon name="tree" size={15} /><span>{branch}</span><Icon name="close" size={15} />
    </button>}
    <button className="ef-event-skip" aria-label={text.skip} aria-pressed={skip}
      title={skip ? '恢复按原时间间隔回放' : '加快没有事件的时段，时间刻度保持不变'}
      onClick={() => setSkip(!skip)}><i aria-hidden />{text.skip}</button>
  </div>
}

export function Playback(props: Props) {
  const { range, value, set, speed, setSpeed, playing, play, filter, branch, hasPoint, prev, next,
    min, playStart = 0, playEnd, advance } = props
  const { steps, duration, peak, start } = range
  const current = value ?? duration
  // A dispatch can precede the first worker. Later records may also extend
  // past the worker timeline. Preserve both the exact cursor and chart scale.
  const rail = Math.max(0, Math.min(current, duration))
  const outside = boundary(current, duration)
  const elapsed = clock(current)
  const percent = (ms: number) => ms * 100 / (duration || 1)
  const chart = peak ? steps.map(s => 'H' + percent(s.t) + 'V' + (25 - 24 * s.n / peak)).join('') : ''
  const limited = filter !== 'all' || !!branch
  const empty = !hasPoint && !prev && !next && (limited || !duration)
  const first = Math.max(min, playStart)
  const latest = value == null && !playing

  // Keep one clock across live updates and callback changes. Sync an external
  // seek immediately, retaining sub-millisecond progress between ordinary ticks.
  const cursor = useRef(current)
  const controls = useRef({ advance, speed, playEnd, limited, empty, set, play })
  useLayoutEffect(() => {
    controls.current = { advance, speed, playEnd, limited, empty, set, play }
    if (Math.round(cursor.current) !== current) cursor.current = current
  })
  useLayoutEffect(() => {
    if (!playing) return
    let last = performance.now(), endpoint: number | undefined, held = 0
    const visibility = () => { last = performance.now() }
    document.addEventListener('visibilitychange', visibility)
    const id = setInterval(() => {
      if (document.hidden) return
      const c = controls.current
      const now = performance.now()
      const elapsed = now - last
      last = now
      if (c.empty) { c.play(false); return }
      if (cursor.current < c.playEnd) {
        endpoint = undefined
        cursor.current = Math.min(c.playEnd, c.advance(cursor.current, elapsed * c.speed))
      }
      if (cursor.current < c.playEnd) {
        c.set(Math.round(cursor.current))
      } else if (endpoint !== c.playEnd) {
        // A single event at zero (or before it) still gets a full final frame.
        endpoint = c.playEnd
        held = 0
        c.set(c.playEnd)
      } else if ((held += elapsed) >= 2300) {
        c.play(false)
        if (!c.limited) c.set(null)
      }
    }, 100)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [playing])

  function toggle() {
    if (!playing) {
      cursor.current = latest || current >= playEnd || (limited && current < first) ? first : current
      set(cursor.current)
    }
    play(!playing)
  }

  function seek(ms: number) {
    play(false)
    set(ms >= duration ? null : Math.max(0, ms))
  }

  return <footer className="ef-player" aria-label="回放">
    <EventBar {...props} />
    <div className="ef-play" data-outside={current !== rail}>
      <button aria-label={playing ? text.pause : text.play} title={playing ? text.pause : text.play}
        disabled={!playing && (empty || playEnd < first)} onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </button>
      <label className="ef-speed">{speed}×
        <select aria-label={text.speed} value={speed} onChange={e => setSpeed(+e.target.value)}>
          {[1, 2, 4, 8, 16, 32, 60].map(s => <option value={s} key={s}>{s} 倍速</option>)}
        </select>
      </label>
      <time title={outside?.hint}>{outside
        ? <><span className="ef-offset-full">{outside.label}</span><span className="ef-offset-short">{outside.short}</span></>
        : <>{elapsed}<span> / {clock(duration)}</span></>}</time>
      <div className="ef-track" title={dateTime(start + current)}>
        {peak > 0 && <svg viewBox="0 0 100 25" preserveAspectRatio="none" aria-hidden>
          <path d={'M0 25' + chart + 'H100V25Z'} fill="currentColor" />
        </svg>}
        <div style={{ width: percent(rail) + '%' }} />
        <input aria-label="回放时间" type="range" min="0" max={duration} step={1} value={rail}
          aria-valuetext={outside?.hint ?? elapsed} onChange={e => seek(+e.target.value)}
          onKeyDown={e => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              seek(rail + (e.key === 'ArrowLeft' ? -1000 : 1000))
            }
          }} />
      </div>
      {peak > 0 && <span className="ef-peak"
        title={'子代理工作跨度 ' + clock(range.workDuration) + '，回放包含之后的回传。色块高度表示同时工作的人数。'}>
        并行峰值 {peak}
      </span>}
      <button className="ef-latest" onClick={() => seek(duration)} disabled={latest}>{latest ? '最新' : text.latest}</button>
    </div>
  </footer>
}
