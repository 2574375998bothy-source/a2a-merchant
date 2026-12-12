import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryLogs, openDatabase } from '../../resource/memory-logs/index.ts'
import { BusinessResources } from '../../resource/protected-business-resources/index.ts'
import { TaskManager } from './index.ts'

test('replaying delegation after expiry returns the latest task without restarting its approval window', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  let now = 0
  const tasks = new TaskManager(new MemoryLogs(db, () => now), new BusinessResources(db))
  const buyer = { id: 'b', role: 'buyer' } as const
  const room = tasks.open(buyer, { requestId: 'open' })
  const quote = tasks.start(buyer, {
    requestId: 'quote', roomId: room.id, quantity: 10, budget: 900, maxDays: 3
  }, 'standard')
  const request = { requestId: 'delegate', version: quote.version }
  const review = tasks.delegate(buyer, quote.id, request)
  assert.equal(review.status, 'awaiting_approval')
  now += 15 * 60_000
  const replay = tasks.delegate(buyer, quote.id, request)
  assert.equal(replay.status, 'expired')
  assert.equal(replay.version, review.version)
  assert.deepEqual(replay.events, review.events)
  assert.throws(() => tasks.review({ role: 'merchant', id: 'm' }, quote.id, {
    requestId: 'late', version: review.version
  }, 'approve'), { code: 'INVALID_STATE' })
})
