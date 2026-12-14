import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { MemoryLogs, openDatabase } from '../../resource/memory-logs/index.ts'
import { BusinessResources } from '../../resource/protected-business-resources/index.ts'
import { TaskManager, type PlanningOptions } from './index.ts'

const buyer = { id: 'a', role: 'buyer' } as const
const approver = { id: 'm', role: 'merchant' } as const
const input = { requestId: 'q', quantity: 10, budget: 900, maxDays: 3 }
const cmd = { requestId: 'change', version: 1 }

function fixture(t: TestContext, options: PlanningOptions) {
  const db = openDatabase(':memory:')
  let now = 0
  const manager = new TaskManager(new MemoryLogs(db, () => now), new BusinessResources(db), options)
  t.after(() => { manager.stop(); db.close() })
  return { db, manager, advance(ms: number) { now += ms } }
}

test('async approval explains the selected delivery even when a faster quote exists', async t => {
  let deliveryDays: number[] = []
  const { manager } = fixture(t, {
    decide: async (_, choices) => {
      deliveryDays = choices.map(choice => choice.days)
      return deliveryDays.indexOf(3)
    }
  })
  const { id } = manager.start(buyer, { ...input, budget: 940 }, 'delegated')
  await manager.settle()
  assert.deepEqual(deliveryDays, [1, 3])
  const task = manager.get(approver, id)
  assert.equal(task.status, 'awaiting_approval')
  assert.equal(task.offer?.days, 3)
  assert.equal(task.offer?.total, 940)
  assert.equal(task.internal?.discountPercent, 6)
  const explanation = task.internal!.rationale
  assert.doesNotMatch(explanation, /最快/)
  assert.match(explanation, /940 元，3 天交付/)
  assert.match(explanation, /人工审批/)
  assert.equal(manager.get(buyer, id).internal, undefined)
})

test('async choice sees only this task outside the transaction, needs fresh approval after restoration', async t => {
  let calls = 0
  const { db, manager, advance } = fixture(t, { decide: async (context, choices) => {
    calls++
    assert.equal(db.isTransaction, false)
    assert.doesNotMatch(JSON.stringify(context), /secret|requestId|taskId|roomId|internal|rationale|other-buyer/)
    assert.equal(choices.length, 1)
    assert.equal(context.shared.history.length, calls === 1 ? 2 : 4)
    assert.equal(context.shared.demand.budget, 900)
    // An adapter cannot rewrite the server's original offer through its inputs.
    choices[0].total = 1
    context.shared.demand.quantity = 1
    advance(75)
    return 0
  } })
  const roomId = manager.open(buyer, { requestId: 'room' }).id
  const first = manager.start(buyer, { ...input, roomId }, 'standard')
  assert.equal(first.status, 'escalation_suggested')
  assert.equal(calls, 0)
  const pending = manager.delegate(buyer, first.id, cmd)
  assert.equal(pending.status, 'planning')
  assert.equal(manager.delegate(buyer, first.id, cmd).version, 2)
  assert.throws(() => manager.review(approver, first.id, { ...cmd, version: 2 }, 'approve'), { code: 'INVALID_STATE' })
  await manager.settle()
  const reviewed = manager.review(approver, first.id, { ...cmd, version: 2, note: 'secret' }, 'approve')
  assert.equal(reviewed.offer?.total, 900)
  assert.equal(reviewed.events.find(e => e.type === 'planning_finished')?.elapsedMs, 75)
  assert.deepEqual(reviewed.events.map(e => e.status), [
    'escalation_suggested', 'planning', 'planning', 'awaiting_approval', 'awaiting_confirmation'
  ])
  const revision = manager.revise(buyer, first.id, { ...cmd, version: 2, budget: 1000 })
  assert.equal(revision.status, 'awaiting_confirmation')
  assert.deepEqual(revision.events.at(-1)?.changes, { budget: { from: 900, to: 1000 } })
  const restore = { requestId: 'undo', version: 3, restoreVersion: 2 }
  manager.revise(buyer, first.id, restore)
  await manager.settle()
  const restored = manager.revise(buyer, first.id, restore)
  assert.equal(calls, 2)
  assert.equal(restored.version, 4)
  assert.deepEqual(restored.demand, first.demand)
  assert.equal(restored.status, 'awaiting_approval')
  assert.equal(restored.offer, undefined)
  assert.doesNotMatch(JSON.stringify(restored), /secret|internal|previousTerms/)
  assert.throws(() => manager.confirm(buyer, first.id, { ...cmd, version: 4 }), { code: 'INVALID_STATE' })
  manager.review(approver, first.id, { version: 4, requestId: 'new-approval' }, 'approve')
  const completed = manager.confirm(buyer, first.id, { ...cmd, version: 4 })
  assert.equal(completed.status, 'completed')
  assert.equal(manager.catalog().stock, 90)
})

for (const action of ['cancel', 'revise', 'close'] as const) {
  test('in-flight choice cannot publish after ' + action, async t => {
    let aborted = false
    const { manager, db } = fixture(t, { decide: async (_, __, signal) => {
      signal.addEventListener('abort', () => { aborted = true })
      return new Promise(() => {}) // uncooperative provider
    } })
    const { id, roomId } = manager.start(buyer, input, 'delegated')
    await Promise.resolve()
    if (action === 'cancel') manager.cancel(buyer, id, cmd)
    if (action === 'revise') manager.revise(buyer, id, { ...cmd, budget: 1000 })
    if (action === 'close') manager.closeRoom(buyer, roomId, cmd)
    await manager.settle()
    assert.ok(aborted)
    const task = manager.get(buyer, id)
    assert.equal(task.status, action === 'revise' ? 'awaiting_confirmation' : 'cancelled')
    assert.equal(task.events.some(e => e.type === 'planning_finished'), false)
    assert.equal(db.prepare('SELECT count(*) AS n FROM planning_jobs').get()?.n, 0)
  })
}

test('proposal expiry and changing inventory take precedence over the returned candidate', async t => {
  const { manager, db, advance } = fixture(t, { decide: async () => 0 })
  const pending = manager.start(buyer, input, 'delegated')
  advance(900_000)
  await manager.settle()
  assert.equal(manager.get(buyer, pending.id).status, 'expired')
  const current = manager.revise(buyer, pending.id, { ...cmd, budget: 910 })
  db.exec('UPDATE inventory SET stock=0')
  await manager.settle()
  const result = manager.get(approver, current.id)
  assert.equal(result.status, 'unavailable')
  assert.equal(result.offer, undefined)
})

test('only transient failures retry, a timeout is bounded even if the selector ignores abort', async t => {
  let attempts = 0
  const { manager } = fixture(t, { timeoutMs: 30, maxAttempts: 2, decide: async () => {
    if (++attempts === 1) throw Error('secret provider details')
    if (attempts === 2) return new Promise(() => {})
    return -1
  } })
  const task = manager.start(buyer, input, 'delegated')
  await manager.settle()
  const failed = manager.start(buyer, input, 'delegated')
  assert.equal(failed.status, 'planning_failed')
  assert.deepEqual(failed.availableActions, ['revise', 'cancel'])
  assert.deepEqual(failed.events.map(e => e.type),
    ['start', 'planning_started', 'planning_error', 'planning_started', 'planning_timeout'])
  assert.doesNotMatch(JSON.stringify(manager.get(approver, task.id)), /secret provider/)
  manager.revise(buyer, task.id, { ...cmd, budget: 910 })
  await manager.settle()
  assert.equal(manager.get(buyer, task.id).events.at(-1)?.type, 'planning_invalid')
  assert.equal(attempts, 3)
})

test('pending execution and its request receipt roll back together', async t => {
  const { manager, db } = fixture(t, {})
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON planning_jobs BEGIN SELECT RAISE(ABORT, 'job failed'); END")
  assert.throws(() => manager.start(buyer, input, 'delegated'), /job failed/)
  assert.deepEqual(manager.rooms(buyer), [])
  assert.deepEqual(manager.list(buyer), [])
  db.exec('DROP TRIGGER fail')
  const task = manager.start(buyer, input, 'delegated')
  await manager.settle()
  assert.equal(manager.get(buyer, task.id).status, 'awaiting_approval')
})

test('a decision delivered past the deadline cannot win a delayed timer race', async t => {
  const { manager, advance } = fixture(t, { timeoutMs: 500, maxAttempts: 1, decide: async () => {
    advance(501)
    return 0
  } })
  const { id } = manager.start(buyer, input, 'delegated')
  await manager.settle()
  const result = manager.get(buyer, id)
  assert.equal(result.status, 'planning_failed')
  assert.equal(result.events.at(-1)?.type, 'planning_timeout')
})

test('queued tasks stay isolated across agent principals and a queued cancellation never runs', async t => {
  const started: number[] = []
  const gate = Promise.withResolvers<number>()
  const { manager } = fixture(t, { decide: async context => {
    started.push(context.shared.demand.budget)
    return gate.promise
  } })
  const agents = Array.from({ length: 6 }, (_, i) => ({ ...buyer, id: 'agent-' + i }))
  const tasks = agents.map((agent, i) => manager.start(agent, { ...input, budget: 900 + i }, 'delegated'))
  await Promise.resolve()
  assert.deepEqual(started, [900, 901, 902, 903])
  assert.throws(() => manager.cancel(agents[0], tasks[4].id, cmd), { code: 'TASK_NOT_FOUND' })
  manager.cancel(agents[4], tasks[4].id, cmd)
  gate.resolve(0)
  await manager.settle()
  assert.deepEqual(started, [900, 901, 902, 903, 905])
  for (const [i, agent] of agents.entries()) {
    const own = manager.list(agent)
    assert.equal(own.length, 1)
    assert.equal(own[0].id, tasks[i].id)
    assert.equal(own[0].status, i === 4 ? 'cancelled' : 'awaiting_approval')
  }
})
