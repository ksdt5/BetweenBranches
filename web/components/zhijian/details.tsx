import { dateTime, tabs, type Tab } from './locale'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Snapshot, TreeEvent } from '../../../shared/zhijian'
import { Icon } from './icons'
import { Rename } from '../rename'
import { clock, number, type LiveMember } from './model'
import { describe, outcome, preciseTime, recipientEvidence } from './records'

export function Usage({ input, cached, cacheUnknown, output, samples, partial }: {
  input: number; cached: number; cacheUnknown?: boolean; output: number; samples: number; partial?: boolean
}) {
  if (!samples) return <small>用量未知，当前范围内暂无记录。</small>
  return <>
    <dl className="ef-totals">
      <div><dt>输入</dt><dd>{number(input)}</dd></div>
      <div><dt>其中缓存</dt><dd>{cacheUnknown ? '未知' : number(cached)}</dd></div>
      <div><dt>输出</dt><dd>{number(output)}</dd></div>
    </dl>
    <small>{samples} 次用量快照 · 缓存计入输入</small>
    {partial && <small>部分用量缺失，按可核实的记录统计。</small>}
  </>
}

interface Props {
  runtime: Snapshot['runtime']
  focusBranch?: (id?:string) => void
  focused: boolean
  jumpRecord: (e:TreeEvent) => void
  member: LiveMember
  members: Map<string, LiveMember>
  titleBasis?: string
  names: Map<string, string>
  events: TreeEvent[]
  start: number
  at: number
  hide: boolean
  initialTab: Tab
  highlight?: string
  previewMessage: (id?: string) => void
  choose: (id?: string) => void
}

export function Details({ runtime, focusBranch, focused, jumpRecord, member: m, members, titleBasis, names, events, start, at, hide, choose, initialTab, highlight, previewMessage }: Props) {
  const [tab, setTab] = useState(initialTab)
  const [count, setCount] = useState(40)
  const hit = useRef<HTMLElement>(null)
  useLayoutEffect(() => { hit.current?.scrollIntoView({ block: 'center' }) }, [highlight])
  const name = (id?: string, fallback = '待确认') => {
    const person = id && members.get(id)
    const label = person && names.get(person.id)
    return person && label && label !== person.id && label !== person.path ? label : fallback
  }
  useLayoutEffect(() => () => previewMessage(), [previewMessage, tab])
  const related = events.filter(e => e.time <= at && (e.from === m.id || e.to === m.id))
  const messages = related.filter(e => e.type === 'message')
  const tools = related.filter(e => e.type === 'tool' && e.from === m.id)
  const records = related.filter(e => e.type !== 'tool' && e.type !== 'message')
  const list = tab === 'messages' ? messages : tab === 'tools' ? tools : records
  const index = highlight ? list.findIndex(e => e.id === highlight) : -1
  const shown = index < 0 ? count : Math.max(count, list.length - index + 5)
  const lastReturn = records.findLast(e => e.type === 'return' && e.from === m.id && e.to === m.parentId &&
    !e.error && !e.failure && (e.status == null || e.status === 'ok') && (e.end ?? e.time) <= at)
  const work = records.findLast(e => e.type === 'work' && e.from === m.id)
  const sent = messages.filter(e => outcome(e, at) === 'ok')
  const fromCount = sent.filter(e => e.from === m.id).length
  const toCount = sent.filter(e => e.to === m.id).length
  const errors = messages.filter(e => outcome(e, at) === 'failed').length
  const uncertain = messages.length - sent.length - errors
  const firstTask = records.find(e => e.type === 'spawn' && e.to === m.id)
  const assignment = at === Infinity ? m.task : firstTask?.text
  const failed = records.filter(e => e.type === 'failed').length
  const u = m.tokens
  const time = (ms: number, exact = false) => <time title={dateTime(ms)}>
    {exact ? preciseTime(ms, start) : clock(ms - start)}
  </time>
  const evidence = (e: TreeEvent) => {
    const info = recipientEvidence(e, e.to ? members.get(e.to) : undefined, at, start, runtime)
    const perspective = (line: string) => e.to === m.id ? line.replaceAll('对方', '接收方') : line
    return <>
      {info.result && <small>{info.result}</small>}
      {info.receipt && <small>{info.receipt}</small>}
      {info.activity && <small>{perspective(info.activity)}</small>}
      {info.finalAnswer && <small>{perspective(info.finalAnswer)}</small>}
    </>
  }
  const tabButton = (label: Tab, n?: number) =>
    <button aria-pressed={tab === label} onClick={() => { setTab(label); setCount(40) }}>{tabs[label]}{n != null && <span>{n}</span>}</button>
  return <aside className="ef-details" aria-label="成员详情">
    <header>
      <div>
        <h2><bdi>{name(m.id)}</bdi>{!hide && m.parentId && <Rename kind="member" id={m.id} fallback={m.title}/>}</h2>
        <p>{m.state}{m.parentId && <> · {members.has(m.parentId)
          ? <button onClick={() => choose(m.parentId)}><bdi>{name(m.parentId)}</bdi> 派出</button>
          : '上级待确认'}</>}
          {focusBranch && <button type="button" className="ef-spotlight" aria-pressed={focused}
            aria-label={focused ? '取消聚焦此分支' : '聚焦此分支'} title="仅回放本人、下属和他们与其他成员的往来"
            onClick={() => focusBranch(focused ? undefined : m.id)}>{focused ? '取消聚焦' : '聚焦此分支'}</button>}</p>
      </div>
      <button title="关闭详情" aria-label="关闭详情" onClick={() => choose()}><Icon name="close" size={21} /></button>
    </header>
    <nav aria-label="成员活动">{tabButton('overview')}{tabButton('messages', messages.length)}{tabButton('tools', tools.length)}{tabButton('records', records.length)}</nav>
    <article key={tab}>
      {tab === 'overview' ? <>
        {titleBasis && <small>{titleBasis}</small>}
        <dl className="ef-rows">
          {m.lastRun && <div><dt>最近开工</dt><dd>{time(m.lastRun.start)}</dd></div>}
          {m.lastRun?.end != null && m.lastRun.end <= at && <div><dt>本次结束</dt><dd>{time(m.lastRun.end)}</dd></div>}
          {lastReturn && <div><dt>上级记录回传</dt><dd>{time(lastReturn.time)}</dd></div>}
          {!!failed && <div><dt>派出失败</dt><dd><button onClick={() => setTab('records')}>{failed} 次，查看记录</button></dd></div>}
        </dl>
        {m.lastRun && m.lastRun.start < start && <small>时间从首个子代理开工起算，负值表示更早。</small>}
        {hide ? <small>已隐藏分工和活动原文。</small> :
          <>
            {assignment && <section><h3>分工</h3><p className="ef-original" dir="auto">{assignment}</p></section>}
            {work && !assignment?.includes(work.text) && <section><h3>最近工作</h3><p className="ef-original" dir="auto">{work.text}</p></section>}
          </>}
        <section>
          <h3>累计用量 <span>{u ? number(u.input + u.output) + ' Token' : '未知'}</span></h3>
          {u && <Usage {...u} samples={m.samples} partial={m.partial} />}
        </section>
        <section>
          <h3>上下文占用 <span>{u?.context == null ? '未知' : number(u.context) + (u.window ? ' / ' + number(u.window) : '')}</span></h3>
          {u?.context != null && !!u.window && <progress aria-label="上下文占用" max={u.window} value={u.context} />}
          {u?.context != null && <small>最近快照的输入量{u.window ? '与上下文窗口大小。' : '。窗口大小未知。'}</small>}
        </section>
      </> : <>
        {tab === 'messages' && <small>发出 {fromCount} 次 · 发往此成员 {toCount} 次
          {errors > 0 && <> · 失败 {errors} 次</>}{uncertain > 0 && <> · 待确认 {uncertain} 次</>}
          <br/>{runtime === 'claude' ? '仅统计发送调用，无法确认对方是否收到或已读。'
            : '接收记录不能证明已读，缺少记录也不能判定发送失败。'}时差从发起调用时算起。</small>}
        {list.length === 0 && <small>暂时没有{tabs[tab]}。</small>}
        {list.slice(-shown).reverse().map((e, index) => <section key={e.id || list.length - index}
          ref={highlight && e.id === highlight ? hit : undefined} data-match={!!highlight && e.id === highlight}
          data-failed={outcome(e, at) === 'failed'}
          {...(e.type === 'message' ? {
            tabIndex: 0,
            onPointerEnter: () => previewMessage(e.id), onPointerLeave: () => previewMessage(),
            onFocus: () => previewMessage(e.id), onBlur: () => previewMessage(),
          } : {})}>
          <h3><button className="ef-jump" title="跳到记录发生时刻" onClick={()=>jumpRecord(e)}>
            {time(e.time, e.type === 'message')}</button><span>{e.type === 'message' && outcome(e, at) === 'ok'
            ? e.from === m.id ? '已发出' : '对方已发送' : describe(e, at)}</span></h3>
          {(e.to || e.targetPath || e.type === 'message') && <b dir="ltr"><bdi>{name(e.from)}</bdi> → <bdi>{name(e.to, e.type === 'message' ? '收件人待确认' : '成员待确认')}</bdi></b>}
          {outcome(e, at) === 'failed' && e.failure && <small>{e.failure}</small>}
          {e.type === 'message' && evidence(e)}
          {!hide && e.type === 'tool' && e.tool && <p className="ef-original" dir="ltr">{e.tool}</p>}
          {e.type === 'tool' && e.end != null && e.end <= at && <small>耗时 {number(Math.max(0, e.end - e.time))} 毫秒</small>}
          {!hide && e.text && e.type !== 'tool' && <p className="ef-original" dir="auto">{e.text}</p>}
        </section>)}
        {list.length > shown && <button onClick={() => setCount(shown + 40)}>查看更多</button>}
      </>}
    </article>
  </aside>
}
