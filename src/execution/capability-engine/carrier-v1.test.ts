import assert from 'node:assert/strict'
import test from 'node:test'
import { decimal } from '../../resource/open-resources/index.ts'
import { loadCarrierEconomics, loadCarrierScenario } from '../../resource/protected-business-resources/index.ts'
import { assessBackhaul, validateBackhaulQuote, type BackhaulPricing } from './index.ts'
import { economicFloor, priceCarrierRun } from './carrier-v1.ts'

test('3B uses the better of contribution and alternatives, with one final upward rounding', () => {
  const policy = { incrementUsd: '200', cycleProfitUsd: '50', options: ['1100', '1350'] }
  for (const [delta, cycle, expected] of [[1100, 7390, 245000], [1050, 7340, 240000]]) {
    const floor = economicFloor(decimal(delta), decimal(cycle), decimal(5000), decimal(0), policy)
    assert.equal(floor.cents('ceil'), expected)
  }
  assert.equal(economicFloor(decimal(1), decimal('5500.001'), decimal(5000), decimal(0),
    { ...policy, options: [] }).cents('ceil'), 55001)
})

const rates = { centerCents: 335000, lowCents: 290000, discount: 25000, assistCents: 7500 }
const terms = { dock: 'reserved', driverAssist: false, bidCents: 1 } as const

test('separate policy gates, net labor, deductions and empty comparison without wait compensation', () => {
  const input = loadCarrierEconomics(loadCarrierScenario('gala-jan'))
  const price = () => priceCarrierRun(input, terms, rates)
  assert.equal(price().economicCents, 64659)
  assert.equal(price().baseCents, 310000)
  assert.equal(price().authorizedCents, 310000)
  input.policy.discountEnabled = false
  assert.equal(price().baseCents, 64659)
  input.policy.marketLowEnabled = true
  assert.equal(price().baseCents, 290000)
  input.policy.hardFloorUsd = '2910.001'
  assert.equal(price().baseCents, 291001)
  input.costs.backhaulDeductionsUsd = '10'
  assert.equal(price().economicCents, 65659)
  const assist = () => priceCarrierRun(input, { ...terms, driverAssist: true }, rates)
  assert.match(assist().reason!, /履约资料待核/)
  Object.assign(input.run.facts.driver, { canAssist: true })
  assert.equal(assist().economicCents, 65359)
  // In the bundled service the replacement non-fuel line already includes the same $72.
  const bundled = { loadedNonFuelUsd: '1030', waitBurdenUsd: '45', assistAccounting: 'in_costs' } as const
  input.docks.reserved = bundled
  assert.equal(assist().baseCents, undefined)
  input.docks.reserved = { ...bundled, assistedNonFuelUsd: '1102' }
  assert.equal(assist().economicCents, 65359)
  assert.equal(price().economicCents, 65659)
  input.costs.emptyComparable = false
  assert.equal(price().baseCents, undefined)
  input.costs.emptyComparable = true
  input.policy.mayQuote = false
  assert.equal(price().baseCents, undefined)
})

test('V1 alternatives use their own costs, and approval detects a changed ledger even at the same price', () => {
  const v1 = loadCarrierEconomics(loadCarrierScenario('gala-feb'))
  const data: BackhaulPricing = {
    economicsV1: true, ...rates, capCents: 25000, freeMinutes: 120, stepMinutes: 15, stepCents: 1250,
    scenario: { runId: v1.run.terms.runId, cartons: 900, quoteValidMinutes: 15, docks: {
      flexible: { discount: 0, cap: 25000 }, reserved: { discount: 25000, cap: 10000 },
      guaranteed: { discount: 30000, cap: 7500 }
    } }
  }
  const request = { dock: 'flexible', driverAssist: false } as const
  const expiresAt = '2027-01-01T00:00:00Z'
  const assess = (available = true) => assessBackhaul(data, { v1 }, request, available, expiresAt)
  const initial = assess()
  assert.deepEqual(initial.candidates.map(c => c.terms.dock), ['flexible', 'reserved'])
  assert.deepEqual(initial.candidates.map(c => c.internal.floorCents), [139497, 137997])
  assert.equal(assess(false).candidates.length, 0)
  const proposal = { plan: initial.plan, terms: request, expiresAt }
  assert.ok(validateBackhaulQuote(proposal, assess()))
  v1.docks.reserved = { ...v1.docks.reserved!, waitBurdenUsd: '2045' }
  assert.equal(assess().candidates[1].offer.baseCents, 337997)
  v1.docks.reserved = undefined
  assert.equal(assess().candidates.length, 1)
  v1.allocatedOnlyUsd = '690'
  assert.deepEqual(assess().plan.offer, initial.plan.offer)
  assert.throws(() => validateBackhaulQuote(proposal, assess()), /重新询价/)
})
