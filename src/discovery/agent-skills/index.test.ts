import assert from 'node:assert/strict'
import test from 'node:test'
import { negotiationSkill, tools } from './index.ts'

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
