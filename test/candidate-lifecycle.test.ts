import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Proposal } from '../src/contracts.ts'
import { TaskManager, type PlanningOptions } from '../src/coordination/task-manager/index.ts'
import { MemoryLogs, openDatabase } from '../src/resource/memory-logs/index.ts'
import { BusinessResources } from '../src/resource/protected-business-resources/index.ts'
import { deliveryOptions, type ServiceOption } from '../src/resource/open-resources/index.ts'

const buyer = { role: 'buyer', id: 'b' } as const
const merchant = { role: 'merchant', id: 'm' } as const
const request = { requestId: 'start', quantity: 10, budget: 900, maxDays: 3 }
const action = { requestId: 'command', version: 1 }
const conflict = { code: 'INVALID_STATE', status: 409 }
const first = deliveryOptions()[1]
const other = { ...first, service: '备选', resourceId: 'other' }

function fixture(t: TestContext, options?: PlanningOptions) {
  const db = openDatabase(':memory:')
  const source = { services: [first, other] as ServiceOption[] }
  const store = new MemoryLogs(db)
  const manager = new TaskManager(store, new BusinessResources(db), options, () => source.services)
  const proposal = (id: string) => store.task(merchant, id).proposal
  function replace(id: string, snapshot: Proposal) {
    db.prepare('UPDATE proposals SET snapshot=? WHERE task_id=? AND version=1').run(JSON.stringify(snapshot), id)
  }
  t.after(() => { manager.stop(); db.close() })
  return { manager, db, source, proposal, replace }
}

for (const by of ['id', 'index']) {
  test('same-price, same-day selection by ' + by + ' survives reordering through approval and order', async t => {
    let chosen: string | undefined
    const { manager, db, source, proposal } = fixture(t, {
      decide: async (_, choices) => {
        const index = choices.findIndex(c => c.service === other.service)
        chosen = choices[index].candidateId
        choices[index].candidateId = 'modified copy'
        choices[index].total = 1
        return by === 'id' ? chosen : index
      }
    })
    const { id } = manager.start(buyer, request, 'delegated')
    source.services.reverse()
    await manager.settle()
    const snapshot = proposal(id)
    assert.equal(snapshot.plan.selection?.resourceId, other.resourceId)
    assert.equal(snapshot.plan.selection?.candidateId, chosen)
    assert.deepEqual(snapshot.plan.offer, { total: 900, days: 3 })
    const pending = manager.get(merchant, id)
    assert.match(pending.internal!.rationale, /备选/)
    assert.equal(manager.get(buyer, id).offer, undefined)
    assert.doesNotMatch(JSON.stringify(pending), /candidateId|resourceId|selection/)
    manager.review(merchant, id, action, 'approve')
    const completed = manager.confirm(buyer, id, action)
    assert.equal(completed.status, 'completed')
    assert.doesNotMatch(JSON.stringify(completed), /candidateId|resourceId|selection|备选|internal/)
    assert.deepEqual(manager.confirm(buyer, id, action), completed)
    const events = db.prepare('SELECT type, candidate_id FROM events WHERE candidate_id IS NOT NULL ORDER BY seq').all()
    assert.deepEqual(events.map(e => e.type), ['planning_finished', 'approve', 'confirm', 'ordered'])
    assert.ok(events.every(e => e.candidate_id === chosen))
    assert.equal(manager.catalog().stock, 90)
  })
}

for (const [change, services, event] of [
  ['replacement with identical price and days', [other], 'planning_stale'],
  ['service change on the same resource', [{ ...first, service: 'changed' }], 'planning_stale'],
  ['new automatic discount', [{ ...first, unitPrice: 94 }], 'planning_stale'],
  ['duplicate candidate', [first, first], 'planning_invalid_catalog']
] as const) {
  test('in-flight decision fails safely after ' + change, async t => {
    const { manager, source, db } = fixture(t, {
      decide: async (_, choices) => choices.find(c => c.service === first.service)!.candidateId
    })
    const { id } = manager.start(buyer, request, 'delegated')
    source.services = [...services]
    await manager.settle()
    const result = manager.get(merchant, id)
    assert.equal(result.status, 'planning_failed')
    assert.equal(result.events.at(-1)?.type, event)
    assert.equal(result.offer, undefined)
    assert.equal(db.prepare('SELECT count(*) n FROM planning_jobs').get()!.n, 0)
    assert.equal(manager.catalog().stock, 100)
  })
}

test('a selector cannot introduce an ID outside the original snapshot', async t => {
  const { manager } = fixture(t, { decide: async () => 'other' })
  const { id } = manager.start(buyer, request, 'delegated')
  await manager.settle()
  assert.equal(manager.get(merchant, id).events.at(-1)?.type, 'planning_invalid')
})

test('a bad catalog at claim time cannot strand queued work or prevent the next quote', async t => {
  const { manager, source, db } = fixture(t, {})
  for (let n = 0; n < 5; n++) {
    manager.start(buyer, { ...request, requestId: 'quote-' + n }, 'delegated')
  }
  source.services = [first, first]
  await manager.settle()
  const tasks = manager.list(merchant)
  assert.equal(tasks.length, 5)
  assert.ok(tasks.every(task => task.events.at(-1)?.type === 'planning_invalid_catalog'))
  assert.equal(db.prepare('SELECT count(*) n FROM planning_jobs').get()!.n, 0)
  source.services = [first]
  const { id } = manager.start(buyer, request, 'delegated')
  await manager.settle()
  assert.equal(manager.get(merchant, id).status, 'awaiting_approval')
})

test('a withdrawn catalog produces an accurate unavailable event without deducting stock', t => {
  const { manager, source } = fixture(t)
  const { id } = manager.start(buyer, { ...request, budget: 1000 }, 'delegated')
  source.services = []
  const result = manager.confirm(buyer, id, action)
  assert.equal(result.status, 'unavailable')
  assert.match(result.events.at(-1)!.label, /交付方式/)
  assert.equal(manager.catalog().stock, 100)
})

test('approval and confirmation recheck live resources and cannot transfer a decision to a twin', t => {
  const { manager, db, source, proposal, replace } = fixture(t)
  source.services = [first]
  const { id } = manager.start(buyer, request, 'delegated')
  const original = proposal(id)
  source.services = [other]
  const twin = manager.start(buyer, { ...request, requestId: 'twin' }, 'delegated')
  const approve = () => manager.review(merchant, id, action, 'approve')
  const confirm = () => manager.confirm(buyer, id, action)
  assert.throws(approve, conflict)
  source.services = [first]
  approve()
  source.services = [other]
  assert.throws(confirm, conflict)
  source.services = [first, other]
  replace(id, proposal(twin.id))
  assert.throws(confirm, conflict)
  const stripped = structuredClone(original)
  delete stripped.plan.selection
  source.services = [first]
  replace(id, stripped)
  assert.throws(confirm, conflict)
  replace(id, original)
  db.prepare("UPDATE events SET candidate_id='wrong' WHERE type='approve'").run()
  assert.throws(confirm, conflict)
  assert.equal(manager.catalog().stock, 100)
  assert.equal(db.prepare("SELECT count(*) n FROM events WHERE type='confirm'").get()!.n, 0)
  db.prepare("UPDATE events SET candidate_id=? WHERE type='approve'").run(original.plan.selection!.candidateId)
  assert.equal(confirm().status, 'completed')
  assert.equal(manager.catalog().stock, 90)
})

test('standard offers cannot switch resource or silently downgrade to legacy matching', t => {
  const { manager, source, proposal, replace } = fixture(t)
  source.services = [first]
  const roomId = manager.open(buyer, { requestId: 'room' }).id
  const { id } = manager.start(buyer, { ...request, roomId, budget: 1000 }, 'standard')
  const original = proposal(id)
  const confirm = () => manager.confirm(buyer, id, action)
  source.services = [other]
  assert.throws(confirm, conflict)
  source.services = [first]
  const stripped = structuredClone(original)
  delete stripped.plan.selection
  replace(id, stripped)
  assert.throws(confirm, conflict)
  replace(id, original)
  assert.equal(confirm().status, 'completed')
})
