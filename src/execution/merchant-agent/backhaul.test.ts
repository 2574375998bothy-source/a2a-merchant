import assert from 'node:assert/strict'
import test from 'node:test'
import type { BackhaulTerms } from '../../contracts.ts'
import { backhaulData } from '../../resource/open-resources/index.ts'
import { assessBackhaul } from '../capability-engine/index.ts'
import { proposeBackhaul } from './index.ts'

const data = backhaulData()
const fleet = { outboundNetCents: 500000, reeferHours: 40, alternativeContributionCents: 0,
  extraCostCents: 0, cycleTargetCents: 0, operationsVerified: true }
const expiresAt = '2026-09-01T00:15:00Z'
const flexible = { dock: 'flexible', driverAssist: false } as const
const assess = (terms: BackhaulTerms) => assessBackhaul(data, fleet, terms, true, expiresAt)

test('the local mock responds to bids, assistance and available commitments without replacing a quote', () => {
  for (const [terms, action, suggested] of [
    [flexible, 'alternative', 'reserved'],
    [{ ...flexible, bidCents: 245000 }, 'conditional_concession', 'reserved'],
    [{ ...flexible, bidCents: 240000 }, 'conditional_concession', 'guaranteed'],
    [{ ...flexible, bidCents: 239999 }, 'counter_offer', undefined],
    [{ ...flexible, dock: 'reserved', bidCents: 245000 }, 'accept', undefined],
    [{ dock: 'reserved', driverAssist: true, bidCents: 245000 }, 'alternative', 'guaranteed'],
    [{ dock: 'guaranteed', driverAssist: true }, 'clarify', undefined],
    [{ dock: 'guaranteed', driverAssist: true, bidCents: 240000 }, 'accept', undefined]
  ] as const) {
    const assessment = assess(terms)
    assessment.candidates.reverse()
    const plan = proposeBackhaul(assessment)
    assert.deepEqual(plan.internal.decision, { source: 'mock', action })
    assert.equal(plan.advice?.action, action)
    assert.equal(plan.advice?.suggestion?.terms.dock, suggested)
    assert.deepEqual(plan.selection, assessment.plan.selection)
    assert.deepEqual(plan.offer, assessment.plan.offer)
    assert.equal(plan.status, 'awaiting_approval')
    if (suggested) {
      const suggestion = plan.advice!.suggestion!
      assert.equal(suggestion.requiresRevision, true)
      assert.equal(suggestion.terms.driverAssist, terms.driverAssist)
      assert.deepEqual(assess(suggestion.terms).plan.offer, suggestion.offer)
      assert.match(plan.advice!.message, /重新送审/)
    }
  }
})

test('the same inquiry can explore another commitment without repeating suggestions from prior rounds', () => {
  const assessment = assess(flexible)
  const first = proposeBackhaul(assessment)
  const history = [{ version: 1, terms: flexible, suggestedTerms: first.advice!.suggestion!.terms }]
  assert.equal(history[0].suggestedTerms.dock, 'reserved')
  const second = proposeBackhaul(assessment, 'mock', 2, history)
  assert.equal(second.advice?.suggestion?.terms.dock, 'guaranteed')
  history.push({ version: 2, terms: flexible, suggestedTerms: second.advice!.suggestion!.terms })
  const third = proposeBackhaul(assessment, 'mock', 3, history)
  assert.equal(third.advice?.action, 'clarify')
  assert.equal(third.advice?.suggestion, undefined)
  assert.deepEqual(third.offer, first.offer)
  const revised = proposeBackhaul(assess({ ...flexible, bidCents: 245000 }), 'mock', 4, history)
  assert.equal(revised.advice?.suggestion?.terms.dock, 'reserved')
})

test('a fixture can choose a different legal alternative but cannot mutate the engine assessment', () => {
  const assessment = assess(flexible)
  const original = structuredClone(assessment)
  const plan = proposeBackhaul(assessment, { decide(input) {
    const option = input.alternatives.find(c => c.dock === 'guaranteed')!
    Object.assign(input.current, { maxCents: 1 })
    Object.assign(option, { baseCents: 1, internal: 'secret' })
    return JSON.stringify({ candidateId: option.candidateId, action: 'alternative' })
  } })
  assert.deepEqual(assessment, original)
  assert.equal(plan.internal.decision?.source, 'mock')
  assert.equal(plan.advice?.suggestion?.offer.baseCents, 240000)
  assert.doesNotMatch(JSON.stringify(plan.advice), /secret|candidateId|internal|selection/)
})

test('wrong actions, injected prices or messages, foreign identities and malformed JSON fall back to rules', () => {
  const assessment = assess({ ...flexible, bidCents: 240000 })
  const current = assessment.plan.selection!.candidateId
  const reserved = assessment.candidates[1].selection.candidateId
  const otherVersion = assess({ ...flexible, bidCents: 230000 }).plan.selection!.candidateId
  const reply = (action: string, candidateId: string, extra = {}) => JSON.stringify({ action, candidateId, ...extra })
  for (const raw of [
    'broken', 'null', '[]', '{}', ' '.repeat(513) + reply('counter_offer', current),
    reply('approve', current), reply('confirm', current), reply('accept', current),
    reply('accept', reserved), reply('conditional_concession', reserved),
    reply('alternative', current), reply('clarify', current), reply('reject', current),
    reply('counter_offer', otherVersion), reply('counter_offer', current, { baseCents: 1 }),
    reply('counter_offer', current, { message: 'secret' })
  ]) {
    const plan = proposeBackhaul(assessment, { decide: () => raw })
    assert.deepEqual(plan.internal.decision,
      { source: 'fallback', action: 'counter_offer', fallbackReason: 'invalid_output' })
    assert.deepEqual(plan.advice, proposeBackhaul(assessment, 'rules').advice)
    assert.deepEqual(plan.offer, assessment.plan.offer)
    assert.equal(plan.status, 'awaiting_approval')
  }
})

test('provider errors and simulated timeouts have sanitized categories and preserve approval', () => {
  const assessment = assess({ ...flexible, bidCents: 270000 })
  for (const [name, fallbackReason] of [['Error', 'provider_error'], ['TimeoutError', 'timeout']]) {
    const plan = proposeBackhaul(assessment, { decide() {
      throw Object.assign(new Error('secret error'), { name })
    } })
    assert.deepEqual(plan.internal.decision, { source: 'fallback', action: 'accept', fallbackReason })
    assert.doesNotMatch(JSON.stringify(plan), /secret/)
    assert.equal(plan.status, 'awaiting_approval')
    assert.deepEqual(plan.offer, assessment.plan.offer)
  }
})

test('a dispatch block bypasses the model and cannot produce an offer or alternative', () => {
  let calls = 0
  const provider = { decide() { calls++; return '{}' } }
  for (const available of [true, false]) {
    const assessment = assessBackhaul(data, { ...fleet, operationsVerified: false }, flexible, available, expiresAt)
    const plan = proposeBackhaul(assessment, provider)
    assert.equal(plan.status, 'unavailable')
    assert.equal(plan.offer, undefined)
    assert.equal(plan.advice?.suggestion, undefined)
    assert.equal(plan.advice?.action, available ? 'escalate' : 'reject')
    assert.equal(plan.internal.decision?.source, 'rules')
  }
  assert.equal(calls, 0)
})
