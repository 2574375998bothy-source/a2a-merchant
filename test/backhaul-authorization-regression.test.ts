import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { localBackhaul } from './backhaul-client.ts'

const buyer = { role: 'buyer', id: 'shipper' } as const
const fleet = { role: 'merchant', id: 'dispatcher' } as const
const guaranteed = { dock: 'guaranteed', driverAssist: true, bidCents: 240000 }
const quote = { action: 'start', requestId: 'quote', ...guaranteed }
const approve = { action: 'approve', requestId: 'approval', version: 1 }
const confirm = { action: 'confirm', requestId: 'book', version: 1 }

function fixture(t: TestContext) {
  const db = openDatabase(':memory:', 'backhaul')
  let now = 0
  const clock = () => now
  const service = createBackhaul(db, {}, clock)
  t.after(() => { service.stop(); db.close() })
  return { db, service, clock, setTime(ms: number) { now = ms } }
}

test('an equal maximum does not carry approval across a dock and assistance change', t => {
  const { db, service } = fixture(t)
  const first = service.execute(buyer, { ...quote, dock: 'reserved', driverAssist: false, bidCents: 245000 })
  assert.equal(first.offer?.maxCents, 255000)
  service.execute(fleet, approve, first.id)
  const next = service.execute(buyer, { ...guaranteed, action: 'revise', requestId: 'change', version: 1 }, first.id)
  assert.equal(next.version, 2)
  assert.equal(next.offer?.maxCents, first.offer.maxCents)
  assert.notEqual(next.offer?.waitCapCents, first.offer.waitCapCents)
  assert.equal(next.history?.[0].review, 'approve')
  // A lost V1 approval response must return the current view without approving V2.
  const replay = service.execute(fleet, approve, first.id)
  assert.equal(replay.version, 2)
  assert.equal(replay.status, 'awaiting_approval')
  assert.throws(() => service.execute(buyer, confirm, first.id), { code: 'STALE_VERSION' })
  assert.throws(() => service.execute(buyer, { ...confirm, version: 2 }, first.id), { code: 'INVALID_STATE' })
  const rejected = service.execute(fleet, { action: 'reject', requestId: 'reject', version: 2 }, first.id)
  assert.equal(rejected.status, 'declined')
  assert.deepEqual(rejected.events.map(e => e.type), ['start', 'approve', 'revise', 'reject'])
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 0)
})

test('a rejected review stays private across buyer HTTP detail, list and replay', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  const client = await localBackhaul()
  t.after(() => client.close())
  const request = { action: 'start', ...guaranteed }
  const task = await client.send(request, undefined, 'original')
  const path = '/api/tasks/' + task.id + '/review'
  const review = { action: 'reject', version: 1, requestId: 'reject', note: 'fleet-only-marker' }
  await assert.rejects(client.request('buyer', path, review), /FORBIDDEN/)
  const rejected = await client.request('merchant', path, review)
  assert.equal(rejected.events.at(-1).note, review.note)
  assert.ok(rejected.internal.floorCents > 0)
  const detail = await client.request('buyer', '/a2a/tasks/' + task.id)
  const list = await client.request('buyer', '/a2a/tasks')
  const replay = await client.send(request, undefined, 'original')
  assert.equal(replay.status, 'declined')
  assert.equal(replay.events.at(-1)?.type, 'reject')
  assert.deepEqual(replay.availableActions, [])
  assert.equal(replay.booking, undefined)
  assert.deepEqual(detail.artifacts[0].parts[0].data, replay)
  assert.deepEqual(list.tasks, [detail])
  assert.doesNotMatch(JSON.stringify([detail, list, replay]),
    /fleet-only-marker|note|internal|decision|floorCents|incrementalCents|cycleCostCents|gainCents|balanceCents|candidateId|selection|principal/)
  await assert.rejects(client.send({ action: 'revise', ...guaranteed }, task), /INVALID_STATE/)
})

test('buyer maxTotal gates both the confirm action and the write at the all-in cent boundary', t => {
  const { db, service } = fixture(t)
  const { id, offer } = service.execute(buyer, quote)
  assert.equal(offer?.maxCents, 255000)
  service.execute(fleet, approve, id)
  const short = { ...buyer, maxTotal: 254999 }
  assert.deepEqual(service.get(short, id).availableActions, ['revise', 'cancel'])
  assert.throws(() => service.execute(short, confirm, id), { status: 403, code: 'AMOUNT_LIMIT' })
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 0)
  const exact = { ...buyer, maxTotal: 255000 }
  assert.ok(service.get(exact, id).availableActions.includes('confirm'))
  assert.equal(service.execute(exact, confirm, id).booking?.version, 1)
})

test('a fresh confirmation request after completion and expiry returns the sole booking', t => {
  const { db, service, setTime } = fixture(t)
  const { id, expiresAt } = service.execute(buyer, quote)
  service.execute(fleet, approve, id)
  const done = service.execute(buyer, confirm, id)
  assert.ok(done.booking?.id)
  setTime(Date.parse(expiresAt) + 1)
  const retry = service.execute(buyer, { ...confirm, requestId: 'new-request' }, id)
  assert.deepEqual(retry.booking, done.booking)
  assert.equal(retry.status, 'completed')
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 1)
  assert.equal(db.prepare("SELECT count(*) n FROM events WHERE type='confirm'").get()!.n, 1)
})

test('the approval window closes at the quote deadline while the room still permits revision', t => {
  const { db, service, setTime } = fixture(t)
  const { id, expiresAt } = service.execute(buyer, quote)
  setTime(Date.parse(expiresAt) - 1)
  assert.ok(service.get(fleet, id).availableActions.includes('approve'))
  setTime(Date.parse(expiresAt))
  assert.deepEqual(service.get(fleet, id).availableActions, [])
  assert.throws(() => service.execute(fleet, approve, id), { status: 409, code: 'INVALID_STATE' })
  assert.equal(service.get(buyer, id).status, 'expired')
  const next = service.execute(buyer, { ...guaranteed, action: 'revise', requestId: 'refresh', version: 1 }, id)
  assert.equal(next.status, 'awaiting_approval')
  assert.equal(next.version, 2)
  assert.deepEqual(next.events.map(e => e.type), ['start', 'revise'])
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 0)
})

test('a restarted manager rechecks dispatch evidence before booking an approved quote', t => {
  const { db, service, clock } = fixture(t)
  const { id } = service.execute(buyer, quote)
  assert.equal(service.execute(fleet, approve, id).status, 'awaiting_confirmation')
  service.stop()
  const restored = createBackhaul(db, { operationsVerified: false }, clock)
  try {
    assert.throws(() => restored.execute(buyer, confirm, id), { status: 409, code: 'REQUOTE_REQUIRED' })
    assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 0)
    assert.deepEqual(restored.get(buyer, id).events.map(e => e.type), ['start', 'approve'])
    assert.equal(db.prepare("SELECT count(*) n FROM receipts WHERE action='confirm'").get()!.n, 0)
  } finally { restored.stop() }
})
