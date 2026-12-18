'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { text, language, type Tab } from './locale'
import type { TreeProps } from '../../../shared/zhijian'
import { atTime, date, number, timeline, totals } from './model'
import { Search } from './search'
import { Details, Usage } from './details'
import { activity } from './activity'
import { memberNames, privateClaudeNames } from './names'
import { activityBoundaries, summaryTime } from './summary-time'
import { Graph } from './graph'
import { replayIndex } from './replay-index'
import { Playback } from './playback'
import { Icon } from './icons'
import { Rename, useAliases } from '../rename'
import './zhijian.css'
import { useReview } from './review'
import type { Filter } from './events'
import { Catalog } from './catalog'
import { sessionTitle, turnTitle } from './catalog-utils'
import { Brand, Preferences } from './chrome'

// Only IDs and the cursor timestamp survive a view change. The clock is absolute
// so a late earlier start cannot silently move a paused review to another event.
type Focus = { selected?: string; marker: number | null; point?: string; branch?: string; filter?: Filter }
const recent = new Map<string, Focus>()
function readFocus(key: string): Focus {
  if (recent.has(key)) return recent.get(key)!
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (saved) return {
      selected: typeof saved.selected === 'string' ? saved.selected : undefined,
      marker: Number.isFinite(saved.marker) ? saved.marker : null,
      point: typeof saved.point === 'string' ? saved.point : undefined,
      branch: typeof saved.branch === 'string' ? saved.branch : undefined,
      filter: ['all','tasks','messages','returns','issues','missing'].includes(saved.filter) ? saved.filter : undefined,
    }
  } catch { /* storage unavailable */ }
  return { marker: null }
}

export default function ZhijianTree(props: TreeProps) {
  return <Scope key={props.data.id + ':' + props.data.turn} {...props} />
}

function Scope({ sessions, data, status, onSession, onTurn, directory, settings, offset, holdTurn }: TreeProps) {
  const {hide,night} = settings
  const alias = useAliases()
  const key = 'zhijian.focus.' + data.id + ':' + data.turn
  const range = useMemo(() => timeline(data), [data])
  const [pinned, pin] = useState(offset != null && offset <= range.duration)
  const [restored] = useState<Focus>(() => pinned && offset != null
    ? { marker: range.start + offset } : readFocus(key))
  const [selected, choose] = useState(restored.selected)
  const [showTotals, openTotals] = useState(false)
  const [search, find] = useState(false)
  const [preview, previewMessage] = useState<string>()
  const [highlight, setHighlight] = useState<string>()
  const [initialTab, setTab] = useState<Tab>('overview')
  const [speed, setSpeed] = useState(1)
  const [playing, play] = useState(false)
  const inspect = useCallback((id?: string, tab:Tab = 'overview', eventId?: string) => {
    previewMessage(undefined)
    setHighlight(eventId)
    find(false)
    setTab(tab)
    choose(id)
  }, [])
  const [marker, mark] = useState(restored.marker)
  const [pointKey, setPoint] = useState(restored.point)
  const reviewing = marker != null
  useLayoutEffect(() => { holdTurn?.(reviewing ? data.turn : undefined) }, [holdTurn,reviewing,data.turn])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') { if (showTotals) openTotals(false); else if (search) find(false); else choose(undefined) }
    }
    const click = (event: Event) => {
      if (!(event.target as HTMLElement).closest('.ef-usage')) openTotals(false)
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('pointerdown', click)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('pointerdown', click)
    }
  }, [showTotals, search])

  const set = useCallback((t: number | null, point?:string) => {
    setPoint(point)
    if (offset != null && new URLSearchParams(location.hash.slice(1)).has('at')) {
      const params = new URLSearchParams(location.hash.slice(1))
      params.delete('at')
      pin(false)
      history.replaceState(null, '', '#' + params.toString())
    }
    mark(t === null ? null : t + range.start)
  }, [range.start, offset])
  const value = marker === null ? null : marker - range.start
  const at = value == null ? Infinity : range.start + value
  const boundaries = useMemo(() => activityBoundaries(data), [data])
  const summaryAt = playing ? summaryTime(boundaries, at) : at
  const summary = useMemo(() => activity(data, summaryAt), [data, summaryAt])
  const index = useMemo(()=>replayIndex(data), [data])
  const count = (search || selected) ? index.count(at) : 0
  const events = useMemo(() => count === index.events.length ? index.events : index.events.slice(0,count), [index,count])
  const tools = useMemo(()=>index.toolsAt(at), [index,at])
  const memberAt = index.memberTime(at)
  const members = useMemo(() => new Map(data.members
    .filter(m => m.id === data.id || (m.runs[0]?.start ?? data.start) <= memberAt)
    .map(m => [m.id, atTime(m, memberAt)])), [data, memberAt])
  const childMembers = [...members.values()].filter(m => m.id !== data.id)
  const usage = totals(childMembers)
  const returned = [...summary.members.values()].reduce((n, m) => n + m.returned, 0)
  const mainUsage = members.get(data.id)?.tokens
  const active = selected ? members.get(selected) : undefined
  const all = data.turn === 'all'
  const idx = data.turns.findIndex(t => t.id === data.turn)
  const current = data.turns[idx]
  const session = sessions.find(s => s.id === data.id)
  const aliases = useMemo(() => {
    const custom = new Map<string,string>()
    if (!hide) for (const m of data.members) {
      const name = alias('member', m.id, '')
      if (name) custom.set(m.id,name)
    }
    return custom
  }, [data, hide, alias])
  const people = useMemo(() => hide && data.runtime === 'claude'
    ? privateClaudeNames(data.members,data.id) : data.members, [hide,data])
  const { names, reasons } = useMemo(() =>
    memberNames(people, session?.orphan ? undefined : data.id, aliases, summaryAt),
    [people, data.id, session?.orphan, aliases, summaryAt])
  const review = useReview({data, at, start:range.start, duration:range.duration, names, marker:pointKey,
    initialBranch:restored.branch, initialFilter:restored.filter, playing, play, set, inspect})
  const {branch, filter, point, target} = review
  useEffect(() => {
    // A timestamp bookmark previews its own frame without replacing a saved cursor.
    if (pinned) return
    const latest = {selected, marker, point:pointKey, branch, filter}
    recent.set(key,latest)
    try {
      if (selected || marker != null || branch || filter !== 'all') sessionStorage.setItem(key,JSON.stringify(latest))
      else sessionStorage.removeItem(key)
    } catch { /* session storage disabled */ }
  }, [key,selected,marker,pointKey,branch,filter,pinned])
  const sessionName = session ? sessionTitle(session, hide, alias) : '本机会话'
  const source = data.runtime === 'claude' ? 'Claude Code' : 'Codex'
  const turns = useMemo(() => {
    const titles = new Map(session?.turns?.map(t => [t.id, t]))
    return data.turns.map((t,i) => {
      const indexed = titles.get(t.id)
      const item = indexed ?? t
      return { ...t, label: turnTitle(item,i,hide,alias), fallback: turnTitle(item,i,hide) }
    })
  }, [data.turns, session?.turns, alias, hide])
  const turnOptions = useMemo(() => turns.map((t, i) => <option key={t.id} value={t.id}>
    第 {i + 1} 轮{t.label !== '第 ' + (i+1) + ' 轮任务' && ' · ' + t.label} · {date(t.start)} · {t.members} 个子代理
  </option>).reverse(), [turns])
  const title = all ? sessionName : turns[idx]?.label || '当前任务'
  const showNumber = !all && idx >= 0 && title !== '第 ' + (idx + 1) + ' 轮任务'
  const statusText = text[status]
  return <main className="ef" data-night={night} data-private={hide} lang={language}>
    <header className="ef-top">
      <Brand/>
      <button type="button" className="ef-session" aria-label={text.history} aria-haspopup="dialog"
        aria-expanded={directory.open} title={'搜索历史会话 · ' + sessionName} onClick={() => {
          play(false)
          directory.setOpen(true)
        }}>
        <i data-status={status} title={statusText} />
        <span className="ef-history">{text.history}</span><Icon name="down" size={15}/>
        <span dir="auto" className="ef-session-name">{sessionName}</span>
        <span className="ef-session-source">{status !== 'online' ? statusText :
          source + (session?.orphan ? ' · 上级待确认' : session ? ' · 整个会话 ' + session.members + ' 人' : '')}</span>
      </button>
      <button className="ef-find" title={text.findTask} aria-label={text.search} aria-pressed={search}
        onClick={() => find(!search)}><Icon name="find" size={19} /></button>
      <Preferences {...settings}/>
    </header>
    {directory.open && <Catalog key={String(hide)} sessions={sessions} currentId={data.id} hide={hide}
      loading={directory.loading} onSelect={onSession} close={() => directory.setOpen(false)}/>}
    <section className="ef-summary">
      <div className="ef-task">
        <div className="ef-task-title">
        {data.turns.length ? <label title={title}>
          <h1 dir="auto">{title}</h1><Icon name="down" size={19} />
          <select aria-label="选择任务" value={data.turn} onChange={e => onTurn(e.target.value)}>
            <option value="all">整个会话 · 共 {data.turns.length} 轮</option>
            {turnOptions}
          </select>
        </label> : <h1 dir="auto">{title}</h1>}
        {!all && !hide && <Rename kind="turn" id={data.turn} fallback={turns[idx]?.fallback ?? ''}/>}
        </div>
        <p>{all ? <>{data.runtime === 'claude' ? 'Claude Code' : '整个会话'} · </> : showNumber && <>第 {idx + 1} 轮 · </>}{date(current?.start ?? data.start)} · {childMembers.length} 个子代理
          {!!summary.sent && <span title="仅计正常返回的发送调用"> · {summary.sent} 条消息</span>}
          {!!summary.failed && <span className="ef-missed"> · {summary.failed} 次发送失败</span>}
        </p>
      </div>
      <div className="ef-counts">
        <div><span>{text.working}</span><strong>{usage.working}</strong></div>
        <div><span>{text.done}</span><strong>{usage.done}</strong></div>
        <div title="按已向上级交回的成员人数统计。同一成员多次交回只计一人，逐次记录见成果交回。"><span>{text.returned}</span><strong>{returned}</strong></div>
        <div className="ef-usage">
          <button aria-expanded={showTotals} title="查看子代理用量" onClick={() => openTotals(!showTotals)}>
            <span><span className="ef-total-label">子代理累计</span> Token<Icon name={showTotals ? 'up' : 'down'} size={14} /></span>
            <strong>{usage.samples ? number(usage.input + usage.output) : '未知'}</strong>
          </button>
          {showTotals && <section className="ef-pop">
            <h3>子代理用量</h3>
            <Usage {...usage} />
            <small>每位成员只取所选范围内的末次累计值。</small>
            {mainUsage && !usage.partial && !members.get(data.id)?.partial && <small>含主代理共 {number(usage.input + usage.output +
              mainUsage.input + mainUsage.output)} Token</small>}
          </section>}
        </div>
      </div>
    </section>
    {!!data.warnings.length && <p className="ef-warning" role="status">
      {data.warnings.join('。')}。
    </p>}
    <div className="ef-workspace" data-event-kind={point?.kind} data-event-time={point?.time}
      data-event-count={review.points.length} data-event-key={point && review.index} data-event-missing={point?.missing}>
      <Graph {...{data, events:tools, members, names, at, playing, speed, summary, target, filter, branch}}
        group={review.group} jumpMoment={review.jumpMoment}
        recentPoints={review.scoped ? review.points.slice(Math.max(0, review.index - 2), review.index + 1).reverse() : undefined}
        jumpPoint={review.jumpTo} start={range.start} selected={active?.id} preview={!search && active ? preview : undefined} choose={inspect} online={status === 'online'} />
      {search ? <Search runtime={data.runtime} key={String(hide)} {...{members, names, events, at, hide}} start={range.start} choose={inspect} close={() => find(false)} /> :
        active && <Details runtime={data.runtime} focusBranch={active.id !== data.id ? review.enter : undefined} focused={active.id === branch}
          jumpRecord={review.jumpRecord} key={active.id + initialTab} member={active} titleBasis={reasons.get(active.id)} {...{members, names, events, at, hide, initialTab, highlight, previewMessage}} choose={inspect} start={range.start} />}
    </div>
    <Playback {...{range, value, set, playing, play, speed, setSpeed}} {...review.playback} />
  </main>
}
