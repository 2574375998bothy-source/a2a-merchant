import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { freshGateway } from '../src/access/agent-gateway/index.ts'
import type { FreshTask } from '../src/contracts.ts'
import { createFreshMerchant } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'

const buyers = { CAFE: 'test-cafe', BREAKFAST: 'test-breakfast', MINIMART: 'test-minimart' }
const owner = 'test-owner'

async function serve(t: TestContext, buyer: string) {
  const db = openDatabase(':memory:', 'freshlink')
  const server = freshGateway(createFreshMerchant(db), { buyers, merchant: owner })
  const snapshot = () => ({
    inventory: db.prepare('SELECT id, on_hand, reserved FROM inventory_batches ORDER BY id').all(),
    loads: db.prepare('SELECT id, loaded_cases FROM delivery_runs ORDER BY id').all(),
  })
  const initial = snapshot()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    const current = snapshot()
    const orderTable = db.prepare("SELECT name FROM sqlite_schema WHERE name='orders'").get()
    db.close()
    assert.equal(orderTable, undefined)
    assert.deepEqual(current, initial, 'quotations must not consume stock or transport capacity')
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port

  async function request(path: string, body?: object, token = buyer, status = 200) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: {
        'Content-Type': path.startsWith('/a2a/') ? 'application/a2a+json' : 'application/json',
        'A2A-Version': '1.0', 'MCP-Protocol-Version': '2025-11-25',
        ...(token ? { Authorization: 'Bearer ' + token } : { 'X-Demo-Role': 'merchant' }),
      },
    })
    const text = await response.text()
    assert.equal(response.status, status, text)
    if (token !== owner) {
      // Check both MCP content representations and every A2A artifact and error.
      assert.doesNotMatch(text, /internal|allocation|batchId|floorSen|reserved|onHand|runId|loadedCases|capacityCases/)
      assert.doesNotMatch(text, /incrementalCost|contributionDelta|slackMin|delayMin|AM-01|NOON-02|privateSalesForecast/)
      assert.doesNotMatch(text, /CAFE|BREAKFAST|MINIMART|test-owner|orderId/)
      if (token !== buyers.BREAKFAST) assert.doesNotMatch(text, /budgetSen\\?":/)
    }
    return JSON.parse(text)
  }
  const rpc = (name: string, args: object, token = buyer) => request('/mcp', {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
  }, token)
  async function mcp(name: string, args: object) {
    const reply = await rpc(name, args)
    assert.ok(reply.result && !reply.result.isError, JSON.stringify(reply))
    return reply.result.structuredContent
  }
  async function quote(sku: string, cases: number, requestedBy = '07:00'): Promise<FreshTask> {
    const room = await mcp('open_room', { requestId: 'room' })
    return mcp('quote', { requestId: 'quote', roomId: room.id, sku, cases, requestedBy })
  }
  function send(task: FreshTask, messageId: string, changes: object, status = 200) {
    const action = task.path === 'standard' ? 'delegate' : 'revise'
    return request('/a2a/message:send', {
      configuration: { returnImmediately: true },
      message: {
        role: 'ROLE_USER', messageId, contextId: task.roomId, taskId: task.id,
        parts: [{ data: { action, version: task.version, ...changes } }],
      },
    }, buyer, status)
  }
  async function negotiate(task: FreshTask, messageId: string, changes: object): Promise<FreshTask> {
    const { task: pending } = await send(task, messageId, changes)
    assert.equal(pending.id, task.id)
    assert.equal(pending.contextId, task.roomId)
    assert.equal(pending.status.state, 'TASK_STATE_WORKING')
    assert.equal(pending.artifacts[0].parts[0].data.status, 'negotiating')
    for (let i = 0; i < 20; i++) {
      const reply = await request('/a2a/tasks/' + task.id)
      const current: FreshTask = reply.artifacts[0].parts[0].data
      assert.equal(current.version, task.version + 1)
      if (current.status !== 'negotiating') return current
    }
    assert.fail('the local rule advisor did not finish')
  }
  return { db, request, rpc, mcp, quote, send, negotiate }
}

test('FreshLink coffee shop obtains an MCP quote without exposing stock, ordering or crossing store boundaries', async t => {
  const { request, mcp, rpc, quote } = await serve(t, buyers.CAFE)
  const catalog = await request('/api/catalog', undefined, '')
  assert.equal(catalog.currency, 'MYR')
  assert.deepEqual(await mcp('catalog', {}), catalog)
  assert.equal((await request('/.well-known/agent-card.json', undefined, '')).skills[0].id, 'freshlink-negotiation')
  const task = await quote('OAT-001', 8, '06:30')
  assert.equal(task.path, 'standard')
  assert.equal(task.status, 'awaiting_confirmation')
  assert.equal(task.offer?.totalSen, 31400)
  assert.equal(task.offer?.arriveBy, '06:05')
  assert.deepEqual((await mcp('get_room', { roomId: task.roomId })).tasks, [task])
  assert.deepEqual(await request('/api/tasks', undefined, buyers.MINIMART), [])
  assert.ok((await rpc('get_task', { taskId: task.id }, buyers.MINIMART)).result.isError)
  assert.ok((await rpc('get_room', { roomId: task.roomId }, buyers.MINIMART)).result.isError)
  await request('/a2a/tasks/' + task.id, undefined, buyers.MINIMART, 404)
  await request('/api/tasks/' + task.id, undefined, buyers.MINIMART, 404)
  await request('/api/tasks', undefined, '', 401)
  await request('/mcp', { jsonrpc: '2.0', method: 'tools/list', id: 1 }, owner, 403)
  await request('/a2a/tasks/' + task.id, undefined, owner, 403)
  await request('/api/tasks/' + task.id + '/confirm', {}, buyers.CAFE, 404)
  assert.equal((await rpc('confirm', { taskId: task.id, version: 1, requestId: 'purchase' })).error.code, -32602)
  assert.equal((await mcp('cancel', { taskId: task.id, version: 1, requestId: 'c' })).status, 'cancelled')
})

test('FreshLink breakfast shop delegates a six-case stop and the route stays with the merchant', async t => {
  const { request, quote, negotiate, mcp } = await serve(t, buyers.BREAKFAST)
  const standard = await quote('MILK-001', 6)
  assert.equal(standard.estimateSen, 29800)
  assert.equal(standard.status, 'escalation_suggested')
  assert.equal(standard.demand.budgetSen, undefined)
  const proposal = await negotiate(standard, 'stop', { budgetSen: 40000 })
  assert.equal(proposal.status, 'awaiting_approval')
  assert.equal(proposal.offer, undefined)
  assert.deepEqual(await mcp('get_task', { taskId: standard.id }), proposal)
  const url = '/api/tasks/' + standard.id
  const merchant = await request(url, undefined, owner)
  assert.equal(merchant.demand.budgetSen, 40000)
  assert.equal(merchant.offer.totalSen, 29800)
  assert.equal(merchant.offer.arriveBy, '06:25')
  assert.equal(merchant.offer.windowEnd, '06:30')
  assert.deepEqual(merchant.internal.route, { direct: '06:35', after: '06:41', delayMin: 6, slackMin: 4 })
  await request(url + '/approve', { version: 2, requestId: 'approve' }, owner, 404)
  assert.deepEqual(await request(url), proposal)
})

test('FreshLink yogurt negotiation reuses the same task, rejects tampering and protects local preferences', async t => {
  const { db, request, quote, send, negotiate, mcp } = await serve(t, buyers.MINIMART)
  const standard = await quote('YOG-001', 8)
  assert.equal(standard.offer?.totalSen, 33000)
  assert.ok(standard.availableActions.includes('delegate'))
  await send(standard, 'private', { privateSalesForecastCasesInThreeDays: 2 }, 400)
  const mix = await negotiate(standard, 'mix', { mixBatches: true })
  assert.equal(mix.offer?.totalSen, 28200)
  assert.deepEqual(mix.offer?.lines.map(l => l.cases), [4, 4])
  const replay = await send(standard, 'mix', { mixBatches: true })
  assert.deepEqual(replay.task.artifacts[0].parts[0].data, mix)
  const conflict = await send(standard, 'mix', { mixBatches: false }, 409)
  assert.equal(conflict.error.details[0].reason, 'IDEMPOTENCY_CONFLICT')
  const stale = await send(standard, 'older', { mixBatches: true }, 409)
  assert.equal(stale.error.details[0].reason, 'STALE_VERSION')
  const adjusted = await negotiate(mix, 'shelf-life', { maxShortCases: 2, minLongDays: 7 })
  assert.equal(adjusted.offer?.totalSen, 30600)
  const last = await negotiate(adjusted, 'noon', { requestedBy: '14:00', waiveFee: true })
  assert.equal(last.offer?.totalSen, 29600)
  assert.equal(last.offer?.feeSen, 0)
  assert.equal(last.offer?.arriveBy, '13:15')
  assert.equal(last.offer?.explicitBatchAcceptance, true)
  assert.deepEqual(last.offer?.lines.map(l => [l.cases, l.daysLeft]), [[2, 3], [6, 10]])
  assert.deepEqual(await mcp('get_task', { taskId: standard.id }), last)
  const merchant = await request('/api/tasks/' + standard.id, undefined, owner)
  assert.equal(merchant.internal.contributionDeltaSen, 200)
  assert.equal(db.prepare('SELECT count(*) AS n FROM proposals').get()?.n, 4)
  for (const table of ['proposals', 'events', 'receipts']) {
    const stored = db.prepare('SELECT * FROM ' + table).all()
    assert.doesNotMatch(JSON.stringify(stored), /budgetSen|privateSalesForecast/)
  }
  const cancel = await request('/a2a/tasks/' + standard.id + ':cancel', { metadata: { requestId: 'c', version: 4 } })
  assert.equal(cancel.status.state, 'TASK_STATE_CANCELED')
  assert.equal((await mcp('get_task', { taskId: standard.id })).status, 'cancelled')
})
