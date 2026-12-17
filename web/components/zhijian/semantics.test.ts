import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Member, Snapshot, TreeEvent } from '../../../shared/zhijian'
import { legacyAction, legacyLabels } from '../../../shared/zhijian-action'
import { actionCode, actionLabel, isCoordination, isMirrored, nodeAction } from './semantics'
import { atTime, totals } from './model'
import { activity } from './activity'
import { actions } from './motion'

const worker: Member = {id:'a', title:'核对', runs:[{start:5,end:100}], usage:[]}
const call = (fields: Partial<TreeEvent>): TreeEvent =>
  ({ type:'tool', time:10, end:50, status:'ok', from:'a', text:'PRIVATE', ...fields })
const snapshot = (events: TreeEvent[]): Snapshot =>
  ({ id:'a', turn:'one', turns:[], events, members:[worker], warnings:[], start:0, end:100 })

test('state text can change without starting or stopping a signal or changing the totals', () => {
  const tool = call({actionCode:'searchWeb',action:'Running an unrelated caption'})
  const active = {...atTime(worker,20), state:'已完成'}
  const done = {...atTime(worker,100), state:'工作中'}
  assert.deepEqual([active.stateCode,done.stateCode],['working','done'])
  assert.equal(totals([active]).working,1)
  assert.equal(totals([done]).done,1)
  assert.equal(actions(new Map([['a',active]]),[tool],20).get('a'),'searchWeb')
  assert.equal(actions(new Map([['a',done]]),[tool],20).size,0)
  assert.equal(nodeAction('waitAgent',true,false,false),'')
  assert.equal(nodeAction('waitAgent',false,true,true),'等待回复')
  assert.equal(nodeAction('openAndFind',false,false,false),'正在页内查找')
  assert.equal(nodeAction('searchWeb',false,false,false),'正在搜索网页')
})

test('a redacted tool name or translated action does not change successful search and coordination counts', () => {
  const events = [
    call({action:'正在搜索并查看网页',tool:'exec'}),
    call({action:'正在网页搜索',tool:'WebSearch'}),
    call({action:'正在查找页内内容',tool:'WebSearch'}),
    call({action:'正在阅读网页',tool:'WebSearch'}),
    call({action:'正在运行工具',tool:'exec'}),
    call({action:'正在等待成员回复',tool:'exec'}),
    call({action:'正在调用工具',tool:'TaskUpdate'}),
    call({action:'正在发送消息',tool:'functions.send_message'}),
    call({action:'正在搜索网页',status:'failed'}),
  ]
  const projected = events.map(e => ({...e,actionCode:actionCode(e), action:'Changed wording',tool:undefined,
    coordination:isCoordination(e),mirrored:isMirrored(e)}))
  for (const list of [events,projected]) {
    const data = snapshot(list)
    assert.equal(activity(data,49).members.get('a')?.tools,0)
    const info = activity(data,50).members.get('a')!
    assert.deepEqual([info.tools, info.searches, info.taskCode], [5,2,'searchWeb'])
    assert.equal(isMirrored(list[7]),true)
    assert.equal(isCoordination(list[6]),true)
    assert.equal(isMirrored(list[6]),false)
    assert.equal(actionLabel(list[0]),'搜索并查看网页')
  }
})

test('only fixed codes and legacy allowlisted actions can become tool captions', () => {
  for (const [key,action] of Object.entries(legacyLabels)) {
    const event = call({action:'正在'+action})
    assert.equal(actionCode(event), key)
    assert.equal(legacyAction(event), event.action)
    assert.equal(actionLabel(call({actionCode:key, action:'SECRET'})), action)
  }
  for (const actionCode of ['__proto__','constructor','not-known','']) {
    const event = call({actionCode, action:'正在搜索网页',tool:'WebSearch'})
    assert.equal(actionLabel(event),'')
    assert.equal(legacyAction(event),undefined)
    assert.equal(activity(snapshot([event]),100).members.get('a')?.searches,0)
  }
  const raw = call({action:'正在执行 PRIVATE',tool:'exec'})
  assert.equal(actionLabel(raw),'')
  assert.equal(actions(new Map([['a',atTime(worker,20)]]),[raw],20).size,0)
})
