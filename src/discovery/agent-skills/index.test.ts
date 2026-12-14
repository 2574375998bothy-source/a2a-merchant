import assert from 'node:assert/strict'
import test from 'node:test'
import { negotiationSkill, tools } from './index.ts'

test('discovery advertises the buyer tools and their versioned order contract', () => {
  assert.deepEqual(tools.map(t => t.name),
    ['catalog', 'open_room', 'list_rooms', 'get_room', 'close_room', 'quote', 'get_task', 'confirm', 'cancel'])
  assert.deepEqual(tools.find(t => t.name === 'list_rooms')!.inputSchema.required, [])
  assert.deepEqual(tools.find(t => t.name === 'close_room')!.inputSchema.required, ['roomId', 'requestId'])
  const quote = tools.find(t => t.name === 'quote')!
  assert.deepEqual(quote.inputSchema.required, ['requestId', 'roomId', 'quantity', 'budget', 'maxDays'])
  assert.equal(quote.inputSchema.additionalProperties, false)
  for (const name of ['confirm', 'cancel']) {
    assert.deepEqual(tools.find(t => t.name === name)!.inputSchema.required, ['taskId', 'requestId', 'version'])
  }
  assert.equal(negotiationSkill.id, 'negotiate')
  assert.match(negotiationSkill.description, /delegate, revise or confirm with version/)
  assert.match(negotiationSkill.description, /Omitted terms retain/)
})
