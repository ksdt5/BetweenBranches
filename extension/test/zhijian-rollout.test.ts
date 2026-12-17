import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ZhijianRollout, project } from '../src/zhijian-rollout'

type Data = Record<string,unknown>
function emit(f: ZhijianRollout, time: number, type: string, payload: Data) {
  f.push(JSON.stringify({ type, timestamp: new Date(time).toISOString(), payload }))
}
function file(id: string, time = 0, parent?: string, path?: string) {
  const f = new ZhijianRollout(id)
  const spawn = { parent_thread_id:parent, agent_path:path, depth:(path?.split('/').length ?? 2) - 2 }
  emit(f, time, 'session_meta', { id, source: parent ? { subagent:{thread_spawn:spawn} } : 'cli' })
  return f
}
function start(f: ZhijianRollout, time: number, turn_id = f.id, parent_turn_id?: string, root_turn_id?: string) {
  emit(f,time,'event_msg',{ type:'task_started', turn_id, root_turn_id,
    turn_attribution:{ parent_turn_id }, model_context_window:9000 })
}
function done(f: ZhijianRollout, time: number, turn_id = f.id) {
  emit(f,time,'event_msg',{ type:'task_complete', turn_id })
}
function call(f: ZhijianRollout, time: number, name: string, call_id: string, args: Data) {
  emit(f,time,'response_item',{type:'function_call', name, call_id, arguments:JSON.stringify(args)})
}
function out(f: ZhijianRollout, time: number, call_id: string, output: unknown) {
  emit(f,time,'response_item',{type:'function_call_output',call_id,output})
}
function sample(f: ZhijianRollout, time: number, input: number, cached: number, output: number) {
  emit(f,time,'event_msg',{type:'token_count',info:{
    total_token_usage:{input_tokens:input,cached_input_tokens:cached,output_tokens:output},
    last_token_usage:{input_tokens:12,cached_input_tokens:4,output_tokens:2},model_context_window:800,
  }})
}
test('three levels, duplicate labels, failed spawn + retry, directed sibling and parent traffic', () => {
  const a=file('a'), b=file('b',23,'a','/root/check'), c=file('c',34,'a','/root/check'), d=file('d',44,'b','/root/check/sub')
  start(a,1)
  call(a,5,'spawn_agent','bad',{task_name:'check',message:'错误任务'})
  out(a,6,'bad','collab spawn failed: agent thread limit reached')
  call(a,22,'spawn_agent','b',{task_name:'check',message:'校验表格'})
  out(a,24,'b','{"task_name":"/root/check"}')
  start(b,25,'b','a','a')
  call(a,30,'spawn_agent','c',{task_name:'check',message:'校验日期'})
  out(a,35,'c',{agent_id:'c'})
  start(c,36,'c','a','a')
  call(b,40,'spawn_agent','d',{task_name:'sub',message:'核实来源'})
  start(d,45,'d','b','a')
  out(b,46,'d',{task_name:'/root/check/sub'})
  call(c,49,'send_message','to-sibling',{target:'b',message:'收到数据'})
  call(d,48,'send_message','to-root',{target:'/root',message:'待核对'})
  call(a,50,'send_message','ambiguous',{target:'check',message:'继续'})
  emit(a,52,'response_item',{type:'agent_message',author:'/root/check/sub',recipient:'/root',
    content:[{text:'Message Type: MESSAGE\nPayload:\n待核对'}]})
  const data = project([a,d,b,c],'a')
  assert.deepEqual(data.members.map(m=>m.id), ['a','b','c','d'])
  assert.deepEqual(data.members.map(m=>m.parentId), [undefined,'a','a','b'])
  assert.deepEqual(data.members.map(m=>m.title), ['主代理','校验表格','校验日期','核实来源'])
  assert.equal(data.events.filter(e=>e.type==='failed').length,1)
  assert.equal(data.events.filter(e=>e.type==='spawn').length,3)
  assert.deepEqual(data.events.filter(e=>e.type==='message').map(e=>[e.from,e.to]), [['d','a'],['c','b'],['a',undefined]])
  assert.ok(data.warnings.some(w=>w.includes('接收方')))
  assert.equal(data.turns[0].members,3)
  assert.deepEqual(data, project([d,b,a,c],'a'))
})

test('out of order and late arrival, missing parent is never reparented to root', () => {
  const a=file('a'), b=file('b',5,'a','/root/b'), c=file('c',8,'b','/root/b/c')
  start(a,1)
  out(a,6,'request','{"task_name":"/root/b"}')
  call(a,4,'spawn_agent','request',{task_name:'b',message:'比较资料'})
  done(c,10)
  start(c,9,'c','b','a')
  let data = project([c,a],'a')
  assert.ok(data.warnings.some(w=>w.includes('上级')))
  assert.ok(data.warnings.some(w=>w.includes('成员文件')))
  assert.equal(data.members[1].parentId,'b')
  assert.equal(data.members[1].missing,true)
  start(b,7,'b','a','a')
  data = project([a,b,c],'a')
  assert.deepEqual(data.warnings,[])
  assert.deepEqual(data.members.map(m=>m.id),['a','b','c'])
  assert.equal(data.members[2].runs[0].end,10)
  assert.equal(data.events.find(e=>e.type==='spawn')?.to,'b')
  assert.equal(data.events.filter(e=>e.type==='return').length,0)
  done(b,11)
  assert.equal(project([a,b,c],'a').members[1].runs[0].end,11)
  assert.equal(data.members[1].runs[0].end,undefined)
})

test('replaying an inherited fork omits ancestor tools and copied instructions', () => {
  const a=file('a'), b=file('b',5,'a','/root/b')
  start(a,1)
  emit(b,5,'session_meta',{id:'a'})
  start(b,5,'a')
  call(b,5,'spawn_agent','fork',{task_name:'private',message:'PRIVATE'})
  emit(b,5,'event_msg',{type:'turn_aborted',turn_id:'a'})
  start(b,6,'b','a','a')
  call(b,8,'verify','local',{})
  done(b,10)
  const data=project([b,a],'a')
  assert.equal(data.members[1].runs.length,1)
  assert.equal(data.members[1].runs[0].start,6)
  assert.equal(data.events.filter(e=>e.type==='tool').length,1)
  assert.doesNotMatch(JSON.stringify(data),/private|PRIVATE/)
})

test('completed child can be reactivated by a followup, across root turns and within one turn', () => {
  const a=file('a'), b=file('b',2,'a','/root/b')
  start(a,1,'t1')
  start(b,3,'b1','t1','t1')
  sample(b,4,20,8,5)
  done(b,5,'b1')
  emit(a,6,'response_item',{type:'agent_message',author:'/root/b',content:[{text:'Message Type: FINAL_ANSWER\nPayload:\n核验完成'}]})
  call(a,10,'followup_task','resume',{target:'b',message:'追加核对'})
  start(b,11,'b2','t1','t1')
  sample(b,12,40,16,8)
  done(b,14,'b2')
  done(a,15,'t1')
  start(a,16,'t2')
  call(a,17,'followup_task','more',{target:'b',message:'独立分析'})
  start(b,18,'b3','t2','t2')
  sample(b,19,90,36,12)
  sample(b,20,90,36,12)
  const first=project([a,b],'a','t1')
  assert.equal(first.members[1].runs.length,2)
  assert.equal(first.members[1].usage.at(-1)?.input,40)
  assert.equal(first.events.filter(e=>e.type==='return').length,1)
  assert.equal(first.events.find(e=>e.type==='return')?.time,6)
  assert.equal(first.events.find(e=>e.type==='return')?.text,'核验完成')
  assert.equal(first.events.filter(e=>e.type==='followup').length,1)
  const latest=project([a,b],'a')
  assert.equal(latest.turn,'t2')
  assert.equal(latest.members[1].runs.length,1)
  assert.equal(latest.members[1].runs[0].end,undefined)
  assert.deepEqual(latest.members[1].usage.at(-1),{time:20,input:50,cached:20,output:4,context:12,window:800})
  assert.doesNotMatch(JSON.stringify(latest),/核验完成|追加核对/)
  const all=project([a,b],'a','all')
  assert.equal(all.members[1].runs.length,3)
  assert.equal(all.members[1].usage.at(-1)?.input,90)
  assert.throws(()=>project([a,b],'a','absent'), RangeError)
})

test('usage receipts precede token_count and deduplicate by response, context is not cumulative', () => {
  const a=file('a')
  start(a,1)
  const bill=(time:number,response_id:string,thread_id='a')=>emit(a,time,'token_usage_record',{
    response_id,thread_id,turn_id:'a',usage:{input_tokens:40,cached_input_tokens:22,output_tokens:8}
  })
  bill(2,'aa')
  bill(3,'aa')
  bill(4,'bb','foreign')
  sample(a,5,40,22,8)
  bill(6,'bb')
  sample(a,9,80,44,16)
  const {usage}=project([a],'a').members[0]
  assert.deepEqual(usage,[{time:2,input:40,cached:22,output:8,context:40,window:9000},
    {time:6,input:80,cached:44,output:16,context:40,window:800}])
})

test('missing baseline uses a marked lower bound and ignores hidden payloads', () => {
  const a=file('a')
  a.push('{broken')
  start(a,1,'before')
  done(a,2,'before')
  start(a,3,'after')
  sample(a,4,1234,456,78)
  emit(a,5,'response_item',{type:'reasoning',encrypted_content:'PRIVATE'})
  emit(a,6,'response_item',{type:'message',role:'user',content:[{text:'PRIVATE'}]})
  emit(a,7,'event_msg',{type:'agent_reasoning',text:'PRIVATE'})
  call(a,8,'send_message','x',{target:'other',message:'gAAAA'+'x'.repeat(60)})
  out(a,9,'x','PRIVATE')
  call(a,10,'verify','y',{value:'PRIVATE'})
  const data=project([a],'a')
  assert.equal(data.members[0].partial,true)
  assert.equal(data.members[0].usage[0].input,12)
  assert.ok(data.warnings.some(w=>w.includes('基准')))
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE|gAAAA/)
  assert.equal(data.events.find(e=>e.type==='message')?.text,'正文已加密')
})

test('a late root turn does not borrow children from the previous active task', () => {
  const a=file('a'), b=file('b',12,'a','/root/check')
  start(a,1,'first')
  start(b,13,'child','second','second')
  emit(b,14,'response_item',{type:'message',role:'assistant',content:[{text:'NEXT_TASK'}]})
  assert.doesNotMatch(JSON.stringify(project([a,b],'a','first')), /NEXT_TASK/)
  assert.equal(project([a,b],'a','all').members.length,2)
  done(a,8,'first')
  start(a,10,'second')
  assert.equal(project([a,b],'a','first').members.length,1)
  assert.equal(project([a,b],'a','second').members.length,2)
  assert.deepEqual(project([a,b],'a','second').warnings,[])
})

test('a multi-turn inherited fork does not include previous aborts or inherited task IDs', () => {
  const a=file('a'), b=file('b',10,'a','/root/sub')
  start(a,1,'previous')
  done(a,3,'previous')
  start(a,5,'current')
  emit(b,10,'session_meta',{id:'a'})
  start(b,10,'previous')
  emit(b,11,'event_msg',{type:'turn_aborted',turn_id:'previous'})
  start(b,12,'current')
  call(b,13,'spawn_agent','copy',{task_name:'copy',message:'PRIVATE'})
  emit(b,14,'event_msg',{type:'turn_aborted',turn_id:'current'})
  emit(b,15,'event_msg',{type:'thread_settings_applied',thread_id:'b'})
  start(b,16,'b','current','current')
  const all=project([a,b],'a','all')
  assert.equal(all.members[1].runs.length,1)
  assert.equal(all.members[1].runs[0].start,16)
  assert.doesNotMatch(JSON.stringify(all), /PRIVATE/)
  assert.equal(project([a,b],'a','previous').members.length,1)
})

test('host state and unowned tools between turns do not extend a completed timeline', () => {
  const a=file('a')
  start(a,10,'first')
  call(a,15,'exec','real',{})
  out(a,18,'real','ok')
  done(a,20,'first')
  call(a,400,'untrusted_input','visualization_state_desktop',{})
  out(a,400,'visualization_state_desktop','ignored')
  call(a,401,'other','gap',{})
  out(a,402,'gap','ignored')
  start(a,403,'next')
  call(a,404,'untrusted_input','visualization_state_in_turn',{})
  out(a,404,'visualization_state_in_turn','ignored')
  sample(a,405,9,3,1)
  const first=project([a],'a','first')
  assert.equal(first.end,20)
  assert.equal(first.end,first.members[0].runs[0].end)
  assert.deepEqual(first.events.map(e=>e.tool),['exec'])
  assert.equal(project([a],'a','next').events.length,0)
  assert.equal(project([a],'a','all').events.length,1)
})

test('a successful retry wins a path match over a missing output, even if it arrived later', () => {
  const a=file('a'), b=file('b',9,'a','/root/check')
  start(a,1)
  call(a,4,'spawn_agent','pending',{task_name:'check',message:'未确认'})
  call(a,8,'spawn_agent','confirmed',{task_name:'check',message:'核查表格'})
  out(a,10,'confirmed',{task_name:'/root/check'})
  start(b,11,'b','a','a')
  const data=project([a,b],'a')
  assert.equal(data.members[1].task,'核查表格')
  assert.equal(data.events.filter(e=>e.type==='spawn').length,1)
  assert.equal(data.events.filter(e=>e.type==='tool').length,2)
})

test('a later task can contact a grandchild without importing work from an idle ancestor', () => {
  const a=file('a'), b=file('b',2,'a','/root/b'), c=file('c',4,'b','/root/b/c')
  start(a,1,'first')
  start(b,3,'b','first','first')
  start(c,5,'before','b','first')
  sample(b,8,5,3,2)
  emit(b,8,'response_item',{type:'message',role:'assistant',content:[{text:'OLD_PARENT'}]})
  done(c,11,'before')
  done(b,12)
  done(a,13,'first')
  start(a,20,'next')
  call(a,21,'followup_task','continue',{target:'/root/b/c',message:'继续核查'})
  start(c,22,'after','next','next')
  const data=project([c,a,b],'a')
  assert.deepEqual(data.members.map(m=>m.id),['a','b','c'])
  assert.equal(data.members[1].runs.length,0)
  assert.equal(data.members[1].usage.length,0)
  assert.equal(data.members[2].parentId,'b')
  assert.equal(data.members[2].task,'继续核查')
  assert.doesNotMatch(JSON.stringify(data),/OLD_PARENT/)
  assert.deepEqual(data.warnings,[])
})

test('an early send stays failed when a unique same-turn target appears and a retry succeeds', () => {
  const source=file('origin'), target=file('desk',20,'origin','/root/desk')
  start(source,1,'job')
  const hidden='gAAAA'+'q'.repeat(80)
  call(source,5,'send_message','first',{target:'/root/desk',message:hidden})
  const pending=project([source],'origin').events.find(e=>e.type==='message')!
  assert.equal(pending.status,'pending')
  assert.equal(pending.to,undefined)
  out(source,7,'first','live agent path `/root/desk` not found')
  const failed=project([source],'origin').events.find(e=>e.type==='message')!
  assert.equal(failed.status,'failed')
  assert.equal(failed.to,undefined)
  assert.equal(failed.id,pending.id)
  start(target,21,'child','job','job')
  call(source,26,'send_message','second',{target:'/root/desk',message:hidden})
  out(source,27,'second','')
  const before=project([source,target],'origin')
  const [first,retry]=before.events.filter(e=>e.type==='message')
  assert.equal(first.to,target.id)
  assert.equal(first.id,pending.id)
  assert.equal(first.end,7)
  assert.equal(first.error,true)
  assert.equal(first.failure,'发送时对方尚未启动')
  assert.equal(first.status,'failed')
  assert.equal(retry.status,'ok')
  assert.equal(retry.receivedAt,undefined)
  emit(target,29,'response_item',{type:'agent_message',author:'/root',recipient:'/root/desk',
    content:[{text:'Message Type: MESSAGE\nPayload:\n'},{type:'encrypted_content',encrypted_content:hidden}]})
  const after=project([target,source],'origin')
  const msgs=after.events.filter(e=>e.type==='message')
  assert.equal(msgs.length,2)
  assert.equal(msgs[0].receivedAt,undefined)
  assert.equal(msgs[1].receivedAt,29)
  assert.deepEqual(after.events.map(e=>e.id),before.events.map(e=>e.id))
  assert.equal(new Set(after.events.map(e=>e.id)).size,after.events.length)
  assert.doesNotMatch(JSON.stringify(after), /gAAAA|encrypted_content|[a-f0-9]{64}|live agent path/)
  assert.deepEqual(after.warnings,[])
})

test('an ambiguous path, repeated text or a later unrelated turn cannot establish a receipt', () => {
  const main=file('main'), child=file('first',10,'main','/root/review'), other=file('second',12,'main','/root/review')
  start(main,1,'one')
  call(main,4,'send_message','early',{target:'review',message:'早期任务'})
  out(main,7,'early','live agent path not found')
  start(child,11,'child','one','one')
  start(other,13,'other','one','one')
  for (const [time,id] of [[20,'same1'],[25,'same2']] as const) {
    call(main,time,'send_message',id,{target:'first',message:'同文'})
    out(main,time+1,id,'')
  }
  emit(child,29,'response_item',{type:'agent_message',author:'/root',recipient:'/root/review',
    content:[{text:'Message Type: MESSAGE\nPayload:\n同文'}]})
  call(main,35,'send_message','future',{target:'other',message:'答复'})
  out(main,36,'future','live agent path not found')
  done(main,40,'one')
  start(main,50,'two')
  const future=file('later',60,'main','/root/other')
  start(future,61,'later','two','two')
  const data=project([main,child,other,future],'main','one')
  const msgs=data.events.filter(e=>e.type==='message')
  assert.deepEqual(msgs.map(e=>e.to),[undefined,'first','first',undefined])
  assert.equal(msgs.filter(e=>e.receivedAt).length,0)
  assert.equal(data.members.some(m=>m.id==='later'),false)
})

test('legacy send_input, explicit followup and a late function result preserve identity and status', () => {
  const a=file('a'), b=file('b',2,'a','/root/reviewer')
  start(a,1)
  start(b,3,'b','a','a')
  call(a,4,'send_input','input',{id:'b',message:'校验'})
  out(a,5,'input','{"submission_id":"local"}')
  emit(b,9,'response_item',{type:'agent_message',author:'/root',recipient:'/root/reviewer',
    content:[{text:'Message Type: MESSAGE\nPayload:\n校验'}]})
  done(b,11)
  call(a,12,'followup_task','next',{agent_id:'b',message:'复查'})
  done(a,15)
  const before=project([a,b],'a')
  assert.equal(before.events.find(e=>e.type==='message')?.receivedAt,9)
  const follow=before.events.find(e=>e.type==='followup')!
  assert.equal(follow.status,'unknown')
  out(a,17,'next',{error:{message:'live agent path not found'}})
  const after=project([a,b],'a')
  const updated=after.events.find(e=>e.type==='followup')!
  assert.equal(updated.id,follow.id)
  assert.equal(updated.status,'failed')
  assert.equal(updated.failure,'调用时未找到活跃的目标代理')
  assert.equal(updated.to,'b')
  assert.equal(after.end,15)
})

test('tool activities use fixed Chinese labels without logging commands, private searches, or guesses', () => {
  const root=file('root')
  start(root,1)
  const exec=(time:number, input:string)=>emit(root,time,'response_item',{
    type:'custom_tool_call',call_id:'custom-'+time,name:'exec',input,
  })
  exec(2,'text(await tools.web__run({search_query:[{q:"PRIVATE"}]}))')
  exec(3,'const page = await tools.web__run({ open:[{ref_id:"PRIVATE"}] })')
  exec(4,'text("await tools.web__run({search_query: PRIVATE})")')
  exec(5,'await tools.exec_command({cmd:"PRIVATE"})')
  exec(6,'await tools.one({}); await tools.web__run({search_query:[]})')
  exec(7,'PRIVATE')
  call(root,8,'exec_command','read',{cmd:'cat PRIVATE'})
  call(root,9,'exec_command','multi',{cmd:'cat PRIVATE; echo x'})
  call(root,10,'read_file','plain',{path:'PRIVATE'})
  call(root,11,'custom_unknown','odd',{text:'PRIVATE'})
  emit(root,12,'response_item',{type:'web_search_call',action:{type:'search',query:'PRIVATE'}})
  const snapshot=project([root],'root')
  assert.deepEqual(snapshot.events.map(e=>e.action),[
    '正在搜索网页','正在阅读网页','正在运行工具','正在运行命令','正在运行工具',
    '正在运行工具','正在阅读文件','正在运行命令','正在阅读文件','正在使用工具','正在搜索网页',
  ])
  assert.doesNotMatch(JSON.stringify(snapshot),/PRIVATE|custom-2|search_query|tools\./)
})

test('role nouns and verbs compose short Chinese labels, without inventing work for opaque names', () => {
  const main=file('parent')
  start(main,1)
  const labels=['live_preview','browser_preview','preview_reviewer','energyStorageCheck','handoff_check','opaque_123']
  const children=labels.map((name,i)=>{
    const row=file('member-'+i,10+i,'parent','/root/'+name)
    start(row,20+i,row.id,'parent','parent')
    return row
  })
  emit(children.at(-1)!,30,'response_item',{type:'message',role:'assistant',content:[{text:'我先看一下。'}]})
  const snapshot=project([main,...children],'parent')
  assert.deepEqual(snapshot.members.slice(1).map(m=>m.title),
    ['实时预览','浏览器预览','复核预览','核查储能','核查交接','成员 6'])
})

test('a live non-message tool is pending until its result, a missing result never implies success', () => {
  const main=file('main')
  start(main,1)
  emit(main,5,'response_item',{type:'custom_tool_call',name:'exec',call_id:'fetch',
    input:'text(await tools.web__run({search_query:[{q:"sample"}]}))'})
  const first=project([main],'main').events[0]
  assert.equal(first.action,'正在搜索网页')
  assert.equal(first.status,'pending')
  assert.equal(first.end,undefined)
  emit(main,22,'response_item',{type:'custom_tool_call_output',call_id:'fetch',output:'result'})
  const updated=project([main],'main').events[0]
  assert.equal(updated.id,first.id)
  assert.equal(updated.status,'ok')
  assert.equal(updated.end,22)
  call(main,24,'read_file','read',{})
  out(main,25,'read',{error:'unavailable'})
  emit(main,28,'response_item',{type:'web_search_call',status:'completed',action:{type:'search'}})
  call(main,30,'exec','missing',{})
  done(main,35)
  const rows=project([main],'main').events
  assert.deepEqual(rows.map(e=>[e.status,e.end]),[['ok',22],['failed',25],['ok',28],['unknown',35]])
})

function webRows(cells: string[]) {
  const f=file('sample')
  start(f,1)
  for (const [i,input] of cells.entries()) {
    emit(f,2+i*2,'response_item',{type:'custom_tool_call',name:'exec',call_id:'input'+i,input})
    emit(f,3+i*2,'response_item',{type:'custom_tool_call_output',call_id:'input'+i,output:[
      {type:'input_text',text:'Script completed'},
      {type:'input_text',text:'PRIVATE turn1search1 Script failed'},
    ]})
  }
  const data=project([f],f.id)
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|turn1search1|web__run|search_query/)
  assert.ok(data.events.every(e=>e.status === 'ok'))
  return data.events.map(e=>e.action)
}

test('web actions inspect top-level arguments, including mixed queries and immutable local request objects', () => {
  const lookup='await tools.web__run({search_query:[{q:"PRIVATE"}]})'
  const view='await tools.web__run({open:[{ref_id:"turn1search1"}]})'
  assert.deepEqual(webRows([
    'text(load("x"));let page='+lookup,
    'await tools.exec_command({cmd:"PRIVATE"});text('+lookup+')',
    'text('+lookup+');text(await tools.exec_command({cmd:"PRIVATE"}))',
    'const query={"search_query":[{q:"PRIVATE"}]};await tools.web__run(query)',
    'const query={search_query:items.map(q=>({q}))};await tools.web__run({...query,open:[{ref_id:"PRIVATE"}]})',
    'await tools.web__run({open:[{ref_id:"PRIVATE"}],click:[{}],"search_query":[{q:"PRIVATE"}]})',
    'await tools.web__run({find:[{}],search_query:[{q:"PRIVATE"}]})',
    'await Promise.all([tools.web__run({open:[{}]}),tools.web__run({search_query:[{}]})])',
    view,
    'await tools.web__run({find:[{pattern:"search_query",ref_id:"turn1search1"}]})',
    'await tools.web__run({click:[{}],find:[{}]})',
    'await tools.web__run({open:[{ref_id:"PRIVATE",search_query:[{}]}]})',
    'const query={search_query:[]};delete query.search_query;await tools.web__run(query)',
    'await tools.web__run({search_query:[]})',
    'await tools.web__run({search_query:[],open:[{}]})',
    'const empty=[];await tools.web__run({search_query:empty})',
    'const search_query=[];await tools.web__run({search_query})',
  ]),[
    '正在搜索网页','正在搜索网页','正在搜索网页','正在搜索网页',
    '正在搜索并查看网页','正在搜索并查看网页','正在搜索并查看网页','正在搜索并查看网页',
    '正在阅读网页','正在查找页内内容','正在查看网页并在页内查找','正在阅读网页','正在查阅网络资料',
    '正在查阅网络资料','正在阅读网页','正在查阅网络资料','正在查阅网络资料',
  ])
})

test('stored helper must be explicitly invoked in the same cell; text, comments, dormant branches and regex are inert', () => {
  const invocation='await tools.web__run({search_query:[{q}]})'
  const helper='store("key",`async(q)=>{let result='+invocation+';text(result)}`);'
  const negative=[
    helper, helper+'await eval(load("wrong"))("a")',
    helper+'store("key","PRIVATE");await eval(load("key"))("a")',
    'text("'+invocation+'")','text(`'+invocation+'`)','/* '+invocation+' */','// '+invocation,
    'const f=async()=>'+invocation,'if(false){'+invocation+'}','false && '+invocation,
    'const pattern=/'+invocation+'/g','await tools.exec_command({cmd:"'+invocation+'"})',
    'const x={'+'...x,'.repeat(500)+'};await tools.web__run(x)',
    'const x={'+'...y,'.repeat(300)+'};const y={'+'...x,'.repeat(300)+'};await tools.web__run(x)',
    'await tools.web__run('.repeat(40), '('.repeat(200)+'web__run', 'web__run'.repeat(8000),
  ]
  assert.deepEqual(webRows([
    helper+'await Promise.all(["one","two"].map(q=>eval(load("key"))(q)))',
    helper+'await eval(load("key"))("value")', ...negative,
  ]), ['正在搜索网页','正在搜索网页',...negative.map(()=>'正在运行工具')])
})

test('a failed exec may attempt a search without a successful result', () => {
  const f=file('agent')
  start(f,1)
  emit(f,2,'response_item',{type:'custom_tool_call',name:'exec',call_id:'one',
    input:'text(await tools.web__run({search_query:[{q:"PRIVATE"}]}))'})
  emit(f,3,'response_item',{type:'custom_tool_call_output',call_id:'one',
    output:[{type:'input_text',text:'Script failed'},{type:'input_text',text:'PRIVATE'}]})
  const [e]=project([f],f.id).events
  assert.equal(e.action,'正在搜索网页')
  assert.equal(e.status,'failed')
  assert.equal(e.failure,'脚本执行失败')
  assert.doesNotMatch(JSON.stringify(e),/PRIVATE/)
})

test('structural labels are scoped, distinct, stable under file permutations and replaced on late evidence', () => {
  const root=file('r'), a=file('a',3,'r','/root/zzz'), b=file('b',5,'r','/root/zzz')
  const c=file('c',15,'b','/root/zzz/opaque')
  start(root,1)
  start(a,4,'x','r','r')
  start(b,7,'y','r','r')
  start(c,16,'z','y','r')
  const labels = (files:ZhijianRollout[]) => project(files,'r').members.map(m=>m.title)
  assert.deepEqual(labels([a,c,b,root]),['主代理','成员 1','第 2 组负责人','成员 2.1'])
  assert.deepEqual(labels([root,b,c,a]),labels([c,a,b,root]))
  const before=project([root,a,b,c],'r')
  assert.equal(before.members[2].titles?.[0].title,'成员 2')
  assert.equal(before.members[2].titles?.[1].time,16)
  const opaque='gAAAA'+'q'.repeat(60)
  emit(c,17,'response_item',{type:'agent_message',author:'/root/zzz',recipient:c.id,
    content:[{text:'Message Type: NEW_TASK\nPayload:\n'},{encrypted_content:opaque}]})
  emit(c,18,'response_item',{type:'agent_message',author:'/root',recipient:c.id,
    content:[{text:'Message Type: NEW_TASK\nPayload:\n校对文案'}]})
  assert.equal(labels([c,a,b,root])[3],'成员 2.1')
  emit(c,20,'response_item',{type:'agent_message',author:'b',recipient:c.id,
    content:[{text:'Message Type: NEW_TASK\nPayload:\n核查日期。PRIVATE'}]})
  const after=project([root,a,b,c],'r')
  assert.equal(after.members[3].title,'核查日期')
  assert.equal(after.members[3].titleSource,'assignment')
  assert.equal(after.members[3].titles?.at(-1)?.time,20)
  assert.doesNotMatch(JSON.stringify(after),/PRIVATE|gAAAA/)
})

test('the recorded target thread resolves a reused path without manufacturing a receipt', () => {
  const root=file('r'), a=file('a',3,'r','/root/shared'), b=file('b',4,'r','/root/shared')
  start(root,1)
  start(a,4,'x','r','r')
  start(b,5,'y','r','r')
  call(root,7,'send_message','dispatch',{target:'/root/shared',message:'同文'})
  out(root,9,'dispatch','')
  const message=()=>project([root,a,b],'r').events.find(e=>e.type==='message')!
  assert.equal(message().to,undefined)
  const id = message().id
  const target={type:'SubAgentActivity',kind:'interacted',id:'dispatch',agent_thread_id:b.id,agent_path:b.path}
  emit(root,8,'event_msg',{type:'item_completed',item:target,thread_id:root.id})
  assert.equal(message().to,b.id)
  assert.equal(message().id,id)
  assert.equal(message().receivedAt,undefined)
  const mirror={type:'agent_message',author:root.id,recipient:b.id,content:[{text:'Message Type: MESSAGE\nPayload:\n同文'}]}
  emit(a,11,'response_item',mirror)
  assert.equal(message().receivedAt,undefined)
  emit(b,13,'response_item',mirror)
  emit(b,13,'response_item',mirror)
  assert.equal(message().receivedAt,13)
})

test('identical messages across turns keep their own receiver evidence, even in the combined view', () => {
  const root=file('r'), b=file('b',3,'r','/root/peer')
  for (const [offset,turn] of [[0,'one'],[20,'two']] as const) {
    start(root,offset+1,turn)
    start(b,offset+4,turn+'-child',turn,turn)
    call(root,offset+5,'send_message',turn,{target:'b',message:'核对'})
    out(root,offset+6,turn,'')
    if (offset) emit(b,offset+7,'response_item',{type:'agent_message',author:'/root',recipient:b.path,
      content:[{text:'Message Type: MESSAGE\nPayload:\n核对'}]})
    done(b,offset+8,turn+'-child')
    done(root,offset+9,turn)
  }
  const times=(turn:string)=>project([root,b],'r',turn).events.filter(e=>e.type==='message').map(e=>e.receivedAt)
  assert.deepEqual(times('all'),[undefined,27])
  assert.deepEqual(times('one'),[undefined])
  assert.deepEqual(times('two'),[27])
})

test('only a recorded final answer from the correct thread and run can establish a generation interval', () => {
  const root=file('r')
  start(root,1)
  const item={type:'AgentMessage',phase:'final_answer',content:'PRIVATE'}
  const evidence={type:'item_completed',thread_id:'r',turn_id:'r',started_at_ms:7,completed_at_ms:21,item}
  emit(root,23,'event_msg',{...evidence,turn_id:'other'})
  emit(root,24,'event_msg',{...evidence,thread_id:'other'})
  emit(root,25,'event_msg',{...evidence,started_at_ms:26})
  emit(root,26,'event_msg',{...evidence,item:{...item,phase:'commentary'}})
  const run=()=>project([root],'r').members[0].runs[0]
  assert.equal(run().finalAnswer,undefined)
  emit(root,22,'event_msg',evidence)
  done(root,27)
  assert.deepEqual(run().finalAnswer,{start:7,end:21,recordedAt:22})
  assert.doesNotMatch(JSON.stringify(project([root],'r')),/PRIVATE/)
})
