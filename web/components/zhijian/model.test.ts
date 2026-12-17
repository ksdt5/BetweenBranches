import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Member, Snapshot } from '../../../shared/zhijian'
import { atTime, layout, timeline, totals } from './model'
import { activityBoundaries, summaryTime } from './summary-time'

function person(id: string, parentId?: string): Member {
  return { id, parentId, title: '同名', runs: [], usage: [] }
}
function group(...members: Member[]): Snapshot {
  return { id: 'main', turn: 'round', turns: [], start: 0, end: 100, members, events: [], warnings: [] }
}
test('subtask replay uses half-open working intervals without main or idle gaps', () => {
  const a = person('a', 'main'), b = person('b', 'main')
  a.runs = [{ start: 5, end: 10 }, { start: 20, end: 60, aborted: true }]
  b.runs = [{ start: 10, end: 32 }]
  const t = timeline(group(person('main'), a, b))
  assert.deepEqual([t.start, t.duration, t.peak], [5, 55, 2])
  assert.equal(atTime(a, 10).state, '已完成')
  assert.equal(atTime(a, 59).state, '工作中')
  assert.equal(atTime(a, 60).state, '已中止')
  b.runs[0].end = 20
  assert.equal(timeline(group(a, b)).peak, 1)
  assert.equal(timeline(group(person('main'))).duration, 100)
})
test('a late return extends playback but never adds working time or shifts another event', () => {
  const a = person('a', 'main')
  a.runs = [{ start: 5, end: 10 }]
  const data = group(person('main'), a)
  data.events = [
    { type:'return', from:'a', to:'main', time:21, text:'' },
    { type:'tool', from:'main', time:90, text:'' },
  ]
  const t = timeline(data)
  assert.equal(t.workDuration, 5)
  assert.equal(t.duration, 16)
  assert.deepEqual(t.steps.at(-1), {t:5,n:0})
})
test('only the last available sample counts and context is not a component of usage', () => {
  const a = person('a', 'main')
  a.usage = [{ time: 15, input: 100, cached: 80, output: 2, context: 15 },
             { time: 80, input: 250, cached: 200, output: 24, context: 35 }]
  assert.equal(totals([atTime(a, 14)]).samples, 0)
  assert.equal(totals([atTime(a, 15)]).input, 100)
  const total = totals([atTime(a, Infinity)])
  assert.deepEqual([total.input + total.output, total.cached, total.samples], [274, 200, 2])
})
test('same titles, missing parents and folding do not alter real parentage', () => {
  const data = group(person('main'), person('b', 'main'), person('c', 'main'), person('d', 'b'), person('o', 'absent'))
  const scene = layout(data, new Set(), 1200, 900)
  assert.equal(scene.points.size, 5)
  assert.equal(scene.points.get('d')!.level, 2)
  assert.equal(scene.points.get('o')!.parent, undefined)
  assert.ok(scene.points.get('b')!.x < scene.points.get('c')!.x)
  const folded = layout(data, new Set(['b']), 1200, 900)
  assert.equal(folded.points.has('d'), false)
  assert.equal(folded.points.get('c')!.parent, 'main')
})
test('a ten-way fan fits on a laptop with distinct anchors and no phantom levels', () => {
  const data = group(person('main'), ...Array.from({ length: 10 }, (_, i) => person(String(i), 'main')))
  const scene = layout(data, new Set(), 1280, 480)
  assert.equal(scene.width, 1280)
  const children = [...scene.points.values()].filter(p => p.parent === 'main')
  assert.equal(children.length, 10)
  for (const [index, point] of children.entries()) {
    assert.ok(scene.points.get('main')!.y - point.y > 100)
    if (index > 0) assert.ok(point.x - children[index-1].x > 110)
  }
})
test('compact three-level teams fit phones without overlap while wide teams retain their pitch', () => {
  const data = group(person('main'), person('a','main'), person('b','main'),
    person('c','a'), person('d','a'), person('e','b'), person('f','b'))
  for (const width of [320, 390, 500]) {
    const s = layout(data, new Set(), width, 350)
    assert.ok(s.width * .8 <= width)
    assert.ok(s.height * .8 <= 350)
    assert.ok(s.pitch >= 96)
    assert.ok(s.points.get('a')!.y - s.points.get('c')!.y >= 124)
  }
  data.members.push(person('g','b'))
  assert.ok(layout(data, new Set(), 390, 500).pitch >= 112)
})


test('summary clock advances at evidence boundaries and never uses future results or receipts', () => {
  const data = group(person('main'), person('other', 'main'))
  data.members[1].runs = [{start:2005,end:3214}]
  data.events = [
    {type:'message',time:2105,from:'main',to:'other',text:'',end:2199,receivedAt:2370},
    {type:'return',time:3551,from:'other',to:'main',text:''},
  ]
  const boundary = activityBoundaries(data)
  assert.deepEqual(boundary, [2005,2105,2199,2370,3214,3551])
  for (const t of boundary) {
    assert.equal(summaryTime(boundary, t), t)
    assert.ok(summaryTime(boundary, t-1) < t)
  }
  assert.equal(summaryTime(boundary, Infinity), Infinity)
})

test('a ten-way team fits the available desktop width after opening a member', () => {
  const data = group(person('main'), ...Array.from({ length: 10 }, (_, i) => person(String(i), 'main')))
  const s = layout(data,new Set(),856,490)
  assert.ok(s.width * .86 <= 856)
  assert.ok(s.pitch >= 96)
})
