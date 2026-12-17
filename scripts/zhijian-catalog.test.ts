import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import { cleanRequest } from './zhijian-catalog'
import { ZhijianHistory } from './zhijian-history'
import { ZhijianClaude } from './zhijian-claude'

function setup(t:TestContext) {
  const home = mkdtempSync(join(tmpdir(),'catalog-'))
  const codex = new ZhijianHistory(join(home,'sessions'))
  const claude = new ZhijianClaude(join(home,'projects'))
  const sessions = join(home,'sessions/2021/01/01')
  const project = join(home,'projects/demo')
  for (const dir of [sessions,project]) mkdirSync(dir,{recursive:true})
  t.after(()=>{codex.dispose();claude.dispose();rmSync(home,{recursive:true,force:true})})
  function put(id:string,body:string,extra = {}) {
    const path = join(sessions,'rollout-'+id+'.jsonl')
    writeFileSync(path,head(id,extra)+body)
    return path
  }
  return {codex,claude,put,project,sessions}
}

const row = (type:string,payload:unknown,ms=0)=>
  JSON.stringify({timestamp:new Date(Date.UTC(2021,0,1)+ms).toISOString(),type,payload})+'\n'
const head = (id:string,extra={})=>row('session_meta',{id,cwd:'/fixtures/Example/Example-Project',...extra})
const start = (id:string,ms:number)=>row('event_msg',{type:'task_started',turn_id:id},ms)
const request = (body:string,ms=0)=>row('response_item',{type:'message',role:'user',content:[{type:'input_text',text:body}]},ms)
async function read(h:ZhijianHistory|ZhijianClaude) {
  for(let i=0;i<40;i++) {
    const rows = await h.catalogList()
    if(!rows.some(r=>r.indexing)) return rows
    await delay(10)
  }
  throw new Error('index did not settle')
}

test('a real user request outranks greetings, background wrappers, pasted artifacts and generic steering', async t=>{
  const {codex,put,sessions} = setup(t)
  const path = put('main',start('greeting',10)+request('你好，在吗？',11)+
    start('report',20)+request('<in-app-browser-context>检查网络</in-app-browser-context>请把报告翻译成英语。',21)+
    start('next',30)+request('帮我排查表格保存失败，先查写入权限。',31)+request('接着做吧。',32))
  put('child',start('notMain',11)+request('请检查文件名。',14),{source:{subagent:{thread_spawn:{parent_thread_id:'main'}}}})
  put('internal','',{thread_source:'guardian_review'})
  symlinkSync(path,join(sessions,'rollout-link.jsonl'))
  const [r] = await read(codex)
  assert.equal((await read(codex)).length,1)
  assert.equal(r.members,2)
  assert.match(r.title!,/报告|翻译/)
  assert.equal(r.safeTitle,'翻译与校对')
  assert.equal(r.safeRecent,'检查写入权限')
  assert.equal(r.project,'Example-Project')
  assert.deepEqual(r.turns?.map(x=>x.id),['greeting','report','next'])
  assert.equal(r.turns?.[0].title,'')
  assert.equal(r.turns?.[2].safeTitle,'排查表格保存')
  assert.doesNotMatch(JSON.stringify(r),/Person|在吗|检查网络|notMain|检查文件名|接着做/)
  assert.doesNotMatch(JSON.stringify(await codex.list()),/报告|Title|Project/)
  assert.deepEqual((await codex.snapshot('main')).turns.map(x=>x.id),r.turns?.map(x=>x.id))
})

test('large inline media, split UTF-8 appends, damaged bills, parallel tabs and replacements stay coherent', async t=>{
  const {codex,put} = setup(t)
  const picture = row('response_item',{type:'message',role:'user',content:[
    {type:'input_text',text:'<image>'},{type:'input_image',image_url:'data:image/png;base64,'+'A'.repeat(1500000)},
    {type:'input_text',text:'</image>'},{type:'input_text',text:'请导出图片。'},
  ]},2)
  const file = put('main',start('one',1)+picture+row('token_usage_record',{turn_id:'missing',usage:{input_tokens:9}},3))
  const [before] = await read(codex)
  assert.equal(before.safeTitle,'图片导出')
  assert.deepEqual(before.turns?.map(t=>t.id),['one'])
  const additional = Buffer.from(start('two',10)+request('请帮我整理课程讲义。',11))
  const cut = additional.indexOf('课')+1
  appendFileSync(file,additional.subarray(0,cut))
  assert.equal((await read(codex))[0].turns?.[1].title,'')
  appendFileSync(file,additional.subarray(cut))
  const [a,b] = await Promise.all([read(codex),read(codex)])
  assert.deepEqual(a,b)
  assert.equal(a[0].title,before.title)
  assert.equal(a[0].turns?.[1].safeTitle,'课程准备')
  assert.deepEqual(a,await read(codex))
  writeFileSync(file,head('main')+start('only',10)+request('请排查视频保存失败。',11))
  const [replaced] = await read(codex)
  assert.equal(replaced.safeTitle,'排查视频保存')
  assert.deepEqual(replaced.turns?.map(t=>t.id),['only'])
})

test('private facets only and no promotion of untrusted or encrypted fields', async t=>{
  const {codex,put} = setup(t)
  put('cold',start('empty',1)+request('gAAAA'+'secret'.repeat(80),2)+request('<task-notification>去检查密钥。</task-notification>',3)+
    row('response_item',{type:'message',role:'user',content:[{type:'output_text',text:'撰写报告'}]},4),{cwd:'/home/demo-user'})
  put('public',start('first',1)+request('<realtime_delegation><input>检查代码</input><transcript_delta>assistant: 处理文件\nuser: 整理会议纪要，代号蓝蜻蜓。</transcript_delta></realtime_delegation>',2))
  const rows = await read(codex)
  const a = rows.find(r=>r.id==='cold')!,b=rows.find(r=>r.id==='public')!
  assert.equal(a.title,undefined)
  assert.equal(a.project,undefined)
  assert.equal(b.safeTitle,'整理会议纪要')
  assert.doesNotMatch(JSON.stringify([b.safeTitle,b.safeRecent,b.keywords,b.turns![0].safeTitle,b.turns![0].keywords]),/蓝蜻蜓|Person|Project|代码|文件/)
  assert.equal(cleanRequest('<voice_input>语音转写： 帮我整理文档</voice_input>'),'帮我整理文档')
  assert.equal(cleanRequest('<relay><note>读取邮件</note></relay>'),'')
  assert.doesNotMatch(cleanRequest('"/fixtures/Example/Sample File.pdf" https://example.org/File user@example.invalid C:\\Test\\File 密钥:TopSecret!'),/File|Person|Sample|example|Secret/)
})

test('a separately delegated root may use only a controlled work category as a fallback',async t=>{
  const {codex,put} = setup(t)
  const work = (phase:string)=>row('response_item',{type:'message',role:'assistant',phase,
    content:[{type:'output_text',text:'我会先检查分工树，代号蓝蜻蜓。'}]},2)
  put('delegate',start('one',1)+work('commentary'),{thread_source:'agent_created_thread'})
  put('regular',start('two',1)+work('commentary'))
  put('answer',start('three',1)+work('final_answer'),{thread_source:'agent_created_thread'})
  const all = await read(codex)
  assert.equal(all.find(r=>r.id==='delegate')?.title,'分工树')
  assert.ok(all.filter(r=>r.id!=='delegate').every(r=>!r.title))
  assert.doesNotMatch(JSON.stringify(all),/蓝蜻蜓|我会/)
})

test('Claude Code preserves whole-session navigation and ignores tool results and automatic context',async t=>{
  const {claude,project} = setup(t)
  const user = (content:unknown,meta={})=>JSON.stringify({type:'user',message:{content},cwd:'/fixtures/Example/Editor',...meta})+'\n'
  const file = join(project,'one.jsonl')
  writeFileSync(file,user('<system-reminder>检查代码。</system-reminder>')+
    user([{type:'tool_result',content:'整理会议纪要。'}])+user('整理讲义。',{isMeta:true})+user('<wake><message>请整理电子表格。</message></wake>'))
  const [r] = await read(claude)
  assert.equal(r.safeTitle,'电子表格')
  assert.equal(r.turns,undefined)
  assert.equal(r.project,'Editor')
  assert.doesNotMatch(JSON.stringify(r),/Person|会议|讲义|检查代码/)
  appendFileSync(file,user('调整演示文稿版式。'))
  const [after] = await read(claude)
  assert.equal(after.title,r.title)
  assert.equal(after.safeRecent,'课件排版')
})


test('a log line is not itself a request, and the secondary topic carries its source turn',async t=>{
  const {codex,put} = setup(t)
  put('main',start('first',1)+request('帮我整理一份课程讲义。',2)+
    start('diagnostic',3)+request('WARN font missing × 87 … ERROR write denied',4)+
    start('real',5)+request('[ERROR] write denied\n表格能预览，点保存才失败。先查写入权限。',6))
  const [summary] = await read(codex)
  assert.equal(summary.turns?.[1].title,'')
  assert.equal(summary.turns?.[1].safeTitle,undefined)
  assert.equal(summary.turns?.[1].keywords,undefined)
  assert.equal(summary.safeRecent,'检查写入权限')
  assert.equal(summary.recentTurnId,'real')
  assert.equal(summary.safeRecentTurnId,'real')
  assert.equal(cleanRequest('ERROR write denied。请检查写入权限。'),'请检查写入权限。')
})

test('an introductory product topic needs two different matching turns before promotion',async t=>{
  const {codex,put}=setup(t)
  const path=put('intro',start('a',0)+request('先了解一下 Codex。',1)+
    start('b',10)+request('改造 Codex 的回放功能',11)+request('改造 Codex 的回放功能',11)+
    start('c',20)+request('优化 Excel 导出',21))
  assert.equal((await read(codex))[0].title,'了解 Codex')
  appendFileSync(path,start('d',30)+request('继续优化 Codex 的搜索',31))
  assert.equal((await read(codex))[0].title,'改造 Codex')
  appendFileSync(path,start('e',40)+request('好的',41)+start('f',50)+request('制作课件',51))
  assert.equal((await read(codex))[0].title,'改造 Codex')
})
