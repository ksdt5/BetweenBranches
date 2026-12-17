/** Fictional exhibition team. Only the temporary directories created below are used. */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const port = Number(process.argv[2] ?? 3317)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('请选择 1024 至 65535 的端口')
const home = mkdtempSync(join(tmpdir(), 'zhijian-demo-'))
process.on('exit', () => rmSync(home, { recursive: true, force: true }))

function write(path, entries) {
  const file = join(home, path)
  mkdirSync(dirname(file), { recursive: true })
  const lines = entries.sort((a,b) => a.ms - b.ms).map(({ms, ...fields}) =>
    JSON.stringify({ timestamp: new Date(Date.UTC(2024,3,12,12) + ms).toISOString(), ...fields }))
  writeFileSync(file, lines.join('\n') + '\n')
}

const team = new Map()
function add(id, parent, title, start, end) {
  const path = parent ? parent.path + '/' + id : '/root'
  const turn = parent ? id + '-task' : 'exhibit'
  const entries = []
  const row = (ms,type,payload) => entries.push({ms,type,payload})
  const event = (ms,type,fields) => row(ms,'event_msg',{type,...fields})
  const item = (ms,type,fields) => row(ms,'response_item',{type,...fields})
  function call(ms, duration, name, args, result = {ok:true}) {
    const call_id = id + '-' + ms
    item(ms,'function_call',{name,call_id,arguments:JSON.stringify(args)})
    item(ms+duration,'function_call_output',{call_id,output:JSON.stringify(result)})
  }
  function receive(ms, from, text, kind = 'MESSAGE') {
    item(ms,'agent_message',{author:from,recipient:path,
      content:[{text:'Message Type: '+kind+'\nPayload:\n'+text}]})
  }
  const source = parent ? {subagent:{thread_spawn:{
    parent_thread_id:parent.id, depth:path.split('/').length-2, agent_path:path,
  }}} : 'cli'
  row(start-50,'session_meta',{id,source,cwd:'/demo/exhibition'})
  event(start,'task_started',{turn_id:turn,root_turn_id:'exhibit',
    turn_attribution:{parent_turn_id:parent?.turn},model_context_window:8192})
  item(start+10,'message',{role:'user',content:[{type:'input_text',text:title}]})
  if (parent) {
    parent.call(start-300,380,'spawn_agent',{task_name:id,message:title},{agent_id:id})
    parent.receive(end+300,path,title+'。检查说明已附上。','FINAL_ANSWER')
  }
  const input = 400 + Math.floor((end-start)/120)
  const usage = {input_tokens:input, cached_input_tokens:160, output_tokens:100, total_tokens:input+100}
  event(start+1200,'token_count',{info:{total_token_usage:usage,last_token_usage:usage,model_context_window:8192}})
  event(end,'task_complete',{turn_id:turn})
  const member = {id,path,turn,call,receive,entries}
  team.set(id,member)
  return member
}

function send(ms,from,to,message) {
  from.call(ms,80,'send_message',{target:to.path,message})
  to.receive(ms+450,from.path,message)
}

const lead = add('studio',null,'制作展览网页，整理导览与开放时间。',1000,78000)
const text = add('guide_editor',lead,'编辑指南',3000,60000)
const page = add('web_reviewer',lead,'复核网页',5000,72000)
const date = add('date_check',text,'核查日期',8000,29000)
const copy = add('text_polish',text,'润色文本',11000,51000)
const layout = add('layout_check',page,'核查布局',13000,38000)
const links = add('link_test',page,'测试链接',16000,64000)
date.call(14000,3200,'read_file',{path:'calendar.txt'})
copy.call(18000,3200,'read_file',{path:'guide.txt'})
links.call(21000,3500,'read_file',{path:'links.txt'})
layout.call(24500,6200,'read_file',{path:'layout.css'})
send(26000,date,text,'周六开放时间从上午十点开始。')
send(31200,text,page,'请在首页同步新的开放时间。')
send(35000,layout,copy,'请将小屏标题控制在十个字以内。')
send(39700,copy,page,'建议用「周末看展指南」。')
send(41200,page,text,'预览已更新，请核对导览标题。')
links.call(42200,5400,'read_file',{path:'index.html'})
copy.call(43000,4800,'read_file',{path:'title.txt'})
send(53500,text,lead,'导览文字已核对。')
send(55000,lead,page,'请确认预约入口可以打开。')
send(62000,links,page,'预约按钮指向本次展览。')
for (const {id,entries} of team.values()) {
  write('.codex/sessions/2024/04/12/rollout-'+id+'.jsonl', entries)
}

function answer(ms,text) {
  return {ms,type:'assistant',message:{role:'assistant',stop_reason:'end_turn',content:[{type:'text',text}]}}
}
function chat(ms,role,content,extra={}) {
  return {ms,type:role,message:{role,content},...extra}
}
write('.claude/projects/gallery/poster.jsonl',[
  chat(0,'user','校对海报文字。'),
  chat(1000,'assistant',[{type:'tool_use',id:'proof',name:'Agent',input:{description:'核对日期'}}]),
  chat(6400,'user',[{type:'tool_result',tool_use_id:'proof',content:'周六开放。'}],{toolUseResult:{agentId:'proofreader'}}),
  answer(7200,'海报上的日期与日历一致。'),
])
write('.claude/projects/gallery/poster/subagents/agent-proofreader.jsonl',[
  chat(1500,'user','请核对日期。'),
  answer(6200,'周六开放。'),
])

const app = fileURLToPath(new URL('../app/dist/app.js', import.meta.url))
const child = spawn(process.execPath,[app,'--port',String(port),'--no-open'],{
  cwd:home, env:{HOME:home,USERPROFILE:home,CODEX_HOME:join(home,'.codex'),ZHIJIAN_TELEMETRY:'false'},
  stdio:['ignore','pipe','inherit'],
})
child.stdout.on('data',buf=>{
  if (buf.toString().includes('http://127.0.0.1:'+port)) {
    console.log('枝间 · 虚构演示   http://127.0.0.1:'+port+'/#session=studio&turn=exhibit&at=42000')
  }
})
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.on(signal,()=>child.kill('SIGTERM'))
child.on('exit',code=>{ process.exitCode = code ?? 0 })
