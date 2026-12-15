import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { loadShipperScenario, requestQuote } from '../clients/shipper/index.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { createScenarioBackhaul } from '../src/main.ts'
import { backhaulGateway } from '../src/access/agent-gateway/index.ts'

const first = 'gala-jan'
const buyer = { role: 'buyer', id: 'sim' } as const
const fleet = { role: 'merchant', id: 'sim-fleet' } as const
const start = { action: 'start', dock: 'flexible', driverAssist: false }
const fixed = () => 100000

test('online budgets, candidate, advice, approval and booking are invariant to changed or absent future prices', async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'isolated-'))
  t.after(() => temp.remove())
  const root = pathToFileURL(temp.path + '/')
  for (const name of ['decision', 'scenarios']) cpSync('data/' + name, join(temp.path, name), { recursive: true })
  const future = new URL('decision/04_agent/evaluation_only.csv', root)
  const run = async () => {
    const shipper = loadShipperScenario(first, root)
    const db = openDatabase(':memory:', 'backhaul')
    const manager = createScenarioBackhaul(db, first, root, fixed)
    try {
      const pending = manager.execute(buyer, { ...start, requestId: 'start' })
      await manager.settle()
      const task = manager.get(buyer, pending.id)
      const approved = manager.execute(fleet, { action: 'approve', requestId: 'review', version: 1 }, task.id)
      const result = manager.execute(buyer, { action: 'confirm', requestId: 'book', version: 1 }, task.id)
      assert.equal(result.booking?.runId, shipper.order.runId)
      assert.equal(result.booking?.version, 1)
      assert.equal(manager.execute(buyer, { ...start, requestId: 'again' }).status, 'unavailable')
      return { shipper, offer: task.offer, advice: task.advice, internal: approved.internal,
        selection: db.prepare('SELECT candidate_id FROM events WHERE type=?').get('approve') }
    } finally { manager.stop(); db.close() }
  }
  const expected = await run()
  const csv = readFileSync(future, 'utf8')
  const changed = csv.replace(/^(\d{4}-[^,]+,[^,]+,\d+,)[^,]+/gm, (_, prefix: string) => prefix + '99999.99')
  assert.notEqual(changed, csv)
  writeFileSync(future, changed)
  assert.deepEqual(await run(), expected)
  renameSync(future, new URL('removed.csv', root))
  assert.deepEqual(await run(), expected)
})

test('fractional diesel, mpg, hours and receipts round up only at the final fleet floor', async () => {
  const db = openDatabase(':memory:', 'backhaul')
  const manager = createScenarioBackhaul(db, 'gala-feb')
  try {
    const pending = manager.execute(buyer, { ...start, requestId: 'floor', dock: 'guaranteed', bidCents: 1 })
    await manager.settle()
    const task = manager.get(fleet, pending.id)
    // Exact cost less outbound receipts = 24610402331 / 7505000 USD.
    assert.equal(task.internal?.floorCents, 327921)
    assert.equal(task.offer?.baseCents, 327921)
    assert.equal(task.offer?.maxCents, 335421)
  } finally { manager.stop(); db.close() }
})

test('buyer and carrier start with only their own files and agree on the public run over HTTP', async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'roles-'))
  t.after(() => temp.remove())
  const seen = new Set()
  for (const id of [first, 'gala-feb']) {
    const roots = ['shipper', 'carrier'].map(role => {
      const dir = join(temp.path, id, role)
      for (const part of ['decision/01_market', 'decision/catalog.csv', 'decision/04_agent/market_as_of.csv',
        'scenarios/' + id + '/order.json', 'scenarios/' + id + '/' + role]) {
        cpSync('data/' + part, join(dir, part), { recursive: true })
      }
      return pathToFileURL(dir + '/')
    })
    const local = loadShipperScenario(id, roots[0])
    const db = openDatabase(':memory:', 'backhaul')
    const manager = createScenarioBackhaul(db, id, roots[1])
    const tokens = { buyer: randomUUID(), merchant: randomUUID() }
    const server = backhaulGateway(manager, tokens)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const addr = server.address()
      assert.ok(addr && typeof addr === 'object')
      const task = await requestQuote(local.order, 'http://127.0.0.1:' + addr.port, tokens.buyer)
      assert.equal(task.offer?.runId, local.order.runId)
      assert.equal(task.offer?.cartons, local.order.cartons)
      assert.equal(task.status, 'awaiting_approval')
      assert.doesNotMatch(JSON.stringify(task), /internal|candidateId|floorCents|budget|net_goods|outboundNet|policyId/)
      assert.ok(local.order.runId.includes(local.order.market.asOf.replaceAll('-', '')))
      assert.equal(task.offer.maxCents, 360000)
      assert.equal(local.limitCents, id === first ? 382500 : 290000)
      seen.add(task.offer.runId)
    } finally { server.close(); await once(server, 'close'); manager.stop(); db.close() }
  }
  assert.equal(seen.size, 2)
})
