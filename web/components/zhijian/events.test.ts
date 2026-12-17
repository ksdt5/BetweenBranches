import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Member, Snapshot, TreeEvent } from '../../../shared/zhijian'
import { advance, branchMembers, buildPoints, filterPoints, neighbor, reviewPoints, type Point } from './events'

function member(id: string, parentId?: string, runs: Member['runs'] = [{start:0}]): Member {
  return {id, parentId, title:'同名', usage:[], runs}
}
function snapshot(events: TreeEvent[], members = [member('m'), member('a','m'), member('b','m')]): Snapshot {
  return {id:'m', runtime:'codex', turn:'test', start:0, end:50_000, warnings:[], turns:[], members, events}
}
function event(type: TreeEvent['type'], id: string, time: number, extra?: Partial<TreeEvent>): TreeEvent {
  return {type,id,time,from:'m',to:'a',text:'PRIVATE',...extra}
}

test('same millisecond steps have deterministic keys across refreshes and retain both boundaries', () => {
  const rows = [event('message','z',25),event('message','a',25),event('return','r',25,{from:'a',to:'m'}),
    event('message','start',10),event('message','end',30)]
  const list = buildPoints(snapshot([...rows, {...rows[0]}]))
  assert.deepEqual(list.map(p => p.event?.id), ['start','a','z','r','end'])
  assert.deepEqual(buildPoints(snapshot([...rows].reverse())).map(p => p.key), list.map(p => p.key))
  const amended = buildPoints(snapshot([event('message','late',3),...rows,{...rows[0],status:'ok',end:35}]))
  assert.equal(amended.find(p => p.event?.id === 'z')!.key,list[2].key)
  const legacy = event('message','',5)
  assert.equal(new Set(buildPoints(snapshot([legacy, {...legacy}])).map(p => p.key)).size,2)
  for (const [i,p] of list.entries()) {
    assert.equal(neighbor(list,p.time,p.key,1), list[i+1])
    assert.equal(neighbor(list,p.time,p.key,-1), list[i-1])
  }
  assert.equal(neighbor(list,Infinity,undefined,-1), list.at(-1))
  assert.equal(neighbor(list,Infinity,undefined,1), undefined)
  assert.equal(neighbor(list,25,'removed',1), list.at(-1))
  assert.equal(neighbor(list,25,undefined,-1), list[0])
  assert.equal(neighbor(list,24,undefined,1), list[1])
  assert.equal(neighbor(list,26,undefined,-1), list[3])
  assert.equal(neighbor([],0,undefined,1), undefined)
})

test('sending, a delayed result and actual receipt each retain their own time and direction', () => {
  const send = event('message','send',10,{status:'ok',end:850,receivedAt:1250})
  const points = buildPoints(snapshot([send]))
  assert.deepEqual(points.map(p => [p.kind,p.time]), [['message',10],['result',850],['receive',1250]])
  assert.ok(points.every(p => p.from === 'm' && p.to === 'a' && p.event === send && !p.issue))
  const early = buildPoints(snapshot([{...send,receivedAt:50}]))
  assert.deepEqual(early.map(p => p.time),[10,50,850])
  assert.deepEqual(early.map(p => p.kind),['message','receive','result'])
  const brief = buildPoints(snapshot([{...send,end:20}]))
  assert.deepEqual(brief.map(p => p.kind),['message','receive'])
  assert.ok(brief.every(p => !/已读|送达|PRIVATE/.test(p.label)))
  assert.equal(filterPoints(points,'messages').length,3)
})

test('no receiver record is a review point at the later of return or recipient stop, never a failure', () => {
  const members = [member('m'),member('a','m',[{start:500,end:900},{start:10,end:100}])]
  const send = event('message','before',80,{status:'ok',end:90})
  const data = snapshot([send,
    {...send,id:'after',time:115,end:140},
    {...send,id:'spanning',time:99,end:120},
    {...send,id:'future',receivedAt:300},
    {...send,id:'pending',status:'pending',end:undefined},
    {...send,id:'unknown',status:'unknown'},
    {...send,id:'unresolved',to:undefined},
    {...send,id:'no-start',time:2},
    {...send,id:'self',to:'m'},
  ],members)
  const points = buildPoints(data)
  const missing = filterPoints(points,'issues').filter(p => p.missing)
  assert.deepEqual(missing.map(p => [p.time,p.event?.id]),[[100,'before'],[120,'spanning'],[140,'after']])
  assert.ok(missing.every(p => p.kind === 'missing' && !/失败|送达|已读/.test(p.label)))
  assert.equal(filterPoints(points,'messages').filter(p => p.missing).length,3)
  assert.equal(buildPoints({...data,runtime:'claude'}).some(p => p.missing),false)
  assert.equal(buildPoints(snapshot([send])).some(p => p.missing),false)
  const backfill = buildPoints(snapshot([{...send,receivedAt:310}],members))
  assert.ok(!backfill.some(p => p.issue))
  assert.equal(backfill.find(p => p.kind === 'receive')?.time,310)
})

test('only observed failures enter issues, with no mirrored tool, source text or early failure label', () => {
  const fromChild = {from:'a',to:'m'}
  const failed = {status:'failed' as const, failure:'PRIVATE'}
  const points = buildPoints(snapshot([
    event('failed','dispatch',10,{...failed,end:110}),
    event('tool','shadow',10,{...failed,end:110,tool:'Agent'}),
    event('tool','shadow2',10,{...failed,end:110,tool:'collaboration.spawn_agent'}),
    event('tool','send',20,{...failed,end:120,tool:'send_message'}),
    event('message','send',20,{...failed,end:120,receivedAt:121}),
    event('followup','more',30,{...failed,end:130}),
    event('return','response',40,{...failed,...fromChild,end:140}),
    event('tool','tool',50,{...failed,end:150,tool:'exec',action:'正在运行 PRIVATE'}),
    event('tool','web',60,{status:'ok',end:75,action:'正在搜索网页'}),
    event('tool','ignore',70,{tool:'untrusted_input'}),
    event('message','unknown',80,{status:'unknown',end:160}),
    event('message','unfinished',90,{status:'unknown'}),
    event('work','text',100),
  ],[member('m',undefined,[{start:0,end:180}]),member('a','m',[{start:1,end:170,aborted:true}])]))
  assert.deepEqual(filterPoints(points,'issues').map(p => [p.time,p.label]),[
    [110,'派出失败'],[120,'发送失败'],[130,'追加任务失败'],[140,'交回失败'],
    [150,'工具调用失败'],[160,'发送结果未知'],[170,'任务中止'],[180,'发送结果未知'],
  ])
  assert.deepEqual(filterPoints(points,'tasks').map(p => p.time),[110,130])
  assert.deepEqual(filterPoints(points,'returns').map(p => p.time),[140])
  assert.deepEqual(points.filter(p => p.kind === 'tool').map(p => [p.time,p.label]),[[50,'调用工具'],[60,'搜索网页']])
  assert.ok(points.every(p => !/PRIVATE|untrusted_input/.test(p.label) && p.kind !== 'receive'))
  assert.ok(points.filter(p => p.time < 110).every(p => !/失败|未知/.test(p.label)))
})

test('scope includes descendants and both directions of external communication, but no unrelated branch', () => {
  const data = snapshot([
    event('spawn','start',1,{to:'a',status:'ok',end:400}),
    event('spawn','wrong-parent',2,{from:'b',to:'c'}),
    event('spawn','orphan',3,{to:'unknown'}),
    event('message','in',45,{from:'b',to:'d',status:'ok',receivedAt:55}),
    event('message','out',65,{from:'c',to:'b',status:'ok',receivedAt:80}),
    event('message','external',95,{to:'b',status:'ok'}),
    event('followup','again',120,{from:'a',to:'c',status:'ok',end:133}),
    event('return','late',350,{from:'a',to:'m'}),
    event('return','unknown-parent',360,{from:'c',to:'b'}),
  ],[member('m'),member('d','c'),member('b','m'),member('a','m',[{start:20,end:300}]),member('c','a')])
  const group = branchMembers(data,'a')
  assert.deepEqual([...group],['a','c','d'])
  const points = buildPoints(data)
  assert.deepEqual(filterPoints(points,'tasks',group).map(p => p.time),[20,133])
  assert.deepEqual(filterPoints(points,'messages',group).map(p => p.time),[45,55,65,80])
  assert.deepEqual(filterPoints(points,'returns',group).map(p => p.time),[350])
  assert.deepEqual(filterPoints(points,'all',group).map(p => p.time),[20,45,55,65,80,133,300,350])
  assert.deepEqual(filterPoints(points,'all',new Set()),[])
  assert.equal(points.find(p => p.kind === 'complete')?.label,'完成任务')
  assert.equal(branchMembers(snapshot([], [member('a','b'),member('b','a')]),'a').size,2)
})

test('idle compression preserves near-event time, handles seeks inside a gap and never overtakes the next event', () => {
  const points: Point[] = [0,10_000,10_000,10_010,11_000].map((time,i) =>
    ({time,key:String(i),from:'x',kind:'message',label:'发起发送'}))
  const tick = (at:number, delta = 100) => advance(points,at,delta,30_000)
  assert.equal(tick(0),100)
  assert.equal(tick(899),999)
  assert.equal(tick(900),9000)
  assert.equal(tick(3400),9100)
  assert.equal(tick(9500),9600)
  assert.equal(tick(9500,60_000),10_000)
  assert.equal(tick(10_000),10_010)
  assert.equal(tick(10_010),10_110)
  assert.equal(tick(25_000),29_100)
  assert.equal(tick(29_990),30_000)
  assert.equal(tick(30_000),30_000)
  assert.equal(tick(2_000,0),2_000)
  assert.equal(advance([],25,50,500),75)
  assert.equal(advance(points,20,100,100),100)
  const stops = []
  for (let t = 0; t < 30_000; ) {
    const next = tick(t,100_000)
    assert.ok(next > t)
    stops.push(next)
    t = next
  }
  assert.deepEqual(stops,[10_000,10_010,11_000,30_000])
})

test('review keeps the child clock, explicit returns and issues; the receipt check can be isolated', () => {
  const data = snapshot([
    event('tool','setup',1,{tool:'exec',status:'ok',end:5}),
    event('message','m',50,{status:'ok',end:51}),
    event('tool','f',55,{tool:'exec',status:'failed',failure:'调用已中止',end:57}),
    event('return','r',110,{from:'a',to:'m'}),
    event('tool','solo',121,{tool:'exec',status:'ok',end:125}),
  ],[member('m',undefined,[{start:0,end:200}]),member('a','m',[{start:40,end:90}])])
  const points = reviewPoints(data,40,70)
  assert.deepEqual(points.map(p => p.time), [50,55,57,90,90,110])
  assert.deepEqual(filterPoints(points,'issues').map(p=>p.label),['工具调用中止','暂无接收端记录'])
  assert.deepEqual(filterPoints(points,'missing').map(p=>p.time),[90])
  assert.equal(filterPoints(points,'missing',new Set(['x'])).length,0)
  assert.equal(reviewPoints({...data,members:data.members.slice(0,1)},0,200).at(-1)?.time,200)
})

test('ambiguous destinations stay reviewable without inventing a missing receipt or a receiver', () => {
  const data = snapshot([event('message','unclear',100,{to:undefined,status:'ok',end:124})])
  const points = buildPoints(data)
  assert.deepEqual(filterPoints(points,'issues').map(p=>[p.time,p.to,p.label]), [[124,undefined,'收件人待核对']])
  assert.equal(filterPoints(points,'missing').length,0)
  assert.equal(filterPoints(points,'messages',new Set(['a'])).length,0)
})
