import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RecordState } from '../../contracts.ts'
import { commitOrder, assess } from './index.ts'

test('order submission checks approval for the exact proposal version before changing stock', () => {
  const demand = { quantity: 10, budget: 900, maxDays: 3 }
  const at = '2026-12-12T00:00:00.000Z'
  const { total, days, internal } = assess(demand, 10).exceptions[0]
  const current: RecordState = {
    id: 't', roomId: 'r', version: 2, status: 'awaiting_confirmation', reason: '', updatedAt: at,
    orderId: null,
    proposal: {
      demand, path: 'delegated', expiresAt: '2026-12-12T00:15:00.000Z',
      plan: { status: 'awaiting_approval', reason: '', offer: { total, days }, internal }
    }
  }
  const resources = {
    stock: () => 10,
    hasApproval: (id: string, version: number) => id === 't' && version === 1,
    placeOrder: () => assert.fail('a stale approval cannot authorize this order')
  }
  assert.throws(() => commitOrder(current, at, resources), { status: 409, code: 'INVALID_STATE' })
  const shortage = commitOrder(current, at, { ...resources, stock: () => 9 })
  assert.equal(shortage.status, 'unavailable')
})
