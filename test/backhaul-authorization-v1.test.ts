import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { shipperService } from '../clients/shipper/authorization.ts'
import { simulatedConfirmation } from '../clients/shipper/confirmation.ts'
import { loadShipperScenario } from '../clients/shipper/index.ts'
import { backhaulGateway } from '../src/access/agent-gateway/index.ts'
import { backhaulQuoteDigest, type BackhaulTask } from '../src/contracts.ts'
import { createScenarioBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { simulatedFleetAuthority } from '../src/security-governance/policy-enforcement/index.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return 'http://127.0.0.1:' + address.port
}

async function setup(t: TestContext, scenarioId = 'gala-jan', withPolicy = true, root?: URL) {
  let now = Date.now()
  const clock = () => now
  const scenario = loadShipperScenario(scenarioId)
  const shipper = simulatedConfirmation(scenario, now)
  const fleet = simulatedFleetAuthority(scenario.order.runId, now)
  const db = openDatabase(':memory:', 'backhaul')
  const manager = createScenarioBackhaul(db, scenarioId, root, clock,
    { economicsV1: true, fleetAuthority: () => withPolicy ? fleet : undefined })
  const buyer = randomUUID(), merchant = randomUUID(), reviewer = randomUUID(), confirmer = randomUUID()
  const carrier = backhaulGateway(manager, { buyer, merchant, confirmer })
  const origin = await listen(carrier)
  const local = shipperService({ scenarioId, origin, buyer, reviewer, confirmer, authority: () => shipper, clock })
  const client = await listen(local)
  t.after(() => {
    local.close()
    carrier.close()
    manager.stop()
    db.close()
  })
  async function call(url: string, token: string, method: string, status: number | number[] = 200, body?: object, key?: string) {
    const response = await fetch(url, { method, body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'A2A-Version': '1.0',
        ...(key && { 'If-Match': key }) } })
    const result = await response.json()
    const json = JSON.stringify(result)
    for (const secret of [buyer, merchant, reviewer, confirmer]) assert.ok(!json.includes(secret))
    if (token !== merchant || !response.ok) {
      assert.ok(!/internal|scope|candidateId|fleet-private-only|floorCents|validUntil|confirmLimit|reviewer|policyId|enterpriseTotalCents|amountsCents/.test(json))
    }
    if (token !== reviewer) assert.ok(!json.includes('reviewKey'))
    assert.ok([status].flat().includes(response.status), method + ' ' + url + ' returned ' + response.status)
    return result
  }
  const localTask = (id: string) => client + '/tasks/' + id
  const read = (id: string, human = false) => call(localTask(id), human ? reviewer : buyer, 'GET')
  const command = (id: string, action: string, status: number | number[] = 200) =>
    call(localTask(id) + '/' + action, buyer, 'POST', status)
  const review = (id: string, action: string, key: string, status = 200) =>
    call(localTask(id) + '/' + action, reviewer, 'POST', status, undefined, key)
  const approve = (task: BackhaulTask, status = 200) =>
    call(origin + '/api/tasks/' + task.id + '/review', merchant, 'POST', status,
      { action: 'approve', requestId: randomUUID(), version: task.version, note: 'fleet-private-only' })
  const send = (task: BackhaulTask, data: object, status: number, trusted = false, messageId: string = randomUUID()) =>
    call(origin + '/a2a/message:send', trusted ? confirmer : buyer, 'POST', status, {
      message: { role: 'ROLE_USER', messageId, taskId: task.id, contextId: task.roomId,
        parts: [{ data: { version: task.version, ...data } }] }, configuration: { returnImmediately: true }
    })
  const get = async (id: string): Promise<BackhaulTask> => {
    const result = await call(origin + '/a2a/tasks/' + id, buyer, 'GET')
    return result.artifacts[0].parts[0].data
  }
  async function reserved() {
    const first = await call(client + '/start', buyer, 'POST')
    assert.equal(first.terms.dock, 'flexible')
    const next = await command(first.id, 'reserve')
    assert.equal(next.version, 2)
    await manager.settle()
    const task = await get(first.id)
    assert.equal(task.status, 'awaiting_approval')
    assert.equal(task.terms.dock, 'reserved')
    assert.equal(task.offer?.baseCents, 310000)
    assert.equal(task.offer?.assistCents, 0)
    assert.equal(task.offer?.waitCapCents, 10000)
    return task
  }
  return {
    reserved, get, read, review, command, approve, send, fleet, shipper, db, manager,
    legacyConfirm: (task: BackhaulTask) => call(origin + '/a2a/message:send', 'demo-buyer', 'POST', 401, {
      message: { role: 'ROLE_USER', messageId: randomUUID(), taskId: task.id, contextId: task.roomId,
        parts: [{ data: { action: 'confirm', version: task.version } }] }, configuration: { returnImmediately: true }
    }),
    bookings: () => db.prepare('SELECT * FROM bookings').all().length,
    advanceTo: (time: number) => { now = time }
  }
}

test('January HTTP: real counteroffer pauses, both people release, retries book one run', async t => {
  const s = await setup(t)
  const task = await s.reserved()
  const { id } = task
  assert.equal((await s.command(id, 'resume')).state, 'awaiting_shipper')
  assert.equal((await s.read(id)).reviewKey, undefined)
  await s.command(id, 'approve', 403)
  const key = (await s.read(id, true)).reviewKey
  assert.ok(key)
  await s.review(id, 'approve', 'stale', 409)
  assert.equal((await s.review(id, 'approve', key)).state, 'awaiting_fleet')
  assert.equal((await s.command(id, 'resume')).state, 'awaiting_fleet')
  assert.equal((await s.approve(task)).status, 'awaiting_confirmation')
  assert.equal(s.bookings(), 0)
  assert.ok(!(await s.get(id)).availableActions.includes('confirm'))
  await s.send(task, { action: 'confirm' }, 403)
  await s.send(task, { action: 'confirm', approved: true }, 403)
  await s.send(task, { action: 'confirm', quoteDigest: 'wrong', validUntil: Date.parse(task.expiresAt) }, 409, true)
  await s.send(task, { action: 'confirm', quoteDigest: backhaulQuoteDigest(task), validUntil: 0 }, 409, true)
  await s.send(task, { action: 'confirm', approved: true }, 400, true)
  await s.send(task, { action: 'pay' }, 400)
  const competing = await s.reserved()
  await s.approve(competing)
  await s.review(competing.id, 'approve', (await s.read(competing.id, true)).reviewKey)
  assert.equal(s.bookings(), 0)
  const done = await s.command(id, 'resume')
  assert.equal(done.state, 'completed')
  assert.equal(done.booking.version, 2)
  assert.equal((await s.command(id, 'resume')).booking.id, done.booking.id)
  const receipt = s.db.prepare("SELECT request_id FROM events WHERE task_id=? AND type='confirm'").get(id)!
  const retry = await s.send(task, { action: 'confirm', quoteDigest: backhaulQuoteDigest(task),
    validUntil: Date.parse(task.expiresAt) }, 200, true, String(receipt.request_id))
  assert.equal(retry.task.artifacts[0].parts[0].data.booking.id, done.booking.id)
  assert.equal((await s.command(competing.id, 'resume', 409)).state, 'blocked')
  assert.equal(s.bookings(), 1)
  const final = await s.get(id)
  assert.equal(final.events.filter(e => e.type === 'approve').length, 1)
  assert.equal(final.events.filter(e => e.type === 'confirm').length, 1)
  t.diagnostic('January · F/A/W ' + [task.offer?.baseCents, task.offer?.assistCents, task.offer?.waitCapCents].join('/') +
    ' cents · booking ' + done.booking.id.slice(0, 8) + '…')
})

test('February HTTP: enterprise limit blocks a real offer even with fleet approval', async t => {
  const s = await setup(t, 'gala-feb')
  const task = await s.reserved()
  await s.approve(task)
  const result = await s.command(task.id, 'resume')
  assert.equal(result.state, 'blocked')
  await s.review(task.id, 'approve', 'ignored', 409)
  assert.equal(s.bookings(), 0)
  assert.deepEqual((await s.get(task.id)).availableActions, ['revise', 'cancel'])
  assert.equal((await s.command(task.id, 'cancel')).status, 'cancelled')
})

test('same amount revision, revoked human decision and rejection never release a booking', async t => {
  const s = await setup(t)
  const task = await s.reserved()
  const { id } = task
  const old = (await s.read(id, true)).reviewKey
  await s.review(id, 'approve', old)
  await s.approve(task)
  await s.send(task, { action: 'revise', dock: task.terms.dock, driverAssist: false, bidCents: task.terms.bidCents! - 1 }, 200)
  await s.manager.settle()
  const revised = await s.get(id)
  assert.equal(revised.offer?.maxCents, task.offer?.maxCents)
  assert.notDeepEqual(revised.terms, task.terms)
  await s.review(id, 'approve', old, 409)
  await s.approve(revised)
  assert.equal((await s.command(id, 'resume')).state, 'awaiting_shipper')
  const key = (await s.read(id, true)).reviewKey
  const release = await s.review(id, 'approve', key)
  assert.equal(release.state, 'ready')
  await s.review(id, 'revoke', release.reviewKey)
  assert.equal((await s.command(id, 'resume')).state, 'awaiting_shipper')
  await s.review(id, 'approve', key, 409)
  await s.review(id, 'reject', (await s.read(id, true)).reviewKey)
  assert.equal((await s.command(id, 'resume')).state, 'rejected')
  assert.equal(s.bookings(), 0)
})

test('missing independent fleet policy permits pricing only', async t => {
  const s = await setup(t, 'gala-jan', false)
  const task = await s.reserved()
  await s.approve(task, 403)
  assert.equal(s.bookings(), 0)
})

test('V1 checks live authority, current approval scope, quote deadline and room separately', async t => {
  const s = await setup(t)
  const task = await s.reserved()
  const { id } = task
  const grant = { action: 'confirm', quoteDigest: backhaulQuoteDigest(task), validUntil: Date.parse(task.expiresAt) }
  await s.approve(task)
  await s.review(id, 'approve', (await s.read(id, true)).reviewKey)
  s.shipper.revoked = true
  assert.equal((await s.command(id, 'resume')).state, 'needs_authority')
  s.shipper.revoked = false
  s.shipper.version += '-2'
  assert.equal((await s.command(id, 'resume')).state, 'awaiting_shipper')
  s.fleet.mayBook = false
  await s.send(task, grant, 403, true)
  s.fleet.mayBook = true
  s.fleet.version += '-2'
  await s.send(task, grant, 409, true)
  s.fleet.revoked = true
  await s.send(task, grant, 403, true)
  s.advanceTo(Date.parse(task.expiresAt))
  assert.equal((await s.command(id, 'resume')).state, 'expired')
  await s.review(id, 'approve', 'expired', 409)
  assert.equal((await s.send(task, grant, 409, true)).error.details[0].reason, 'INVALID_STATE')
  assert.deepEqual((await s.get(id)).availableActions, ['revise', 'cancel'])
  s.advanceTo(Date.parse(task.expiresAt) + 86_400_000)
  assert.deepEqual((await s.get(id)).availableActions, [])
  assert.equal((await s.send(task, grant, 409, true)).error.details[0].reason, 'INVALID_STATE')
  assert.equal(s.bookings(), 0)
})

test('an unavailable V1 quote separates a hard service conflict from missing evidence', async t => {
  const s = await setup(t)
  let task = await s.reserved()
  for (const [dock, driverAssist, expected] of [
    ['guaranteed', false, 'blocked'], ['reserved', true, 'needs_evidence']
  ] as const) {
    await s.send(task, { action: 'revise', dock, driverAssist }, 200)
    await s.manager.settle()
    task = await s.get(task.id)
    assert.equal(task.offer, undefined)
    assert.equal(task.blocker, expected)
    assert.equal((await s.command(task.id, 'resume')).state, expected)
  }
  assert.equal(s.bookings(), 0)
})

test('V1 concurrent resumes for two approved tasks book the same run only once', async t => {
  const s = await setup(t)
  const tasks = [await s.reserved(), await s.reserved()]
  assert.notEqual(tasks[0].id, tasks[1].id)
  assert.equal(tasks[0].offer?.runId, tasks[1].offer?.runId)
  for (const task of tasks) {
    await s.approve(task)
    const key = (await s.read(task.id, true)).reviewKey
    assert.equal((await s.review(task.id, 'approve', key)).state, 'ready')
  }
  assert.equal(s.bookings(), 0)
  const results = await Promise.all(tasks.map(task => s.command(task.id, 'resume', [200, 409])))
  assert.deepEqual(results.map(r => r.state).sort(), ['blocked', 'completed'])
  assert.equal(s.bookings(), 1)
  const winner = tasks[results.findIndex(r => r.state === 'completed')]
  const row = s.db.prepare('SELECT task_id, run_id FROM bookings').get()!
  assert.equal(row.task_id, winner.id)
  assert.equal(row.run_id, winner.offer!.runId)
  assert.equal(s.db.prepare("SELECT * FROM events WHERE type='confirm'").all().length, 1)
})

test('V1 rejects demo credentials and keeps public replies, errors and console free of secrets', async t => {
  let logged = 0
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    t.mock.method(console, method, () => { logged++ })
  }
  const s = await setup(t)
  const task = await s.reserved()
  await s.approve(task)
  await s.legacyConfirm(task)
  await s.command(task.id, 'approve', 403)
  await s.send(task, { action: 'confirm', approved: true }, 403)
  assert.equal((await s.command(task.id, 'resume')).state, 'awaiting_shipper')
  assert.equal((await s.get(task.id)).status, 'awaiting_confirmation')
  assert.equal(logged, 0)
  assert.equal(s.bookings(), 0)
})

test('V1 rechecks carrier evidence after approval before booking', async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'backhaul-04b-'))
  t.after(() => temp.remove())
  const run = 'economics/synthetic/carrier-runs/gala-jan.json'
  for (const name of ['decision/01_market', 'decision/catalog.csv', 'decision/04_agent/market_as_of.csv',
    'scenarios/gala-jan/order.json', 'scenarios/gala-jan/carrier', run, 'economics/synthetic/carrier-costs/gala-jan.json']) {
    cpSync('data/' + name, join(temp.path, name), { recursive: true })
  }
  const s = await setup(t, 'gala-jan', true, pathToFileURL(temp.path + '/'))
  const task = await s.reserved()
  await s.approve(task)
  await s.review(task.id, 'approve', (await s.read(task.id, true)).reviewKey)
  const file = join(temp.path, run)
  const facts = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(facts.docks.reserved, true)
  facts.docks.reserved = false
  writeFileSync(file, JSON.stringify(facts))
  assert.equal((await s.command(task.id, 'resume', 409)).state, 'recheck_required')
  const response = await s.send(task, { action: 'confirm', quoteDigest: backhaulQuoteDigest(task),
    validUntil: Date.parse(task.expiresAt) }, 409, true)
  assert.equal(response.error.details[0].reason, 'REQUOTE_REQUIRED')
  assert.equal(s.bookings(), 0)
})
