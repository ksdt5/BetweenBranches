import { strict as assert } from 'node:assert'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ZhijianHistory } from './zhijian-history'
import { privateTree } from '../shared/zhijian-private'
import { activity, isCollected } from '../web/components/zhijian/activity'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'zhijian-history-'))
  const base = join(root, 'sessions')
  const history = new ZhijianHistory(base)
  t.after(() => { history.dispose(); rmSync(root, { recursive: true, force: true }) })
  function put(id: string, contents: string, day = '01') {
    const dir = join(base, '2020', '01', day)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'rollout-' + id + '.jsonl')
    writeFileSync(file, contents)
    const stamp = new Date('2020-01-' + day + 'T12:00:00Z')
    utimesSync(file, stamp, stamp)
    return file
  }
  return { history, root, base, put }
}

function line(type: string, payload: Record<string, unknown>, ms = 0) {
  return JSON.stringify({ type, payload, timestamp: new Date(Date.UTC(2020, 0, 1) + ms).toISOString() }) + '\n'
}
function meta(id: string, parent?: string, depth = 1) {
  const spawn = { parent_thread_id: parent, depth, agent_path: '/root/' + id }
  return line('session_meta', { id, cwd: '/unrelated/private-directory',
    source: parent ? { subagent: { thread_spawn: spawn } } : 'vscode' })
}
function start(turn: string, ms = 1) {
  return line('event_msg', { type: 'task_started', turn_id: turn }, ms)
}
function tool(id: number) {
  return line('response_item', { type: 'function_call', name: 'check_数字', arguments: '{}', call_id: 'c' + id }, id + 2)
}

test('turn selection, privacy and incremental writes agree about who still owes a result', async t => {
  const {history,put} = fixture(t)
  const child = (id:string, parent:string, ms:number) => line('event_msg',{
    type:'task_started',turn_id:id,root_turn_id:parent,turn_attribution:{parent_turn_id:parent},
  },ms)
  const done = (turn_id:string, ms:number) => line('event_msg',{type:'task_complete',turn_id},ms)
  const launch = (id:string, ms:number, again=false) => line('response_item',{
    type:'function_call',name:again?'followup_task':'spawn_agent',call_id:id+ms,
    arguments:JSON.stringify(again ? {target:id,message:'核对'} : {task_name:id}),
  },ms)
  const result = (id:string, ms:number, again=false) => line('response_item',{
    type:'function_call_output',call_id:id+ms,output:again?'':{agent_id:id},
  },ms+1)
  const back = (id:string, ms:number) => line('response_item',{
    type:'agent_message',author:'/root/'+id,recipient:'/root',
    content:[{text:'Message Type: FINAL_ANSWER\nPayload:\n核查完毕'}],
  },ms)
  const root = put('root',meta('root')+start('first',1)+launch('b',2)+result('b',2)+back('b',8)+done('first',9)+
    start('second',10)+launch('a',11)+result('a',11)+launch('b',14,true)+result('b',14,true)+back('b',19))
  const a = put('a',meta('a','root')+child('a1','second',13))
  put('b',meta('b','root')+child('b1','first',4)+done('b1',7)+child('b2','second',16)+done('b2',18))
  async function check(turn:string, settled:number, handoffs:number, collected:boolean, at=Infinity) {
    const data = await history.snapshot('root',turn)
    data.runtime = 'codex'
    for (const view of [data,privateTree(data)]) {
      const main = activity(view,at).members.get('root')!
      assert.deepEqual([main.expected,main.settled,main.handoffs,isCollected(main)],[2,settled,handoffs,collected])
    }
  }
  await check('second',1,1,false)
  appendFileSync(a,done('a1',20))
  appendFileSync(root,back('a',21))
  await check('second',2,2,true)
  await check('second',1,1,false,Date.UTC(2020,0,1)+19)
  await check('all',2,3,true)
  appendFileSync(root,launch('pending',22))
  await check('second',2,2,false)
  appendFileSync(root,line('response_item',{
    type:'function_call_output',call_id:'pending22',output:'collab spawn failed: agent thread limit reached',
  },24))
  await check('second',2,2,true)
  await check('second',2,2,false,Date.UTC(2020,0,1)+23)
  await check('second',2,2,true,Date.UTC(2020,0,1)+21)
})

test('index is metadata-only, historical, cwd independent and excludes approval threads and links', async t => {
  const { history, root, base, put } = fixture(t)
  put('a', meta('a') + start('first'))
  put('b', line('session_meta', { id: 'b', base_instructions: 'PRIVATE'.repeat(12000) }) + start('private'), '03')
  put('review', line('session_meta', { id: 'review', parent_thread_id: 'a', thread_source: 'guardian_review',
    source: { subagent: 'guardian_review' } }))
  put('broken', '{"type":"session_meta"')
  writeFileSync(join(root, 'other.jsonl'), meta('leaked'))
  symlinkSync(join(root, 'other.jsonl'), join(base, '2020/01/01/rollout-leaked.jsonl'))
  const list = await history.list()
  assert.deepEqual(list.map(s => s.id), ['b', 'a'])
  assert.doesNotMatch(JSON.stringify(list), /PRIVATE|private|first|review|leaked/)
  assert.deepEqual(await history.list(), list)
  await assert.rejects(history.snapshot('../other.jsonl'), RangeError)
  await assert.rejects(history.snapshot('review'), RangeError)
  await assert.rejects(history.snapshot('a', 'nonexistent'), RangeError)
  const result = await history.snapshot('a')
  assert.equal(result.turn, 'first')
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|private|review|leaked/)
})

test('late ancestor reconnects a nested orphan across dates without ghost sessions', async t => {
  const { history, put } = fixture(t)
  put('g', meta('g', 'c', 2) + start('grandchild', 3), '03')
  put('c', meta('c', 'm') + start('child', 2), '02')
  const [orphan] = await history.list()
  assert.equal(orphan.orphan, true)
  assert.equal(orphan.id, 'c')
  assert.equal(orphan.members, 2)
  assert.ok((await history.snapshot('c', 'all')).warnings.some(s => s.includes('上级')))
  put('m', meta('m') + start('root'))
  const groups = await history.list()
  assert.equal(groups.length, 1)
  assert.equal(groups[0].members, 3)
  assert.equal(groups[0].id, 'm')
  const merged = await history.snapshot('c', 'all')
  assert.equal(merged.id, 'm')
  assert.equal(merged.members.find(m => m.id === 'g')?.parentId, 'c')
  assert.equal(merged.members.find(m => m.id === 'c')?.parentId, 'm')
  assert.equal((await history.snapshot('c', 'child')).id, 'm')
  await assert.rejects(history.snapshot('c', 'nonexistent'), RangeError)
})

test('split UTF-8 appends, concurrent tabs, backfill, truncation and a cold reconnect', async t => {
  const { history, base, put } = fixture(t)
  const file = put('m', meta('m') + start('one'), '02')
  const fragment = Buffer.from(tool(0))
  const cut = fragment.indexOf('数') + 1
  appendFileSync(file, fragment.subarray(0, cut))
  const [before] = await history.list()
  const count = (await history.snapshot('m')).events.filter(e => e.type === 'tool').length
  assert.equal(count, 0)
  appendFileSync(file, fragment.subarray(cut))
  utimesSync(file, new Date(1), new Date(1)) // simulated older timestamp on a backfilled record
  const [after] = await history.list()
  assert.ok(after.updated > before.updated)
  const readers = await Promise.all(Array.from({ length: 6 }, () => history.snapshot('m', 'all')))
  for (const snapshot of readers) {
    const tools = snapshot.events.filter(e => e.type === 'tool')
    assert.equal(tools.length, 1)
    assert.match(tools[0].tool!, /数字/)
  }
  appendFileSync(file, line('event_msg', { type: 'task_complete', turn_id: 'one' }, 5) + start('two', 6))
  assert.equal((await history.snapshot('m')).turn, 'two')
  assert.equal((await history.snapshot('m', 'one')).turn, 'one')
  const fresh = new ZhijianHistory(base)
  t.after(() => fresh.dispose())
  const pick = async (h: ZhijianHistory) => (await h.snapshot('m', 'all')).events
  assert.deepEqual(await pick(history), await pick(fresh))
  writeFileSync(file, meta('m') + start('new'))
  assert.equal((await history.snapshot('m')).turn, 'new')
  assert.equal((await pick(history)).filter(e => e.type === 'tool').length, 0)
  history.dispose()
  await assert.rejects(history.list(), /关闭/)
})

test('history is independent of the 5000-event SSE replay limit', async t => {
  const { history, put } = fixture(t)
  const file = put('m', meta('m') + start('main') + Array.from({ length: 5001 }, (_, i) => tool(i)).join(''))
  assert.equal((await history.snapshot('m')).events.filter(e => e.type === 'tool').length, 5001)
  appendFileSync(file, tool(5001))
  assert.equal((await history.snapshot('m')).events.filter(e => e.type === 'tool').length, 5002)
})
