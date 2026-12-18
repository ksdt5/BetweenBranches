import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Member, Snapshot, TreeEvent } from '../../../shared/zhijian'
import { activity, isCollected } from './activity'

function person(id: string, parentId?: string, runs: Member['runs'] = [{start:0}]): Member {
  return {id,parentId,runs,usage:[],title:'相同职责',task:'PRIVATE'}
}
function data(events: TreeEvent[], members=[person('m'),person('a','m'),person('b','m')]): Snapshot {
  return {id:'m',turn:'T',start:0,end:20_000,members,events,turns:[],warnings:[]}
}
function event(type: TreeEvent['type'], time: number, props: Partial<TreeEvent> = {}): TreeEvent {
  return {type, time, from:'m', to:'a', text:'PRIVATE', ...props}
}
function totals(snapshot: Snapshot, at: number) {
  const {sent,received,failed}=activity(snapshot,at)
  return [sent,received,failed]
}

test('send results, receiver-side records, and failures use distinct clocks', () => {
  const s=data([
    event('tool',10,{id:'sent',tool:'send_message',end:20,status:'ok'}),
    event('message',10,{id:'sent',end:20,receivedAt:50,status:'ok'}),
    event('message',21,{id:'unknown',end:25,status:'unknown'}),
    event('message',22,{id:'pending',status:'pending'}),
    event('message',23,{id:'failed',status:'failed',error:true,failure:'PRIVATE',end:40}),
    event('message',24,{id:'missing',end:33}),
    event('followup',30,{id:'follow',end:60,status:'ok'}),
    event('followup',31,{id:'bad-follow',end:65,status:'failed'}),
    event('failed',32,{id:'bad-spawn',error:true}),
  ])
  assert.deepEqual(totals(s,19),[0,0,0])
  assert.equal(activity(s,19).recent.length,0)
  assert.deepEqual(totals(s,20),[1,0,0])
  assert.equal(activity(s,20).members.get('m')?.latest?.kind,'message')
  assert.equal(activity(s,39).members.get('a')?.latest,undefined)
  assert.deepEqual(totals(s,39),[1,0,0])
  assert.deepEqual(totals(s,40),[1,0,1])
  assert.equal(activity(s,40).members.get('m')?.latest?.action,'发送失败')
  assert.deepEqual(totals(s,49),[1,0,1])
  assert.deepEqual(totals(s,50),[1,1,1])
  assert.equal(activity(s,50).members.get('a')?.latest?.kind,'receive')
  assert.equal(activity(s,60).members.get('m')?.latest?.kind,'followup')
  assert.deepEqual(totals(s,Infinity),[1,1,1])
  assert.equal(activity(s,Infinity).members.get('m')!.tools,0)
  assert.deepEqual(activity(s,Infinity).recent.map(e=>e.time),[65,60,50,40,32,20])
  assert.doesNotMatch(JSON.stringify(activity(s,Infinity).recent),/PRIVATE|send_message/)
  assert.deepEqual(totals(s,19),[0,0,0])
})

test('a receiver can log a message before the send returns without duplicating a message on replay', () => {
  const one=event('message',5,{id:'one',status:'ok',end:29,receivedAt:17})
  const s=data([one,{...one},event('message',8,{id:'second',status:'ok',end:42}),
    event('message',10,{id:'bad',status:'ok',end:55,receivedAt:2}),
    event('message',12,{id:'no-peer',status:'ok',to:'m'})])
  assert.deepEqual(totals(s,16),[0,0,0])
  assert.deepEqual(totals(s,17),[0,1,0])
  assert.deepEqual(totals(s,28),[0,1,0])
  assert.deepEqual(totals(s,29),[1,1,0])
  assert.equal(activity(s,29).members.get('a')!.latest?.time,17)
  assert.deepEqual(totals(s,Infinity),[3,1,0])
  assert.equal(new Set(activity(s,Infinity).recent.map(e=>e.id)).size,4)
})

test('only matched direct launches count; late returns and subsequent work remain separate', () => {
  const s=data([
    event('spawn',10,{id:'a'}),
    event('spawn',13,{id:'wrong',from:'b'}),
    event('spawn',14,{id:'orphan',to:'unknown'}),
    event('spawn',15,{id:'incomplete',to:'b',status:'unknown'}),
    event('spawn',30,{id:'c',from:'a',to:'c',status:'ok',end:120}),
    event('return',49,{id:'wrong-parent',from:'c',to:'m'}),
    event('return',90,{id:'first',from:'a',to:'m'}),
    event('followup',95,{id:'next',end:96,status:'ok'}),
    event('return',120,{id:'nested',from:'c',to:'a',status:'ok'}),
    event('return',160,{id:'second',from:'a',to:'m'}),
    event('return',180,{id:'failed',from:'b',to:'m',status:'failed'}),
  ],[person('m'),person('a','m',[{start:20,end:80},{start:100,end:130}]),
    person('b','m'),person('c','a',[{start:40,end:120}])])
  assert.equal(activity(s,19).members.get('m')?.dispatched,0)
  assert.equal(activity(s,20).members.get('m')?.dispatched,1)
  assert.equal(activity(s,39).members.get('a')?.dispatched,0)
  assert.equal(activity(s,40).members.get('a')?.dispatched,1)
  assert.equal(activity(s,80).members.get('a')?.completed,1)
  assert.equal(activity(s,89).members.get('m')?.returned,0)
  assert.equal(activity(s,90).members.get('m')?.returned,1)
  assert.equal(activity(s,95).members.get('m')?.awaitingFollowup,false)
  assert.equal(activity(s,96).members.get('m')?.awaitingFollowup,true)
  assert.equal(activity(s,159).members.get('m')?.awaitingFollowup,true)
  assert.equal(activity(s,160).members.get('m')?.awaitingFollowup,false)
  assert.equal(activity(s,159).members.get('m')?.handoffs,1)
  assert.equal(activity(s,160).members.get('m')?.handoffs,2)
  assert.equal(activity(s,119).members.get('a')?.returned,0)
  assert.equal(activity(s,120).members.get('a')?.returned,1)
  assert.equal(activity(s,130).members.get('a')?.completed,2)
  const {members,recent,sent,received,failed}=activity(s,Infinity)
  assert.equal(members.get('m')!.returned,1)
  assert.equal(members.get('m')!.dispatched,1)
  assert.equal(members.get('m')!.latest?.time,160)
  assert.equal(recent.filter(e=>e.kind==='return').length,3)
  assert.deepEqual([sent,received,failed],[0,0,0])
})

test('a prior-turn follow-up and a fresh dispatch must each come back from their own member', () => {
  const workers = [person('m'),person('a','m',[{start:12,end:70}]),person('b','m',[{start:20,end:32}])]
  const events = [
    event('spawn',10,{id:'new'}),
    event('followup',16,{id:'again',to:'b',end:18,status:'ok'}),
    event('return',35,{id:'b-back',from:'b',to:'m'}),
    event('return',75,{id:'a-back',from:'a',to:'m'}),
  ]
  function progress(at:number, rows=events) {
    const m=activity(data(rows,workers),at).members.get('m')!
    return [m.dispatched,m.expected,m.settled,m.returned,m.handoffs,isCollected(m)]
  }
  assert.deepEqual(progress(17),[1,1,0,0,0,false])
  assert.deepEqual(progress(18),[1,2,0,0,0,false])
  assert.deepEqual(progress(35),[1,2,1,1,1,false])
  assert.deepEqual(progress(74),[1,2,1,1,1,false])
  assert.deepEqual(progress(75),[1,2,2,2,2,true])
  assert.deepEqual(progress(Infinity,[...events].reverse()),progress(75))
  assert.deepEqual(progress(35,[...events,events[1],events[2]]),progress(35))
  assert.deepEqual(progress(35,events.filter(e=>e.type!=='followup')),[1,1,0,1,1,false])
  assert.deepEqual(progress(Infinity,events.filter(e=>e.type!=='followup')),[1,1,1,2,2,false])
})

test('a second run reopens one assignment, while earlier returns remain in the history', () => {
  const workers=[person('m'),person('a','m',[{start:10,end:30},{start:52,end:73}])]
  const s=data([
    event('spawn',5),event('return',32,{from:'a',to:'m'}),
    event('followup',40,{status:'failed',end:41}),
    event('followup',50,{status:'ok',end:58}),
    event('return',74,{from:'a',to:'m'}),
  ],workers)
  const progress=(at:number)=>{
    const m=activity(s,at).members.get('m')!
    return [m.expected,m.settled,m.returned,m.handoffs,isCollected(m)]
  }
  assert.deepEqual(progress(41),[1,1,1,1,true])
  assert.deepEqual(progress(52),[1,0,1,1,false])
  assert.equal(activity(s,52).members.get('a')!.reopened,true)
  assert.deepEqual(progress(73),[1,0,1,1,false])
  assert.deepEqual(progress(74),[1,1,1,2,true])
  assert.ok(!activity(s,74).members.get('a')!.reopened)
  assert.deepEqual(progress(32),[1,1,1,1,true])
})

test('an unresolved direct follow-up suppresses all-collected without inventing new work', () => {
  const people=[person('m'),person('a','m',[{start:10,end:20}])]
  const first=[event('spawn',5), event('return',21,{from:'a',to:'m'})]
  for (const status of ['pending','unknown','ok','failed'] as const) {
    const frame=data([...first,event('followup',30,{status,end:status==='pending'?undefined:40})],people)
    assert.equal(isCollected(activity(frame,29).members.get('m')!),true)
    assert.equal(isCollected(activity(frame,31).members.get('m')!),false)
    const m=activity(frame,40).members.get('m')!
    assert.deepEqual([m.returned,m.expected,m.handoffs],[1,1,1])
    assert.equal(isCollected(m),status==='failed')
    assert.equal(m.awaitingFollowup,status==='ok')
  }
})

test('follow-ups without a new spawn count only on the direct and confirmed assignment', () => {
  const s=data([
    event('followup',12,{to:'a',status:'ok',end:26}),
    event('followup',13,{to:'b',status:'failed',end:16}),
    event('followup',14,{to:'c',status:'ok',end:17}),
    event('return',25,{from:'a',to:'m'}),
  ],[person('m'),person('a','m',[{start:15,end:24}]),person('b','m',[]),person('c','a',[])])
  const main=(at:number)=>activity(s,at).members.get('m')!
  assert.equal(main(25).expected,0)
  assert.equal(isCollected(main(25)),false)
  assert.equal(main(26).dispatched,0)
  assert.equal(main(26).expected,1)
  assert.equal(main(26).settled,1)
  assert.equal(isCollected(main(26)),true)
})

test('elapsed work sums partial seconds before rounding, excludes gaps and caps open runs', () => {
  const s=data([], [person('m',undefined,[
    {start:14000},{start:8000,end:9000,aborted:true},{start:1000,end:2200},{start:4500,end:5400},
  ])])
  function metric(time: number) {
    const m=activity(s,time).members.get('m')!
    return [m.seconds,m.completed]
  }
  assert.deepEqual(metric(-1),[0,0])
  assert.deepEqual(metric(2199),[1,0])
  assert.deepEqual(metric(2200),[1,1])
  assert.deepEqual(metric(4999),[1,1])
  assert.deepEqual(metric(5400),[2,2])
  assert.deepEqual(metric(12000),[3,2])
  assert.deepEqual(metric(16900),[6,2])
  assert.deepEqual(metric(Infinity),[9,2])
  assert.deepEqual(activity(s,Infinity).recent.map(e=>e.time),[5400,2200])
  assert.equal(activity(s,Infinity).members.get('m')!.latest,undefined)
})

test('only successful finished work tools count; page reading is not a search and private captions are discarded', () => {
  const s=data([
    event('tool',1,{status:'ok',action:'正在搜索网页',end:40,tool:'exec'}),
    event('tool',2,{status:'ok',action:'正在搜索并查看网页',end:60,tool:'exec'}),
    event('tool',3,{status:'ok',action:'正在查找页内内容',end:70,tool:'WebSearch'}),
    event('tool',4,{status:'ok',action:'正在网页搜索',end:80,tool:'WebSearch'}),
    event('tool',5,{status:'failed',action:'正在搜索网页',end:10,tool:'exec'}),
    event('tool',6,{status:'unknown',action:'正在搜索网页',end:9,tool:'exec'}),
    event('tool',7,{status:'ok',action:'正在搜索网页',tool:'exec'}),
    event('tool',8,{status:'ok',action:'正在设置任务目标',end:23,tool:'exec'}),
    event('tool',9,{status:'ok',action:'正在搜索网页 PRIVATE',end:25,tool:'PRIVATE'}),
    ...['spawn_agent','send_message','wait','followup_task','wait_agent','list_agents','SendMessage','Agent','Task','TaskOutput']
      .map(tool=>event('tool',1,{status:'ok',end:2,tool})),
  ])
  function metric(time: number) {
    const info=activity(s,time).members.get('m')!
    return [info.tools,info.searches,info.task]
  }
  assert.deepEqual(metric(24),[0,0,undefined])
  assert.deepEqual(metric(25),[1,0,undefined])
  assert.deepEqual(metric(40),[2,1,'搜索网页'])
  assert.deepEqual(metric(60),[3,2,'搜索网页'])
  assert.deepEqual(metric(79),[4,2,'搜索网页'])
  assert.deepEqual(metric(80),[5,3,'搜索网页'])
  assert.deepEqual(activity(s,Infinity).recent,[])
  assert.doesNotMatch(JSON.stringify([...activity(s,Infinity).members]),/PRIVATE|WebSearch/)
})

test('most active peer takes precedence over the parent, and a later receipt changes contact only when recorded', () => {
  const s=data([
    event('message',1,{from:'m',to:'a',status:'ok',receivedAt:3}),
    event('message',4,{from:'m',to:'a',status:'ok',receivedAt:7}),
    event('message',10,{from:'a',to:'m',status:'ok'}),
    event('message',11,{from:'a',to:'b',status:'failed'}),
    event('message',14,{from:'b',to:'a',status:'ok',end:18,receivedAt:21}),
    event('message',23,{from:'a',to:'b',status:'ok',end:26}),
    event('followup',29,{from:'a',to:'b',status:'ok'}),
  ])
  const contact=(at:number)=>activity(s,at).members.get('a')?.contact
  assert.equal(contact(2),undefined)
  assert.deepEqual(contact(20),{id:'m',sent:1,received:2})
  assert.deepEqual(contact(21),{id:'b',sent:0,received:1})
  assert.deepEqual(contact(26),{id:'b',sent:1,received:1})
  assert.deepEqual(contact(Infinity),{id:'b',sent:1,received:1})
  assert.deepEqual(activity(s,Infinity).members.get('b')?.contact,{id:'a',sent:1,received:0})
})

test('a long out-of-order ledger yields a bounded newest-first list and leaves inputs untouched', () => {
  const count=5101
  const s=data(Array.from({length:count},(_,i)=>
    event('message',(i*17)%count,{id:'m'+i,status:'ok'})))
  const before=structuredClone(s)
  const result=activity(s,Infinity)
  assert.equal(result.sent,count)
  assert.equal(result.recent.length,20)
  assert.deepEqual(result.recent.map(e=>e.time), Array.from({length:20},(_,i)=>count-i-1))
  assert.equal(result.members.get('m')?.latest?.time,count-1)
  assert.deepEqual(activity(s,5).recent.map(e=>e.time),[5,4,3,2,1,0])
  assert.deepEqual(s,before)
})
