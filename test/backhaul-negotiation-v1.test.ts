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
import { evaluateShipment, loadBudgetEvidence } from '../clients/shipper/shipment-budget.ts'
import { backhaulGateway } from '../src/access/agent-gateway/index.ts'
import type { BackhaulTask } from '../src/contracts.ts'
import { createScenarioBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { simulatedFleetAuthority } from '../src/security-governance/policy-enforcement/index.ts'

const now = Date.parse('2026-12-16T01:00:00Z')
const clock = () => now

// Only this test harness can set up both sides. No computed limit enters either decision.
function synthetic(t: TestContext, change: {
  budget?: string; contribution?: string; canAssist?: boolean; flexible?: boolean; hardFloor?: string
}) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'synthetic-negotiation-'))
  t.after(() => dir.remove())
  const costs = 'economics/synthetic/carrier-costs/gala-jan.json'
  const run = 'economics/synthetic/carrier-runs/gala-jan.json'
  const budget = 'scenarios/gala-jan/shipper/authorization.json'
  for (const path of ['decision/01_market', 'decision/catalog.csv', 'decision/04_agent/market_as_of.csv',
    'scenarios/gala-jan', 'economics/synthetic/shipper-lots', costs, run]) {
    cpSync('data/' + path, join(dir.path, path), { recursive: true })
  }
  function patch(name: string, update: (row: Record<string, unknown>) => void) {
    const file = join(dir.path, name)
    const row = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(row.synthetic, true)
    update(row)
    writeFileSync(file, JSON.stringify(row))
  }
  if (change.flexible) patch('economics/synthetic/shipper-lots/gala-jan/operations.json', r => {
    r.flexible = true
    Object.assign(r.dockCostUsd as object, { flexible: '0', reserved: '10' })
  })
  if (change.hardFloor) patch(costs, r => {
    r.hardFloorEnabled = true
    r.hardFloorUsd = change.hardFloor
  })
  if (change.budget) patch(budget, r => { r.maxAllInFreightUsd = change.budget })
  if (change.canAssist !== undefined) patch(run, r => { r.canAssist = change.canAssist })
  if (change.contribution) patch(costs, r => {
    r.options = [{ id: 'synthetic-next', feasible: true, comparable: true, observedAt: r.observedAt,
      expiresAt: r.validUntil, settleAt: r.settleAt, contributionUsd: change.contribution }]
  })
  return pathToFileURL(dir.path + '/')
}

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return 'http://127.0.0.1:' + address.port
}

async function setup(t: TestContext, scenarioId: string, root?: URL) {
  const db = openDatabase(':memory:', 'backhaul')
  const scenario = loadShipperScenario(scenarioId, root)
  const policy = simulatedConfirmation(scenario, now)
  const fleet = simulatedFleetAuthority(scenario.order.runId, now)
  const manager = createScenarioBackhaul(db, scenarioId, root, clock,
    { economicsV1: true, negotiationV1: true, fleetAuthority: () => fleet })
  const buyer = randomUUID(), merchant = randomUUID(), reviewer = randomUUID(), confirmer = randomUUID()
  const server = backhaulGateway(manager, { buyer, merchant, confirmer })
  const origin = await listen(server)
  const service = shipperService({ scenarioId, root, origin, buyer, reviewer, confirmer, authority: () => policy,
    clock, negotiation: { maxRounds: 5, timeoutMs: 60000 } })
  const client = await listen(service)
  t.after(() => { service.close(); server.close(); manager.stop(); db.close() })

  async function call(url: string, token: string, method = 'GET', key?: string, body?: object, status = 200) {
    const response = await fetch(url, { method, headers: { Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json', 'A2A-Version': '1.0', ...(key && { 'If-Match': key }) },
      body: JSON.stringify(body) })
    assert.equal(response.status, status)
    return response.json()
  }
  const first = await call(client + '/start', buyer, 'POST')
  const url = client + '/tasks/' + first.id
  const step = (name = 'step') => call(url + '/' + name, buyer, 'POST')
  async function current(): Promise<BackhaulTask> {
    await manager.settle()
    const publicTask = await call(origin + '/a2a/tasks/' + first.id, buyer)
    const json = JSON.stringify(publicTask)
    assert.doesNotMatch(json, /candidateId|internal|floorCents|confirmLimit|reviewKey|burdenCents|policyId|negotiation|keep_authorized_quote|bid_covers_quote|lower_eligible_cap|market_bid|awaiting_shipper/)
    for (const secret of [buyer, merchant, reviewer, confirmer]) assert.ok(!json.includes(secret))
    return publicTask.artifacts[0].parts[0].data
  }
  async function review() {
    const q = await call(url, reviewer)
    assert.ok(q.reviewKey)
    return call(url + '/approve', reviewer, 'POST', q.reviewKey)
  }
  async function approve(task: BackhaulTask) {
    return call(origin + '/api/tasks/' + first.id + '/review', merchant, 'POST', undefined,
      { action: 'approve', version: task.version, requestId: randomUUID() })
  }
  return { first, step, current, review, approve,
    samePriceRevision: (task: BackhaulTask) => call(origin + '/a2a/message:send', buyer, 'POST', undefined, {
      message: { role: 'ROLE_USER', messageId: randomUUID(), taskId: task.id, contextId: task.roomId,
        parts: [{ data: { action: 'revise', version: task.version, ...task.terms, bidCents: task.offer!.baseCents } }] },
      configuration: { returnImmediately: true }
    }),
    privateFloor: () => manager.get({ role: 'merchant', id: 'api-approver' }, first.id).internal?.floorCents,
    bookings: () => db.prepare('SELECT * FROM bookings').all().length,
    budget: () => evaluateShipment(scenario, loadBudgetEvidence(scenario, root),
      { dock: 'reserved', driverAssist: false }).enterpriseTotalCents }
}

test('original orders use proven reserved terms and stop for review or lack of a supported bid', async t => {
  for (const id of ['gala-jan', 'gala-feb']) {
    const s = await setup(t, id)
    const task = await s.current()
    assert.deepEqual(task.terms, { dock: 'reserved', driverAssist: false })
    assert.equal(task.offer?.maxCents, 345000)
    assert.equal(task.advice?.suggestion, undefined)
    const result = await s.step()
    t.diagnostic([id, task.status, task.offer.maxCents, task.advice?.action, result.step.reason, result.status].join(' / '))
    if (id === 'gala-jan') {
      assert.equal(result.step.reason, 'awaiting_shipper')
      assert.equal((await s.step()).version, task.version)
      await s.review()
      assert.equal((await s.step()).step.reason, 'awaiting_fleet')
      assert.equal(s.bookings(), 0)
      const reviewed = await s.approve(task)
      assert.equal(reviewed.internal.decision.reason, 'keep_authorized_quote')
      const done = await s.step('resume')
      assert.equal(done.status, 'completed')
      assert.equal((await s.step()).booking.id, done.booking.id)
      assert.equal(s.bookings(), 1)
    } else {
      assert.equal(result.step.reason, 'no_supported_bid')
      assert.equal(result.status, 'cancelled')
      assert.equal(s.bookings(), 0)
    }
  }
})

test('synthetic price-only revision neither shares a budget nor forces a deal on repeated feedback', async t => {
  for (const budget of ['3250', '3125']) {
    const s = await setup(t, 'gala-jan', synthetic(t, { budget }))
    const initial = await s.current()
    assert.equal((await s.step()).step.reason, 'market_bid')
    const revised = await s.current()
    assert.deepEqual(revised.terms, { ...initial.terms, bidCents: 300000 })
    assert.equal(revised.offer?.maxCents, 320000)
    assert.equal(revised.advice?.action, 'counter_offer')
    const end = await s.step()
    assert.equal(end.step.reason, budget === '3250' ? 'awaiting_shipper' : 'no_improvement')
    assert.equal(end.step.rounds, 2)
    assert.equal(s.bookings(), 0)
  }
})

test('synthetic assistance event after approval requires repricing and two new reviews', async t => {
  const s = await setup(t, 'gala-jan', synthetic(t, { canAssist: true }))
  const current = await s.current()
  await s.review()
  await s.approve(current)
  const event = await s.step('assist')
  assert.equal(event.step.reason, 'assistance_required')
  const changed = await s.current()
  assert.equal(changed.terms.driverAssist, true)
  assert.equal(changed.version, current.version + 1)
  assert.equal(changed.status, 'awaiting_approval')
  assert.equal((await s.step('assist')).version, changed.version)
  assert.equal((await s.step('resume')).step.reason, 'awaiting_shipper')
  assert.equal(s.bookings(), 0)
  await s.review()
  assert.equal((await s.step()).step.reason, 'awaiting_fleet')
  await s.approve(changed)
  assert.equal((await s.step()).booking.version, changed.version)
  assert.equal(s.bookings(), 1)
})

test('synthetic single-input counterfactuals keep private limits local at a fixed clock', async t => {
  const base = await setup(t, 'gala-jan')
  const lower = await setup(t, 'gala-jan', synthetic(t, { budget: '3250' }))
  const other = await setup(t, 'gala-jan', synthetic(t, { contribution: '3500' }))
  const a = await base.current(), b = await lower.current(), c = await other.current()
  assert.deepEqual(a.terms, b.terms)
  assert.notEqual(base.budget(), lower.budget())
  assert.deepEqual(a.offer, b.offer)
  assert.deepEqual(a.terms, c.terms)
  assert.notEqual(a.offer?.baseCents, c.offer?.baseCents)
  assert.equal(base.budget(), other.budget())
})

test('synthetic verified flexible dock trades a new reservation for a lower quote, never an infeasible guarantee', async t => {
  const s = await setup(t, 'gala-jan', synthetic(t, { flexible: true }))
  const first = await s.current()
  assert.equal(first.terms.dock, 'flexible')
  assert.equal(first.offer?.maxCents, 360000)
  const suggestion = first.advice?.suggestion
  assert.ok(suggestion?.requiresRevision && suggestion.terms.dock === 'reserved')
  assert.equal((await s.step()).step.reason, 'better_terms')
  const revised = await s.current()
  assert.deepEqual(revised.terms, suggestion.terms)
  assert.deepEqual(revised.offer, suggestion.offer)
  assert.equal(revised.offer.maxCents, 320000)
  assert.equal(revised.advice?.action, 'accept')
  assert.equal(revised.advice.suggestion, undefined)
  assert.equal((await s.step()).step.reason, 'awaiting_shipper')
  assert.equal(s.bookings(), 0)
})

test('synthetic disjoint hard limits are visible only to the test evaluator', async t => {
  const s = await setup(t, 'gala-jan', synthetic(t, { budget: '3250', hardFloor: '3300' }))
  await s.current()
  assert.equal((await s.step()).step.reason, 'market_bid')
  const reply = await s.current()
  assert.equal(reply.offer?.baseCents, 330000)
  assert.ok(s.privateFloor()! > s.budget()!)
  const end = await s.step()
  assert.equal(end.step.reason, 'no_improvement')
  assert.equal(end.status, 'cancelled')
  assert.equal(s.bookings(), 0)
})

test('synthetic same-price revision invalidates both approvals and accept never books', async t => {
  const s = await setup(t, 'gala-jan', synthetic(t, { budget: '3600' }))
  const first = await s.current()
  await s.review()
  await s.approve(first)
  await s.samePriceRevision(first)
  const revised = await s.current()
  assert.deepEqual(revised.offer, first.offer)
  assert.notDeepEqual(revised.terms, first.terms)
  assert.equal(revised.advice?.action, 'accept')
  assert.equal(revised.status, 'awaiting_approval')
  assert.equal((await s.step('resume')).step.reason, 'awaiting_shipper')
  await s.review()
  assert.equal((await s.step()).step.reason, 'awaiting_fleet')
  assert.equal(s.bookings(), 0)
})
