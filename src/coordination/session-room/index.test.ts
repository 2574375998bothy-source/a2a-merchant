import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MemoryLogs, openDatabase } from '../../resource/memory-logs/index.ts'
import { SessionRoom } from './index.ts'

const buyer = { id: 'one', role: 'buyer' } as const
const other = { id: 'other', role: 'buyer' } as const
const merchant = { id: 'one', role: 'merchant' } as const

function fixture(t: TestContext) {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  return new SessionRoom(new MemoryLogs(db))
}

test('room ownership and its 24-hour deadline are checked independently', t => {
  const sessions = fixture(t)
  const room = sessions.create(buyer, 0)
  assert.deepEqual(sessions.resume(buyer, room.id, 86_399_999), room)
  assert.throws(() => sessions.resume(buyer, room.id, 86_400_000), { code: 'ROOM_EXPIRED' })
  assert.throws(() => sessions.close(buyer, room.id, 86_400_000), { code: 'ROOM_EXPIRED' })
  assert.equal(sessions.state(room.id, 86_400_000), 'expired')
  assert.throws(() => sessions.resume(other, room.id, 1), { code: 'ROOM_NOT_FOUND' })
  assert.throws(() => sessions.create(merchant, 1), { code: 'FORBIDDEN' })
})

test('buyers recover their own rooms by recency including empty and expired rooms', t => {
  const sessions = fixture(t)
  const first = sessions.create(buyer, 0)
  const next = sessions.create(buyer, 10_000)
  sessions.create(other, 20_000)
  assert.deepEqual(sessions.list(buyer, 86_400_000), [
    { ...next, status: 'active', taskCount: 0 },
    { ...first, status: 'expired', taskCount: 0 }
  ])
  assert.throws(() => sessions.list(merchant, 1), { code: 'FORBIDDEN' })
})

test('only the owner can close a room, and closing never renews its deadline', t => {
  const sessions = fixture(t)
  const room = sessions.create(buyer, 1)
  assert.throws(() => sessions.close(other, room.id, 2), { code: 'ROOM_NOT_FOUND' })
  assert.throws(() => sessions.close(merchant, room.id, 2), { code: 'FORBIDDEN' })
  const at = new Date(3).toISOString()
  const closed = sessions.close(buyer, room.id, 3)
  assert.deepEqual(closed, { ...room, closedAt: at, lastActiveAt: at })
  assert.throws(() => sessions.resume(buyer, room.id, 4), { code: 'ROOM_CLOSED' })
  assert.throws(() => sessions.close(buyer, room.id, 4), { code: 'ROOM_CLOSED' })
  assert.equal(sessions.state(room.id, 86_410_000), 'closed')
  assert.deepEqual(sessions.inspect(buyer, room.id), closed)
  assert.throws(() => sessions.inspect(other, room.id), { code: 'ROOM_NOT_FOUND' })
})
