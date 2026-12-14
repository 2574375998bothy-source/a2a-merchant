import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryLogs, openDatabase } from './index.ts'

test('a failed result projection rolls back the record and receipt before a same-key retry', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  const memory = new MemoryLogs(db)
  const buyer = { role: 'buyer', id: 'buyer' } as const
  const at = '2026-12-12T00:00:00.000Z'
  const room = { id: 'room', expiresAt: '2026-12-13T00:00:00.000Z', createdAt: at, lastActiveAt: at, closedAt: null }
  const create = () => {
    memory.createRoom(buyer.id, room)
    return room.id
  }
  assert.throws(() => memory.write(buyer, 'open', 'r', {}, create, () => {
    throw new Error('projection failed')
  }), /projection failed/)
  assert.equal(memory.room(buyer.id, room.id), undefined)
  const read = (id: string) => memory.room(buyer.id, id)
  assert.deepEqual(memory.write(buyer, 'open', 'r', {}, create, read), room)
  assert.deepEqual(memory.write(buyer, 'open', 'r', {}, create, read), room)
  assert.throws(() => memory.write(buyer, 'open', 'r', { changed: true }, create, read),
    { code: 'IDEMPOTENCY_CONFLICT' })
})
