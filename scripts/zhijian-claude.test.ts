import { strict as assert } from 'node:assert'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ZhijianClaude } from './zhijian-claude'

function fixture(t:TestContext) {
  const home = mkdtempSync(join(tmpdir(),'zhijian-claude-'))
  const projects = join(home, '.claude/projects')
  const store = new ZhijianClaude(projects)
  t.after(()=>{ store.dispose(); rmSync(home,{recursive:true,force:true}) })
  function put(name:string,data:string | Buffer) {
    const file = join(projects,name)
    mkdirSync(dirname(file),{recursive:true})
    appendFileSync(file,data)
    return file
  }
  return { home,store,put,projects }
}
const row = (s:number, type:string, fields:object) =>
  JSON.stringify({timestamp:new Date(Date.UTC(2020,0,1,0,0,s)).toISOString(),type,...fields})+'\n'
const user = (s:number,content='PRIVATE',extra={}) => row(s,'user',{message:{role:'user',content},...extra})
const tool = (s:number,id:string,name:string,input:object) =>
  row(s,'assistant',{message:{role:'assistant',content:[{type:'tool_use',id,name,input}]}})
const result = (s:number,id:string,toolUseResult:object={},is_error=false) =>
  row(s,'user',{toolUseResult,message:{role:'user',content:[
    {type:'tool_result',tool_use_id:id,is_error,content:'PRIVATE'},
  ]}})
const receipt = (s:number,id:string) => row(s,'assistant',{message:{
  role:'assistant',id,model:'claude-test',stop_reason:'end_turn',content:[{type:'text',text:'PRIVATE'}],
  usage:{input_tokens:12,cache_creation_input_tokens:4,cache_read_input_tokens:8,output_tokens:6},
}})
const main = 'one/base.jsonl', sub = 'one/base/subagents/'
const sid = 'claude-base'

test('Claude snapshot joins real tool IDs across moved projects, nested files and equal names', async t=>{
  const {store,put,projects,home} = fixture(t)
  put(main,user(0)+tool(1,'c1','Agent',{description:'核对数据',prompt:'PRIVATE',name:'first'})+
    tool(2,'c2','Task',{description:'核对数据',name:'second'})+
    result(3,'c1',{status:'async_launched',agentId:'a'})+result(4,'c2',{agentId:'b'})+
    tool(5,'c3','Agent',{description:'失败任务'})+result(6,'c3',{},true))
  put(sub+'agent-a.jsonl',user(2)+tool(7,'c4','Agent',{description:'核对单位'})+
    tool(8,'msg','SendMessage',{recipient:'second',content:'PRIVATE'})+result(9,'msg')+
    result(10,'c4',{agentId:'g'})+receipt(11,'one')+receipt(12,'one')+receipt(13,'two'))
  put('two/base/subagents/agent-b.jsonl',user(2)+receipt(4,'b'))
  put(sub+'agent-g.jsonl',user(8)+tool(9,'c5','Read',{file_path:'PRIVATE'})+result(10,'c5',{},true))
  put(sub+'agent-g.meta.json',JSON.stringify({toolUseId:'c4',description:'核对单位',spawnDepth:2}))
  put('one/other.jsonl',user(1)+tool(2,'other','Agent',{description:'不相关会话'}))
  const notice = '<task-notification><task-id>a</task-id><tool-use-id>c1</tool-use-id><status>completed</status><result>PRIVATE</result></task-notification>'
  put(main,row(14,'queue-operation',{operation:'enqueue',content:notice})+
    row(15,'attachment',{attachment:{prompt:notice}})+user(16,notice)+receipt(17,'parent'))
  writeFileSync(join(home,'other.jsonl'),user(15))
  symlinkSync(join(home,'other.jsonl'),join(projects,'one','private.jsonl'))
  symlinkSync(join(home,'other.jsonl'),join(projects,sub,'agent-private.jsonl'))
  const files = readdirSync(home,{recursive:true})
  const summaries = await store.list()
  assert.equal(summaries.length,2)
  assert.equal(summaries.find(s=>s.id===sid)?.members,4)
  assert.doesNotMatch(JSON.stringify(summaries),/PRIVATE|核对|不相关/)
  const snap = await store.snapshot(sid)
  assert.equal(snap.id,sid)
  assert.equal(snap.runtime,'claude')
  assert.equal(snap.members.length,4)
  const a = snap.members.find(m=>m.id.endsWith('-a'))!, b = snap.members.find(m=>m.id.endsWith('-b'))!
  assert.equal(a.title,b.title)
  assert.equal(a.parentId,sid)
  assert.equal(snap.members.find(m=>m.id.endsWith('-g'))?.parentId,a.id)
  assert.equal(a.usage.length,2)
  assert.equal(a.usage[1].input,48)
  assert.equal(a.usage[1].cached,16)
  assert.equal(a.usage[1].output,12)
  assert.equal(a.runs[0].end,Date.UTC(2020,0,1,0,0,15))
  assert.equal(snap.events.filter(e=>e.type==='return').length,3)
  assert.equal(snap.events.filter(e=>e.type==='failed').length,1)
  assert.equal(snap.events.filter(e=>e.type==='spawn').length,3)
  assert.equal(snap.events.find(e=>e.tool==='Read')?.status,'failed')
  assert.equal(snap.events.find(e=>e.type==='message')?.from,a.id)
  assert.equal(snap.events.find(e=>e.type==='message')?.to,b.id)
  assert.equal(new Set(snap.events.map(e=>e.id)).size,snap.events.length)
  assert.doesNotMatch(JSON.stringify(snap),/PRIVATE|不相关|toolUseResult|file_path|prompt/)
  assert.deepEqual(await store.snapshot(sid,'all'),snap)
  assert.deepEqual(readdirSync(home,{recursive:true}),files)
})

test('workflow ownership needs evidence, late sidecars reattach, stale transcripts never imply a live run',async t=>{
  const {store,put} = fixture(t)
  put(main,user(1)+tool(2,'workflow','Workflow',{})+result(9,'workflow',{runId:'wf_sure'}))
  const wf = sub+'workflows/'
  put(wf+'wf_sure/agent-one.jsonl',user(3)+receipt(5,'message'))
  put(wf+'wf_sure/journal.jsonl',user(3))
  put(wf+'wf_other/agent-two.jsonl',user(4))
  const before = await store.snapshot(sid)
  assert.equal(before.members.length,3)
  assert.equal(before.members.find(m=>m.id.endsWith('-one'))?.parentId,sid)
  const orphan = before.members.find(m=>m.id.endsWith('-two'))!
  assert.equal(orphan.parentId,undefined)
  assert.ok(orphan.missing)
  assert.deepEqual(orphan.usage,[])
  assert.deepEqual(orphan.runs,[])
  const [previous] = await store.list()
  const metadata = put(wf+'wf_other/agent-two.meta.json',JSON.stringify({parentAgentId:'one'}))
  utimesSync(metadata,new Date(1),new Date(1))
  assert.ok((await store.list())[0].updated > previous.updated)
  const next = await store.snapshot(sid)
  assert.equal(next.members.find(m=>m.id===orphan.id)?.parentId,before.members.find(m=>m.id.endsWith('-one'))?.id)
  await assert.rejects(store.snapshot('../other'),RangeError)
  await assert.rejects(store.snapshot(sid,'invalid'),RangeError)
})

test('inline progress, pending actions, late process results, concurrent replay and split UTF-8 writes',async t=>{
  const {store,put,projects} = fixture(t)
  put(main,user(1)+tool(2,'a1','Agent',{description:'复核清单'})+
    row(3,'progress',{parentToolUseID:'a1',data:{type:'agent_progress',agentId:'child',
      message:JSON.parse(tool(3,'x','Bash',{command:'PRIVATE'}))}}))
  const first = await store.snapshot(sid)
  assert.equal(first.members.length,2)
  assert.equal(first.events.find(e=>e.tool==='Bash')?.status,'pending')
  const child = sub+'agent-child.jsonl'
  put(child,user(3)+tool(3,'x','Bash',{command:'PRIVATE'})+result(4,'x')+
    tool(5,'sending','SendMessage',{to:'base',message:'PRIVATE'}))
  const pending = await store.snapshot(sid)
  assert.equal(pending.members[1].id,first.members[1].id)
  assert.equal(pending.events.filter(e=>e.tool==='Bash').length,1)
  const message = pending.events.find(e=>e.type==='message')!
  assert.equal(message.status,'pending')
  const bytes = Buffer.from(result(6,'sending',{success:false,reason:'未送达'}))
  const cut = bytes.indexOf('送')+1
  put(child,bytes.subarray(0,cut))
  assert.equal((await store.snapshot(sid)).events.find(e=>e.id===message.id)?.status,'pending')
  put(child,bytes.subarray(cut))
  put(main,result(7,'a1',{agentId:'child'}))
  const [a,b] = await Promise.all([store.snapshot(sid),store.snapshot(sid)])
  assert.equal(a.events.find(e=>e.id===message.id)?.status,'failed')
  assert.deepEqual(a,b)
  const fresh = new ZhijianClaude(projects)
  assert.deepEqual(await fresh.snapshot(sid),b)
  fresh.dispose()
  await assert.rejects(fresh.list(),/关闭/)
})

test('missing Claude cache fields never present a zero cache count or a known context size', async t => {
  const { store, put } = fixture(t)
  put(main, row(1,'assistant',{message:{id:'partial',usage:{input_tokens:8,output_tokens:3}}}) + receipt(2,'complete'))
  const member = (await store.snapshot(sid)).members[0]
  assert.equal(member.partial, true)
  assert.equal(member.usage[0].context, undefined)
  assert.equal(member.usage[0].cacheUnknown, true)
  assert.equal(member.usage[1].cacheUnknown, true)
  assert.equal(member.usage[1].context, 24)
})
