/** Black-box test of the built, read-only executable. Uses no real account data. */
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { SessionSummary } from '../../shared/zhijian'

const app = join(__dirname, '../dist/app.js')
const access = { 'X-Zhijian': 'zhijian', 'Sec-Fetch-Site': 'same-origin' }
const loopback = '127.0.0.1'

async function launch(home: string) {
  const probe = createServer()
  probe.listen(0, loopback)
  await once(probe, 'listening')
  const address = probe.address()
  assert.ok(address && typeof address !== 'string')
  probe.close()
  await once(probe, 'close')
  const url = 'http://' + loopback + ':' + address.port
  const child = spawn(process.execPath, [app, '--port', String(address.port), '--no-open'], {
    cwd: home, env: { HOME: home, CODEX_HOME: join(home, '.codex'), ZHIJIAN_TELEMETRY: 'false' },
  })
  const exited = once(child, 'exit')
  async function stop() {
    if (child.exitCode !== null || child.signalCode) return
    const deadline = setTimeout(() => child.kill('SIGKILL'), 3000)
    child.kill('SIGTERM')
    try { await exited } finally { clearTimeout(deadline) }
  }
  // Only contact the port once our own child has acknowledged binding it.
  try {
    let output = ''
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Zhijian did not start')), 8000)
      child.stdout.on('data', chunk => {
        output += chunk
        if (output.includes(url)) { clearTimeout(timeout); resolve() }
      })
      child.stderr.on('data', chunk => { output += chunk })
      exited.then(() => { clearTimeout(timeout); reject(new Error(output)) }, reject)
    })
  } catch (error) { await stop(); throw error }
  return { url, stop }
}

async function http(url: string, headers: Record<string, string> = access, method = 'GET') {
  const req = request(url, { headers, method, signal: AbortSignal.timeout(5000) })
  req.end()
  const [res] = await once(req, 'response')
  let body = ''
  res.setEncoding('utf8')
  for await (const part of res) body += part
  return { status: res.statusCode, etag: res.headers.etag, headers: res.headers, body }
}

test('Zhijian build protects and refreshes both tree sources without writing to HOME', {
  skip: !existsSync(app) && 'Run pnpm run build first', timeout: 30000,
}, async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'zhijian-http-')))
  const expected = new Map<string, { contents: string; ctime: number }>()
  function write(name: string, contents: string) {
    const file = join(home, name)
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, contents)
    expected.set(name, { contents: (expected.get(name)?.contents ?? '') + contents, ctime: statSync(file).ctimeMs })
  }
  const jsonl = (record: unknown) => JSON.stringify(record) + '\n'
  const row = (type: string, payload: object) => jsonl({ type, payload, timestamp: '2020-01-01T00:00:00Z' })
  const main = '.codex/sessions/2020/01/01/rollout-main.jsonl'
  write(main, row('session_meta', { id: 'main', cwd: '/elsewhere', base_instructions: 'HIDDEN' }) +
    row('event_msg', { type: 'task_started', turn_id: 'first',model:'confidentialModel' }) +
    row('response_item',{type:'message',role:'assistant',phase:'commentary',
      content:[{type:'output_text',text:'整理《苹果样本》 confidentialWork'}]}))
  write('.codex/sessions/2020/01/02/rollout-child.jsonl', row('session_meta', {
    id: 'child', source: { subagent: { thread_spawn: {
      parent_thread_id: 'main', depth: 1, agent_path:'/root/confidential_reviewer',
    } } },
  }) + row('event_msg', { type: 'task_started', turn_id: 'sub', root_turn_id: 'first' }))
  write('.claude/settings.json', '{"hooks":{"SessionStart":[]}}')
  write('.claude/zhijian/existing.json', '{"existing":true}')
  const project = '.claude/projects/' + home.replace(/[^a-zA-Z0-9]/g, '-') + '-example/'
  const entry = (role: string, content: unknown, time = 0) => jsonl({
    type: role, timestamp: new Date(1700000000000 + time).toISOString(), message: { role, content },
  })
  for (const name of ['a', 'b']) write(project + name + '.jsonl', entry('user', 'HIDDEN'))
  write(project + 'a.jsonl', entry('assistant', [
    {type:'tool_use',id:'call1',name:'Agent',input:{description:'核对日期',prompt:'HIDDEN'}},
  ], 1000))
  write(project + 'a/subagents/agent-c.jsonl', entry('user','HIDDEN',1100))
  write(project + 'a/subagents/agent-c.meta.json', JSON.stringify({toolUseId:'call1',spawnDepth:1}))
  const paths = () => readdirSync(home, { recursive: true, encoding: 'utf8' }).sort()
  const before = paths()
  const directories = before.filter(path => statSync(join(home, path)).isDirectory())
  const stamps = () => [home, ...directories.map(path => join(home, path))].map(path => statSync(path).ctimeMs)
  const beforeStamps = stamps()
  function verifyReadOnly() {
    assert.deepEqual(paths(), before)
    // A discovery file briefly created and unlinked would still change its directory.
    assert.deepEqual(stamps(), beforeStamps)
    for (const [path, { contents, ctime }] of expected) {
      assert.equal(readFileSync(join(home, path), 'utf8'), contents)
      assert.equal(statSync(join(home, path)).ctimeMs, ctime)
    }
  }

  t.after(() => rmSync(home, { recursive: true, force: true }))
  const { url, stop } = await launch(home)
  try {
    const index = url + '/api/sessions'
    const tree = url + '/api/tree/main/first'
    assert.equal((await http(index, {})).status, 403)
    assert.equal((await http(index, { ...access, Host: 'foreign.invalid' })).status, 403)
    assert.equal((await http(index, { ...access, Origin: 'https://foreign.invalid' })).status, 403)
    assert.equal((await http(index, { ...access, 'Sec-Fetch-Site': 'cross-site' })).status, 403)
    assert.equal((await http(index, access, 'POST')).status, 405)
    assert.equal((await http(url + '/events', { Accept:'text/event-stream' })).status, 404)
    for (const route of ['/nested/index.js', '/app.js', '/extra.html']) {
      assert.equal((await http(url + route, {})).status, 404)
    }
    const js = await http(url + '/index.js', {})
    assert.equal(js.status, 200)
    assert.doesNotMatch(js.body, /原图|AgentVisualizer|EventSource|agent-event-batch|requestAnimationFrame\(animate\)/)
    assert.equal((await http(url + '/events', { Accept: 'text/event-stream', Origin: 'https://foreign.invalid' })).status, 403)
    assert.equal((await http(url + '/_instance', {})).status, 404)
    assert.equal((await http(url + '/api/tree/main/missing')).status, 404)
    const list = await http(index)
    assert.equal(list.status, 200)
    assert.equal(list.headers['cache-control'], 'no-store')
    assert.doesNotMatch(list.body, /HIDDEN|elsewhere|first|核对日期/)
    const catalog = JSON.parse(list.body)
    assert.deepEqual(catalog.map((s: { id:string }) => s.id).sort(), ['claude-a','claude-b','main'])
    assert.equal(catalog.find((s: { runtime:string }) => s.runtime === 'codex').members, 2)
    for (const path of ['/api/catalog','/api/catalog/visible']) {
      const address = url + path
      assert.equal((await http(address, {})).status,403)
      assert.equal((await http(address, { ...access, Origin: 'https://foreign.invalid' })).status,403)
      assert.equal((await http(address, { ...access, 'Sec-Fetch-Site':'cross-site' })).status,403)
      assert.equal((await http(address, access, 'POST')).status,405)
      const directory = await http(address)
      assert.equal(directory.status,200)
      assert.equal(directory.headers['cache-control'],'no-store')
      assert.doesNotMatch(directory.body,/HIDDEN|核对日期|\/Users\/|\.jsonl/)
      const entries = JSON.parse(directory.body)
      assert.deepEqual(entries.map((s:{id:string})=>s.id).sort(),['claude-a','claude-b','main'])
      if (path === '/api/catalog') {
        assert.doesNotMatch(directory.body,/elsewhere|"project"|"recent"/)
        for (const row of entries) {
          assert.equal(row.title,row.safeTitle)
          for (const turn of row.turns || []) assert.equal(turn.title,turn.safeTitle ?? '')
        }
      }
      if (directory.etag && !entries.some((s:{indexing?:boolean})=>s.indexing))
        assert.equal((await http(address,{...access,'If-None-Match':directory.etag})).status,304)
    }
    const snapshot = await http(tree, { ...access, Origin: url })
    assert.equal(snapshot.status, 200)
    assert.doesNotMatch(snapshot.body, /HIDDEN|elsewhere|claude/)
    assert.equal(JSON.parse(snapshot.body).members[1].parentId, 'main')
    assert.ok(snapshot.etag)
    const conditional = { ...access, 'If-None-Match': snapshot.etag }
    assert.equal((await http(tree, conditional)).status, 304)
    const restricted = url + '/api/private-tree/main/first'
    const restrictedClaude = url + '/api/private-tree/claude-a/all'
    for (const address of [restricted,restrictedClaude]) {
      assert.equal((await http(address, {})).status,403)
      assert.equal((await http(address, { ...access, Host:'foreign.invalid' })).status,403)
      assert.equal((await http(address, { ...access, Origin:'https://foreign.invalid' })).status,403)
      assert.equal((await http(address, { ...access, 'Sec-Fetch-Site':'cross-site' })).status,403)
      assert.equal((await http(address, access,'POST')).status,405)
    }
    assert.equal((await http(url + '/api/private-tree/main/missing')).status,404)
    assert.equal((await http(restricted+'?mode=visible')).status,404)
    assert.match(snapshot.body,/confidentialWork/)
    const hidden = await http(restricted,conditional)
    assert.equal(hidden.status,200)
    assert.equal(hidden.headers['cache-control'],'no-store')
    assert.doesNotMatch(hidden.body,/confidential|苹果样本|\/root\/|"model":|"task":|"targetPath":/)
    assert.equal(JSON.parse(hidden.body).members[1].parentId,'main')
    assert.ok(hidden.etag)
    const privateConditional = {...access,'If-None-Match':hidden.etag}
    assert.equal((await http(restricted,privateConditional)).status,304)
    verifyReadOnly()
    write(main, row('response_item', { type: 'function_call', name: 'fixtureTool', call_id: 'abc' }))
    const update = await http(tree, conditional)
    assert.equal(update.status, 200)
    assert.notEqual(update.etag, snapshot.etag)
    assert.match(update.body, /fixtureTool/)
    const changed = await http(restricted,privateConditional)
    assert.equal(changed.status,200)
    assert.doesNotMatch(changed.body,/fixtureTool|confidential|苹果样本/)
    const event = (body:string)=>JSON.parse(body).events.find((e:{type:string})=>e.type==='tool')
    assert.equal(event(changed.body).actionCode,'useTool')
    assert.equal(event(changed.body).actionCode,event(update.body).actionCode)
    assert.equal(event(changed.body).id,event(update.body).id)
    assert.equal(event(changed.body).tool,undefined)
    assert.notEqual((await http(index)).etag, list.etag)

    const claude = url + '/api/tree/claude-a/all'
    const previous = await http(claude)
    assert.equal(previous.status, 200)
    assert.doesNotMatch(previous.body, /HIDDEN|fixtureTool|elsewhere|claude-b/)
    const group = JSON.parse(previous.body)
    assert.equal(group.runtime, 'claude')
    assert.equal(group.members.length, 2)
    assert.equal(group.members[1].parentId, 'claude-a')
    assert.equal(group.members[1].usage.length, 0)
    const privateClaude = await http(restrictedClaude)
    assert.equal(privateClaude.status,200)
    assert.match(previous.body,/核对日期/)
    assert.doesNotMatch(privateClaude.body,/HIDDEN|核对日期|Agent|call1/)
    const privateGroup = JSON.parse(privateClaude.body)
    assert.equal(privateGroup.members[1].title,'成员 1')
    assert.equal(privateGroup.members[1].parentId,'claude-a')
    assert.equal(event(privateClaude.body).actionCode,'spawnChild')
    assert.equal(event(privateClaude.body).mirrored,true)
    assert.equal(event(privateClaude.body).coordination,true)
    assert.ok(previous.etag)
    const old = {...access, 'If-None-Match':previous.etag}
    assert.equal((await http(claude, old)).status, 304)
    write(project + 'a.jsonl', entry('user', [
      { type:'tool_result', tool_use_id:'call1', content:'HIDDEN' },
    ], 3000))
    const next = await http(claude, old)
    assert.equal(next.status, 200)
    assert.notEqual(previous.etag, next.etag)
    assert.doesNotMatch(next.body, /HIDDEN|fixtureTool|elsewhere|claude-b/)
    assert.equal(JSON.parse(next.body).events.filter((e: {type:string})=>e.type === 'return').length, 1)
    assert.equal((await http(claude)).body, next.body)
    verifyReadOnly()
  } finally { await stop() }
  verifyReadOnly()
})

test('conditional history polls follow new roots, appends and removals in both sources', {
  skip: !existsSync(app) && 'Run pnpm run build first', timeout: 40000,
}, async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'zhijian-poll-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const { url, stop } = await launch(home)
  try {
    const address = url + '/api/sessions'
    const empty = await http(address)
    assert.deepEqual(JSON.parse(empty.body), [])
    const headers = { ...access, 'If-None-Match': empty.etag! }
    async function until(accept: (rows: SessionSummary[]) => boolean) {
      // Native notifications are asynchronous. Allow a full reconciliation
      // interval if the OS coalesces the notifications for these two roots.
      const deadline = Date.now() + 11000
      do {
        const res = await http(address, headers)
        assert.ok(res.status === 304 || res.status === 200)
        if (res.status === 200) {
          const rows: SessionSummary[] = JSON.parse(res.body)
          if (accept(rows)) {
            headers['If-None-Match'] = res.etag!
            return rows
          }
        }
        await delay(60)
      } while (Date.now() < deadline)
      assert.fail('session list did not reflect the local change')
    }
    const codex = join(home, '.codex/sessions/2025/01/02/rollout-poll.jsonl')
    const claude = join(home, '.claude/projects/project/poll.jsonl')
    mkdirSync(dirname(codex), { recursive: true })
    mkdirSync(dirname(claude), { recursive: true })
    appendFileSync(codex, '{"type":"session_meta","payload":{"id":"poll"}}\n')
    appendFileSync(claude, '{"type":"user","message":{"content":"fixture"}}\n')
    const first = await until(rows => rows.length === 2)
    assert.deepEqual(first.map(r => r.id).sort(), ['claude-poll','poll'])
    const tabs = await Promise.all([http(address, headers), http(address, headers), http(address, headers)])
    assert.ok(tabs.every(tab => tab.status === 304))
    for (const path of [codex, claude]) appendFileSync(path, '{}\n')
    await until(rows => rows.length === 2 && first.every(old =>
      rows.some(row => row.id === old.id && row.updated > old.updated)))
    for (const path of [codex, claude]) rmSync(path)
    await until(rows => rows.length === 0)
    assert.equal((await http(address, headers)).status, 304)
  } finally { await stop() }
})
