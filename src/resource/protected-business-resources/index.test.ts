import assert from 'node:assert/strict'
import test from 'node:test'
import type { RecordState } from '../../contracts.ts'
import { MemoryLogs, openDatabase } from '../memory-logs/index.ts'
import { BusinessResources } from './index.ts'

test('stock and order references reflect the exact persisted version', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  const business = new BusinessResources(db)
  const memory = new MemoryLogs(db)
  const buyer = { id: 'buyer', role: 'buyer' } as const
  const at = '2026-12-12T00:00:00Z'
  const order: RecordState = {
    id: 't', roomId: 'r', version: 1, status: 'awaiting_confirmation', updatedAt: at,
    reason: '', orderId: null, proposal: {
      path: 'standard', expiresAt: '2026-12-12T00:15:00Z',
      demand: { quantity: 100, budget: 10000, maxDays: 3 },
      plan: {
        status: 'awaiting_confirmation', reason: '', offer: { total: 10000, days: 3 },
        internal: { listTotal: 10000, discountPercent: 0, rationale: '', tokens: 0, modelCalls: 0 }
      }
    }
  }
  assert.equal(business.orderId('t'), null)
  const id = memory.write(buyer, 'confirm', 'request', {}, () => {
    memory.createRoom(buyer.id, {
      id: 'r', expiresAt: order.proposal.expiresAt, createdAt: at, lastActiveAt: at, closedAt: null
    })
    memory.saveProposal('t', 'r', 1, order.proposal, at)
    assert.ok(business.placeOrder(order, at))
    return 't'
  }, taskId => business.orderId(taskId))
  assert.ok(id)
  assert.equal(business.stock(), 0)
  assert.equal(business.placeOrder(order, at), false)
  assert.equal(business.orderId('t'), id)
})
