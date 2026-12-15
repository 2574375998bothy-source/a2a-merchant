import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { SessionRoom } from '../src/coordination/session-room/index.ts'
import { createBackhaul } from '../src/main.ts'
import { MemoryLogs, openDatabase } from '../src/resource/memory-logs/index.ts'
import { localBackhaul } from './backhaul-client.ts'

const buyer = { role: 'buyer', id: 'owner' } as const
const fleet = { role: 'merchant', id: 'fleet' } as const
const terms = { dock: 'flexible', driverAssist: false }
const start = { ...terms, action: 'start', requestId: 'start' }
const approve = { action: 'approve', requestId: 'approve', version: 1 }
const confirm = { action: 'confirm', requestId: 'confirm', version: 1 }
const cancel = { action: 'cancel', requestId: 'cancel', version: 1 }
const deadline = 24 * 60 * 60_000
const expired = { status: 410, code: 'ROOM_EXPIRED' }

function fixture(t: TestContext, options: Parameters<typeof createBackhaul>[1] = {}) {
  const db = openDatabase(':memory:', 'backhaul')
  let now = 0
  const service = createBackhaul(db, options, () => now)
  t.after(async () => {
    service.stop()
    await service.settle()
    db.close()
  })
  return { service, db, setTime(ms: number) { now = ms } }
}

test('an expired quote can still be cancelled until the room deadline and replayed afterwards', t => {
  const { service, setTime } = fixture(t)
  const { id } = service.execute(buyer, start)
  setTime(deadline - 1)
  const quote = service.get(buyer, id)
  assert.equal(quote.status, 'expired')
  assert.deepEqual(quote.availableActions, ['revise', 'cancel'])
  const done = service.execute(buyer, cancel, id)
  assert.equal(done.status, 'cancelled')
  assert.deepEqual(done.events.map(e => e.type), ['start', 'cancel'])
  setTime(deadline + 1)
  assert.deepEqual(service.execute(buyer, cancel, id), done)
})

test('D01: at the room deadline a rejected cancellation leaves the task and audit trail intact', t => {
  const { db, service, setTime } = fixture(t)
  const { id, roomId } = service.execute(buyer, start)
  setTime(deadline)
  const before = service.get(buyer, id)
  const stored = () => db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
  const original = stored()
  assert.equal(before.status, 'expired')
  assert.throws(() => service.execute(fleet, approve, id), { code: 'INVALID_STATE' })
  assert.throws(() => service.execute(buyer, confirm, id), { code: 'INVALID_STATE' })
  assert.throws(() => service.execute(buyer, { ...terms, action: 'revise', requestId: 'revise', version: 1 }, id), expired)
  assert.throws(() => service.execute(buyer, { ...start, requestId: 'another' }, undefined, roomId), expired)
  assert.throws(() => service.execute(buyer, cancel, id), expired)
  assert.deepEqual(stored(), original)
  assert.deepEqual(service.get(buyer, id), before)
  assert.deepEqual(before.availableActions, [])
  assert.deepEqual(db.prepare('SELECT type FROM events ORDER BY seq').all().map(row => row.type), ['start'])
  assert.equal(db.prepare('SELECT count(*) n FROM receipts').get()!.n, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 0)
})

test('after room expiry both HTTP cancellation routes refuse writes and history remains readable', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  const client = await localBackhaul()
  t.after(() => client.close())
  const inquiry = { ...terms, action: 'start' }
  const task = await client.send(inquiry, undefined, 'initial')
  await client.review(task)
  t.mock.timers.setTime(deadline + 1)
  const path = '/a2a/tasks/' + task.id
  await assert.rejects(client.request('buyer', path + ':cancel', {
    metadata: { requestId: 'direct', version: task.version }
  }), /ROOM_EXPIRED/)
  await assert.rejects(client.send({ action: 'cancel' }, task), /ROOM_EXPIRED/)
  await assert.rejects(client.send({ action: 'confirm' }, task), /INVALID_STATE/)
  const replay = await client.send(inquiry, undefined, 'initial')
  assert.equal(replay.status, 'expired')
  assert.deepEqual(replay.availableActions, [])
  assert.deepEqual(replay.events.map(e => e.type), ['start', 'approve'])
  assert.equal(replay.booking, undefined)
  const detail = await client.request('buyer', path)
  assert.deepEqual(detail.artifacts[0].parts[0].data, replay)
  assert.deepEqual((await client.request('buyer', '/a2a/tasks')).tasks, [detail])
  assert.deepEqual((await client.request('merchant', '/api/tasks'))[0].availableActions, [])
})

test('a closed room is read-only even while the quote would still be valid', t => {
  const { db, service, setTime } = fixture(t)
  const { id, roomId } = service.execute(buyer, start)
  const memory = new MemoryLogs(db, () => 1)
  memory.atomic(now => new SessionRoom(memory).close(buyer, roomId, now))
  setTime(2)
  assert.throws(() => service.execute(buyer, cancel, id), { status: 410, code: 'ROOM_CLOSED' })
  assert.deepEqual(service.get(buyer, id).availableActions, [])
  assert.deepEqual(service.get(fleet, id).availableActions, [])
  assert.deepEqual(service.get(buyer, id).events.map(e => e.type), ['start'])
})

test('completed bookings remain readable and repeat confirmation cannot book again after room expiry', t => {
  const { db, service, setTime } = fixture(t)
  const { id } = service.execute(buyer, start)
  service.execute(fleet, approve, id)
  const done = service.execute(buyer, confirm, id)
  assert.ok(done.booking?.id)
  setTime(deadline)
  const other = { ...buyer, id: 'other' }
  const changes = db.prepare('SELECT total_changes() AS n')
  const before = changes.get()!.n
  assert.throws(() => service.get(other, id), { status: 404, code: 'TASK_NOT_FOUND' })
  assert.deepEqual(service.list(other), [])
  assert.throws(() => service.execute(other, confirm, id), { status: 404, code: 'TASK_NOT_FOUND' })
  assert.deepEqual(service.get(buyer, id), done)
  assert.deepEqual(service.execute(buyer, confirm, id), done)
  assert.equal(changes.get()!.n, before)
  assert.deepEqual(service.execute(buyer, { ...confirm, requestId: 'retry' }, id), done)
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 1)
})

test('denied cancellation preserves the planning job for internal expiry and other rooms can publish', async t => {
  const { db, service, setTime } = fixture(t, { planning: {} })
  const pending = service.execute(buyer, start)
  assert.equal(pending.status, 'planning')
  // Advance before the worker's first microtask. Only the planner may finish its claim.
  setTime(deadline)
  assert.throws(() => service.execute(buyer, cancel, pending.id), expired)
  assert.equal(db.prepare('SELECT count(*) n FROM planning_jobs').get()!.n, 1)
  const next = service.execute(buyer, { ...start, requestId: 'fresh' })
  await service.settle()
  const history = service.get(buyer, pending.id)
  assert.equal(history.status, 'expired')
  assert.deepEqual(history.events.map(e => e.type), ['start', 'planning_started', 'planning_expired'])
  assert.deepEqual(history.availableActions, [])
  assert.equal(service.get(buyer, next.id).status, 'awaiting_approval')
  assert.equal(db.prepare('SELECT count(*) n FROM planning_jobs').get()!.n, 0)
})
