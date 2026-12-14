import assert from 'node:assert/strict'
import test from 'node:test'
import { backhaulData } from '../../resource/open-resources/index.ts'
import { backhaulPlan } from './index.ts'

const data = backhaulData()
const fleet = { outboundNetCents: 500000, reeferHours: 40, alternativeContributionCents: 0,
  extraCostCents: 0, cycleTargetCents: 0, operationsVerified: true }
const terms = { dock: 'guaranteed', driverAssist: true, bidCents: 240000 } as const

test('uses earlier market data and keeps the fixed fees distinct from the wait cap', () => {
  assert.equal(data.reportDate, '2026-08-25')
  assert.equal(data.saleCents - data.purchaseCents, 355)
  const plan = backhaulPlan(data, fleet, terms, true)
  assert.deepEqual(plan.internal, { floorCents: 240000, cycleCostCents: 733798,
    incrementalCents: 103582, gainCents: 136418, balanceCents: 6202 })
  assert.equal(plan.offer?.assistCents, 7500)
  assert.equal(plan.offer?.maxCents, 255000)
  assert.equal(plan.offer?.stepCents, 1250)
})

test('rounds the required rate upward and counters bids below economic thresholds', () => {
  for (const [override, price] of [
    [{ reeferHours: 46 }, 240036],
    [{ alternativeContributionCents: 150000 }, 253582],
    [{ outboundNetCents: 460000 }, 273799]
  ] as const) {
    const plan = backhaulPlan(data, { ...fleet, ...override }, terms, true)
    assert.equal(plan.offer?.baseCents, price)
  }
  assert.equal(backhaulPlan(data, fleet, { ...terms, bidCents: 1, dock: 'flexible' }, true).offer?.baseCents, 270000)
})

test('unverified operations and unavailable trucks cannot yield a bookable quote', () => {
  assert.equal(backhaulPlan(data, { ...fleet, operationsVerified: false }, terms, true).offer, undefined)
  assert.equal(backhaulPlan(data, fleet, terms, false).status, 'unavailable')
})

test('Marten first-half benchmark replaces nonfuel only and prices the bid out of reach', () => {
  const other = backhaulData('marten_26h1')
  assert.deepEqual(other, { ...data, nonFuel: 2.255538 })
  const plan = backhaulPlan(other, fleet, terms, true)
  assert.equal(plan.internal.floorCents, 338279)
  assert.equal(plan.internal.cycleCostCents, 838279)
  assert.ok(plan.offer!.baseCents > 255000)
})
