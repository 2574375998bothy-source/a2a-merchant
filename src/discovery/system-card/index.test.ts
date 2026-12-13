import assert from 'node:assert/strict'
import test from 'node:test'
import { agentCard, freshCard } from './index.ts'

test('system card publishes the local A2A endpoint, authentication scheme and negotiation skill', () => {
  const card = agentCard('http://127.0.0.1:5912')
  assert.deepEqual(card.supportedInterfaces, [
    { url: 'http://127.0.0.1:5912/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }
  ])
  assert.equal(card.securitySchemes.buyer.httpAuthSecurityScheme.scheme, 'Bearer')
  assert.deepEqual(card.skills.map(skill => skill.id), ['negotiate'])
  assert.equal(card.version, '0.1.0')
})

test('FreshLink publishes a dedicated quotation skill and the actual A2A endpoint', () => {
  const card = freshCard('http://127.0.0.1:5021')
  assert.equal(card.supportedInterfaces[0].url, 'http://127.0.0.1:5021/a2a')
  assert.equal(card.securitySchemes.buyer.httpAuthSecurityScheme.scheme, 'Bearer')
  assert.deepEqual(card.skills.map(skill => skill.id), ['freshlink-negotiation'])
  assert.doesNotMatch(JSON.stringify(card), /maxDays|CNY|CAFE|MINIMART|BREAKFAST/)
})
