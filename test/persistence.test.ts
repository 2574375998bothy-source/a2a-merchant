import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Worker } from 'node:worker_threads'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import type { Task } from '../src/contracts.ts'
import { createMerchant } from '../src/main.ts'

const buyer = { id: 'b', role: 'buyer' } as const
const request = { requestId: 'start', quantity: 60, budget: 6000, maxDays: 3 }
const confirmation = { requestId: 'confirm', version: 1 }

function databaseFile(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'a2a-merchant-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  return join(dir, 'store.sqlite')
}

test('restart and replay keep identity, inventory, and one order', t => {
  const file = databaseFile(t)
  const db = openDatabase(file)
  const merchant = createMerchant(db)
  const quote = merchant.start(buyer, request, 'delegated')
  const order = merchant.confirm(buyer, quote.id, confirmation)
  db.close()

  const reopened = openDatabase(file)
  try {
    const restored = createMerchant(reopened)
    assert.deepEqual(restored.start(buyer, request, 'delegated'), order)
    assert.deepEqual(restored.confirm(buyer, quote.id, confirmation), order)
    assert.deepEqual(restored.confirm(buyer, quote.id, { version: 1, requestId: 'fresh' }), order)
    assert.equal(restored.catalog().stock, 40)
    assert.equal(restored.room(buyer, quote.roomId).tasks.length, 1)
    assert.equal(reopened.prepare('SELECT count(*) AS n FROM orders').get()!.n, 1)
  } finally {
    reopened.close()
  }
})

test('an interrupted order insert rolls back stock, confirmation, audit and receipt together', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  const merchant = createMerchant(db)
  const quote = merchant.start(buyer, request, 'delegated')
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON orders BEGIN SELECT RAISE(ABORT, 'fault injection'); END")
  assert.throws(() => merchant.confirm(buyer, quote.id, confirmation), /fault injection/)
  assert.equal(merchant.catalog().stock, 100)
  assert.deepEqual(merchant.get(buyer, quote.id), quote)
  db.exec('DROP TRIGGER fail')
  assert.equal(merchant.confirm(buyer, quote.id, confirmation).status, 'completed')
})

test('two independent writers compete for the last stock', { timeout: 15000 }, async t => {
  const file = databaseFile(t)
  const db = openDatabase(file)
  const merchant = createMerchant(db)
  const tasks = ['one', 'two'].map(requestId => merchant.start(buyer, { ...request, requestId }, 'delegated'))
  db.close()

  const workers = tasks.map(task => new Worker(new URL('./writer.ts', import.meta.url), {
    workerData: { file, id: task.id, buyer }
  }))
  t.after(async () => { await Promise.all(workers.map(worker => worker.terminate())) })
  await Promise.all(workers.map(worker => once(worker, 'message')))
  const outcomes = await Promise.all(workers.map(async worker => {
    const response = once(worker, 'message')
    worker.postMessage('confirm')
    const [result] = await response
    return (result as Task).status
  }))
  assert.deepEqual(outcomes.sort(), ['completed', 'unavailable'])
  const restored = openDatabase(file)
  try {
    assert.equal(createMerchant(restored).catalog().stock, 40)
    assert.equal(restored.prepare('SELECT count(*) AS n FROM orders').get()!.n, 1)
  } finally {
    restored.close()
  }
})
