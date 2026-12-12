import assert from 'node:assert/strict'
import test from 'node:test'
import type { RecordState } from '../../contracts.ts'
import { visibleEvent, visibleTerms } from './index.ts'

test('only the merchant sees unapproved terms, internal planning data and past proposals', () => {
  const buyer = { id: 'b', role: 'buyer' } as const
  const merchant = { id: 'm', role: 'merchant' } as const
  const at = '2026-12-12T10:00:00Z'
  const record: RecordState = {
    id: 't', roomId: 'r', version: 2, status: 'awaiting_approval',
    reason: 'pending', updatedAt: at, orderId: null,
    proposal: {
      path: 'delegated', demand: { quantity: 10, budget: 900, maxDays: 3 }, expiresAt: at,
      plan: {
        status: 'awaiting_approval', reason: 'pending', offer: { total: 900, days: 3 },
        internal: { listTotal: 1000, discountPercent: 10, rationale: 'private', modelCalls: 0, tokens: 0 }
      }
    }
  }
  assert.deepEqual(visibleTerms(buyer, record), {})
  assert.equal(visibleTerms(merchant, record).internal?.rationale, 'private')
  record.status = 'awaiting_confirmation'
  assert.deepEqual(visibleTerms(buyer, record), { offer: { total: 900, days: 3, expiresAt: at } })

  const event = { type: 'start', actor: '个人代理', label: '询价', version: 1, at }
  const entry = { ...event, note: 'internal', previous: record.proposal }
  assert.deepEqual(visibleEvent(buyer, entry), event)
  const history = visibleEvent(merchant, entry)
  assert.equal(history.note, 'internal')
  assert.deepEqual(history.previousTerms, { demand: record.proposal.demand, offer: record.proposal.plan.offer })
})
