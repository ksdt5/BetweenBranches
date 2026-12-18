import type { activity, Insight, Moment } from './activity'
import { clock } from './model'
import type { Point } from './events'
import { caption } from './review'

export type Summary = ReturnType<typeof activity>
type Names = Map<string,string>
export function durationLabel(seconds: number, compact: boolean) {
  if (!seconds) return ''
  if (seconds < 60) return seconds + ' 秒'
  if (compact || seconds >= 3600) return clock(seconds * 1000)
  return Math.floor(seconds / 60) + ' 分' + (seconds % 60 ? ' ' + seconds % 60 + ' 秒' : '')
}

interface BriefProps {
  main: boolean
  names: Names
  info?: Insight
  collected: boolean
  compact: boolean
  mini: boolean
}

function contactLabel(info: Insight, names: Names, compact: boolean) {
  const c = info.contact
  const who = c && names.get(c.id)
  if (!who || !c) return ''
  if (compact && who.length <= 4) {
    if (c.sent && c.received) return who + ' 往来' + (c.sent + c.received) + '次'
    return (c.sent ? '发给' : '收到') + who + ' ' + (c.sent || c.received) + '条'
  }
  if (c.sent && c.received) return '与' + who + '往来 ' + (c.sent + c.received) + ' 次'
  return (c.sent ? '发给' : '收到') + who + (c.sent ? ' ' : '的 ') + (c.sent || c.received) + ' 条消息'
}

export function Brief({ main, names, info, compact, mini, collected }: BriefProps) {
  if (!info) return null
  const { dispatched, expected, settled, returned, tools, searches, sent, received } = info
  const contact = contactLabel(info, names, compact)
  const letters = [sent && '发信 ' + sent, received && '收信 ' + received].filter(Boolean).join(' · ')
  const progress = info.awaitingFollowup ? '追加任务待交回'
    : info.unconfirmed ? (returned ? returned + ' 人已交回' : '分工待确认')
    : expected ? '收回 ' + settled + ' / ' + expected : ''
  const calls = tools ? '调用工具 ' + tools + ' 次' : ''
  const effort = searches ? '搜索 ' + searches + ' 次' : calls
  const handover = !info.reopened && info.latest?.kind === 'return' && info.latest.to
    ? '已交回' + (names.get(info.latest.to) ?? '上级') : ''
  let first = '', second = ''
  if (main) {
    first = [!collected && progress, letters].filter(Boolean).join(' · ')
    if (collected && info.handoffs > returned) first = returned + ' 人交回 ' + info.handoffs + ' 次'
    if (collected && !first) first = (expected === dispatched ? '派出 ' : '分工 ') + expected + ' 人'
    if (!first) first = effort
  } else if (expected || returned) {
    first = [progress, sent && !compact && '发信 ' + sent].filter(Boolean).join(' · ')
    second = contact || effort
  } else if (tools) {
    first = effort
    second = handover || letters
    if (searches && tools > searches && !handover) {
      first = calls
      second = '其中' + effort
    }
  } else {
    first = info.contact?.id === info.latest?.to && handover ? letters : contact || letters
    second = handover
  }
  if (mini && !main) first = progress || effort || letters || second
  if (!first && !second) return <span className="ef-brief" aria-hidden />
  return <span className="ef-brief" title={[first, second].filter(Boolean).join(' · ')}>
    {!!first && <span className="ef-meta">{first}</span>}
    {!mini && !!second && <span className="ef-contact">{second}</span>}
  </span>
}

export function Journal({ moments, names, start, root, recentPoints, jumpMoment, jumpPoint }: {
  moments: Moment[]; names: Names; start: number; root: string; recentPoints?:Point[]
  jumpMoment:(m:Moment)=>void; jumpPoint:(p:Point)=>void
}) {
  const rows = moments.filter(m => !(m.kind === 'complete' && m.from === root)).slice(0, 3)
  return <aside className="ef-journal" aria-label="最近协作">
    <h3><svg aria-hidden width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2 10h4l3-7 3 14 3-7h3"/></svg>最近协作</h3>
    {recentPoints ? recentPoints.map(p => <button type="button" className="ef-entry" key={p.key}
      data-kind={p.issue ? 'failed' : p.kind} title={caption(p,names)} onClick={()=>jumpPoint(p)}>
      <time>{clock(p.time - start)}</time><span>{caption(p,names)}</span>
    </button>) : rows.map(m => {
      const from = names.get(m.from) || '待确认'
      const to = m.to && names.get(m.to)
      const action = m.action || '失败'
      const phrase = m.kind === 'complete' ? from + ' 完成任务' : m.kind === 'receive'
        ? (to || '待确认') + ' 收到' + from + '的消息'
        : m.kind === 'return' ? from + ' 交回给 ' + (to || '上级')
        : m.kind === 'spawn' ? from + ' 派出 ' + (to || '子代理')
        : m.kind === 'failed' ? from + (to ? ' → ' + to : '') + ' · ' + action
        : from + (m.kind === 'followup' ? ' 追加任务给 ' : ' 发信给 ') + (to || '待确认')
      return <button key={m.id} type="button" className="ef-entry" data-kind={m.kind} title={phrase} onClick={()=>jumpMoment(m)}>
        <time>{clock(m.time - start)}</time>
        <span>{phrase}</span>
      </button>
    })}
    {!(recentPoints ?? rows).length && <div className="ef-entry"><span>暂无交接记录</span></div>}
  </aside>
}
