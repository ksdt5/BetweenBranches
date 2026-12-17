import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Snapshot, TreeEvent } from '../../../shared/zhijian'
import { clock, foldSearch, relativeStamp } from './locale'
import { replayIndex, through } from './replay-index'

test('overlapping tool intervals, tied events, rewinds and late completions keep the original boundaries',()=>{
  const calls:TreeEvent[] = [
    {type:'tool',from:'p',text:'',time:3,end:11},
    {type:'message',from:'p',text:'',time:2},
    {type:'tool',from:'p',text:'',time:3,end:5},
    {type:'tool',from:'p',text:'',time:7,status:'pending'},
  ]
  const data:Snapshot = {id:'p',turn:'x',turns:[],start:0,end:12,warnings:[],events:calls,
    members:[{id:'p',title:'',runs:[{start:0,end:11}],usage:[{time:8,input:12,cached:4,output:1}]}]}
  const index = replayIndex(data)
  for (const at of [0,2,3,4,5,7,10,11,Infinity,3]) {
    assert.deepEqual(index.toolsAt(at),calls.filter(e=>e.type==='tool' && e.time<=at && (e.end==null || e.end>at)))
    assert.equal(index.count(at),calls.filter(e=>e.time<=at).length)
  }
  assert.equal(index.memberTime(7),0)
  assert.equal(index.memberTime(8),8)
  assert.equal(index.memberTime(Infinity),11)
  assert.equal(calls[0].time,3)
})

test('a long replay finds the visible prefix with at most 16 comparisons per tick',()=>{
  const rows = Array.from({length:50000},(_,i)=>i)
  let visits=0
  for(let i=0;i<100;i++) {
    assert.equal(through(rows,i*499,n=>{visits++;return n}),i*499+1)
  }
  assert.ok(visits<=1600)
})
test('locale normalization affects search keys only and respects local day and hour boundaries',()=>{
  assert.equal(foldSearch('أَهْلًا ٢٠٢٦ Ｃode'),'اهلا 2026 code')
  const d = new Date(2025,2,2,12,5)
  assert.equal(relativeStamp(d.getTime(),d)?.label,'今天 12:05')
  assert.equal(clock(3723000),'01:02:03')
})
