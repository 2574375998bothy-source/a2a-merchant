import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deliveryOptions } from '../../resource/open-resources/index.ts'
import { assess, evaluateCandidates, validateApproval, type Constraint } from './index.ts'

const demand = { quantity: 10, budget: 940, maxDays: 3 }

test('identity is independent of order but includes resource, attributes, terms and approval conditions', () => {
  const approval: Constraint = { kind: 'approval', code: 'review' }
  const revision: Constraint = { kind: 'negotiable', code: 'deadline' }
  const spec = {
    resourceId: 'a', attributes: { service: 'A', group: '1' },
    terms: { total: 940, days: 3 }, constraints: [approval, revision]
  }
  const [first] = evaluateCandidates([spec])
  const [reordered] = evaluateCandidates([{
    ...spec, attributes: { group: '1', service: 'A' }, terms: { days: 3, total: 940 },
    constraints: [revision, approval]
  }])
  assert.deepEqual(first.selection, reordered.selection)
  const distinct = evaluateCandidates([
    spec, { ...spec, resourceId: 'b' }, { ...spec, attributes: { ...spec.attributes, service: 'B' } },
    { ...spec, terms: { ...spec.terms, total: 941 } }, { ...spec, constraints: [approval] }
  ])
  assert.equal(new Set(distinct.map(c => c.selection.candidateId)).size, distinct.length)
  assert.throws(() => evaluateCandidates([spec, spec]), /Duplicate/)
  assert.throws(() => evaluateCandidates([{ ...spec, terms: { total: NaN } }]), /Invalid/)
  assert.throws(() => evaluateCandidates([{ ...spec, resourceId: ' ' }]), /Missing/)
  spec.terms.days = 7
  spec.attributes.service = 'changed'
  assert.equal(first.terms.days, 3)
  assert.equal(first.selection.attributes.service, 'A')
})

test('hard limits override negotiable terms and approval, only eligible exceptions reach delegation', () => {
  const request = { ...demand, budget: 900, maxDays: 1 }
  const result = assess(request, 100)
  assert.deepEqual(result.candidates.map(c => c.outcome), ['blocked', 'needs_revision', 'needs_revision'])
  assert.deepEqual(result.candidates[0].constraints.map(c => c.kind), ['hard', 'negotiable'])
  assert.deepEqual(result.candidates[1].constraints.map(c => c.kind), ['negotiable', 'approval'])
  assert.equal(result.standard.status, 'needs_revision')
  assert.equal(result.exceptions.length, 0)
  const shortage = assess(request, 9)
  assert.ok(shortage.candidates.every(c => c.outcome === 'blocked'))
  assert.equal(shortage.exceptions.length, 0)
  assert.equal(assess(demand, 90).exceptions.length, 2)
  assert.deepEqual(assess(demand, 90).exceptions, assess(demand, 10, deliveryOptions().reverse()).exceptions)
  const direct = assess({ ...demand, budget: 1000 }, 10)
  assert.equal(direct.standard.selection?.resourceId, 'demo-regular')
  assert.deepEqual(direct.exceptions, [])
})

test('empty or entirely late catalogs do not produce a quote or crash on an empty eligible set', () => {
  assert.equal(assess(demand, 10, []).standard.status, 'unavailable')
  for (const budget of [1, 1000]) {
    const result = assess({ ...demand, budget }, 10, deliveryOptions().slice(2))
    assert.equal(result.standard.status, 'needs_revision')
    assert.equal(result.standard.offer, undefined)
    assert.deepEqual(result.exceptions, [])
  }
})

test('legacy offers require a unique matching original service and malformed identities never fall back', () => {
  const { total, days, internal } = assess(demand, 100).exceptions.find(c => c.days === 3)!
  const proposal = {
    demand, path: 'delegated', expiresAt: '2026-12-15T00:15:00Z',
    plan: { status: 'awaiting_approval', reason: '', offer: { total, days }, internal }
  } as const
  validateApproval(proposal, 100)
  const original = deliveryOptions()[1]
  const twin = { ...original, resourceId: 'other' }
  for (const options of [[original, twin], [twin]]) {
    assert.throws(() => validateApproval(proposal, 100, options), { code: 'INVALID_STATE' })
  }
  for (const selection of [null, {}, { candidateId: 'unknown' }]) {
    const malformed = JSON.parse(JSON.stringify({ ...proposal, plan: { ...proposal.plan, selection } }))
    assert.throws(() => validateApproval(malformed, 100), { code: 'INVALID_STATE' })
  }
})
