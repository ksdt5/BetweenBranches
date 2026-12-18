import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Member, TreeEvent } from '../../../shared/zhijian'
import { recordIndex } from './search-index'

const names = new Map([['a','校对文案'],['b','复核']])
const person = (runs:Member['runs']) => new Map([['a',{runs:[{start:0}]}],['b',{runs}]])
const members = person([{start:5,end:60}])
const send:TreeEvent = {type:'message', from:'a', to:'b', time:10, end:30, id:'call', status:'ok', text:'记录'}

test('lookup preserves the original script, joins a real route and opens stable tab keys', () => {
  const text = 'نَصُّ الإِصْدَارِ ١٢ · Draft V3'
  const labels = new Map([['a','校对文案'],['b','مُرَاجَعَة']])
  const events: TreeEvent[] = [
    {...send, text},
    {type:'tool',time:50,from:'a',text:'arguments',tool:'WebSearch',id:'web'},
    {type:'work',time:60,from:'b',text:'分析资料',id:'work'},
    {type:'work',time:70,from:'unavailable',text:'skip'},
  ]
  const find = recordIndex(false,0)(events,members,labels,65)
  assert.deepEqual(find('  مُراجـعة  ',8).people,['b'])
  assert.deepEqual(find('校对文案 → مراجعة',8).hits.map(h=>h.id),['call'])
  const [hit] = find('نص الاصدار 12',8).hits
  assert.equal(hit.original,text)
  assert.equal(hit.target,'مُرَاجَعَة')
  assert.equal(hit.tab,'messages')
  assert.equal(find('ＤＲＡＦＴ v3',8).hits[0].from,'a')
  assert.equal(find('draftv3',8).hits.length,0)
  assert.equal(find('websearch',8).hits[0].tab,'tools')
  assert.equal(find('arguments',8).hits.length,0)
  assert.equal(find('分析资料',8).hits[0].tab,'records')
  assert.deepEqual(find('',8).hits.map(h=>h.id),['work','web','call'])
})

test('the private index never requests source strings or inherits visible aliases', () => {
  let reads = 0
  const sensitive:TreeEvent[] = [
    {...send,get text(){reads++;return 'secret memo'}},
    {type:'tool',from:'b',time:33,text:'',actionCode:'searchWeb',get tool(){reads++;return 'secret tool'}},
  ]
  const visible = recordIndex(false,0)(sensitive,members,new Map([['a','MyAlias'],['b','复核']]),Infinity)
  assert.equal(visible('secret',10).hits.length,2)
  assert.equal(reads,2)
  const hidden = recordIndex(true,0)(sensitive,members,names,Infinity)
  assert.equal(hidden('secret',10).hits.length,0)
  assert.equal(hidden('myalias',10).hits.length,0)
  assert.equal(hidden('搜索网页',10).hits.length,1)
  assert.doesNotMatch(JSON.stringify(hidden('',10)),/secret|MyAlias/)
  assert.equal(reads,2)
})

test('seek and rewind gate each receipt, tool result and failure on its own clock', () => {
  const e = {...send, receivedAt:18}
  const index = recordIndex(true,0)
  const detail = (at:number) => index([e],members,names,at)('',1).hits[0]?.detail
  assert.equal(detail(9),undefined)
  assert.match(detail(10),/正在发送.*暂无接收端记录/)
  assert.match(detail(18),/正在发送.*接收端记录于 00:00.018/)
  assert.doesNotMatch(detail(29),/调用返回于/)
  assert.match(detail(30),/已发送.*调用返回于/)
  assert.equal(detail(Infinity),detail(31))
  assert.doesNotMatch(detail(17),/调用返回于|接收端记录于/)
  const failed:TreeEvent = {...send,status:'failed',failure:'调用超时'}
  const fail = (at:number) => index([failed],members,names,at)('调用超时',1)
  assert.equal(fail(30).hits.length,1)
  assert.equal(fail(29).hits.length,0)
})

test('Claude message search never reports an unavailable check as a missing receipt', () => {
  for (const hide of [true,false]) {
    const search = recordIndex(hide,0,'claude')([send],members,names,Infinity)
    assert.equal(search('暂无接收端记录',4).hits.length,0)
    assert.equal(search('仅能核对发送端',4).hits.length,1)
  }
})

test('same ID on refresh, updated receiver runs, restarts and alias edits are visible', () => {
  const index = recordIndex(true,0)
  const runs = person([{start:1,end:22,finalAnswer:{start:8,end:20,recordedAt:42}}])
  const detail = (at:number) => index([send],runs,names,at)('',1).hits[0].detail
  assert.match(detail(41),/12 毫秒后结束/)
  assert.match(detail(42),/正在生成最终答复/)
  assert.doesNotMatch(detail(41),/最终答复/)
  assert.doesNotMatch(detail(21),/12 毫秒后结束/)
  const later = person([{start:0,end:8},{start:45}])
  assert.equal(index([send],later,names,44)('再次开工',1).hits.length,0)
  assert.equal(index([send],later,names,45)('再次开工',1).hits.length,1)
  const fresh = {...send,receivedAt:66}
  assert.equal(index([fresh],later,names,Infinity)('接收端记录于',1).hits.length,1)
  assert.equal(index([fresh],later,names,Infinity)('暂无接收端记录',1).hits.length,0)
  const changed = new Map([['a','新职责'],['b','复核']])
  assert.equal(index([fresh],later,changed,Infinity)('新职责',1).hits.length,1)
  assert.equal(index([fresh],later,changed,Infinity)('校对文案',1).hits.length,0)
})

test('large history opens lazily and formatting work stays bounded as queries change', () => {
  let reads = 0
  const events:TreeEvent[] = Array.from({length:10000},(_,i)=>({
    type:'work',from:'a',time:i,id:String(i),get text(){reads++;return i ? '常规工作' : '很久以前的记录'},
  }))
  const index = recordIndex(false,0)
  const find = index(events,members,names,12000)
  assert.equal(find('',40).more,true)
  assert.equal(reads,41)
  assert.equal(find('',80).hits.length,80)
  assert.equal(reads,81)
  for (const query of ['很','很久','很久以前','很久以前的记录','以前','记录以外']) {
    const result = find(query,40)
    assert.equal(result.more,false)
    assert.equal(result.hits.length,query === '记录以外' ? 0 : 1)
    assert.equal(reads,events.length)
  }
  assert.equal(index(events,members,names,13000)('以前',40).hits[0].id,'0')
  assert.equal(reads,events.length)
})
