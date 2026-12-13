import assert from 'node:assert/strict'
import test from 'node:test'
import { assertCredentials, assertRole, authenticate, freshIdentity } from './index.ts'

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

test('FreshLink resolves distinct store and merchant identities with no demo fallback', () => {
  const tokens = { buyers: { CAFE: 'coffee', MINIMART: 'market' }, merchant: 'owner' }
  const identify = freshIdentity(tokens)
  const demo = { 'x-demo-role': 'merchant' }
  assert.deepEqual(identify({ ...demo, authorization: 'Bearer coffee' }), { role: 'buyer', id: 'CAFE' })
  assert.deepEqual(identify({ authorization: 'Bearer market' }), { role: 'buyer', id: 'MINIMART' })
  assert.deepEqual(identify({ authorization: 'Bearer owner' }), { role: 'merchant', id: 'fresh-merchant' })
  for (const headers of [demo, {}, { authorization: 'Bearer demo-buyer' }]) {
    assert.throws(() => identify(headers), { code: 'UNAUTHENTICATED' })
  }
  assert.throws(() => freshIdentity({ ...tokens, merchant: 'coffee' }))
  assert.throws(() => freshIdentity({ ...tokens, buyers: { CAFE: 'a', MINIMART: 'a' } }))
  assert.throws(() => freshIdentity({ ...tokens, buyers: { CAFE: ' ' } }))
  assert.throws(() => freshIdentity({ ...tokens, buyers: {} }))
})
