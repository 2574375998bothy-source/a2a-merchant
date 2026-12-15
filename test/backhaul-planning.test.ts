import assert from 'node:assert/strict'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { mockProvider, type BackhaulModelInput } from '../src/execution/merchant-agent/index.ts'
import { createBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'

const buyer = { role: 'buyer', id: 'orchard' } as const
const merchant = { role: 'merchant', id: 'fleet' } as const
const start = { action: 'start', requestId: 'first', dock: 'flexible', driverAssist: false }
const revise = { action: 'revise', requestId: 'second', version: 1, dock: 'reserved', driverAssist: false, bidCents: 245000 }
const approve = { action: 'approve', requestId: 'approve', version: 1 }
const confirm = { action: 'confirm', requestId: 'book', version: 1 }
type Planning = NonNullable<Parameters<typeof createBackhaul>[1]>['planning']

function fixture(t: TestContext, planning: Planning, path = ':memory:', initialTime = 0) {
  const db = openDatabase(path, 'backhaul')
  let now = initialTime
  const service = createBackhaul(db, { planning }, () => now)
  async function close() {
    if (!db.isOpen) return
    service.stop()
    await service.settle()
    db.close()
  }
  t.after(close)
  return { db, service, close, advance(ms: number) { now += ms } }
}

test('decisions run outside the transaction and remember only public rounds of the same task', async t => {
  const inputs: BackhaulModelInput[] = []
  const transactions: boolean[] = []
  const { db, service } = fixture(t, { decide: async input => {
    transactions.push(db.isTransaction)
    inputs.push(input)
    return mockProvider.decide(input)
  } })
  const first = service.execute(buyer, start)
  assert.equal(first.status, 'planning')
  assert.equal(first.offer, undefined)
  assert.equal(service.get(merchant, first.id).internal, undefined)
  assert.throws(() => service.execute(merchant, approve, first.id), { code: 'INVALID_STATE' })
  assert.equal(service.execute(buyer, start).id, first.id)
  await service.settle()
  assert.equal(inputs.length, 1)
  assert.equal(service.execute(buyer, start).offer?.maxCents, 295000)
  service.execute(merchant, { ...approve, note: 'private dispatch note' }, first.id)
  const second = service.execute(buyer, revise, first.id)
  const other = service.execute(buyer, { ...start, requestId: 'other', bidCents: 123456 }, undefined, first.roomId)
  assert.equal(second.status, 'planning')
  assert.equal(other.roomId, first.roomId)
  await service.settle()
  const revision = inputs.find(input => input.version === 2)!
  assert.equal(revision.history.length, 1)
  assert.equal(revision.history[0].review, 'approve')
  assert.equal(revision.history[0].maxCents, 295000)
  assert.equal(revision.history[0].suggestedTerms?.dock, 'reserved')
  assert.equal(inputs.find(input => input.bidCents === 123456)!.history.length, 0)
  assert.doesNotMatch(JSON.stringify(inputs), /private dispatch|orchard|floorCents|gainCents|balanceCents|internal/)
  assert.deepEqual(transactions, [false, false, false])
  const current = service.execute(buyer, revise, first.id)
  assert.equal(current.status, 'awaiting_approval')
  assert.deepEqual(current.history, revision.history)
  assert.doesNotMatch(JSON.stringify(current), /private dispatch|candidateId|123456|internal/)
  assert.throws(() => service.execute(buyer, { ...confirm, version: 2 }, first.id), { code: 'INVALID_STATE' })
  service.execute(merchant, { ...approve, requestId: 'new-review', version: 2 }, first.id)
  const done = service.execute(buyer, { ...confirm, version: 2 }, first.id)
  assert.equal(done.booking?.version, 2)
  assert.equal(service.execute(buyer, start).booking?.id, done.booking?.id)
  assert.equal(inputs.length, 3)
})

for (const action of ['cancel', 'revise']) {
  test('a late decision cannot overwrite a ' + action + ' command', { timeout: 5000 }, async t => {
    const started = Promise.withResolvers<AbortSignal>()
    const reply = Promise.withResolvers<void>()
    const { service, db } = fixture(t, { decide: async (input, signal) => {
      if (input.version === 1) {
        started.resolve(signal)
        await reply.promise
      }
      return mockProvider.decide(input)
    } })
    const { id } = service.execute(buyer, start)
    const signal = await started.promise
    service.execute(buyer, action === 'revise' ? revise : { action, version: 1, requestId: 'end' }, id)
    await service.settle()
    assert.ok(signal.aborted)
    reply.resolve()
    await Promise.resolve()
    const task = service.get(buyer, id)
    assert.equal(task.status, action === 'revise' ? 'awaiting_approval' : 'cancelled')
    assert.equal(task.offer?.maxCents, action === 'revise' ? 255000 : undefined)
    assert.equal(task.events.some(event => event.type === 'planning_finished' && event.version === 1), false)
    assert.equal(db.prepare('SELECT count(*) n FROM planning_jobs').get()?.n, 0)
  })
}

test('timeouts retry before fallback, malformed model output falls back immediately', { timeout: 5000 }, async t => {
  const attempts: number[] = []
  const { service } = fixture(t, { timeoutMs: 25, maxAttempts: 2, decide: async input => {
    attempts.push(input.version)
    if (input.version === 1) return new Promise<string>(() => {})
    return 'invalid model data'
  } })
  const { id } = service.execute(buyer, start)
  await service.settle()
  const fallback = service.get(merchant, id)
  assert.equal(fallback.status, 'awaiting_approval')
  assert.equal(fallback.internal?.decision?.source, 'fallback')
  assert.equal(fallback.internal?.decision?.fallbackReason, 'timeout')
  service.execute(buyer, revise, id)
  await service.settle()
  assert.equal(service.get(merchant, id).internal?.decision?.fallbackReason, 'invalid_output')
  assert.deepEqual(attempts, [1, 1, 2])
  assert.doesNotMatch(JSON.stringify(service.get(buyer, id)), /invalid model data|fallbackReason|internal/)
})

test('quotation expiry and capacity taken while planning override a legal response', { timeout: 5000 }, async t => {
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const { service, advance } = fixture(t, { decide: async input => {
    if (input.current.driverAssist) {
      started.resolve()
      await resume.promise
    }
    return mockProvider.decide(input)
  } })
  const expired = service.execute(buyer, start)
  advance(900_000)
  await service.settle()
  assert.equal(service.get(buyer, expired.id).status, 'expired')
  const winner = service.execute(buyer, { ...start, requestId: 'winner' })
  await service.settle()
  service.execute(merchant, approve, winner.id)
  const loser = service.execute(buyer, { ...start, requestId: 'loser', driverAssist: true })
  assert.equal(loser.status, 'planning')
  await started.promise
  assert.equal(service.execute(buyer, confirm, winner.id).status, 'completed')
  resume.resolve()
  await service.settle()
  const blocked = service.get(buyer, loser.id)
  assert.equal(blocked.status, 'unavailable')
  assert.equal(blocked.offer, undefined)
  assert.equal(blocked.advice?.suggestion, undefined)
})

test('a failed enqueue rolls the entire backhaul request back, including the receipt', async t => {
  const { service, db } = fixture(t, {})
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON planning_jobs BEGIN SELECT RAISE(ABORT, 'failed enqueue'); END")
  assert.throws(() => service.execute(buyer, start), /failed enqueue/)
  assert.deepEqual(service.list(buyer), [])
  assert.equal(db.prepare('SELECT count(*) n FROM rooms').get()?.n, 0)
  db.exec('DROP TRIGGER fail')
  const replay = service.execute(buyer, start)
  await service.settle()
  assert.equal(service.get(buyer, replay.id).status, 'awaiting_approval')
})

test('a recovered job cannot silently replace the price policy frozen at enqueue', async t => {
  const { service, db } = fixture(t, {})
  const pending = service.execute(buyer, start)
  service.stop()
  await service.settle()
  let calls = 0
  // This policy leaves the current flexible price unchanged but reprices the two conditional offers.
  const next = createBackhaul(db, { outboundNetCents: 480000, planning: {
    decide: async input => { calls++; return mockProvider.decide(input) }
  } }, () => 1)
  try {
    await next.settle()
    const result = next.execute(buyer, start)
    assert.equal(result.id, pending.id)
    assert.equal(result.status, 'planning_failed')
    assert.equal(result.offer, undefined)
    assert.equal(result.advice, undefined)
    assert.equal(calls, 0)
    assert.deepEqual(result.availableActions, ['revise', 'cancel'])
    next.execute(buyer, revise, pending.id)
    await next.settle()
    assert.equal(next.get(buyer, pending.id).status, 'awaiting_approval')
    assert.equal(calls, 1)
  } finally {
    next.stop()
    await next.settle()
  }
})

test('restart resumes a pending revision with the original history, expiry and receipt', { timeout: 5000 }, async t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'backhaul-planning-'))
  const path = join(dir.path, 'store.sqlite')
  const started = Promise.withResolvers<AbortSignal>()
  const first = fixture(t, { maxAttempts: 1, decide: async (input, signal) => {
    if (input.version === 1) return mockProvider.decide(input)
    started.resolve(signal)
    return new Promise<string>(() => {})
  } }, path)
  const { id } = first.service.execute(buyer, start)
  await first.service.settle()
  const pending = first.service.execute(buyer, revise, id)
  const signal = await started.promise
  await first.close()
  assert.ok(signal.aborted)
  const inputs: BackhaulModelInput[] = []
  const second = fixture(t, { maxAttempts: 1, decide: async input => {
    inputs.push(input)
    return mockProvider.decide(input)
  } }, path, 120000)
  t.after(() => dir.remove())
  await second.service.settle()
  const resumed = second.service.execute(buyer, revise, id)
  assert.equal(resumed.status, 'awaiting_approval')
  assert.equal(resumed.offer?.maxCents, 255000)
  assert.equal(resumed.expiresAt, pending.expiresAt)
  assert.deepEqual(inputs.map(input => input.history.map(row => row.version)), [[1]])
  assert.equal(resumed.events.filter(e => e.version === 2 && e.type === 'planning_finished').length, 1)
  await second.close()
})
