import assert from 'node:assert/strict'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createMerchant } from '../src/main.ts'
import type { PlanningOptions } from '../src/coordination/task-manager/index.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'

const buyer = { id: 'buyer', role: 'buyer' } as const
const approver = { id: 'approver', role: 'merchant' } as const
// Both 1-day and 3-day delivery require approval. Two workers can disagree.
const request = { requestId: 'first', quantity: 10, budget: 940, maxDays: 3 }

function fixture(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'a2a-recovery-'))
  const path = join(dir.path, 'store.sqlite')
  const shutdown = new Set<() => Promise<void>>()
  t.after(async () => {
    try {
      for (const close of shutdown) await close()
    } finally {
      dir.remove()
    }
  })
  let now = Date.UTC(2026, 11, 13)
  const timeoutMs = 30_000
  function connect(decide: PlanningOptions['decide'], maxAttempts = 2) {
    const db = openDatabase(path)
    const merchant = createMerchant(db, () => now, { decide, timeoutMs, maxAttempts })
    async function close() {
      merchant.stop()
      await merchant.settle()
      db.close()
      shutdown.delete(close)
    }
    shutdown.add(close)
    return { merchant, close }
  }
  return { connect, expireLease() { now += 2 * timeoutMs } }
}

test('stopping releases work for immediate recovery and authorized replay', { timeout: 10_000 }, async t => {
  const { connect } = fixture(t)
  const started = Promise.withResolvers<AbortSignal>()
  const first = connect(async (_, __, signal) => {
    started.resolve(signal)
    return new Promise<number>(() => {})
  })
  const pending = first.merchant.start(buyer, request, 'delegated')
  assert.equal(pending.status, 'planning')
  const signal = await started.promise
  await first.close()
  assert.equal(signal.aborted, true)

  let calls = 0
  const second = connect(async () => { calls++; return 0 }, 1)
  await second.merchant.settle()
  const replay = second.merchant.start(buyer, request, 'delegated')
  assert.equal(replay.id, pending.id)
  assert.equal(replay.status, 'awaiting_approval')
  assert.equal(replay.offer, undefined)
  assert.equal(replay.internal, undefined)
  assert.equal(calls, 1)
  assert.throws(() => second.merchant.get({ ...buyer, id: 'other' }, pending.id),
    { code: 'TASK_NOT_FOUND' })
  second.merchant.review(approver, pending.id, {
    version: pending.version, requestId: 'approval', note: 'merchant only'
  }, 'approve')
  await second.close()

  const { merchant } = connect(async () => { calls++; return 1 })
  await merchant.settle()
  const approved = merchant.start(buyer, request, 'delegated')
  assert.equal(approved.status, 'awaiting_confirmation')
  assert.equal(approved.offer?.days, 1)
  assert.equal(approved.events.filter(event => event.type === 'planning_finished').length, 1)
  assert.equal(approved.events.filter(event => event.type === 'approve').length, 1)
  assert.doesNotMatch(JSON.stringify(approved), /merchant only|internal|previousTerms/)
  assert.deepEqual(merchant.room(buyer, pending.roomId).tasks, [approved])
  assert.equal(merchant.get(approver, pending.id).events.at(-1)?.note, 'merchant only')
  assert.equal(calls, 1)
})

for (const timing of ['before', 'after']) {
  test(`a superseded worker cannot publish ${timing} the replacement completes`, { timeout: 10_000 }, async t => {
    const { connect, expireLease } = fixture(t)
    const firstChoice = Promise.withResolvers<number>()
    const nextChoice = Promise.withResolvers<number>()
    const firstStarted = Promise.withResolvers<AbortSignal>()
    const nextStarted = Promise.withResolvers<void>()
    const first = connect(async (_, __, signal) => {
      firstStarted.resolve(signal)
      return firstChoice.promise
    }).merchant
    const pending = first.start(buyer, request, 'delegated')
    assert.equal(pending.status, 'planning')
    const signal = await firstStarted.promise

    // A second connection must not start duplicate work during the live lease.
    let premature = 0
    const observer = connect(async () => { premature++; return 0 })
    await observer.merchant.settle()
    assert.equal(premature, 0)
    await observer.close()

    // Leave the old connection open to simulate a stalled process returning late.
    expireLease()
    const next = connect(async () => {
      nextStarted.resolve()
      return nextChoice.promise
    }).merchant
    await nextStarted.promise
    assert.equal(signal.aborted, false)
    if (timing === 'before') {
      firstChoice.resolve(1)
      await first.settle()
      assert.equal(next.get(approver, pending.id).status, 'planning')
    }
    nextChoice.resolve(0)
    await next.settle()
    const winner = next.get(approver, pending.id)
    assert.equal(winner.status, 'awaiting_approval')
    assert.equal(winner.offer?.days, 1)
    if (timing === 'after') {
      firstChoice.resolve(1)
      await first.settle()
    }
    assert.deepEqual(first.get(approver, pending.id), winner)
    const replay = next.start(buyer, request, 'delegated')
    assert.equal(replay.version, pending.version)
    assert.equal(replay.offer, undefined)
    assert.deepEqual(replay.events.map(event => event.type),
      ['start', 'planning_started', 'planning_started', 'planning_finished'])
  })
}
