import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createMerchant } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'

const buyer = { role: 'buyer', id: 'buyer-one' } as const
const other = { role: 'buyer', id: 'buyer-two' } as const
const approver = { role: 'merchant', id: 'approver' } as const
const terms = { quantity: 10, budget: 900, maxDays: 3 }
const close = { requestId: 'close' }
const command = { requestId: 'command', version: 1 }

test('closing one room preserves terminal tasks and other rooms, with durable actor-scoped replay', t => {
  const dir = mkdtempSync(join(tmpdir(), 'a2a-rooms-'))
  const file = join(dir, 'rooms.sqlite')
  let db = openDatabase(file)
  t.after(() => {
    if (db.isOpen) db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  let now = 0
  const service = createMerchant(db, () => now)
  const roomId = service.open(buyer, { requestId: 'open' }).id
  const own = service.open(buyer, { requestId: 'next' }).id
  const foreign = service.open(other, { requestId: 'open' }).id
  const start = (requestId: string, budget = 900) =>
    service.start(buyer, { ...terms, roomId, requestId, budget }, 'delegated')

  const completed = service.confirm(buyer, start('order', 1000).id, command)
  const declined = service.review(approver, start('reject').id, command, 'reject')
  const cancelled = service.cancel(buyer, start('cancel').id, command)
  const pending = start('approval')
  const offer = start('offer', 1000)
  const separate = service.start(buyer, { ...terms, roomId: own, requestId: 'elsewhere' }, 'standard')
  assert.deepEqual(service.rooms(other).map(r => r.id), [foreign])
  assert.throws(() => service.closeRoom(other, roomId, close), { code: 'ROOM_NOT_FOUND' })
  assert.throws(() => service.room(other, roomId), { code: 'ROOM_NOT_FOUND' })
  assert.throws(() => service.get(other, pending.id), { code: 'TASK_NOT_FOUND' })
  assert.throws(() => service.cancel(other, pending.id, command), { code: 'TASK_NOT_FOUND' })

  now = 1_000
  const closed = service.closeRoom(buyer, roomId, close)
  assert.equal(closed.closedAt, new Date(now).toISOString())
  assert.equal(service.rooms(buyer).find(r => r.id === roomId)?.taskCount, 5)
  assert.throws(() => service.closeRoom(buyer, own, close), { code: 'IDEMPOTENCY_CONFLICT' })
  assert.ok(service.closeRoom(other, foreign, close).closedAt)
  db.close()

  now = 2_000
  db = openDatabase(file)
  const restored = createMerchant(db, () => now)
  assert.deepEqual(restored.closeRoom(buyer, roomId, close), closed)
  assert.throws(() => restored.room(buyer, roomId), { code: 'ROOM_CLOSED' })
  assert.throws(() => restored.start(buyer, { ...terms, roomId, requestId: 'late' }, 'standard'),
    { code: 'ROOM_CLOSED' })
  assert.throws(() => restored.review(approver, pending.id, command, 'approve'), { code: 'ROOM_CLOSED' })
  assert.throws(() => restored.confirm(buyer, offer.id, { ...command, requestId: 'late' }),
    { code: 'ROOM_CLOSED' })
  assert.deepEqual(restored.room(buyer, own).tasks, [separate])
  assert.deepEqual(restored.get(approver, declined.id), declined)
  for (const original of [completed, cancelled]) {
    assert.deepEqual(restored.get(buyer, original.id), original)
  }
  for (const original of [pending, offer]) {
    const current = restored.get(buyer, original.id)
    assert.equal(current.status, 'cancelled')
    assert.deepEqual(current.availableActions, [])
    assert.equal(current.events.filter(entry => entry.type === 'close_room').length, 1)
  }
  assert.equal(restored.catalog().stock, 90)
})

test('a second cancellation fault rolls back closure, events and planning job before a safe retry', async t => {
  const db = openDatabase(':memory:')
  const decision = Promise.withResolvers<number>()
  const started = Promise.withResolvers<AbortSignal>()
  const service = createMerchant(db, Date.now, {
    decide: async (_context, _choices, signal) => {
      started.resolve(signal)
      return decision.promise
    }
  })
  t.after(() => {
    service.stop()
    db.close()
  })
  const roomId = service.open(buyer, { requestId: 'open' }).id
  service.start(buyer, { ...terms, roomId, requestId: 'first' }, 'standard')
  const job = service.start(buyer, { ...terms, roomId, requestId: 'second' }, 'delegated')
  const signal = await started.promise
  const before = service.room(buyer, roomId)
  db.exec(`
    CREATE TRIGGER fail_second BEFORE INSERT ON events
    WHEN NEW.type='close_room' AND EXISTS(SELECT 1 FROM events WHERE type='close_room')
    BEGIN SELECT RAISE(ABORT, 'second close event failed'); END
  `)
  assert.throws(() => service.closeRoom(buyer, roomId, close), /second close event failed/)
  assert.deepEqual(service.room(buyer, roomId), before)
  assert.equal(signal.aborted, false)
  assert.equal(db.prepare('SELECT count(*) AS n FROM planning_jobs').get()!.n, 1)

  db.exec('DROP TRIGGER fail_second')
  assert.ok(service.closeRoom(buyer, roomId, close).closedAt)
  assert.equal(signal.aborted, true)
  decision.resolve(0)
  await service.settle()
  assert.equal(db.prepare('SELECT count(*) AS n FROM planning_jobs').get()!.n, 0)
  assert.equal(service.get(approver, job.id).status, 'cancelled')
  assert.ok(service.list(buyer).every(task => task.status === 'cancelled'))
})

test('the fixed room deadline makes even one-millisecond-old quotes read-only for both parties', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  let now = 0
  const service = createMerchant(db, () => now)
  const room = service.open(buyer, { requestId: 'open' })
  now = Date.parse(room.expiresAt) - 1
  const input = { ...terms, roomId: room.id, requestId: 'approval' }
  const pending = service.start(buyer, input, 'delegated')
  const offer = service.start(buyer, { ...input, requestId: 'offer', budget: 1000 }, 'standard')
  const quote = service.start(buyer, { ...input, requestId: 'quote' }, 'standard')
  assert.equal(pending.status, 'awaiting_approval')
  assert.equal(offer.status, 'awaiting_confirmation')
  assert.equal(quote.status, 'escalation_suggested')

  now++
  const expired = { code: 'ROOM_EXPIRED' }
  assert.equal(service.rooms(buyer)[0].status, 'expired')
  assert.throws(() => service.room(buyer, room.id), expired)
  assert.throws(() => service.closeRoom(buyer, room.id, close), expired)
  assert.throws(() => service.start(buyer, { ...input, requestId: 'late' }, 'delegated'), expired)
  assert.throws(() => service.review(approver, pending.id, command, 'approve'), expired)
  assert.throws(() => service.confirm(buyer, offer.id, command), expired)
  assert.throws(() => service.revise(buyer, offer.id, { ...command, budget: 950 }), expired)
  assert.throws(() => service.delegate(buyer, quote.id, command), expired)
  assert.throws(() => service.cancel(buyer, quote.id, command), expired)
  assert.deepEqual(service.start(buyer, input, 'delegated'), service.get(buyer, pending.id))
  for (const actor of [buyer, approver]) {
    const tasks = service.list(actor)
    assert.equal(tasks.length, 3)
    for (const task of tasks) {
      assert.equal(task.status, 'expired')
      assert.deepEqual(task.availableActions, [])
      assert.equal(task.events.length, 1)
    }
  }
  assert.equal(service.catalog().stock, 100)
})
