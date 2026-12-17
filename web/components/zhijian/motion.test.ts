import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Member, Snapshot, TreeEvent } from '../../../shared/zhijian'
import { actions, exchanges, SignalClock, enqueue, milestones, prune, type DeliveryPlan } from './motion'
import { atTime, layout, route } from './model'
import { actionLabel } from './semantics'

const send = (id: string, time: number, extra?: Partial<TreeEvent>): TreeEvent =>
  ({ id, time, type: 'message', from: 'a', to: 'b', text: '', status: 'ok', ...extra })
const frame = { at: Infinity, now: 10_000, end: 5600, speed: 1, enabled: true }

test('only confirmed calls and actual replies emit, in completion order', () => {
  const actions = [
    send('later', 30, { end: 190 }),
    send('not verified', 40, { status: 'unknown' }),
    send('not confirmed', 50, { status: undefined }),
    send('pending', 60, { status: 'pending' }),
    send('failure', 70, { status: 'failed' }),
    send('error', 80, { error: true }),
    send('self', 85, { to: 'a' }),
    send('missing person', 90, { to: undefined }),
    send('not a call', 95, { type: 'work' }),
    send('earlier', 100, { type: 'return', status: undefined }),
  ]
  assert.deepEqual(exchanges(actions).map(e => e.time), [100, 190])
})

test('a cold baseline, duplicate polls, backfills, offline and reconnect never replay old activity', () => {
  const c = new SignalClock()
  const messages = [send('first', 9700)]
  const tick = (now: number, enabled = true) => c.advance(exchanges(messages), { ...frame, now, enabled })
  assert.deepEqual(tick(10_000), [])
  messages.push(send('second', 11_000), send('second', 11_000), send('old', 3))
  assert.equal(tick(11_800).length, 1)
  assert.deepEqual(tick(13_600), [])
  assert.deepEqual(tick(15_400, false), [])
  messages.push(send('offline', 16_000))
  assert.deepEqual(tick(17_200), [])
  messages.push(send('after long unchanged poll interval', 101_000))
  assert.equal(tick(102_000).length, 1)
})

test('paused seek, reduced motion, speed limits and delayed last reply', () => {
  const c = new SignalClock()
  const all = exchanges([send('a', 400), send('b', 740), send('c', 755), send('last', 5600, { type: 'return' })])
  const tick = (at: number, now: number, enabled = true) =>
    c.advance(all, { ...frame, at, now, enabled, speed: 16 })
  assert.deepEqual(tick(500, 10_000, false), [])
  assert.deepEqual(tick(500, 10_010), [])
  assert.equal(tick(800, 10_110).length, 1)
  assert.deepEqual(tick(890, 10_210), [])
  assert.deepEqual(tick(2000, 10_310), [])
  assert.equal(tick(5600, 10_610)[0].kind, 'return')
  assert.deepEqual(tick(5600, 10_810), [])
  assert.deepEqual(tick(Infinity, 11_000), [])
  assert.deepEqual(tick(800, 11_020), [])
  assert.deepEqual(tick(0, 11_220), [])
})

function member(id: string, parentId?: string): Member {
  return { id, parentId, title: id, usage: [], runs: [{ start: 10, end: 200 }] }
}
test('tool captions respect intervals, do not guess exec contents and stop after completion', () => {
  const active = (n: number) => new Map([['a', atTime(member('a'), n)]])
  const e = send('one', 50, { type: 'tool', tool: 'exec', end: 150 })
  assert.equal(actions(active(60), [e], 60).size, 0)
  e.action = '正在读取文件'
  assert.equal(actionLabel(actions(active(100), [e], 100).get('a'), 'active'), e.action)
  assert.equal(actions(active(150), [e], 150).size, 0)
  assert.equal(actions(active(100), [e], 100, 400).size, 0)
  e.end = undefined
  e.status = 'pending'
  assert.equal(actionLabel(actions(active(120), [e], 120).get('a'), 'active'), e.action)
  assert.equal(actions(active(210), [e], 210).size, 0)
})

test('parent replies reverse the exact delegation path, peers and cross-level branches stay distinct', () => {
  const data: Snapshot = { id: 'r', turn: 't', start: 0, end: 100, turns: [], events: [], warnings: [],
    members: [member('r'), member('a','r'), member('b','r'), member('c','a'), member('d','b')] }
  const s = layout(data, new Set(), 1000, 690)
  const line = (a: string, b: string) => route(s, s.points.get(a)!, s.points.get(b)!)
  const xy = (d: string) => d.match(/[-\d.]+ [-\d.]+/g)!
  assert.equal(line('a','c').kind, 'direct')
  assert.deepEqual(xy(line('a','c').d), xy(line('c','a').d).reverse())
  assert.deepEqual(xy(line('b','c').d), xy(line('c','b').d).reverse())
  assert.equal(line('a','b').kind, 'peer')
  for (const from of ['b','d','r']) {
    const arc = line(from,'c')
    assert.equal(arc.kind, 'cross')
    assert.doesNotMatch(arc.d, /NaN|undefined/)
  }
})

function snapshot(events: TreeEvent[]): Snapshot {
  return { id: 'a', turn: 't', start: 0, end: 1000, turns: [], warnings: [], events,
    members: [member('a'), member('b', 'a')] }
}
const blank: DeliveryPlan = { letters: [], effects: [] }
const factList = (events: TreeEvent[]) => milestones(snapshot(events), exchanges(events))

test('only actual child starts can animate dispatch, independently of the selected message ledger', () => {
  const real = send('dispatch', 2, { type: 'spawn', status: undefined })
  const missing = send('missing', 3, { type: 'spawn', to: 'absent' })
  const wrongParent = send('not parent', 4, { type: 'spawn', from: 'x' })
  const failed = send('failure', 5, { type: 'spawn', error: true })
  const calls = [real, missing, wrongParent, failed]
  assert.equal(exchanges(calls).length, 0)
  const facts = factList(calls)
  assert.deepEqual(facts.filter(e => e.kind === 'spawn').map(e => e.time), [10])
  const clock = new SignalClock()
  assert.deepEqual(clock.advance(facts, frame), [])
  const start = { ...frame, start: 10, at: 10 }
  const plan = enqueue(blank, clock.advance(facts, start), start)
  assert.equal(plan.letters[0].kind, 'spawn')
  assert.deepEqual(plan.effects.map(e => [e.kind,e.id]), [['send','a'], ['start','b']])
  assert.deepEqual(clock.advance(facts, { ...frame, scope: 'other' }), [])
})

test('no receipt means no recipient pulse, even for a normal send result', () => {
  const events = exchanges([send('ok', 40), send('follow', 65, { type: 'followup' })])
  const plan = enqueue(blank, events, frame)
  assert.deepEqual(plan.letters.map(e => e.leg), ['send','send'])
  assert.ok(plan.effects.every(e => e.id === 'a' && e.kind === 'send'))
  assert.deepEqual(prune(plan, frame.now + 2300), blank)
})

test('a receipt can extend a moving letter or finish a delayed one, without a second send', () => {
  const events = factList([send('delayed', 30, { receivedAt: 105 })])
  const initial = enqueue(blank, [events[0]], { ...frame, at: 30 })
  assert.equal(initial.letters[0].leg, 'send')
  const early = enqueue(initial, [events[1]], { ...frame, now: frame.now + 200, at: 105 })
  assert.equal(early.letters.length, 1)
  assert.equal(early.letters[0].leg, 'full')
  assert.equal(early.letters[0].launch, initial.letters[0].launch)
  assert.deepEqual(early.effects.map(e => e.kind), ['send', 'receive'])
  const late = enqueue(initial, [events[1]], { ...frame, now: frame.now + 1800, at: 105 })
  assert.equal(late.letters[0].leg, 'arrival')
  assert.deepEqual(late.effects.map(e => e.kind), ['receive'])
  const together = enqueue(blank, events.slice(0, 2), frame)
  assert.deepEqual(together.letters.map(e => e.leg), ['full'])
  assert.deepEqual(together.effects.map(e => e.kind), ['send', 'receive'])
})

test('a newly observed receipt on a live poll does not replay the original envelope', () => {
  const c = new SignalClock()
  const event = send('a', 8_500)
  c.advance(factList([event]), frame)
  const next = { ...frame, now: 11_800 }
  const updated = factList([{ ...event, receivedAt: 11_200 }])
  const pending = c.advance(updated, next)
  assert.deepEqual(pending.map(e => e.kind), ['receipt'])
  assert.equal(enqueue(blank, pending, next).letters[0].leg, 'arrival')
  assert.deepEqual(c.advance(updated, { ...frame, now: 13_600 }), [])
})

test('aborted runs never celebrate, while replies use sender to parent order and settle before the end hold', () => {
  const data = snapshot([send('reply', 300, { from: 'b', to: 'a', type: 'return' })])
  data.members[0].runs[0].aborted = true
  const plan = enqueue(blank, milestones(data, exchanges(data.events)), frame)
  assert.deepEqual(plan.effects.map(e => [e.id,e.kind]), [['b','complete'],['b','send'],['a','receive']])
  assert.equal(plan.letters[0].leg, 'full')
  assert.deepEqual(prune(plan, frame.now + 2300), blank)
})

test('a result page acknowledges its parent at arrival, ordinary receipts keep their own treatment', () => {
  const mail = send('letter', 30, { receivedAt: 38 })
  const result = send('report', 56, { from: 'b', to: 'a', type: 'return' })
  const { letters, effects } = enqueue(blank, exchanges([mail, result]), frame)
  const marks = effects.filter(e => e.handoff)
  assert.deepEqual(marks.map(e => [e.id, e.kind]), [['a','receive']])
  assert.equal(letters[1].kind, 'return')
  assert.ok(marks[0].launch >= letters[1].launch + .8 * letters[1].duration)
  assert.ok(marks[0].launch < letters[1].launch + letters[1].duration)
})

test('a corroborated early receipt and a later tool result do not replay the same delivery', () => {
  const source = [send('early',10,{end:55,receivedAt:18})]
  const ledger = exchanges(source)
  assert.equal(ledger[0].time,18)
  assert.equal(ledger[0].receivedAt,18)
  const facts = factList(source).filter(f => f.kind === 'message' || f.kind === 'receipt')
  assert.deepEqual(facts.map(f=>f.time),[18,18])
  assert.equal(enqueue(blank,facts,{...frame,at:18}).letters.length,1)
})
