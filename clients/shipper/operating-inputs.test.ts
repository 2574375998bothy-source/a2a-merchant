import test from 'node:test'
import assert from 'node:assert/strict'
import { loadShipperScenario } from './index.ts'
import { prepareShipperOperatingInputs as prepare } from './operating-inputs.ts'

const jan = loadShipperScenario('gala-jan')
const feb = loadShipperScenario('gala-feb')
const { order, operations: ops, authorization: rules } = jan
const at = order.decisionAt

// The 01 loader rejects incomplete records, short stock and split lots.
// Exercise those boundaries directly, changing only the relevant synthetic fields.
function inspect(changes: Partial<Parameters<typeof prepare>[1]> = {}) {
  return prepare(order, { ...ops, ...changes }, rules, at)
}

test('legacy limits stay in the loader, separate from approved operating budgets', () => {
  assert.equal(jan.limitCents, 382500)
  assert.equal(feb.limitCents, 290000)
  assert.equal(inspect().policy?.budgetUsd, '4000')
  assert.equal(prepare(feb.order, feb.operations, feb.authorization, feb.order.decisionAt).policy?.budgetUsd, '2900')
})

test('January has 1050 - 30 - 20 = 1000 cartons, independently of sales commitments', () => {
  const result = inspect()
  assert.deepEqual(result.fulfillment, { status: 'sufficient', availableCartons: 1000, shortfallCartons: 0 })
  assert.equal(result.evidence.lotId, 'gala-jan-lot')
  assert.equal(result.evidence.warehouseId, 'synthetic-wa')
  assert.equal(result.evidence.observedAt, ops.observedAt)
  assert.equal(result.purchase?.unitPaidUsd, '27.675')
  assert.equal(result.purchase?.goodsCostUsd.compare('27675'), 0)
  assert.equal(result.sales?.lockedCartons, 1000)
  assert.equal(result.sales?.openCartons, 0)
  assert.equal(result.sales?.revenueUsd?.compare('32500'), 0)
  assert.ok(!result.operatingGaps.includes('openUnitUsd'))
  for (const gap of ['checks.inventory', 'checks.temperature', 'checks.deadline', 'dockCostUsd', 'options', 'profitMode']) {
    assert.ok(result.operatingGaps.includes(gap), gap)
  }
})

test('February ships 900 from 1000 available and reconciles only its own purchase', () => {
  const result = prepare(feb.order, feb.operations, feb.authorization, feb.order.decisionAt)
  assert.equal(result.fulfillment.status, 'sufficient')
  assert.equal(result.fulfillment.availableCartons, 1000)
  assert.equal(result.purchase?.goodsCostUsd.compare('24907.5'), 0)
  assert.equal(result.sales?.lockedCartons, 900)
  assert.equal(result.sales?.revenueUsd?.compare('28800'), 0)
  assert.equal(result.evidence.additionalHandlingCostUsd, '400')
})

test('one carton short is infeasible, missing inventory or ownership records are unknown', () => {
  const short = inspect({ inventory: { ...ops.inventory, onHandCartons: 1049 } })
  assert.deepEqual(short.fulfillment, { status: 'infeasible', availableCartons: 999, shortfallCartons: 1 })
  for (const changes of [{ inventory: undefined }, { purchase: undefined },
    { inventory: { ...ops.inventory, reservedCartons: undefined } }]) {
    const result = inspect(changes)
    assert.equal(result.fulfillment.status, 'unknown')
    assert.ok(result.operatingGaps.some(key => /^(inventory|purchase)\b/.test(key)))
  }
})

test('conflicting scenario, shipment, lot or plan is invalid, not an inventory shortfall', () => {
  assert.throws(() => inspect({ scenarioId: 'gala-feb' }), /scenarioId/)
  assert.throws(() => prepare(order, ops, feb.authorization, at), /scenarioId/)
  assert.throws(() => inspect({ order: { ...ops.order, shipmentId: 'gala-feb' } }), /shipmentId/)
  assert.throws(() => inspect({ purchase: { ...ops.purchase, lotId: 'other' } }), /lotId/)
  assert.throws(() => inspect({ order: { ...ops.order, lotId: 'other' } }), /lotId/)
  assert.throws(() => inspect({ order: { ...ops.order, requestedCartons: 999 } }), /requestedCartons/)
})

test('counts must be safe integers and deductions must fit distinct parts of stock', () => {
  for (const bad of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => inspect({ inventory: { ...ops.inventory, reservedCartons: bad } }))
    assert.throws(() => inspect({ inventory: { ...ops.inventory, unusableUnreservedCartons: bad } }))
    assert.throws(() => inspect({ order: { ...ops.order, confirmedSaleCartons: bad } }))
  }
  assert.throws(() => inspect({ inventory: { ...ops.inventory, unusableUnreservedCartons: 1021 } }), /inventory/)
})

test('only current evidence can establish a shortage, with inclusive start and exclusive end', () => {
  assert.equal(inspect({ validFrom: at, observedAt: at }).fulfillment.status, 'sufficient')
  const stale = inspect({ validUntil: '2024-01-25T16:00:00Z', inventory: { ...ops.inventory, onHandCartons: 999 } })
  assert.equal(stale.fulfillment.status, 'unknown')
  assert.equal(stale.fulfillment.availableCartons, null)
  assert.equal(stale.sales, null)
  assert.ok(stale.operatingGaps.includes('operations.validity'))
  assert.equal(inspect({ observedAt: '2024-01-25T16:00:01Z' }).fulfillment.status, 'unknown')
  assert.equal(prepare({ ...order, validUntil: at }, ops, rules, at).fulfillment.status, 'unknown')
  assert.throws(() => prepare(order, ops, rules, '2024-01-25T08:00:00'))
  assert.throws(() => inspect({ validUntil: ops.validFrom }))
})

test('invoice must match the exact whole purchase, with no guessed allocation or missing unit cost', () => {
  assert.throws(() => inspect({ purchase: { ...ops.purchase, netGoodsCostUsd: '27675.001' } }), /netGoodsCostUsd/)
  const split = inspect({ purchase: { ...ops.purchase, purchasedCartons: 1100, netGoodsCostUsd: '30442.50' } })
  assert.equal(split.purchase, null)
  assert.ok(split.operatingGaps.includes('purchase.allocation'))
  assert.notEqual(split.fulfillment.status, 'infeasible')
  const missing = inspect({ purchase: { ...ops.purchase, unitCostUsd: undefined } })
  assert.equal(missing.purchase, null)
  assert.ok(missing.operatingGaps.includes('purchase.unitCostUsd'))
  assert.equal(missing.fulfillment.status, 'sufficient')
})

test('fully locked receipts ignore market prices and do not need an open group', () => {
  const changed = structuredClone(order)
  assert.ok(changed.market.sale)
  changed.market.sale.usdPerCarton = '999.99'
  const result = prepare(changed, ops, rules, at)
  assert.equal(result.sales?.revenueUsd?.compare('32500'), 0)
  assert.equal(inspect({ order: { ...ops.order, unsoldExpectedNetRevenueUsd: undefined } }).sales?.revenueUsd?.compare('32500'), 0)
  assert.throws(() => inspect({ order: { ...ops.order, unsoldExpectedNetRevenueUsd: '0.001' } }))
  assert.throws(() => inspect({ order: { ...ops.order, confirmedSaleCartons: 0 } }))
  assert.throws(() => inspect({ order: { ...ops.order, confirmedSaleCartons: 1001 } }), /confirmedSaleCartons/)
})

test('partial sales keep the unsold total for reconciliation and require an independent net unit price', () => {
  const sales = { ...ops.order, confirmedSaleCartons: 997, confirmedNetSaleUsd: '30000.001',
    unsoldExpectedNetRevenueUsd: '83.025' }
  const pending = inspect({ order: sales })
  assert.equal(pending.fulfillment.availableCartons, 1000)
  assert.equal(pending.sales?.lockedNetUsd, '30000.001')
  assert.equal(pending.sales?.openCartons, 3)
  assert.equal(pending.evidence.unsoldExpectedNetRevenueUsd, '83.025')
  assert.equal(pending.sales?.revenueUsd, null)
  assert.ok(pending.operatingGaps.includes('openUnitUsd'))
  const checked = inspect({ order: { ...sales, openUnitUsd: '27.675' } })
  assert.equal(checked.sales?.openNetUsd?.compare('83.025'), 0)
  assert.equal(checked.sales?.revenueUsd?.compare('30083.026'), 0)
  assert.throws(() => inspect({ order: { ...sales, openUnitUsd: '83.025' } }), /unsoldExpectedNetRevenueUsd/)
})

test('unknown locked proceeds stay missing, zero locked cartons have no locked proceeds', () => {
  const missing = inspect({ order: { ...ops.order, confirmedNetSaleUsd: undefined } })
  assert.equal(missing.sales?.revenueUsd, null)
  assert.ok(missing.operatingGaps.includes('order.confirmedNetSaleUsd'))
  const unlocked = inspect({ order: { ...ops.order, confirmedSaleCartons: 0, confirmedNetSaleUsd: undefined,
    unsoldExpectedNetRevenueUsd: '27675', openUnitUsd: '27.675' } })
  assert.equal(unlocked.sales?.revenueUsd?.compare('27675'), 0)
})

test('included cooling and palletizing cannot be billed again under additional handling', () => {
  const result = inspect()
  assert.deepEqual(result.evidence.includedServices, ['cooling', 'palletizing'])
  assert.equal(result.evidence.additionalHandlingCostUsd, '500')
  assert.equal(result.handlingUsd, null)
  assert.ok(result.operatingGaps.includes('order.additionalHandlingServices'))
  for (const item of ['cooling', 'palletizing']) {
    assert.throws(() => inspect({ order: { ...ops.order, additionalHandlingServices: [item] } }), /additionalHandlingServices/)
  }
  assert.throws(() => inspect({ purchase: { ...ops.purchase, includedServices: ['cooling', 'cooling'] } }))
  assert.throws(() => inspect({ order: { ...ops.order, additionalHandlingCostUsd: '-1' } }))
  assert.equal(inspect({ order: { ...ops.order, additionalHandlingServices: ['rewrapping'] } }).handlingUsd, '500')
  assert.equal(inspect({ order: { ...ops.order, additionalHandlingCostUsd: '0' } }).handlingUsd, '0')
})

test('payment never authorizes confirmation, and absent or stale policy cannot change stock or receipts', () => {
  const reference = inspect()
  const changed = structuredClone(rules)
  changed.payment.automaticLimitUsd = '9000'
  for (const authorization of [changed, undefined, { ...rules, validUntil: at }]) {
    const result = prepare(order, ops, authorization, at)
    assert.deepEqual(result.fulfillment, reference.fulfillment)
    assert.equal(result.sales?.revenueUsd?.compare('32500'), 0)
    assert.ok(result.permissionGaps.includes('mayConfirm'))
    assert.ok(result.permissionGaps.includes('confirmLimitUsd'))
    if (authorization !== changed) {
      assert.equal(result.policy, null)
      assert.ok(result.operatingGaps.includes('budgetUsd'))
    }
    assert.doesNotMatch(JSON.stringify(result), /"confirmLimitUsd":|mayAutoPay|automaticLimitUsd|limitCents/)
  }
})

test('independent confirmation evidence changes only permission gaps', () => {
  const reference = inspect()
  const permitted = { ...rules, mayConfirm: true, confirmLimitUsd: '1500' }
  const complete = prepare(order, ops, permitted, at)
  const incomplete = prepare(order, ops, { ...rules, mayConfirm: true }, at)
  assert.deepEqual(complete.permissionGaps, [])
  assert.deepEqual(incomplete.permissionGaps, ['confirmLimitUsd'])
  for (const result of [complete, incomplete]) {
    assert.deepEqual(result.fulfillment, reference.fulfillment)
    assert.deepEqual(result.operatingGaps, reference.operatingGaps)
    assert.deepEqual(result.policy, reference.policy)
    assert.equal(result.sales?.revenueUsd?.compare('32500'), 0)
    assert.doesNotMatch(JSON.stringify(result), /"confirmLimitUsd":|1500/)
  }
  const expired = prepare(order, ops, { ...permitted, validUntil: at }, at)
  assert.deepEqual(expired.permissionGaps, reference.permissionGaps)
})

test('short purchase documentation cannot prove a stock shortage or supply the full cost', () => {
  const result = inspect({ purchase: { ...ops.purchase, purchasedCartons: 999, netGoodsCostUsd: '27647.325' } })
  assert.equal(result.fulfillment.status, 'unknown')
  assert.equal(result.fulfillment.availableCartons, 1000)
  assert.equal(result.purchase, null)
  assert.ok(result.operatingGaps.includes('purchase.coverage'))
})

test('missing coverage cannot clear a positive handling charge and malformed amounts are rejected', () => {
  const missing = inspect({ purchase: { ...ops.purchase, includedServices: undefined },
    order: { ...ops.order, additionalHandlingServices: ['rewrapping'] } })
  assert.equal(missing.handlingUsd, null)
  assert.ok(missing.operatingGaps.includes('purchase.includedServices'))
  assert.throws(() => inspect({ order: { ...ops.order, confirmedNetSaleUsd: '3e4' } }))
  assert.throws(() => inspect({ order: { ...ops.order, confirmedSaleCartons: 999, openUnitUsd: '1',
    confirmedNetSaleUsd: '90071992547409.91', unsoldExpectedNetRevenueUsd: '1' } }), /范围/)
})

test('no input mutations, raw records or shared service arrays in the local projection', () => {
  const input = structuredClone(jan)
  const inventory = { ...input.operations.inventory, privateNote: 'unrelated' }
  const result = prepare(input.order, { ...input.operations, inventory }, input.authorization, at)
  assert.deepEqual(input, jan)
  assert.deepEqual(inventory, { ...ops.inventory, privateNote: 'unrelated' })
  assert.notEqual(result.evidence.includedServices, input.operations.purchase.includedServices)
  assert.doesNotMatch(JSON.stringify(result), /privateNote|unrelated|market|payment|approverRole|risk|limitCents/)
})
