import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { localBackhaul } from './backhaul-client.ts'

const buyer = { role: 'buyer', id: 'orchard' } as const
const merchant = { role: 'merchant', id: 'fleet' } as const
const inquiry = { action: 'start', dock: 'flexible', driverAssist: false }
const quote = { ...inquiry, requestId: 'quote', bidCents: 240000 }
const approve = { action: 'approve', version: 1, requestId: 'review' }
const confirm = { action: 'confirm', version: 1, requestId: 'book' }

function fixture(t: TestContext, options?: Parameters<typeof createBackhaul>[1]) {
  const db = openDatabase(':memory:', 'backhaul')
  t.after(() => db.close())
  const service = createBackhaul(db, options, () => 0)
  return { db, service }
}

test('A2A exposes a conditional suggestion, only an explicit revision changes the quoted terms', async t => {
  const client = await localBackhaul()
  t.after(() => client.close())
  const v1 = await client.send(inquiry)
  assert.equal(v1.status, 'awaiting_approval')
  assert.equal(v1.terms.dock, 'flexible')
  assert.equal(v1.offer?.maxCents, 295000)
  const suggestion = v1.advice?.suggestion
  assert.ok(suggestion?.requiresRevision)
  assert.deepEqual(suggestion.terms, { dock: 'reserved', driverAssist: false, bidCents: 245000 })
  assert.equal(suggestion.offer.maxCents, 255000)
  assert.doesNotMatch(JSON.stringify(v1), /candidateId|selection|internal|floorCents|gainCents|cycleCost|decision/)
  const approved = await client.review(v1)
  assert.equal(approved.advice, undefined)
  assert.equal(approved.internal?.decision?.source, 'mock')
  assert.equal(approved.advice, undefined)
  assert.doesNotMatch(JSON.stringify(approved), /candidateId|selection/)
  assert.deepEqual(approved.offer, v1.offer)
  const v2 = await client.send({ action: 'revise', ...suggestion.terms }, v1)
  assert.deepEqual(v2.offer, suggestion.offer)
  assert.equal(v2.status, 'awaiting_approval')
  await assert.rejects(client.send({ action: 'confirm' }, v2), /INVALID_STATE/)
  await client.review(v2)
  assert.equal((await client.send({ action: 'confirm' }, v2)).booking?.version, 2)
})

test('HTTP polling sees only published offers and the mock uses prior rounds to avoid repetition', async t => {
  const client = await localBackhaul({ planning: {} })
  t.after(() => client.close())
  const pending = await client.send(inquiry, undefined, 'async')
  assert.equal(pending.status, 'planning')
  assert.equal(pending.offer, undefined)
  assert.equal(pending.advice, undefined)
  assert.doesNotMatch(JSON.stringify(pending), /candidateId|pendingCandidateIds|internal/)
  const first = await client.waitForQuote(pending)
  assert.equal(first.advice?.suggestion?.terms.dock, 'reserved')
  const repeat = { ...inquiry, action: 'revise' }
  const second = await client.waitForQuote(await client.send(repeat, first))
  assert.equal(second.advice?.suggestion?.terms.dock, 'guaranteed')
  assert.deepEqual(second.offer, first.offer)
  const third = await client.waitForQuote(await client.send(repeat, second))
  assert.equal(third.advice?.action, 'clarify')
  assert.equal(third.history?.[1].adoptedSuggestion, false)
  assert.equal(third.history?.[1].deltaMaxCents, 0)
  const replay = await client.send(inquiry, undefined, 'async')
  assert.deepEqual(replay, third)
  await client.review(third)
  const done = await client.send({ action: 'confirm' }, third)
  assert.equal(done.booking?.version, 3)
  assert.doesNotMatch(JSON.stringify(done), /调度复核|candidateId|floorCents|internal/)
})

test('a simulated selector can choose a different suggestion without receiving private history', t => {
  const inputs: string[] = []
  const { service, db } = fixture(t, { agent: { decide(input) {
    inputs.push(JSON.stringify(input))
    const alternative = input.alternatives.find(c => c.dock === 'guaranteed')
    return JSON.stringify({ action: 'alternative', candidateId: alternative?.candidateId })
  } } })
  const task = service.execute(buyer, { ...inquiry, requestId: 'quote' })
  assert.equal(task.advice?.suggestion?.terms.dock, 'guaranteed')
  service.execute(merchant, { ...approve, note: 'private review note' }, task.id)
  const request = { ...quote, action: 'revise', requestId: 'new-bid', version: 1 }
  const next = service.execute(buyer, request, task.id)
  assert.equal(next.offer?.baseCents, 270000)
  assert.equal(next.advice?.suggestion?.offer.baseCents, 240000)
  assert.equal(inputs.length, 2)
  assert.doesNotMatch(inputs.join(''), /private review note|internal|floorCents|balanceCents|cycleCost|gainCents|orchard/)
  // A retry after changing the provider still reads the recorded decision for this version.
  const restored = createBackhaul(db, { agent: 'rules' }, () => 1)
  assert.deepEqual(restored.execute(buyer, request, task.id), next)
})

test('invalid model output falls back to rules once and stays private through retries and approval', t => {
  let calls = 0
  const { service, db } = fixture(t, { agent: { decide() {
    calls++
    return 'not JSON, provider-private'
  } } })
  const rules = fixture(t, { agent: 'rules' }).service
  const standard = rules.execute(buyer, quote)
  const task = service.execute(buyer, quote)
  assert.deepEqual(task.offer, standard.offer)
  assert.deepEqual(task.advice, standard.advice)
  assert.equal(task.status, 'awaiting_approval')
  assert.equal(rules.get(merchant, standard.id).internal?.decision?.source, 'rules')
  assert.equal(service.get(merchant, task.id).internal?.decision?.source, 'fallback')
  assert.doesNotMatch(JSON.stringify(task), /provider-private|fallback|decision/)
  assert.doesNotMatch(String(db.prepare('SELECT snapshot FROM proposals').get()!.snapshot), /provider-private/)
  assert.deepEqual(service.execute(buyer, quote), task)
  service.execute(merchant, approve, task.id)
  const done = service.execute(buyer, confirm, task.id)
  assert.equal(done.status, 'completed')
  assert.deepEqual(service.execute(buyer, quote).booking, done.booking)
  assert.equal(calls, 1)
})

test('approval rejects replaced identities, missing identities and changes to a bid even at the same rate', t => {
  const { db, service } = fixture(t)
  const task = service.execute(buyer, quote)
  assert.equal(task.offer?.baseCents, 270000)
  const snapshot = db.prepare('SELECT snapshot FROM proposals').get()!.snapshot
  const update = db.prepare('UPDATE proposals SET snapshot = ?')
  const attempt = () => service.execute(merchant, approve, task.id)
  for (const mutation of [
    "json_set(snapshot, '$.plan.selection.candidateId', 'different')",
    "json_remove(snapshot, '$.plan.selection')",
    "json_set(snapshot, '$.terms.bidCents', 235000)"
  ]) {
    db.exec('UPDATE proposals SET snapshot = ' + mutation)
    assert.throws(attempt, { status: 409, code: 'REQUOTE_REQUIRED' })
    update.run(snapshot)
  }
  db.exec("UPDATE events SET candidate_id=NULL WHERE type='start'")
  assert.throws(attempt, { status: 409, code: 'REQUOTE_REQUIRED' })
  assert.equal(service.get(buyer, task.id).status, 'awaiting_approval')
  assert.equal(db.prepare('SELECT count(*) n FROM events').get()!.n, 1)
})

test('a confirmation requires the exact current candidate on both quote and approval events', t => {
  const { db, service } = fixture(t)
  const task = service.execute(buyer, quote)
  service.execute(merchant, approve, task.id)
  const snapshot = db.prepare('SELECT snapshot FROM proposals').get()!.snapshot
  const id = JSON.parse(String(snapshot)).plan.selection.candidateId
  assert.ok(typeof id === 'string' && id.length > 0)
  const bind = db.prepare('UPDATE events SET candidate_id=? WHERE type=?')
  const book = () => service.execute(buyer, confirm, task.id)
  db.exec("UPDATE proposals SET snapshot=json_remove(snapshot, '$.plan.selection')")
  assert.throws(book, { status: 409, code: 'REQUOTE_REQUIRED' })
  db.prepare('UPDATE proposals SET snapshot=?').run(snapshot)
  for (const [event, code] of [['start', 'REQUOTE_REQUIRED'], ['approve', 'MISSING_APPROVAL']]) {
    bind.run('another-candidate', event)
    assert.throws(book, { status: 409, code })
    assert.equal(db.prepare('SELECT count(*) n FROM bookings').get()!.n, 0)
    bind.run(id, event)
  }
  assert.equal(book().booking?.version, 1)
  assert.deepEqual(db.prepare('SELECT candidate_id FROM events ORDER BY seq').all()
    .map(row => row.candidate_id), [id, id, id])
})

test('expired advice cannot be replayed or approved, even with a malformed stored expiry', t => {
  const { db, service } = fixture(t)
  const task = service.execute(buyer, quote)
  assert.ok(task.advice?.suggestion)
  for (const expiresAt of ['1970-01-01T00:00:00Z', 'not a timestamp']) {
    db.prepare("UPDATE proposals SET snapshot=json_set(snapshot, '$.expiresAt', ?)").run(expiresAt)
    const replay = service.execute(buyer, quote)
    assert.equal(replay.status, 'expired')
    assert.equal(replay.advice, undefined)
    assert.throws(() => service.execute(merchant, approve, task.id), { code: 'INVALID_STATE' })
  }
})
