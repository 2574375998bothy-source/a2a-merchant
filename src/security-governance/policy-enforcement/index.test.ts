import assert from 'node:assert/strict'
import test from 'node:test'
import { assertAction, availableActions, fleetPermission, simulatedFleetAuthority } from './index.ts'

test('displayed options and command checks agree at the approval limit', () => {
  const actor = { role: 'merchant', id: 'm', maxTotal: 900 } as const
  assert.deepEqual(availableActions(actor, 'awaiting_approval', 900), ['approve', 'request-revision', 'reject'])
  assertAction(actor, 'awaiting_approval', 'approve', 900)
  assert.deepEqual(availableActions(actor, 'awaiting_approval', 901), ['request-revision', 'reject'])
  assert.throws(() => assertAction(actor, 'awaiting_approval', 'approve', 901), { code: 'AMOUNT_LIMIT' })
  assert.throws(() => assertAction(actor, 'expired', 'approve', 900), { code: 'INVALID_STATE' })
})

test('fleet review and booking each need the correct live principal and purpose', () => {
  const review = { id: 'api-approver', role: 'merchant' } as const
  const confirm = { id: 'api-buyer', role: 'buyer', confirmationOnly: true } as const
  const policy = simulatedFleetAuthority('run', 1)
  const noBooking = { ...policy, mayBook: false }
  assert.ok(fleetPermission(noBooking, review, 'approve', 'run', 1))
  assert.ok(!fleetPermission(noBooking, confirm, 'confirm', 'run', 1))
  assert.ok(!fleetPermission(policy, confirm, 'approve', 'run', 1))
  assert.ok(!fleetPermission(policy, review, 'confirm', 'run', 1))
  assert.ok(!fleetPermission(policy, confirm, 'confirm', 'another', 1))
  assert.ok(!fleetPermission(policy, confirm, 'confirm', 'run', policy.validUntil))
  assert.ok(!fleetPermission({ ...policy, revoked: true }, review, 'approve', 'run', 1))
  assert.ok(fleetPermission(policy, confirm, 'confirm', 'run', policy.validUntil - 1))
})
