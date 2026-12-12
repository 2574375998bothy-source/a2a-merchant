import assert from 'node:assert/strict'
import test from 'node:test'
import type { Room } from '../../contracts.ts'
import { SessionRoom } from './index.ts'

test('room ownership and its 24-hour deadline are checked independently', () => {
  const rooms = new Map<string, Room>()
  const sessions = new SessionRoom({
    createRoom(owner, room) { rooms.set(owner + room.id, room) },
    room(owner, id) { return rooms.get(owner + id) }
  })
  const buyer = { id: 'one', role: 'buyer' } as const
  const room = sessions.create(buyer, 0)
  assert.deepEqual(sessions.resume(buyer, room.id, 86_399_999), room)
  assert.throws(() => sessions.resume(buyer, room.id, 86_400_000), { code: 'ROOM_EXPIRED' })
  assert.throws(() => sessions.resume({ ...buyer, id: 'two' }, room.id, 1), { code: 'ROOM_NOT_FOUND' })
  assert.throws(() => sessions.create({ ...buyer, role: 'merchant' }, 1), { code: 'FORBIDDEN' })
})
