import assert from 'node:assert/strict'
import test from 'node:test'
import { backhaulData } from '../../resource/open-resources/index.ts'
import { assessBackhaul, backhaulPlan, isBackhaulTerms, validateBackhaulQuote } from './index.ts'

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

test('a safe base and individual fee must not overflow the all-in wire amount', () => {
  const unsafe = { ...data, capCents: Number.MAX_SAFE_INTEGER }
  assert.throws(() => backhaulPlan(unsafe, fleet, { dock: 'flexible', driverAssist: false }, true), /溢出/)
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

const expiresAt = '2026-09-01T00:15:00.000Z'
const flexible = { dock: 'flexible', driverAssist: false } as const

test('malformed stored terms are rejected before repricing', () => {
  for (const invalid of [null, { dock: 'missing' }, { driverAssist: 'false' }, { bidCents: null },
    { bidCents: 0 }, { bidCents: 1.5 }, { extra: 1 }]) {
    const snapshot = invalid === null ? null : { ...flexible, ...invalid }
    assert.equal(isBackhaulTerms(snapshot), false)
    assert.throws(() => assessBackhaul(data, fleet, JSON.parse(JSON.stringify(snapshot)), true, expiresAt),
      { status: 409, code: 'REQUOTE_REQUIRED' })
  }
})

test('only the requested terms enter approval, with stronger dock commitments quoted separately', () => {
  const { plan, candidates } = assessBackhaul(data, fleet, flexible, true, expiresAt)
  assert.deepEqual(candidates.map(c => [c.terms.dock, c.terms.bidCents, c.offer.maxCents, c.outcome]), [
    ['flexible', undefined, 295000, 'approval'],
    ['reserved', 245000, 255000, 'needs_revision'],
    ['guaranteed', 240000, 247500, 'needs_revision']
  ])
  assert.deepEqual(plan, { ...backhaulPlan(data, fleet, flexible, true), selection: candidates[0].selection })
  assert.equal(new Set(candidates.map(c => c.selection.candidateId)).size, 3)
  for (const c of candidates) {
    assert.equal(c.expiresAt, expiresAt)
    assert.equal(c.terms.driverAssist, false)
    const revised = backhaulPlan(data, fleet, c.terms, true)
    assert.deepEqual(c.offer, revised.offer)
    assert.deepEqual(c.internal, revised.internal)
  }
  const revised = assessBackhaul(data, fleet, candidates[1].terms, true, expiresAt)
  assert.equal(revised.candidates.length, 2)
  assert.notEqual(revised.plan.selection!.candidateId, candidates[1].selection.candidateId)
  assert.deepEqual(revised.plan.offer, candidates[1].offer)
  assert.equal(assessBackhaul(data, fleet, terms, true, expiresAt).candidates.length, 1)
})

test('suggestions preserve driver assistance and the economic floor even above the market center', () => {
  const request = { ...terms, dock: 'reserved', bidCents: 1 } as const
  for (const [overrides, expected] of [[{ reeferHours: 46 }, 240036], [{ outboundNetCents: 460000 }, 273799]] as const) {
    const [, alternative] = assessBackhaul(data, { ...fleet, ...overrides }, request, true, expiresAt).candidates
    assert.deepEqual(alternative.terms, { ...terms, bidCents: expected })
    assert.equal(alternative.offer.assistCents, 7500)
    assert.equal(alternative.offer.baseCents, expected)
    assert.equal(alternative.offer.maxCents, expected + 15000)
  }
})

test('no alternative can bypass a taken run or unverified dispatch conditions', () => {
  for (const available of [true, false]) {
    const result = assessBackhaul(data, { ...fleet, operationsVerified: false }, flexible, available, expiresAt)
    assert.equal(result.blockedBy, available ? 'unverified' : 'run_taken')
    assert.equal(result.plan.status, 'unavailable')
    assert.equal(result.plan.selection, undefined)
    assert.deepEqual(result.candidates, [])
  }
})

test('backhaul identity binds the bid and fee schedule even when the quoted total stays the same', () => {
  const { plan } = assessBackhaul(data, fleet, flexible, true, expiresAt)
  const reordered = assessBackhaul(data, fleet, { driverAssist: false, dock: 'flexible', bidCents: undefined },
    true, '2026-09-01T00:20:00.000Z')
  assert.deepEqual(plan.selection, reordered.plan.selection)
  const rebid = assessBackhaul(data, fleet, { ...flexible, bidCents: 100 }, true, expiresAt)
  const rescheduled = assessBackhaul({ ...data, freeMinutes: 90 }, fleet, flexible, true, expiresAt)
  for (const other of [rebid, rescheduled]) {
    assert.equal(other.plan.offer!.maxCents, plan.offer!.maxCents)
    assert.notEqual(other.plan.selection!.candidateId, plan.selection!.candidateId)
  }
})

test('revalidation rejects drift, conditional selections and malformed identities, including legacy ambiguity', () => {
  const live = assessBackhaul(data, fleet, flexible, true, expiresAt)
  const proposal = { terms: flexible, expiresAt, plan: live.plan }
  const roundTrip = JSON.parse(JSON.stringify(proposal))
  assert.equal(validateBackhaulQuote(roundTrip, live), live.plan.selection!.candidateId)
  const legacy = { ...proposal, plan: backhaulPlan(data, fleet, flexible, true) }
  assert.equal(validateBackhaulQuote(legacy, live), null)
  const conflict = { status: 409, code: 'REQUOTE_REQUIRED' }
  for (const selection of [null, undefined, {}, live.candidates[1].selection,
    { ...live.plan.selection, attributes: {} }]) {
    assert.throws(() => validateBackhaulQuote({ ...roundTrip, plan: { ...roundTrip.plan, selection } }, live), conflict)
  }
  for (const snapshot of [proposal, legacy]) {
    assert.throws(() => validateBackhaulQuote({ ...snapshot, terms: { ...flexible, bidCents: 1 } }, live), conflict)
    assert.throws(() => validateBackhaulQuote({ ...snapshot, expiresAt: '' }, live), conflict)
    const offer = { ...snapshot.plan.offer!, freeMinutes: 60 }
    assert.throws(() => validateBackhaulQuote({ ...snapshot, plan: { ...snapshot.plan, offer } }, live), conflict)
    assert.throws(() => validateBackhaulQuote(snapshot, { ...live, candidates: [] }), conflict)
    assert.throws(() => validateBackhaulQuote(snapshot, { ...live, candidates: [...live.candidates, live.candidates[0]] }), conflict)
  }
})
