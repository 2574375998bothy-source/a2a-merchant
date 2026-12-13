import assert from 'node:assert/strict'
import test from 'node:test'
import { freshNegotiationSkill, freshTools, negotiationSkill, tools } from './index.ts'

test('discovery advertises the buyer tools and their versioned order contract', () => {
  assert.deepEqual(tools.map(t => t.name),
    ['catalog', 'open_room', 'get_room', 'quote', 'get_task', 'confirm', 'cancel'])
  const quote = tools.find(t => t.name === 'quote')!
  assert.deepEqual(quote.inputSchema.required, ['requestId', 'roomId', 'quantity', 'budget', 'maxDays'])
  assert.equal(quote.inputSchema.additionalProperties, false)
  for (const name of ['confirm', 'cancel']) {
    assert.deepEqual(tools.find(t => t.name === name)!.inputSchema.required, ['taskId', 'requestId', 'version'])
  }
  assert.equal(negotiationSkill.id, 'negotiate')
  assert.match(negotiationSkill.description, /delegate, revise or confirm with version/)
})

test('FreshLink limits standard quotes to the product, case count and delivery deadline', () => {
  assert.deepEqual(freshTools.map(t => t.name), ['catalog', 'open_room', 'get_room', 'quote', 'get_task', 'cancel'])
  const quote = freshTools.find(t => t.name === 'quote')!.inputSchema
  assert.deepEqual(quote.required, ['requestId', 'roomId', 'sku', 'cases', 'requestedBy'])
  assert.equal(quote.additionalProperties, false)
  assert.deepEqual(Object.keys(quote.properties), quote.required)
  assert.match(freshNegotiationSkill.description, /delegate or revise/)
})
