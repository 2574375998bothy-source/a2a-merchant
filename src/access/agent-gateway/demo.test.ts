import assert from 'node:assert/strict'
import test from 'node:test'
import type { BackhaulManager } from '../../coordination/task-manager/index.ts'
import { DemoVisits } from './demo.ts'

test('demo credentials expire together and workspace capacity is recovered', () => {
  let now = 0, closed = 0
  const create = () => ({ manager: {} as BackhaulManager, close() { closed++ } })
  assert.throws(() => new DemoVisits('http://example.org', create))
  const visits = new DemoVisits('https://example.org', create, () => now)
  const first = visits.start()
  const buyer = 'Bearer ' + first.buyer
  const fleet = 'Bearer ' + first.merchant
  assert.equal(visits.resolve(buyer, false), visits.resolve(fleet, false))
  for (let i = 0; i < 60; i++) visits.resolve(buyer, true)
  assert.throws(() => visits.resolve(fleet, true), { status: 429 })
  for (let i = 1; i < 64; i++) visits.start()
  assert.throws(() => visits.start(), { status: 503 })
  now = 1_800_000
  assert.throws(() => visits.resolve(fleet, false), { status: 401 })
  visits.start()
  assert.equal(closed, 64)
  visits.sweep(true)
  assert.equal(closed, 65)
})
