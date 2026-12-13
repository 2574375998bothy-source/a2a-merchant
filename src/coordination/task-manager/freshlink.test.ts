import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { FreshAdvice, FreshChoice, FreshProposal } from '../../contracts.ts'
import { MemoryLogs, openDatabase } from '../../resource/memory-logs/index.ts'
import { getCatalog } from '../../resource/open-resources/index.ts'
import { FreshResources } from '../../resource/protected-business-resources/index.ts'
import { FreshTaskManager } from './index.ts'

const store = { role: 'buyer', id: 'MINIMART' } as const
const merchant = { role: 'merchant', id: 'warehouse' } as const
const delegate = { requestId: 'mix', version: 1, mixBatches: true }

function setup(t: TestContext) {
  const db = openDatabase(':memory:', 'freshlink')
  t.after(() => db.close())
  const facts = new FreshResources(db)
  facts.initialize(getCatalog())
  let now = Date.now()
  const pending: { choices: FreshChoice[]; inTransaction: boolean; reply: PromiseWithResolvers<FreshAdvice> }[] = []
  const service = new FreshTaskManager(new MemoryLogs<FreshProposal>(db, () => now), facts, {
    mode: 'model',
    choose(choices) {
      const reply = Promise.withResolvers<FreshAdvice>()
      pending.push({ choices, reply, inTransaction: db.isTransaction })
      return reply.promise
    }
  })
  const room = service.open(store, { requestId: 'room' })
  const input = { requestId: 'quote', roomId: room.id, sku: 'YOG-001', cases: 8, requestedBy: '07:00' }
  const { id } = service.quote(store, input)
  assert.equal(pending.length, 0)
  const answer = (i: number) => pending[i].reply.resolve({
    id: pending[i].choices[0].id, suggestion: 'ask_later', modelCalls: 1, tokens: 35
  })
  return { db, pending, service, input, id, answer, expire: () => { now += 15 * 60000 } }
}

test('FreshLink releases the transaction before choosing and rechecks stock before publishing', async t => {
  const { db, service, pending, id, answer } = setup(t)
  const response = service.delegate(store, id, delegate)
  assert.equal(response.status, 'negotiating')
  assert.equal(pending[0].inTransaction, false)
  assert.deepEqual(service.delegate(store, id, delegate), response)
  assert.equal(pending.length, 1)
  assert.doesNotMatch(JSON.stringify(pending[0].choices), /Y1|MINIMART|AM-01|floorSen|allocation|incrementalCost/)
  db.exec("UPDATE inventory_batches SET reserved=on_hand WHERE id='Y1'")
  answer(0)
  await service.settle()
  const result = service.get(store, id)
  assert.equal(result.status, 'needs_revision')
  assert.equal(result.offer, undefined)
  assert.equal(result.version, 2)
  assert.equal(db.prepare('SELECT count(*) AS n FROM proposals').get()?.n, 2)
})

test('FreshLink older model results cannot overwrite revisions, cancellations or expiration', async t => {
  for (const outcome of ['revised', 'cancelled', 'expired']) {
    const { service, id, answer, expire } = setup(t)
    service.delegate(store, id, delegate)
    if (outcome === 'revised') {
      service.revise(store, id, { version: 2, requestId: 'cap', maxShortCases: 2 })
      answer(1)
    } else if (outcome === 'cancelled') service.cancel(store, id, { version: 2, requestId: 'c' })
    else expire()
    answer(0)
    await service.settle()
    const current = service.get(store, id)
    if (outcome === 'revised') {
      assert.equal(current.version, 3)
      assert.equal(current.offer?.totalSen, 30600)
      assert.equal(current.events.filter(e => e.type === 'proposal').length, 1)
      assert.equal(service.get(merchant, id).internal?.decision?.tokens, 35)
    } else {
      assert.equal(current.status, outcome)
      assert.equal(current.offer, undefined)
      assert.equal(current.events.some(e => e.type === 'proposal'), false)
    }
  }
})

test('FreshLink rejects unexpected buyer fields and invalid revisions without saving them', t => {
  const { service, pending, id, input, db } = setup(t)
  for (const extra of [{ store: 'CAFE' }, { budgetSen: 30000 }, { privateSalesForecast: 2 },
    { cases: 0 }, { cases: 1.5 }, { requestedBy: '7:00' }]) {
    assert.throws(() => service.quote(store, { ...input, ...extra }), { code: 'INVALID_INPUT' })
  }
  for (const change of [{ waiveFee: 'yes' }, { maxShortCases: -1 }, { sku: 'OAT-001' },
    { requestedBy: '24:00' }, { minLongDays: 0 }, { budgetSen: 29.50 }]) {
    assert.throws(() => service.delegate(store, id, { ...delegate, ...change }), { code: 'INVALID_INPUT' })
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get()?.n, 2)
  assert.equal(pending.length, 0)
})

test('FreshLink rejects model failures without substituting a rules quote or logging provider data', async t => {
  const { service, id, pending, db } = setup(t)
  service.delegate(store, id, delegate)
  pending[0].reply.reject(new Error('test-provider-detail'))
  await service.settle()
  assert.equal(service.get(store, id).status, 'needs_revision')
  assert.equal(service.get(merchant, id).offer, undefined)
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM events').all()), /test-provider-detail/)
  service.revise(store, id, { requestId: 'retry', version: 2 })
  pending[1].reply.resolve({ id: 'missing', modelCalls: 1, tokens: 0, suggestion: 'offer' })
  await service.settle()
  assert.equal(service.get(store, id).status, 'needs_revision')
})
