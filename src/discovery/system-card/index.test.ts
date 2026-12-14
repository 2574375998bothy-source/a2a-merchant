import assert from 'node:assert/strict'
import test from 'node:test'
import { agentCard } from './index.ts'

test('system card publishes the local A2A endpoint, authentication scheme and negotiation skill', () => {
  const card = agentCard('http://127.0.0.1:5912')
  assert.deepEqual(card.supportedInterfaces, [
    { url: 'http://127.0.0.1:5912/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }
  ])
  assert.equal(card.securitySchemes.buyer.httpAuthSecurityScheme.scheme, 'Bearer')
  assert.deepEqual(card.skills.map(skill => skill.id), ['negotiate'])
  assert.match(card.description, /list_rooms.*close_room.*cancel/)
  assert.equal(card.version, '0.1.0')
})
