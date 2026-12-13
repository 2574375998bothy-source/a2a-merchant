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
