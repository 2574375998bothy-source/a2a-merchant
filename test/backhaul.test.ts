import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { localBackhaul } from './backhaul-client.ts'

const start = { action: 'start', dock: 'flexible', driverAssist: false }
const confirm = { action: 'confirm' }
const reservation = { action: 'revise', dock: 'reserved', driverAssist: false, bidCents: 245000 }
const buyer = { id: 'fruit', role: 'buyer' } as const
const merchant = { id: 'dispatcher', role: 'merchant' } as const

test('real HTTP repricing invalidates V2 approval, protects costs and books only V4', async t => {
  const client = await localBackhaul()
  t.after(() => client.close())
  const v1 = await client.send(start, undefined, 'initial')
  assert.equal(v1.offer?.maxCents, 295000)
  assert.equal((await client.send(start, undefined, 'initial')).id, v1.id)
  await assert.rejects(client.send({ ...start, driverAssist: true }, undefined, 'initial'), /IDEMPOTENCY_CONFLICT/)
  const v2 = await client.send(reservation, v1)
  assert.equal(v2.offer?.maxCents, 255000)
  assert.equal((await client.review(v2)).internal?.balanceCents, 11202)
  const v3 = await client.send({ ...reservation, driverAssist: true }, v2)
  assert.equal(v3.offer?.maxCents, 262500)
  assert.equal(v3.status, 'awaiting_approval')
  await assert.rejects(client.send(confirm, v2), /STALE_VERSION/)
  await assert.rejects(client.send(confirm, v3), /INVALID_STATE/)
  await assert.rejects(client.review(v2), /STALE_VERSION/)
  const v4 = await client.send({ action: 'revise', dock: 'guaranteed', driverAssist: true, bidCents: 240000 }, v3)
  assert.equal(v4.id, v1.id)
  assert.equal(v4.version, 4)
  assert.equal(v4.offer?.maxCents, 255000)
  assert.doesNotMatch(JSON.stringify(v4), /internal|floorCents|note|调度复核|cycleCost/)
  await client.review(v4)
  const done = await client.send(confirm, v4, 'book')
  assert.equal(done.status, 'completed')
  assert.equal(done.booking?.version, 4)
  assert.equal((await client.send(confirm, v4, 'book')).booking?.id, done.booking?.id)
  assert.deepEqual(done.events.filter(e => e.type === 'approve').map(e => e.version), [2, 4])
  assert.equal((await client.send(start)).status, 'unavailable')
})

test('roles, invalid terms and approval authority are checked before changes', async t => {
  const client = await localBackhaul()
  t.after(() => client.close())
  await assert.rejects(client.send({ ...start, budget: 0 }), /INVALID_INPUT/)
  await assert.rejects(client.send({ ...start, bidCents: 0.4 }), /INVALID_INPUT/)
  await assert.rejects(client.request('buyer', '/api/tasks'), /FORBIDDEN/)
  const v1 = await client.send(start)
  await assert.rejects(client.send({ action: 'approve' }, v1), /FORBIDDEN/)
  await assert.rejects(client.request('merchant', '/a2a/tasks/' + v1.id), /FORBIDDEN/)
  await client.review(v1, 'reject')
  await assert.rejects(client.send(confirm, v1), /INVALID_STATE/)
})

test('concurrent approvals do not reserve capacity, one transaction wins the run', async t => {
  const c = await localBackhaul()
  t.after(() => c.close())
  const a = await c.send(start)
  const b = await c.send(start)
  await c.review(a)
  await c.review(b)
  const results = await Promise.allSettled([c.send(confirm, a), c.send(confirm, b)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const failure = results.find(r => r.status === 'rejected')
  assert.match(failure?.reason.message, /RUN_TAKEN/)
})

test('schema 2 backhaul approvals without candidate identities survive migration', t => {
  const dir = mkdtempSync(join(tmpdir(), 'backhaul-migration-'))
  const path = join(dir, 'run.sqlite')
  let db = openDatabase(path, 'backhaul')
  t.after(() => {
    if (db.isOpen) db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const service = createBackhaul(db, {}, () => 0)
  const task = service.execute(buyer, { ...start, requestId: 'quote' })
  const approval = { action: 'approve', requestId: 'approval', version: 1 }
  service.execute(merchant, approval, task.id)
  // Reproduce both the old proposal snapshot and event layout in this disposable database.
  db.exec(`UPDATE proposals SET snapshot = json_remove(snapshot,
    '$.plan.selection', '$.plan.advice', '$.plan.internal.decision')`)
  const approved = service.get(merchant, task.id)
  assert.equal(approved.advice, undefined)
  assert.equal(approved.internal?.decision, undefined)
  db.exec('ALTER TABLE events DROP COLUMN candidate_id; PRAGMA user_version=2')
  db.close()
  assert.throws(() => openDatabase(path), /类型/)
  db = openDatabase(path, 'backhaul')
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 3)
  const restored = createBackhaul(db, {}, () => 1)
  assert.deepEqual(restored.execute(merchant, approval, task.id), approved)
  const command = { ...confirm, version: 1, requestId: 'book' }
  const done = restored.execute(buyer, command, task.id)
  assert.equal(done.status, 'completed')
  assert.deepEqual(restored.execute(buyer, command, task.id).booking, done.booking)
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 1)
  assert.equal(db.prepare('SELECT count(candidate_id) n FROM events').get()!.n, 0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('reopening a dedicated DB preserves the exact booking and expired quotes cannot be accepted', t => {
  const dir = mkdtempSync(join(tmpdir(), 'backhaul-'))
  const path = join(dir, 'run.sqlite')
  let db = openDatabase(path, 'backhaul')
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  let now = 0
  const service = createBackhaul(db, {}, () => now)
  const v1 = service.execute(buyer, { ...start, requestId: 'a' })
  assert.throws(() => service.get({ ...buyer, id: 'other' }, v1.id), /任务不存在/)
  assert.throws(() => service.execute({ ...merchant, maxTotal: 294999 },
    { action: 'approve', requestId: 'over', version: 1 }, v1.id), /授权额度/)
  service.execute(merchant, { action: 'approve', requestId: 'b', version: 1 }, v1.id)
  now += 900000
  assert.throws(() => service.execute(buyer, { ...confirm, requestId: 'c', version: 1 }, v1.id), /当前状态/)
  service.execute(buyer, { ...reservation, requestId: 'd', version: 1 }, v1.id)
  service.execute(merchant, { action: 'approve', requestId: 'e', version: 2 }, v1.id)
  const done = service.execute(buyer, { ...confirm, requestId: 'f', version: 2 }, v1.id)
  db.close()
  assert.throws(() => openDatabase(path), /类型/)
  db = openDatabase(path, 'backhaul')
  const restored = createBackhaul(db).get(buyer, v1.id)
  assert.deepEqual(restored.booking, done.booking)
  assert.deepEqual(restored.offer, done.offer)
  assert.equal(restored.booking?.version, 2)
})
