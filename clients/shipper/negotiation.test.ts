import assert from 'node:assert/strict'
import test from 'node:test'
import type { BackhaulOffer, BackhaulTask, BackhaulTerms } from '../../src/contracts.ts'
import { assessConfirmation, simulatedConfirmation } from './confirmation.ts'
import { loadShipperScenario } from './index.ts'
import { loadBudgetEvidence } from './shipment-budget.ts'
import { openNegotiation, rankQuotes, shipperStep, termsKey } from './negotiation.ts'

const now = Date.parse('2026-12-16T01:00:00Z')
const scenario = loadShipperScenario('gala-jan')
const policy = simulatedConfirmation(scenario, now)
const { runId, lane, cargo, cartons } = scenario.order
function input() {
  return { scenario: structuredClone(scenario), evidence: loadBudgetEvidence(scenario), policy, now,
    session: openNegotiation(now, { maxRounds: 4, timeoutMs: 60000 }) }
}

// Synthetic amounts test preferences only. These objects never go to a server.
function quote(dock: BackhaulTerms['dock'], baseCents: number, waitCapCents: number) {
  const offer: BackhaulOffer = { runId, lane, cargo, cartons, currency: 'USD', baseCents, assistCents: 0,
    waitCapCents, maxCents: baseCents + waitCapCents, freeMinutes: 120, stepMinutes: 15, stepCents: 1250 }
  return { terms: { dock, driverAssist: false }, offer }
}
function task(dock: BackhaulTerms['dock'] = 'reserved'): BackhaulTask {
  return { ...quote(dock, 335000, 10000), id: 'task', roomId: 'room', version: 1, status: 'awaiting_approval',
    reason: '', updatedAt: new Date(now).toISOString(), expiresAt: new Date(now + 900000).toISOString(),
    availableActions: ['revise', 'cancel'], events: [] }
}

test('synthetic preference changes with K alone, using F+A+W for eligibility and adding K once for ranking', () => {
  const { evidence } = input()
  const docks = evidence.facts!.dockCostUsd as Record<string, string>
  const choices = [quote('reserved', 252500, 10000), quote('guaranteed', 247500, 7500)]
  const compare = () => rankQuotes(scenario, evidence, choices).map(x => [x.terms.dock, x.burdenCents])
  docks.guaranteed = '100'
  assert.deepEqual(compare(), [['reserved', 262500], ['guaranteed', 265000]])
  docks.guaranteed = '30'
  assert.deepEqual(compare(), [['guaranteed', 258000], ['reserved', 262500]])
  choices.reverse()
  assert.deepEqual(compare(), [['guaranteed', 258000], ['reserved', 262500]])
  const limited = structuredClone(scenario)
  limited.authorization.maxAllInFreightUsd = '2550'
  assert.equal(rankQuotes(limited, evidence, choices)[0].burdenCents, 258000)
})

test('only proven services may be requested, unknown charges or risk never become zero', () => {
  const x = input()
  assert.deepEqual(shipperStep(x).terms, { dock: 'reserved', driverAssist: false })
  x.evidence.facts!.reserved = false
  x.evidence.facts!.guaranteed = false
  assert.equal(shipperStep(x).reason, 'needs_evidence')
  x.evidence.checks = undefined
  assert.equal(shipperStep(x).action, 'stop')
  const bad = task()
  bad.offer!.maxCents++
  assert.equal(shipperStep({ ...input(), task: bad }).reason, 'needs_evidence')
})

test('synthetic dock exchange adopts complete terms only after comparing feasible offers', () => {
  const x = input()
  Object.assign(x.evidence.facts!, { flexible: true })
  Object.assign(x.evidence.facts!.dockCostUsd as object, { flexible: '0' })
  const current = task('flexible')
  const next = quote('reserved', 310000, 10000)
  const terms = { ...next.terms, bidCents: next.offer.baseCents }
  current.advice = { action: 'alternative', message: 'synthetic', suggestion: {
    requiresRevision: true, terms, offer: next.offer } }
  const decide = () => shipperStep({ ...x, task: current })
  assert.equal(decide().action, 'revise')
  assert.deepEqual(decide().terms, terms)
  // A person may already have selected the current, affordable terms via 04B.
  const reviewed = assessConfirmation(current, x.scenario, x.evidence, policy, now)
  assert.ok(reviewed.state === 'awaiting_shipper')
  const pending = shipperStep({ ...x, task: current, prior: {
    ...reviewed, subject: policy.reviewer!, source: 'human', decision: 'approve', revision: 1
  } })
  assert.deepEqual(pending, { action: 'wait', reason: 'awaiting_fleet' })
  x.evidence.facts!.reserved = false
  assert.equal(decide().reason, 'awaiting_shipper')
  current.availableActions = []
  assert.notEqual(decide().action, 'revise')
})

test('a market bid requires an affordable basis, repeated content and polls cannot prolong negotiation', () => {
  const x = input()
  x.scenario.authorization.maxAllInFreightUsd = '3150'
  const current = task()
  const decide = () => shipperStep({ ...x, task: current })
  const step = decide()
  assert.equal(step.action, 'revise')
  assert.deepEqual(step.terms, { ...current.terms, bidCents: 300000 })
  const seen = { version: current.version, terms: step.terms!, maxCents: 345000, baseCents: 335000 }
  current.history = [seen]
  current.version = 19
  assert.equal(decide().reason, 'no_improvement')
  current.history = []
  x.session.sent.add(termsKey(step.terms!))
  assert.equal(decide().reason, 'no_improvement')
  current.status = 'planning'
  assert.equal(decide().action, 'wait')
  assert.equal(decide().action, 'wait')
  assert.equal(x.session.sent.size, 1)
  current.status = 'awaiting_approval'
  x.session.sent.clear()
  delete x.scenario.order.market.freight
  assert.equal(decide().reason, 'needs_evidence')
})

test('deadlines, action permissions, human waits and terminal states stop autonomous writes', () => {
  const x = input(), current = task()
  const decide = () => shipperStep({ ...x, task: current })
  current.advice = { action: 'accept', message: 'synthetic' }
  assert.equal(decide().reason, 'awaiting_shipper')
  current.status = 'declined'
  assert.equal(decide().reason, 'declined')
  current.status = 'completed'
  assert.equal(decide().reason, 'completed')
  current.status = 'awaiting_approval'
  x.scenario.authorization.maxAllInFreightUsd = '3150'
  current.availableActions = []
  assert.equal(decide().action, 'stop')
  current.availableActions = ['revise', 'cancel']
  x.session = openNegotiation(now, { maxRounds: 1, timeoutMs: 60000 })
  x.session.sent.add(termsKey(current.terms))
  assert.equal(decide().reason, 'round_limit')
  x.now += 60000
  assert.equal(decide().reason, 'time_limit')
  assert.throws(() => openNegotiation(now, { maxRounds: 0, timeoutMs: 1 }))
})

test('synthetic limit stops before any new write even when a valid approval exists', () => {
  const x = input()
  const current = { ...task(), ...quote('reserved', 300000, 10000) }
  current.status = 'awaiting_confirmation'
  current.availableActions = ['confirm', 'revise', 'cancel']
  x.session = openNegotiation(now, { maxRounds: 1, timeoutMs: 60000 })
  x.session.sent.add(termsKey(current.terms))
  assert.deepEqual(shipperStep({ ...x, task: current }), { action: 'stop', reason: 'round_limit' })
})
