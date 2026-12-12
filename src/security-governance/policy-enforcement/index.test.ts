import assert from 'node:assert/strict'
import test from 'node:test'
import { assertAction, availableActions } from './index.ts'

test('displayed options and command checks agree at the approval limit', () => {
  const actor = { role: 'merchant', id: 'm', maxTotal: 900 } as const
  assert.deepEqual(availableActions(actor, 'awaiting_approval', 900), ['approve', 'request-revision', 'reject'])
  assertAction(actor, 'awaiting_approval', 'approve', 900)
  assert.deepEqual(availableActions(actor, 'awaiting_approval', 901), ['request-revision', 'reject'])
  assert.throws(() => assertAction(actor, 'awaiting_approval', 'approve', 901), { code: 'AMOUNT_LIMIT' })
  assert.throws(() => assertAction(actor, 'expired', 'approve', 900), { code: 'INVALID_STATE' })
})
