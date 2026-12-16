import assert from 'node:assert/strict'
import test from 'node:test'
import { loadShipperScenario, runEconomicsV1 } from './index.ts'
import { evaluateShipment, loadBudgetEvidence } from './shipment-budget.ts'

const jan = loadShipperScenario('gala-jan')
const feb = loadShipperScenario('gala-feb')
const terms = { dock: 'reserved', driverAssist: false, waitCapCents: 10000 } as const

test('January checks the maximum commitment at the exact independent limit and one cent above', async () => {
  const input = loadBudgetEvidence(jan)
  const at = evaluateShipment(jan, input, { ...terms, baseCents: 300000 })
  assert.equal(at.amountsCents.M, 432500)
  assert.equal(at.enterpriseTotalCents, 382500)
  assert.equal(at.baseLimitCents, 372500)
  assert.equal(at.autoBaseLimitCents, 300000)
  assert.equal(at.autonomousAmount, 'inside')
  assert.equal(at.feesCents.maximum, 310000)
  assert.deepEqual(at.evidence.notApplicable, ['checks.assist'])
  assert.deepEqual(at.evidence.missing, [])
  assert.ok(at.evidence.original.includes('checks.inventory'))
  const over = await runEconomicsV1('gala-jan', ['--waitCapCents=10000', '--baseCents=300001'])
  assert.equal(over.enterpriseAmount, 'inside')
  assert.equal(over.autonomousAmount, 'outside')
  assert.equal(jan.limitCents, 382500)
})

test('February binds both alternative and budget, with no independent confirmation', async () => {
  const r = await runEconomicsV1('gala-feb', ['--waitCapCents=10000', '--baseCents=280000'])
  assert.equal(r.amountsCents.M, 349250)
  assert.equal(r.amountsCents.V, 59250)
  assert.equal(r.enterpriseTotalCents, 290000)
  assert.equal(r.baseLimitCents, 280000)
  assert.equal(r.enterpriseAmount, 'inside')
  assert.deepEqual(r.binding, ['alternative', 'budget'])
  assert.equal(r.confirmation, 'denied')
  assert.equal(r.authorizationStatus, 'forbidden')
  assert.equal(r.autoBaseLimitCents, null)
  assert.equal(feb.limitCents, 290000)
})

test('missing caps, cost details, alternative review or permission never inherit old limits', async () => {
  const pending = await runEconomicsV1('gala-jan', [])
  assert.equal(pending.source, 'awaiting_quote')
  assert.equal(pending.baseLimitCents, null)
  assert.ok(pending.evidence.missing.includes('waitCapCents'))
  const input = loadBudgetEvidence(jan)
  const unknown = evaluateShipment(jan, { ...input, policy: undefined }, terms)
  assert.equal(unknown.autoBaseLimitCents, null)
  assert.equal(unknown.confirmation, 'unknown')
  input.facts!.options = null
  const partial = evaluateShipment(jan, input, terms)
  assert.equal(partial.baseLimitCents, null)
  assert.equal(partial.conditionalBaseCents, 372500)
  assert.equal(partial.assessment, 'conditional')
  input.facts!.fees = undefined
  assert.equal(evaluateShipment(jan, input, terms).amountsCents.M, null)
  input.facts!.fees = [{ service: 'palletizing', scope: 'outbound grade sorting', unit: 'shipment', usd: '500' }]
  assert.throws(() => evaluateShipment(jan, input, terms), /fees/)
})

test('alternative terms recalculate dock costs, hard risks and negative or unbounded limits', () => {
  const input = loadBudgetEvidence(jan)
  const assisted = evaluateShipment(jan, input, { ...terms, dock: 'guaranteed', driverAssist: true, assistCents: 7500 })
  assert.equal(assisted.baseLimitCents, 361500)
  const risky = evaluateShipment(jan, input, { ...terms, waitCapCents: 35001, baseCents: 1 })
  assert.equal(risky.assessment, 'blocked')
  assert.equal(risky.authorizationStatus, 'blocked')
  const incomplete = evaluateShipment(jan, { ...input, checks: undefined }, terms)
  assert.equal(incomplete.authorizationStatus, 'unknown')
  assert.ok(incomplete.evidence.missing.includes('checks.coverage'))
  assert.ok(risky.evidence.conflicts.includes('maxAccessorialsUsd'))
  const changed = structuredClone(jan)
  changed.authorization.minLotProfitUsd = '4325.001'
  assert.equal(evaluateShipment(changed, input, terms).baseLimitCents, -10001)
  input.facts!.profitMode = 'soft'
  const soft = evaluateShipment(changed, input, terms)
  assert.equal(soft.economicStatus, 'unbounded')
  assert.equal(soft.enterpriseTotalCents, 400000)
  input.facts!.release = false
  assert.equal(evaluateShipment(jan, input, terms).assessment, 'blocked')
})

test('offer must match shipment and public fee components and use safe cents', () => {
  const { runId, lane, cargo, cartons } = jan.order
  const offer = { runId, lane, cargo, cartons, currency: 'USD', baseCents: 372501, maxCents: 382501,
    assistCents: 0, waitCapCents: 10000, freeMinutes: 30, stepMinutes: 15, stepCents: 2500 } as const
  const input = loadBudgetEvidence(jan)
  assert.equal(evaluateShipment(jan, input, terms, offer).enterpriseAmount, 'outside')
  for (const patch of [{ maxCents: 382500 }, { runId: 'other' }, { waitCapCents: 0 }, { assistCents: 1 },
    { baseCents: Number.MAX_SAFE_INTEGER }, { baseCents: 1.1 }]) {
    assert.throws(() => evaluateShipment(jan, input, terms, { ...offer, ...patch }))
  }
})
