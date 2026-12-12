import assert from 'node:assert/strict'
import test from 'node:test'
import type { RecordState } from '../../contracts.ts'
import { taskView } from './index.ts'

test('one snapshot yields different authorized task views without mutating its history', () => {
  const at = '2026-12-12T00:00:00.000Z'
  const record: RecordState = {
    id: 't', roomId: 'r', version: 2, status: 'awaiting_approval',
    reason: 'pending', updatedAt: at, orderId: null,
    proposal: {
      demand: { quantity: 10, budget: 900, maxDays: 3 }, path: 'delegated', expiresAt: at,
      plan: {
        status: 'awaiting_approval', reason: 'pending', offer: { days: 3, total: 900 },
        internal: { rationale: 'internal', discountPercent: 10, listTotal: 1000, tokens: 0, modelCalls: 0 }
      }
    }
  }
  const history = [{ at, type: 'revise', version: 1, actor: 'buyer', label: 'revise',
    note: 'private', previous: record.proposal }]
  const buyer = taskView({ id: 'buyer', role: 'buyer' }, record, history)
  assert.deepEqual(buyer.availableActions, ['revise', 'cancel'])
  assert.doesNotMatch(JSON.stringify(buyer), /previousTerms|internal|private|offer|proposal/)
  const merchant = taskView({ id: 'merchant', role: 'merchant' }, record, history)
  assert.equal(merchant.events[0].note, 'private')
  assert.equal(merchant.events[0].previousTerms?.offer?.total, 900)
  assert.ok(merchant.availableActions.includes('approve'))
})
