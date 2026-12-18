import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Snapshot } from '../../shared/zhijian'
import { privateTree } from '../../shared/zhijian-private'
import { controlledDuty } from '../../extension/src/zhijian-titles'
import { warning } from '../../extension/src/zhijian-warnings'

const key = 'abc123456789012345678901'
const raw = '样本暗号'
function sample(runtime:'claude'|'codex'):Snapshot {
  const secret = {futureField:raw}
  const root = {id:'main',title:raw,model:raw,task:raw,path:'/root/'+raw,
    runs:[{start:1,end:8,finalAnswer:{start:5,end:7,recordedAt:8,...secret},...secret}],
    usage:[{input:200,output:20,cached:100,context:120,window:400,time:5,...secret}],...secret}
  return {
    runtime,id:'main',turn:'one',start:1,end:8,warnings:[raw],...secret,
    turns:[{id:'one',title:raw,members:1,start:1,...secret}],
    members:[root,{...root,id:'child',parentId:'main',title:raw,titleSource:'assignment',titles:[
      {time:1,title:'成员 99999',source:'structure',...secret},
      {time:2,title:'校对文案',source:'task',...secret},
      {time:3,title:'核对实时预览',source:'work',...secret},
      {time:4,title:raw,source:'assignment',...secret},
    ]}],
    events:[
      {id:key,type:'message',from:'main',to:'child',status:'ok',time:2,receivedAt:3,end:4,text:raw,targetPath:raw,...secret},
      {id:'sample-call',type:'tool',from:'main',tool:'send_message',time:2,end:4,text:raw,action:'正在发送消息'},
      {type:'tool',from:'child',tool:raw,time:4,end:5,text:raw,action:'正在搜索并查看网页',...secret},
      {type:'tool',from:'main',tool:raw,time:5,text:raw,action:raw,actionCode:raw,error:true,failure:raw},
      {type:'return',from:'child',to:'main',time:7,text:raw},
      {type:'message',from:'main',time:7,action:raw,text:raw,failure:'发送时对方尚未启动',error:true},
    ],
  }
}

test('private Codex projections allow only safe labels, numeric evidence, classification and opaque IDs',()=>{
  const full = sample('codex')
  const initial = JSON.stringify(full)
  const small = privateTree(full)
  assert.equal(JSON.stringify(full), initial)
  assert.doesNotMatch(JSON.stringify(small),/样本暗号|send_message|sample-call|99999|futureField|targetPath|"path"|"model"|"task":/)
  assert.equal(small.members[0].title,'主代理')
  assert.equal(small.members[1].title,'核对实时预览')
  assert.deepEqual(small.members[1].titles?.map(t=>[t.time,t.title]),[[0,'成员 1'],[2,'校对文案'],[3,'核对实时预览']])
  assert.equal(small.members[0].usage[0].cached,100)
  assert.equal(small.members[0].runs[0].finalAnswer?.recordedAt,8)
  assert.equal(small.events[0].id,key)
  assert.equal(small.events[0].receivedAt,3)
  assert.equal(small.events[0].end,4)
  assert.equal(small.events[1].mirrored,true)
  assert.equal(small.events[1].coordination,true)
  assert.equal(small.events[2].actionCode,'searchAndOpen')
  assert.equal(small.events[2].action,'正在搜索并查看网页')
  assert.equal(small.events[3].action,undefined)
  assert.equal(small.events[3].actionCode,undefined)
  assert.equal(small.events[3].failure,'工具调用失败')
  assert.equal(small.events[5].failure,'发送时对方尚未启动')
  assert.equal(JSON.stringify(privateTree(JSON.parse(JSON.stringify(small)))),JSON.stringify(small))
})

test('private Claude projections rebuild structural labels even for plausible free-form descriptions',()=>{
  const small = privateTree(sample('claude'))
  assert.doesNotMatch(JSON.stringify(small),/校对文案|实时预览|样本暗号/)
  assert.equal(small.members[1].title,'成员 1')
  assert.equal(small.members[1].titleSource,'structure')
  assert.equal(small.members[1].parentId,small.id)
  assert.equal(small.events[0].to,small.members[1].id)
})

test('known incomplete-record reasons survive privacy mode, untrusted text never does',()=>{
  for (const runtime of ['codex','claude'] as const) {
    const full = sample(runtime)
    full.warnings = [warning.parent,warning.usage,raw,warning.parent,warning.timing+' '+raw]
    const safe = privateTree(full)
    assert.deepEqual(safe.warnings,[warning.parent,warning.usage,warning.incomplete])
    assert.doesNotMatch(JSON.stringify(safe),/样本暗号/)
    assert.deepEqual(privateTree(safe).warnings,safe.warnings)
    assert.deepEqual(privateTree({...full,warnings:[]}).warnings,[])
  }
})

test('a controlled duty is composed entirely of public vocabulary',()=>{
  for (const label of ['推敲措辞','复核','校对文案','核查准确性','核查储能','核对社会服务范围',
    '核对实时预览','复核交接','回放指南','通俗改写','读者反馈','核对社会保障范围']) assert.ok(controlledDuty(label),label)
  for (const label of ['该项目非公开','核查王同学','核对 /root/editor','核对123','储能明细代号','']) assert.ok(!controlledDuty(label))
})
