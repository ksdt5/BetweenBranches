import type { Member, Snapshot, TreeEvent } from '../../../shared/zhijian'
import { clock } from './model'

import { eventNames as labels } from './locale'
import { actionLabel } from './semantics'

export function outcome(e: TreeEvent, at: number) {
  if (e.time > at || (e.end != null && e.end > at)) return 'pending'
  if (e.error || e.failure) return 'failed'
  return e.status ?? 'unknown'
}

export function describe(e: TreeEvent, at: number) {
  const result = outcome(e, at)
  if (e.type === 'message') {
    if (result === 'ok') return '已发送'
    if (result === 'pending') return '正在发送'
    if (result === 'failed') return '发送失败'
    return '发送结果未知'
  }
  const title = e.type === 'tool' ? actionLabel(e,'base') || labels.tool : labels[e.type]
  if (e.type === 'failed') return title
  return title + (result === 'failed' ? '失败' : result === 'pending' ? '中' : '')
}

export interface RecipientEvidence {
  result?: string
  receipt?: string
  activity?: string
  finalAnswer?: string
}

function stamp(value: number | undefined): value is number {
  return Number.isSafeInteger(value)
}

export function preciseTime(time: number, start: number) {
  if (!stamp(time) || !stamp(start)) return '时间未知'
  const offset = Math.abs(time - start)
  return (time < start ? '−' : '') + clock(offset) + '.' + String(offset % 1000).padStart(3, '0')
}

/** Evidence is anchored to the send invocation. A tool can return after
 * the receiver has already recorded the message. Neither proves reading.
 * No text, paths, IDs or caller-supplied failure strings enter this summary. */
export function recipientEvidence(e: TreeEvent, recipient: Pick<Member, 'runs'> | undefined,
  at: number, start: number, runtime?: Snapshot['runtime']): RecipientEvidence {
  if (e.type !== 'message' || !stamp(e.time) || !(e.time <= at)) return {}
  const result = outcome(e, at)
  const info: RecipientEvidence = {}
  const when = (t: number) => preciseTime(t, start)
  const since = (t: number) => when(t) + '（+' + (t - e.time) + ' 毫秒）'
  if (stamp(e.end) && e.end >= e.time && e.end <= at) info.result = '调用返回于 ' + since(e.end)
  const receipt = e.to && stamp(e.receivedAt) && e.receivedAt >= e.time && e.receivedAt <= at ? e.receivedAt : undefined
  if (result !== 'failed') info.receipt = receipt != null
    ? '接收端记录于 ' + since(receipt)
    : !e.to ? '收件人待确认，无法核对接收记录'
    : runtime === 'claude' ? '当前仅能核对发送端记录'
    : '暂无接收端记录'
  // Once a receipt exists it is the evidence. A later end of work does
  // not explain a delivered record and adds noise to every healthy row.
  if (receipt != null && result !== 'failed') return info

  // Use the run containing the call, not the member's latest state. In a
  // gap, only describe the previous stop and a restart already in view.
  const unknown = '发送时对方的工作状态未知。'
  let run: Member['runs'][number] | undefined, next: number | undefined
  if (e.to && recipient) for (const r of recipient.runs) {
    if (!stamp(r.start)) return { ...info, activity: unknown }
    if (r.start > at) continue
    if (r.start <= e.time) {
      if (!run || r.start > run.start) run = r
    } else if (next == null || r.start < next) next = r.start
  }
  if (!run) {
    if (next == null) return result === 'failed' && e.failure ? info : { ...info, activity: unknown }
    return { ...info, activity: '发送时对方尚未开工，' + (next - e.time) + ' 毫秒后开工（' + when(next) + '）。' }
  }
  const end = run.end
  const stop = run.aborted ? '中止' : '结束'
  if (end != null && (!stamp(end) || end < run.start)) return { ...info, activity: unknown }
  if (stamp(end) && end <= e.time) {
    const ended = end === e.time
      ? '发送与' + stop + '同在 ' + when(end) + '，先后未知。'
      : '发送时对方已' + stop + '（' + when(end) + '，早 ' + (e.time - end) + ' 毫秒）。'
    return { ...info, activity: ended + (next != null ? '对方于 ' + when(next) + ' 再次开工。' : '') }
  }
  if (run.start === e.time) {
    info.activity = '发送与开工同在 ' + when(run.start) + '，先后未知。'
  } else if (stamp(end) && end <= at) {
    info.activity = '发送时对方仍在工作，' + (end - e.time) + ' 毫秒后' + stop + '（' + when(end) + '）。'
  } else {
    info.activity = '对方于 ' + when(run.start) + ' 开工，尚未记录结束时间。'
  }

  const answer = run.finalAnswer
  if (result === 'ok' && receipt == null && answer && stamp(answer.start) && stamp(answer.end) &&
    stamp(answer.recordedAt) && answer.recordedAt <= at && answer.end <= answer.recordedAt &&
    (end == null || answer.end <= end) &&
    run.start <= answer.start && answer.start <= e.time && e.time < answer.end) {
    info.finalAnswer = '发送时对方正在生成最终答复（' + when(answer.start) + ' 开始）。'
  }
  return info
}
