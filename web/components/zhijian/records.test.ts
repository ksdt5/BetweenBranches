import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { TreeEvent } from '../../../shared/zhijian'
import { describe, outcome, preciseTime, recipientEvidence } from './records'

const event: TreeEvent = { type:'message', time:15, end:30, from:'a', to:'b', text:'' }
test('records respect result times and separate send success from receipt', () => {
  const failed: TreeEvent = {...event, status:'failed', error:true, failure:'未找到目标'}
  assert.equal(describe(failed, 16), '正在发送')
  assert.equal(outcome(failed, 29), 'pending')
  assert.equal(describe(failed, 30), '发送失败')
  assert.equal(describe({...event,status:'ok'}, 30), '已发送')
  assert.equal(describe({...event,receivedAt:40}, 41), '发送结果未知')
  assert.equal(describe({...event,status:'ok',error:true}, Infinity), '发送失败')
})
test('a tool caption shows no arguments or raw input', () => {
  const tool: TreeEvent = {...event,type:'tool',tool:'exec',action:'正在搜索网页',text:'hidden text'}
  assert.equal(describe(tool, 20), '搜索网页中')
  assert.equal(describe(tool, 30), '搜索网页')
  assert.equal(describe({...tool,action:undefined}, 30), '工具调用')
})

test('message offsets preserve milliseconds and signs at the playback origin', () => {
  assert.equal(preciseTime(100, 100), '00:00.000')
  assert.equal(preciseTime(99, 100), '−00:00.001')
  assert.equal(preciseTime(3_723_555, 100), '01:02:03.455')
  assert.equal(preciseTime(NaN, 100), '时间未知')
})

test('receipt and result are independent, each gated at its own timestamp', () => {
  const e: TreeEvent = {...event, receivedAt:18, status:'ok'}
  const recipient = {runs:[{start:1, end:60}]}
  const evidence = (at: number) => recipientEvidence(e, recipient, at, 10)
  assert.deepEqual(evidence(14), {})
  assert.equal(evidence(17).receipt, '暂无接收端记录')
  assert.equal(evidence(18).receipt, '接收端记录于 00:00.008（+3 毫秒）')
  assert.equal(evidence(29).result, undefined)
  assert.equal(evidence(30).result, '调用返回于 00:00.020（+15 毫秒）')
  assert.equal(recipientEvidence({...e, receivedAt:14}, recipient, Infinity, 0).receipt, '暂无接收端记录')
  assert.equal(recipientEvidence({...e, status:'unknown'}, recipient, 18, 10).receipt, evidence(18).receipt)
  assert.doesNotMatch(Object.values(evidence(Infinity)).join(''), /已读|送达|已收到/)
})

test('missing receipt can be explained by observed run and final-answer timing without guessing why', () => {
  const e: TreeEvent = {...event, time:3000, end:3013, status:'ok'}
  const finalAnswer = {start:2190, end:3500, recordedAt:3504}
  const recipient = {runs:[{start:1000, end:3524, finalAnswer}]}
  const evidence = (at: number, overrides: Partial<TreeEvent> = {}) =>
    recipientEvidence({...e, ...overrides}, recipient, at, 1000)
  assert.equal(evidence(3503).finalAnswer, undefined)
  assert.equal(evidence(3504).finalAnswer, '发送时对方正在生成最终答复（00:01.190 开始）。')
  assert.doesNotMatch(evidence(3523).activity!, /524|工作，|02\.524/)
  assert.deepEqual(evidence(3524), {
    result:'调用返回于 00:02.013（+13 毫秒）',
    receipt:'暂无接收端记录',
    activity:'发送时对方仍在工作，524 毫秒后结束（00:02.524）。',
    finalAnswer:'发送时对方正在生成最终答复（00:01.190 开始）。',
  })
  assert.equal(evidence(3523, {receivedAt:3524}).finalAnswer, evidence(3523).finalAnswer)
  assert.equal(evidence(3524, {receivedAt:3524}).finalAnswer, undefined)
  for (const overrides of [{time:2189}, {time:3500, end:3501}, {status:'failed'}, {status:'unknown'}] as const)
    assert.equal(evidence(Infinity, overrides).finalAnswer, undefined)
})

test('a send between runs is compared with the preceding stop and only a visible restart', () => {
  const recipient = {runs:[{start:50, end:80}, {start:5, end:10}]}
  const at = (time: number, cursor = Infinity) => recipientEvidence({...event, time}, recipient, cursor, 0).activity
  assert.match(at(15, 49)!, /发送时对方已结束（00:00.010，早 5 毫秒）/)
  assert.doesNotMatch(at(15, 49)!, /再次开工|050/)
  assert.match(at(15, 50)!, /00:00.050 再次开工/)
  assert.match(at(8)!, /2 毫秒后结束/)
  assert.match(at(52)!, /28 毫秒后结束/)
  assert.match(at(604)!, /发送时对方已结束（00:00.080，早 524 毫秒）/)
  assert.match(at(10)!, /先后未知/)
  assert.match(at(50)!, /先后未知/)
  assert.equal(recipient.runs[0].start, 50)
})

test('a late start only becomes available after it occurs, even on a failed call', () => {
  const failed: TreeEvent = {...event, status:'failed', failure:'发送时对方尚未启动'}
  const recipient = {runs:[{start:40, end:50}]}
  assert.match(recipientEvidence(failed, recipient, 29, 0).activity!, /未知/)
  assert.equal(recipientEvidence(failed, recipient, 39, 0).receipt, undefined)
  assert.equal(recipientEvidence(failed, recipient, 39, 0).activity, undefined)
  assert.equal(recipientEvidence(failed, recipient, 40, 0).activity, '发送时对方尚未开工，25 毫秒后开工（00:00.040）。')
  assert.equal(describe(failed, 40), '发送失败')
})

test('unresolved addressees, absent ends and invalid stamps do not yield a fabricated chronology', () => {
  const e: TreeEvent = {...event, text:'private body', to:undefined, targetPath:'/private/target', receivedAt:40}
  const info = recipientEvidence(e, {runs:[{start:10, end:50}]}, Infinity, 0)
  assert.equal(info.receipt, '收件人待确认，无法核对接收记录')
  assert.match(info.activity!, /未知/)
  assert.doesNotMatch(JSON.stringify(info), /private|body|target/)
  for (const recipient of [undefined, {runs:[]}, {runs:[{start:NaN}]}, {runs:[{start:3, end:1}]}])
    assert.match(recipientEvidence(event, recipient, Infinity, 0).activity!, /未知/)
  assert.match(recipientEvidence(event, {runs:[{start:10}]}, Infinity, 0).activity!, /尚未记录结束时间/)
  assert.match(recipientEvidence(event, {runs:[{start:10, end:20, aborted:true}]}, Infinity, 0).activity!, /5 毫秒后中止/)
  assert.deepEqual(recipientEvidence({...event, time:NaN}, undefined, Infinity, 0), {})
  assert.deepEqual(recipientEvidence({...event, type:'tool'}, undefined, Infinity, 0), {})
})

test('sender-only records are distinct from a missing Codex receipt and a failed attempt', () => {
  const send = {...event,status:'ok' as const}
  const at = (e:TreeEvent) => recipientEvidence(e, {runs:[]}, Infinity, 0, 'claude').receipt
  assert.equal(at(send),'当前仅能核对发送端记录')
  assert.equal(at({...send,status:'failed'}),undefined)
  assert.equal(at({...send,to:undefined}),'收件人待确认，无法核对接收记录')
  assert.equal(recipientEvidence(send, {runs:[]}, Infinity, 0, 'codex').receipt,'暂无接收端记录')
})
