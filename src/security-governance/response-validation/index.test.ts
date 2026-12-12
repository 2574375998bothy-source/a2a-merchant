import assert from 'node:assert/strict'
import test from 'node:test'
import type { Task } from '../../contracts.ts'
import { validateTask } from './index.ts'

const buyer = { role: 'buyer', id: 'b' } as const
const at = '2026-12-12T10:00:00Z'
const pending: Task = {
  id: 't', roomId: 'r', path: 'delegated', version: 1, status: 'awaiting_approval',
  demand: { quantity: 10, budget: 900, maxDays: 3 }, reason: 'pending', updatedAt: at,
  events: [], availableActions: ['revise', 'cancel']
}
const offer = { total: 900, days: 3, expiresAt: '2026-12-12T10:15:00Z' }

test('the response boundary fails closed on private terms or audit notes', () => {
  assert.equal(validateTask(buyer, pending), pending)
  assert.throws(() => validateTask(buyer, { ...pending, offer }), { status: 500 })
  const events = [{ type: 'start', label: '询价', actor: '个人代理', at, version: 1, note: 'private' }]
  assert.throws(() => validateTask(buyer, { ...pending, events }), { code: 'INTERNAL' })
})

test('an order reference belongs to a completed task with confirmed terms', () => {
  assert.throws(() => validateTask(buyer, { ...pending, orderId: 'o' }), { status: 500 })
  assert.throws(() => validateTask(buyer, { ...pending, status: 'completed', offer }), { status: 500 })
  assert.throws(() => validateTask(buyer, { ...pending, status: 'awaiting_confirmation' }), { status: 500 })
  const completed: Task = { ...pending, status: 'completed', orderId: 'o', offer, availableActions: [] }
  assert.equal(validateTask(buyer, completed), completed)
})
