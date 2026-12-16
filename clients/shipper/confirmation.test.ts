import assert from 'node:assert/strict'
import test from 'node:test'
import { backhaulQuoteDigest, type BackhaulTask } from '../../src/contracts.ts'
import { loadShipperScenario } from './index.ts'
import { loadBudgetEvidence } from './shipment-budget.ts'
import { assessConfirmation, simulatedConfirmation, type Decision } from './confirmation.ts'

const now = Date.parse('2026-12-16T01:00:00Z')
const jan = loadShipperScenario('gala-jan')
const policy = simulatedConfirmation(jan, now)
const { runId, lane, cargo, cartons } = jan.order

// Controlled boundary only. The HTTP test obtains its quotes from the live fleet.
function quote(baseCents = 300000): BackhaulTask {
  return {
    id: 'order', roomId: 'room', version: 1, status: 'awaiting_approval', reason: '',
    updatedAt: new Date(now).toISOString(), expiresAt: new Date(now + 900000).toISOString(),
    terms: { dock: 'reserved', driverAssist: false }, events: [], availableActions: ['revise', 'cancel'],
    offer: { runId, lane, cargo, cartons, currency: 'USD', baseCents, assistCents: 0,
      waitCapCents: 10000, maxCents: baseCents + 10000, freeMinutes: 120, stepMinutes: 15, stepCents: 1250 }
  }
}

test('exact confirmation limit does not release a fleet quote, one extra cent needs a human', () => {
  const evidence = loadBudgetEvidence(jan)
  const task = quote()
  const check = (current: BackhaulTask) => assessConfirmation(current, jan, evidence, policy, now)
  const at = check(task)
  assert.ok(at.state === 'awaiting_fleet' && at.source === 'automatic')
  assert.equal(check({ ...task, status: 'awaiting_confirmation' }).state, 'ready')
  assert.equal(check(quote(300001)).state, 'awaiting_shipper')
  assert.equal(check({ ...task, status: 'planning', offer: undefined }).state, 'awaiting_quote')
  task.offer!.maxCents -= 1
  assert.throws(() => check(task), /maxCents/)
})

test('hard limits outrank gaps and cannot be waived, payment confers no confirmation authority', () => {
  const evidence = loadBudgetEvidence(jan)
  const task = quote()
  const changed = structuredClone(jan)
  changed.authorization.payment.automaticLimitUsd = '999999'
  assert.equal(assessConfirmation(quote(310000), changed, evidence, policy, now).state, 'awaiting_shipper')
  assert.equal(assessConfirmation(task, jan, { ...evidence, checks: undefined }, policy, now).state, 'needs_evidence')
  assert.equal(assessConfirmation(quote(390001), jan, { checks: undefined }, undefined, now).state, 'blocked')
  evidence.facts!.release = false
  assert.equal(assessConfirmation(task, jan, evidence, undefined, now).state, 'blocked')
})

test('only explicit authority at both clocks permits an independent human path', () => {
  const task = quote()
  const evidence = loadBudgetEvidence(jan)
  for (const invalid of [undefined, { ...policy, revoked: true }, { ...policy, validUntil: now },
    { ...policy, validFrom: now + 1 }, { ...policy, subject: 'other' }]) {
    assert.equal(assessConfirmation(task, jan, evidence, invalid, now).state, 'needs_authority')
  }
  for (const patch of [{ mayConfirm: undefined }, { confirmLimitUsd: undefined },
    { validUntil: jan.order.decisionAt }]) {
    assert.equal(assessConfirmation(task, jan, { ...evidence, policy: { ...evidence.policy, ...patch } },
      policy, now).state, 'needs_authority')
  }
  evidence.policy!.mayConfirm = false
  assert.equal(assessConfirmation(task, jan, evidence, { ...policy, reviewer: undefined }, now).state, 'needs_authority')
  assert.equal(assessConfirmation(task, jan, evidence, policy, now).state, 'awaiting_shipper')
})

test('human evidence cannot transfer to another room, fee schedule, term, policy or principal', () => {
  const task = quote(310000)
  const evidence = loadBudgetEvidence(jan)
  const request = assessConfirmation(task, jan, evidence, policy, now)
  assert.ok(request.state === 'awaiting_shipper')
  const decision: Decision = {
    source: 'human', subject: policy.reviewer!, decision: 'approve', scope: request.scope,
    quoteDigest: backhaulQuoteDigest(task), revision: 1, validUntil: request.validUntil
  }
  assert.equal(assessConfirmation(task, jan, evidence, policy, now, decision).state, 'awaiting_fleet')
  for (const patch of [{ id: 'other' }, { roomId: 'other' }, { version: 2 },
    { terms: { ...task.terms, bidCents: 309999 } }, { offer: { ...task.offer!, stepCents: 1251 } },
    { offer: { ...task.offer!, baseCents: 310001, waitCapCents: 9999 } }]) {
    assert.equal(assessConfirmation({ ...task, ...patch }, jan, evidence, policy, now, decision).state, 'awaiting_shipper')
  }
  for (const patch of [{ subject: 'agent' }, { validUntil: now }, { source: 'automatic' as const }]) {
    assert.equal(assessConfirmation(task, jan, evidence, policy, now, { ...decision, ...patch }).state, 'awaiting_shipper')
  }
})
