import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { MemoryLogs, openDatabase } from '../../resource/memory-logs/index.ts'
import { BusinessResources } from '../../resource/protected-business-resources/index.ts'
import { TaskManager, type PlanningOptions } from './index.ts'
import { planningLimits } from './worker.ts'

const buyer = { id: 'buyer', role: 'buyer' } as const
const input = { requestId: 'start', quantity: 10, budget: 900, maxDays: 3 }

function manager(t: TestContext, options: PlanningOptions) {
  const db = openDatabase(':memory:')
  const tasks = new TaskManager(new MemoryLogs(db), new BusinessResources(db), options)
  t.after(() => { tasks.stop(); db.close() })
  return tasks
}

test('both planners share finite integer limits for retries and deadlines', () => {
  assert.deepEqual(planningLimits({}), { timeout: 30_000, limit: 2 })
  assert.deepEqual(planningLimits({ timeoutMs: 1, maxAttempts: 1 }), { timeout: 1, limit: 1 })
  assert.deepEqual(planningLimits({ timeoutMs: 900_000, maxAttempts: 5 }), { timeout: 900_000, limit: 5 })
  for (const options of [
    { timeoutMs: 0 }, { timeoutMs: 900_001 }, { timeoutMs: 1.5 }, { timeoutMs: NaN },
    { maxAttempts: 0 }, { maxAttempts: 6 }, { maxAttempts: 1.5 }, { maxAttempts: Infinity }
  ]) assert.throws(() => planningLimits(options), RangeError)
})

test('withdrawing a claim before the decision microtask avoids even starting the selector', async t => {
  let calls = 0
  const tasks = manager(t, { decide: async () => { calls++; return 0 } })
  const pending = tasks.start(buyer, input, 'delegated')
  tasks.cancel(buyer, pending.id, { requestId: 'withdraw', version: pending.version })
  await tasks.settle()
  assert.equal(calls, 0)
  assert.equal(tasks.get(buyer, pending.id).status, 'cancelled')
})

test('a provider timeout uses the same bounded retry and privacy rules as the worker timer', async t => {
  let calls = 0
  const tasks = manager(t, { decide: async () => {
    if (++calls === 1) throw Object.assign(Error('private provider info'), { name: 'TimeoutError' })
    return 0
  } })
  const pending = tasks.start(buyer, input, 'delegated')
  await tasks.settle()
  const task = tasks.get(buyer, pending.id)
  assert.equal(calls, 2)
  assert.equal(task.status, 'awaiting_approval')
  assert.deepEqual(task.events.map(event => event.type),
    ['start', 'planning_started', 'planning_timeout', 'planning_started', 'planning_finished'])
  assert.doesNotMatch(JSON.stringify(task), /private provider info/)
})
