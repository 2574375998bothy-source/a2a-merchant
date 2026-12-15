import assert from 'node:assert/strict'
import test from 'node:test'
import type { BackhaulHistoryRow, BackhaulRecord } from '../../contracts.ts'
import { backhaulView, buildBackhaulHistory } from './index.ts'

const flexible = { dock: 'flexible', driverAssist: false } as const
const reserved = { dock: 'reserved', driverAssist: false, bidCents: 245000 } as const
const prior: BackhaulHistoryRow = {
  version: 1, terms: flexible, baseCents: 270000, maxCents: 295000,
  suggestedTerms: reserved, review: 'request-revision'
}

test('the latest eight prior rounds keep adjacent cap changes and exact suggestion adoption', () => {
  const rows = Array.from({ length: 11 }, (_, i) => ({
    ...prior, version: i + 1, terms: { ...reserved, bidCents: i === 4 ? 244999 : 245000, token: 'private' },
    baseCents: 245000, internal: 'private',
    maxCents: 255000 - 100 * i, suggestedTerms: { ...reserved, extra: 'private' }
  }))
  const history = buildBackhaulHistory(rows)
  assert.deepEqual(history.map(round => round.version), [4, 5, 6, 7, 8, 9, 10, 11])
  assert.equal(history[0].deltaMaxCents, -100)
  assert.equal(history[0].adoptedSuggestion, true)
  assert.equal(history[1].adoptedSuggestion, false)
  assert.doesNotMatch(JSON.stringify(history), /private|token|extra|internal/)
  history[0].terms.bidCents = 1
  history[0].suggestedTerms!.bidCents = 1
  assert.equal(rows[3].terms.bidCents, 245000)
  assert.equal(rows[3].suggestedTerms.bidCents, 245000)
})

test('legacy, interrupted and malformed rounds cannot fill missing prices or leak private objects', () => {
  const secret = { private: 'do not return' }
  const history = buildBackhaulHistory([
    prior,
    { ...prior, version: 2, terms: reserved, baseCents: null, maxCents: null, suggestedTerms: null, review: null },
    { ...prior, version: 3, terms: reserved, suggestedTerms: null, review: 'approve' },
    { ...prior, version: 4, terms: { ...reserved, bidCents: secret } },
    { ...prior, version: 5, suggestedTerms: secret, review: secret },
    { ...prior, version: 6, baseCents: secret, review: null }
  ])
  assert.deepEqual(history[1], { version: 2, terms: reserved, adoptedSuggestion: true })
  assert.equal(history[2].deltaMaxCents, undefined)
  assert.equal(history[2].review, 'approve')
  assert.deepEqual(history[3], { version: 5, terms: flexible, baseCents: 270000, maxCents: 295000 })
  assert.deepEqual(history[4], { version: 6, terms: flexible })
  assert.doesNotMatch(JSON.stringify(history), /private/)
})

test('pending views keep prior negotiations but no current price, advice or private decision', () => {
  const at = '2026-12-15T00:00:00Z'
  const record: BackhaulRecord = {
    id: 'task', roomId: 'room', version: 2, status: 'planning', reason: 'pending', updatedAt: at,
    proposal: {
      terms: reserved, expiresAt: at, plan: {
        status: 'planning', reason: 'pending', advice: { action: 'accept', message: 'private draft' },
        internal: { floorCents: 1, balanceCents: 2, cycleCostCents: 3, gainCents: 4, incrementalCents: 5 }
      }
    }
  }
  const history = buildBackhaulHistory([prior])
  for (const role of ['merchant', 'buyer'] as const) {
    const task = backhaulView({ id: role, role }, record, [], undefined, history)
    assert.deepEqual(task.history, history)
    assert.deepEqual(task.availableActions, role === 'buyer' ? ['revise', 'cancel'] : [])
    assert.doesNotMatch(JSON.stringify(task), /private|internal|advice|offer/)
    assert.equal(backhaulView({ id: role, role }, record, [], undefined).history, undefined)
  }
})
