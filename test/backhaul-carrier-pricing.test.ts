import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { createScenarioBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { backhaulGateway } from '../src/access/agent-gateway/index.ts'
import type { BackhaulTask, BackhaulTerms } from '../src/contracts.ts'

for (const id of ['gala-jan', 'gala-feb']) test(id + ' V1 HTTP quotes only feasible services and keeps the ledger private', async () => {
  const db = openDatabase(':memory:', 'backhaul')
  const manager = createScenarioBackhaul(db, id, undefined, Date.now, { economicsV1: true })
  const buyer = randomUUID()
  const server = backhaulGateway(manager, { buyer, merchant: randomUUID() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const origin = 'http://127.0.0.1:' + address.port
    const headers = { Authorization: 'Bearer ' + buyer, 'Content-Type': 'application/json', 'A2A-Version': '1.0' }
    async function quote(terms: BackhaulTerms, previous?: BackhaulTask): Promise<BackhaulTask> {
      const response = await fetch(origin + '/a2a/message:send', { method: 'POST', headers, body: JSON.stringify({
        message: { role: 'ROLE_USER', messageId: randomUUID(), taskId: previous?.id, contextId: previous?.roomId,
          parts: [{ data: { action: previous ? 'revise' : 'start', version: previous?.version, ...terms } }] },
        configuration: { returnImmediately: true }
      }) })
      assert.ok(response.ok)
      const { task } = await response.json()
      await manager.settle()
      const current = await (await fetch(origin + '/a2a/tasks/' + task.id, { headers })).json()
      assert.doesNotMatch(JSON.stringify([task, current]),
        /internal|candidateId|floorCents|cycleCost|incrementalCents|gainCents|balanceCents|economicCents|authorizedCents|loadedNonFuel|outboundNet|emptyCents/)
      return current.artifacts[0].parts[0].data
    }
    const first = await quote({ dock: 'flexible', driverAssist: false })
    assert.equal(first.status, 'awaiting_approval')
    assert.equal(first.offer?.baseCents, 335000)
    assert.equal(first.offer?.maxCents, 360000)
    assert.ok(first.offer?.runId.endsWith(id))
    const suggestion = first.advice?.suggestion
    assert.ok(suggestion && suggestion.terms.dock === 'reserved')
    const reserved = await quote(suggestion.terms, first)
    assert.equal(reserved.id, first.id)
    assert.equal(reserved.version, first.version + 1)
    assert.equal(reserved.status, 'awaiting_approval')
    assert.deepEqual(reserved.offer, suggestion.offer)
    assert.equal(reserved.offer?.baseCents, 310000)
    assert.equal(reserved.advice?.suggestion, undefined)
    const blocked = await quote({ dock: 'guaranteed', driverAssist: false })
    assert.equal(blocked.status, 'unavailable')
    assert.equal(blocked.offer, undefined)
    assert.equal(blocked.advice?.suggestion, undefined)
    const unknown = await quote({ dock: 'reserved', driverAssist: true })
    assert.equal(unknown.offer, undefined)
    assert.match(unknown.reason, /待核/)
  } finally {
    server.close()
    await once(server, 'close')
    manager.stop()
    db.close()
  }
})

test('carrier-only startup rejects missing or contradictory V1 evidence without using legacy prices', async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'carrier-v1-'))
  t.after(() => temp.remove())
  const root = pathToFileURL(temp.path + '/')
  const id = 'gala-jan'
  const cost = 'economics/synthetic/carrier-costs/' + id + '.json'
  for (const name of ['decision/01_market', 'decision/catalog.csv', 'decision/04_agent/market_as_of.csv',
    'scenarios/' + id + '/order.json', 'scenarios/' + id + '/carrier',
    'economics/synthetic/carrier-runs/' + id + '.json', cost]) {
    cpSync('data/' + name, join(temp.path, name), { recursive: true })
  }
  const file = new URL(cost, root)
  const source = JSON.parse(readFileSync(file, 'utf8'))
  const db = openDatabase(':memory:', 'backhaul')
  t.after(() => db.close())
  const start = () => createScenarioBackhaul(db, id, root, Date.now, { economicsV1: true })
  start().stop()
  const option = { id: 'alternative', feasible: true, comparable: true, observedAt: source.observedAt,
    expiresAt: source.validUntil, settleAt: source.settleAt, contributionUsd: '1500' }
  writeFileSync(file, JSON.stringify({ ...source, options: [option] }))
  const manager = start()
  try {
    const task = manager.execute({ role: 'buyer', id: 'sim' },
      { action: 'start', requestId: 'opportunity', dock: 'flexible', driverAssist: false })
    await manager.settle()
    assert.equal(manager.get({ role: 'merchant', id: 'fleet' }, task.id).internal?.floorCents, 216159)
  } finally { manager.stop() }
  for (const patch of [{ loadedMiles: undefined }, { loadedMiles: '-1' }, { runId: 'other' },
    { options: null }, { options: [{ ...option, comparable: false }] }, { allocatedOnlyUsd: null }, { deltaUsd: '0' }, { fuelCoverage: 'yes' }]) {
    writeFileSync(file, JSON.stringify({ ...source, ...patch }))
    assert.throws(start)
  }
})
