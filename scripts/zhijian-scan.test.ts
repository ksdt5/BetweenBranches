import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { DirectoryScan } from './zhijian-scan'

test('only quiet conditional polls reuse a scan and a missed notification has a deadline', async () => {
  let scans = 0, starts = 0, stops = 0, now = 100
  let changed!: () => void, unavailable!: () => void
  const index = new DirectoryScan('synthetic', (_, invalidate, error) => {
    starts++
    changed = invalidate
    unavailable = error
    return () => { stops++ }
  }, () => now)
  const scan = async () => { scans++ }
  await index.refresh(scan,true)
  for (let i=0; i<4; i++) { now+=1800; await index.refresh(scan,true) }
  assert.equal(scans,1)
  now+=1800
  await index.refresh(scan,true)
  assert.equal(scans,2)
  changed()
  changed()
  await index.refresh(scan,true)
  await index.refresh(scan,true)
  assert.equal(scans,3)
  await index.refresh(scan)
  assert.equal(scans,4)
  unavailable()
  await index.refresh(scan,true)
  assert.equal(scans,5)
  assert.equal(starts,2)
  index.dispose()
  assert.equal(stops,2)
})

test('a write during a scan and a failed refresh both force another check', async () => {
  let change!: () => void, scans = 0
  const index = new DirectoryScan('synthetic', (_, invalidate) => {
    change = invalidate
    return () => {}
  })
  const scan = async () => { scans++ }
  await index.refresh(async () => { await scan(); change() })
  await index.refresh(scan,true)
  assert.equal(scans,2)
  await assert.rejects(index.refresh(async () => { throw new Error('read failed') }))
  await index.refresh(scan,true)
  assert.equal(scans,3)
  index.dispose()
})

test('missing directories and unavailable notifications never suppress a scan', async () => {
  let scans = 0, attempts = 0
  const index = new DirectoryScan('synthetic', () => {
    if (++attempts === 1) throw new Error('unsupported')
    if (attempts === 2) return
    return () => {}
  })
  for (let i=0; i<5; i++) await index.refresh(async () => { scans++ },true)
  assert.equal(scans,3)
  index.dispose()
})
