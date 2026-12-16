import assert from 'node:assert/strict'
import test from 'node:test'
import { assertCredentials, assertRole, authenticate } from './index.ts'

test('the configured identity source determines which roles can be assumed', () => {
  const credentials = { buyer: 'a', merchant: 'b' }
  const demo = { 'x-demo-role': 'merchant' }
  assert.equal(authenticate(demo).role, 'merchant')
  assert.throws(() => authenticate(demo, credentials), { code: 'UNAUTHENTICATED' })
  const buyer = authenticate({ ...demo, authorization: 'Bearer a' }, credentials)
  assert.equal(buyer.role, 'buyer')
  assert.throws(() => assertRole(buyer, 'merchant'), { code: 'FORBIDDEN' })
  assertRole(authenticate({ authorization: 'Bearer b' }, credentials), 'merchant')
})

test('token mode requires distinct, non-empty credentials', () => {
  assert.throws(() => assertCredentials({ buyer: 'x', merchant: 'x' }))
  assert.throws(() => assertCredentials({ buyer: ' ', merchant: 'x' }))
  assert.throws(() => assertCredentials({ buyer: 'x', merchant: '' }))
})

test('the trusted confirmation credential is independent and cannot be claimed by a buyer header', () => {
  const credentials = { buyer: 'b', merchant: 'm', confirmer: 'c' }
  for (const confirmer of ['b', 'm', ' ']) assert.throws(() => assertCredentials({ ...credentials, confirmer }))
  const user = authenticate({ authorization: 'Bearer b', 'x-confirmation-only': 'true' }, credentials)
  const trusted = authenticate({ authorization: 'Bearer c' }, credentials)
  assert.equal(user.id, trusted.id)
  assert.equal(user.confirmationOnly, undefined)
  assert.equal(trusted.confirmationOnly, true)
})
