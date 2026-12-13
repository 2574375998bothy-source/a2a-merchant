import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openDatabase } from '../../resource/memory-logs/index.ts'
import { getCatalog } from '../../resource/open-resources/index.ts'
import { FreshResources } from '../../resource/protected-business-resources/index.ts'
import { assessFresh } from './index.ts'

function warehouse(t: TestContext, variant = 'base') {
  const db = openDatabase(':memory:', 'freshlink')
  t.after(() => db.close())
  const facts = new FreshResources(db)
  facts.initialize(getCatalog(), variant)
  return facts
}

const milk = { sku: 'MILK-001', cases: 6, requestedBy: '07:00' }
const yogurt = { sku: 'YOG-001', cases: 8, requestedBy: '07:00' }
const mix = { ...yogurt, mixBatches: true }
const limit = { ...mix, maxShortCases: 2, minLongDays: 7 }
const noon = { ...limit, requestedBy: '14:00', waiveFee: true }

test('each of 8 stores can quote all 12 catalog items against the baseline warehouse', t => {
  const facts = warehouse(t)
  const stores = facts.storeIds()
  assert.equal(stores.length, 8)
  for (const store of stores) {
    for (const product of getCatalog().products) {
      const demand = { sku: product.sku, cases: 8, requestedBy: '07:00' }
      const { plan } = assessFresh(facts, store, demand, 'standard')
      assert.equal(plan.status, 'awaiting_confirmation', store + ' ' + product.sku)
      assert.equal(plan.offer?.totalSen, 8 * product.unitPriceSen + 1000)
      assert.ok(plan.offer?.lines.every(line => line.daysLeft >= product.standardDaysLeft))
    }
  }
})

test('FreshLink quotes standard oat terms without delegation or resource changes', t => {
  const facts = warehouse(t)
  const before = facts.getInventoryFacts('OAT-001')
  const demand = { sku: 'OAT-001', cases: 8, requestedBy: '06:30' }
  const { plan, candidates } = assessFresh(facts, 'CAFE', demand, 'standard')
  assert.equal(plan.status, 'awaiting_confirmation')
  assert.equal(plan.offer?.totalSen, 31400)
  assert.equal(plan.offer?.arriveBy, '06:05')
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].choice.approvalRequired, false)
  assert.deepEqual(facts.getInventoryFacts('OAT-001'), before)
  assert.equal(assessFresh(facts, 'CAFE', { ...demand, requestedBy: '06:05' }, 'standard').plan.status, 'unavailable')
  assert.throws(() => assessFresh(facts, 'CAFE', { ...demand, sku: 'NONE' }, 'standard'), { code: 'INVALID_SKU' })
})

test('6 milk cases need a dispatcher for the new stop, while 8 cases meet the public threshold', t => {
  const facts = warehouse(t)
  const standard = assessFresh(facts, 'BREAKFAST', milk, 'standard')
  assert.equal(standard.plan.status, 'escalation_suggested')
  assert.equal(standard.plan.estimateSen, 29800)
  assert.equal(standard.plan.offer, undefined)
  assert.equal(standard.plan.enough, true)
  assert.equal(standard.plan.meetsMin, false)
  const byBudget = (budgetSen: number) => assessFresh(facts, 'BREAKFAST', { ...milk, budgetSen }, 'delegated')
  const [{ choice, internal }] = byBudget(40000).candidates
  assert.equal(choice.approvalRequired, true)
  assert.equal(choice.offer.arriveBy, '06:25')
  assert.equal(choice.offer.windowEnd, '06:30')
  assert.equal(choice.offer.totalSen, 29800)
  assert.deepEqual(internal.allocation, [{ batchId: 'M2', cases: 6 }])
  assert.deepEqual(internal.route, { direct: '06:35', after: '06:41', delayMin: 6, slackMin: 4 })
  assert.equal(byBudget(29799).candidates.length, 0)
  assert.equal(byBudget(29800).candidates.length, 1)
  const eight = assessFresh(facts, 'BREAKFAST', { ...milk, cases: 8 }, 'standard')
  assert.equal(eight.plan.status, 'awaiting_confirmation')
  assert.equal(eight.plan.offer?.totalSen, 39400)
})

test('stock, shelf life, vehicle capacity, next-stop deadline and cold chain block an unsafe insertion', t => {
  for (const variant of ['stock-low', 'shelf-life', 'early-full', 'tight-stop']) {
    const result = assessFresh(warehouse(t, variant), 'BREAKFAST', milk, 'delegated')
    assert.equal(result.plan.status, 'unavailable', variant)
    assert.equal(result.candidates.length, 0, variant)
    assert.equal(result.plan.enough, !['stock-low', 'shelf-life'].includes(variant), variant)
  }
  const facts = warehouse(t)
  const delivery = facts.getDeliveryFacts('BREAKFAST')
  delivery.runs.forEach(run => { run.chilled = false })
  t.mock.method(facts, 'getDeliveryFacts', () => delivery)
  assert.equal(assessFresh(facts, 'BREAKFAST', milk, 'delegated').candidates.length, 0)
})

test('yogurt mix responds to changing authority and time limits without reading a private budget', t => {
  const facts = warehouse(t)
  assert.equal(assessFresh(facts, 'MINIMART', yogurt, 'standard').plan.offer?.totalSen, 33000)
  const first = assessFresh(facts, 'MINIMART', mix, 'delegated').candidates
  assert.deepEqual(first.map(c => c.choice.offer.totalSen), [28200, 29400, 30600, 31800, 33000])
  const second = assessFresh(facts, 'MINIMART', limit, 'delegated').candidates[0]
  const third = assessFresh(facts, 'MINIMART', noon, 'delegated').candidates[0]
  assert.equal(second.choice.offer.totalSen, 30600)
  assert.equal(second.choice.canSuggestLater, true)
  assert.equal(third.choice.canSuggestLater, false)
  assert.deepEqual(second.internal.allocation, third.internal.allocation)
  assert.deepEqual(third.choice.offer, {
    lines: [{ cases: 2, daysLeft: 3, unitPriceSen: 2800 }, { cases: 6, daysLeft: 10, unitPriceSen: 4000 }],
    explicitBatchAcceptance: true, feeSen: 0, totalSen: 29600, arriveBy: '13:15'
  })
  assert.equal(second.internal.incrementalCostSen, 1400)
  assert.equal(third.internal.incrementalCostSen, 200)
  assert.equal(third.internal.contributionDeltaSen, 200)
  const one = assessFresh(facts, 'MINIMART', { ...noon, maxShortCases: 1 }, 'delegated')
  assert.equal(one.candidates[0].choice.offer.totalSen, 30800)
  assert.equal(assessFresh(facts, 'MINIMART', { ...noon, minLongDays: 11 }, 'delegated').candidates.length, 0)
})

test('no discount without explicit batch acceptance and an authorized price within limits', t => {
  const facts = warehouse(t)
  for (const rule of [
    { unitPriceSen: 2799, floorSen: 2800, needsExplicitBatchAcceptance: true },
    { unitPriceSen: 4001, floorSen: 2800, needsExplicitBatchAcceptance: true },
    { unitPriceSen: 2800, floorSen: 2800, needsExplicitBatchAcceptance: false },
    null
  ]) {
    const spy = t.mock.method(facts, 'getPricingAuthority', () => rule)
    const options = assessFresh(facts, 'MINIMART', mix, 'delegated').candidates
    assert.equal(options.length, 1)
    assert.equal(options[0].choice.offer.explicitBatchAcceptance, false)
    assert.equal(options[0].choice.offer.totalSen, 33000)
    spy.mock.restore()
  }
})

test('a waiver requires both an eligible later slot and savings at least equal to the fee', t => {
  for (const variant of ['noon-full', 'low-saving']) {
    const facts = warehouse(t, variant)
    assert.equal(assessFresh(facts, 'MINIMART', limit, 'delegated').candidates[0].choice.canSuggestLater, false)
    assert.equal(assessFresh(facts, 'MINIMART', noon, 'delegated').candidates.length, 0)
  }
  const facts = warehouse(t, 'early-full')
  assert.equal(assessFresh(facts, 'MINIMART', limit, 'delegated').candidates.length, 0)
  const late = { ...noon, requestedBy: '13:15' }
  assert.equal(assessFresh(facts, 'MINIMART', late, 'delegated').candidates.length, 0)
  t.mock.method(facts, 'getFulfillmentCosts', (id: string) => ({ incrementalCostSen: id === 'AM-01' ? 1400 : 400 }))
  const eligible = assessFresh(facts, 'MINIMART', noon, 'delegated').candidates[0]
  assert.equal(eligible.internal.contributionDeltaSen, 0)
  assert.equal(eligible.choice.offer.totalSen, 29600)
})

test('Z2 uses its own stop times, incremental costs and earliest eligible batches', t => {
  const facts = warehouse(t)
  const soy = { sku: 'SOY-001', cases: 8, requestedBy: '07:00' }
  const result = assessFresh(facts, 'GROCER', soy, 'standard')
  assert.equal(result.plan.offer?.arriveBy, '06:24')
  assert.equal(result.plan.offer?.totalSen, 26600)
  assert.deepEqual(result.plan.internal?.allocation, [{ batchId: 'S2', cases: 6 }, { batchId: 'S3', cases: 2 }])
  const delegated = assessFresh(facts, 'GROCER', { ...soy, mixBatches: true }, 'delegated')
  assert.equal(delegated.candidates[0].choice.offer.totalSen, 23800)
  assert.equal(delegated.candidates[0].choice.canSuggestLater, false)
  const waived = assessFresh(facts, 'GROCER', { ...soy, requestedBy: '14:00', waiveFee: true }, 'delegated')
  assert.equal(waived.candidates.length, 0)
})
