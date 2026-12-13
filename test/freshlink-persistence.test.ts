import assert from 'node:assert/strict'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createFreshMerchant } from '../src/main.ts'
import { openDatabase, resetFreshHistory, transaction } from '../src/resource/memory-logs/index.ts'
import { getCatalog } from '../src/resource/open-resources/index.ts'
import { FreshResources } from '../src/resource/protected-business-resources/index.ts'

test('FreshLink persists the full negotiation, replays across restart and resets history and resources together', async t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'freshlink-history-'))
  const path = join(dir.path, 'freshlink.sqlite')
  let db = openDatabase(path, 'freshlink')
  t.after(() => {
    if (db.isOpen) db.close()
    dir.remove()
  })
  const buyer = { id: 'BREAKFAST', role: 'buyer' } as const
  const app = createFreshMerchant(db)
  const room = app.open(buyer, { requestId: 'open' })
  const task = app.quote(buyer, { requestId: 'quote', roomId: room.id, sku: 'MILK-001', cases: 6, requestedBy: '07:00' })
  const terms = { version: 1, requestId: 'negotiate', budgetSen: 40000 }
  app.delegate(buyer, task.id, terms)
  await app.settle()
  const result = app.get(buyer, task.id)
  assert.equal(result.status, 'awaiting_approval')
  db.close()
  assert.throws(() => openDatabase(path), /类型/)
  db = openDatabase(path, 'freshlink')
  const restored = createFreshMerchant(db)
  assert.deepEqual(restored.delegate(buyer, task.id, terms), result)
  const facts = new FreshResources(db)
  assert.throws(() => resetFreshHistory(db), /重置事务/)
  assert.throws(() => transaction(db, () => {
    resetFreshHistory(db)
    facts.reset(getCatalog(), 'tight-stop')
    throw new Error('abort reset')
  }), /abort reset/)
  assert.equal(facts.getRouteFacts('AM-01', 'BREAKFAST')?.nextLatest, '06:45')
  assert.deepEqual(restored.get(buyer, task.id), result)
  transaction(db, () => {
    resetFreshHistory(db)
    facts.reset(getCatalog(), 'tight-stop')
  })
  assert.equal(facts.getRouteFacts('AM-01', 'BREAKFAST')?.nextLatest, '06:40')
  assert.deepEqual(restored.list(buyer), [])
  assert.notEqual(restored.open(buyer, { requestId: 'open' }).id, room.id)
})

test('FreshLink demo reset rejects a legacy workbench connection', () => {
  const db = openDatabase(':memory:')
  try {
    db.exec("INSERT INTO rooms VALUES('workbench','original','2026-12-13')")
    assert.throws(() => transaction(db, () => resetFreshHistory(db)), /专用数据库/)
    assert.equal(db.prepare('SELECT buyer FROM rooms').get()?.buyer, 'original')
  } finally {
    db.close()
  }
})
