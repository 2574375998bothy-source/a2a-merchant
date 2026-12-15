import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadShipperScenario } from './index.ts'
import { checkShipperProfile } from './operating-profiles.ts'

function sample(id = 'gala-jan') {
  const read = (file: string) => JSON.parse(readFileSync(
    new URL('../../data/economics/synthetic/shipper-lots/' + id + '/' + file + '.json', import.meta.url), 'utf8'))
  return structuredClone({ scenario: loadShipperScenario(id), facts: read('operations'), policy: read('confirmation') })
}

function run(input: ReturnType<typeof sample>) {
  const { scenario, facts, policy } = input
  const before = structuredClone(input)
  const check = () => checkShipperProfile(scenario, facts, policy)
  try {
    const result = check()
    assert.deepEqual(check(), result)
    return result
  } finally {
    assert.deepEqual(input, before)
  }
}

for (const [id, cartons, net, receipts, fee, budget] of [
  ['gala-jan', 1000, '27675', '32500', '500', '4000'],
  ['gala-feb', 900, '24907.50', '28800', '400', '2900']
] as const) {
  test(id + ' original, operations alone, independent confirmation', () => {
    const full = sample(id)
    const only = structuredClone(full)
    only.policy = undefined
    const raw = structuredClone(only)
    raw.facts = undefined
    const [a, b, c] = [raw, only, full].map(run)
    for (const r of [a, b, c]) {
      const { inputs } = r
      assert.equal(inputs.fulfillment.availableCartons, 1000)
      assert.equal(inputs.evidence.purchasedCartons, cartons)
      assert.equal(inputs.purchase?.unitPaidUsd, '27.675')
      assert.equal(inputs.purchase?.goodsCostUsd.compare(net), 0)
      assert.equal(inputs.sales?.lockedCartons, cartons)
      assert.equal(inputs.sales?.revenueUsd?.compare(receipts), 0)
      assert.equal(inputs.evidence.additionalHandlingCostUsd, fee)
      assert.equal(inputs.policy?.budgetUsd, budget)
      assert.equal(r.openRisk, 'within')
    }
    assert.equal(a.readiness, 'unknown')
    assert.equal(a.inputs.handlingUsd, null)
    assert.equal(b.readiness, 'supported')
    assert.equal(b.inputs.handlingUsd, fee)
    assert.deepEqual(b.inputs.operatingGaps, a.inputs.operatingGaps.filter(x => x !== 'order.additionalHandlingServices'))
    assert.ok(b.inputs.operatingGaps.includes('checks.inventory'))
    assert.deepEqual(b.inputs.permissionGaps, ['mayConfirm', 'confirmLimitUsd'])
    assert.deepEqual(a.inputs.permissionGaps, b.inputs.permissionGaps)
    assert.equal(c.readiness, b.readiness)
    assert.deepEqual(c.inputs.operatingGaps, b.inputs.operatingGaps)
    assert.deepEqual(c.inputs.permissionGaps, id === 'gala-jan' ? [] : ['mayConfirm.denied'])
    assert.equal(c.alternative, id === 'gala-jan' ? 'none' : 'executable')
    assert.equal(c.profitMode, 'hard')
    assert.equal(c.nonRefundableUsd, net)
    assert.equal(full.scenario.authorization.payment.mayAutoPay, false)
    full.scenario.order.market.sale!.usdPerCarton = '999'
    assert.equal(run(full).inputs.sales?.revenueUsd?.compare(receipts), 0)
  })
}

test('release, pickup window, acceptance deadline, temperature and dock are independent', () => {
  for (const [key, value, expected] of [
    ['release', undefined, 'unknown'], ['release', false, 'conflict'], ['releaseCartons', 999, 'conflict'],
    ['releaseFrom', '2024-01-25T13:01:00-08:00', 'conflict'],
    ['acceptUntil', '2024-01-27T09:59:00-08:00', 'conflict'], ['temperatureF', 32, 'conflict'],
    ['guaranteed', false, 'conflict']
  ] as const) {
    const x = sample()
    x.facts[key] = value
    const r = run(x)
    assert.equal(r.readiness, expected, key)
    assert.equal(r.inputs.fulfillment.status, 'sufficient')
    if (key === 'guaranteed') assert.equal(checkShipperProfile(x.scenario, x.facts, x.policy, 'reserved').readiness, 'supported')
  }
  const short = sample()
  short.scenario.operations.inventory.onHandCartons--
  assert.equal(run(short).readiness, 'conflict')
})

test('reject mismatched, late, expired and malformed sources without accepting overrides', () => {
  for (const part of ['facts', 'policy'] as const) {
    for (const [key, value] of Object.entries({ scenarioId: 'gala-feb', shipmentId: 'gala-feb', lotId: 'other',
      synthetic: false, owner: 'other', observedAt: '2024-01-25T08:01:00-08:00', validFrom: '2024-01-25T07:00:00',
      version: '', source: '' })) {
      const x = sample()
      x[part][key] = value
      assert.throws(() => run(x), key)
    }
    const x = sample()
    x[part].validFrom = x.scenario.order.decisionAt
    assert.equal(run(x).readiness, 'supported')
    x[part].validUntil = x.scenario.order.decisionAt
    x[part].validFrom = '2024-01-25T07:00:00-08:00'
    if (part === 'facts') assert.throws(() => run(x))
    else {
      const expired = run(x)
      assert.equal(expired.confirmation, 'expired')
      assert.deepEqual(expired.inputs.permissionGaps, ['mayConfirm', 'confirmLimitUsd'])
      assert.equal(expired.inputs.policy?.budgetUsd, '4000')
    }
  }
  for (const key of ['subject', 'purpose', 'policyId']) {
    const x = sample()
    x.policy[key] = 'other'
    assert.throws(() => run(x))
  }
  const x = sample()
  Object.assign(x.facts, { requestedCartons: 1, unitCostUsd: '1', confirmedNetSaleUsd: '1', readiness: 'conflict' })
  Object.assign(x.policy, { maxAllInFreightUsd: '1', payment: { mayAutoPay: true } })
  assert.deepEqual(run(x), run(sample()))
})

test('reconcile service scope and exact amounts, never infer missing details', () => {
  const x = sample()
  x.facts.fees = undefined
  assert.equal(run(x).inputs.handlingUsd, null)
  for (const item of ['cooling', 'palletizing', 'driverAssist', 'dock', 'sorting']) {
    const y = sample()
    y.facts.fees[1].service = item
    assert.throws(() => run(y))
  }
  const off = sample()
  off.facts.fees[0].usd = '300.01'
  assert.throws(() => run(off), /fees/)
})

test('confirmation evidence can be zero, incomplete, denied or absent regardless of payment', () => {
  const x = sample()
  x.policy.confirmLimitUsd = '0'
  assert.equal(run(x).confirmation, 'complete')
  delete x.policy.confirmLimitUsd
  x.scenario.authorization.payment.automaticLimitUsd = '7000'
  assert.deepEqual(run(x).inputs.permissionGaps, ['confirmLimitUsd'])
  x.policy = undefined
  assert.equal(run(x).confirmation, 'unknown')
  assert.equal(run(sample('gala-feb')).confirmation, 'denied')
})

test('expired or unverified alternative is not a confirmed absence', () => {
  for (const key of ['expiresAt', 'comparable', 'feasible']) {
    const x = sample('gala-feb')
    x.facts.options[0][key] = key === 'expiresAt' ? x.scenario.order.decisionAt : null
    assert.equal(run(x).alternative, 'unknown')
  }
  const x = sample()
  x.facts.options = null
  assert.equal(run(x).alternative, 'unknown')
})

test('two open cartons can be valued while exceeding the separate hard risk limit', () => {
  const x = sample()
  Object.assign(x.scenario.operations.order, { confirmedSaleCartons: 998, confirmedNetSaleUsd: '32435',
    unsoldExpectedNetRevenueUsd: '65' })
  assert.equal(run(x).inputs.sales?.revenueUsd, null)
  x.facts.openSale = { channel: 'synthetic-buyer', cartons: 2, openUnitUsd: '32.50' }
  const r = run(x)
  assert.equal(r.inputs.sales?.revenueUsd?.compare('32500'), 0)
  assert.equal(r.openRisk, 'conflict')
  assert.equal(r.inputs.fulfillment.availableCartons, 1000)
  assert.equal(r.confirmation, 'complete')
})
