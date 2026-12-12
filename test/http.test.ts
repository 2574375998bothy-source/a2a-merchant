import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { gateway } from '../src/access/agent-gateway/index.ts'
import { createMerchant } from '../src/main.ts'

const tokens = { buyer: 'test-buyer', merchant: 'test-merchant' }
const demand = { quantity: 10, budget: 900, maxDays: 3 }
const buyer = { Authorization: 'Bearer ' + tokens.buyer }
const approver = { Authorization: 'Bearer ' + tokens.merchant }

async function serve(t: TestContext, demo = false) {
  const db = openDatabase(':memory:')
  const server = gateway(createMerchant(db), demo ? undefined : tokens)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    db.close()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port
  return (path: string, headers: Record<string, string> = {}, data?: unknown) =>
    fetch(base + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: data === undefined ? undefined : JSON.stringify(data)
    })
}

test('token mode rejects demo identities, cross-origin requests, bad inputs and role confusion', async t => {
  const request = await serve(t)
  assert.equal((await request('/')).status, 404)
  assert.equal((await request('/api/tasks', { 'x-demo-role': 'merchant' })).status, 401)
  assert.equal((await request('/api/tasks', { ...buyer, Origin: 'https://example.com' })).status, 403)
  assert.equal((await request('/api/rooms', approver, { requestId: '1' })).status, 403)
  assert.equal((await request('/api/rooms', buyer, { requestId: 'x'.repeat(70000) })).status, 413)
  const input = { ...demand, path: 'delegated', requestId: '2' }
  for (const invalid of [{ quantity: -1 }, { maxDays: 2.1 }, { budget: '950' }, { path: 'unknown' }]) {
    assert.equal((await request('/api/tasks', buyer, { ...input, ...invalid })).status, 400)
  }
  assert.deepEqual(await (await request('/api/tasks', buyer)).json(), [])
  const created = await (await request('/api/tasks', buyer, input)).json()
  const url = '/api/tasks/' + created.id
  const approval = { version: 1, requestId: '3', note: 'private' }
  assert.equal((await request(url + '/approve', buyer, approval)).status, 403)
  assert.equal((await request(url + '/approve', approver, approval)).status, 200)
  assert.doesNotMatch(await (await request(url, buyer)).text(), /private|internal|rationale/)
})

test('local workbench can submit via REST and recheck the order', async t => {
  const request = await serve(t, true)
  const role = { 'x-demo-role': 'buyer' }
  assert.match(await (await request('/')).text(), /A2A Merchant/)
  for (const asset of ['/app.js', '/api.js', '/style.css']) {
    assert.equal((await request(asset)).status, 200)
  }
  const room = await (await request('/api/rooms', role, { requestId: 'room' })).json()
  const task = await (await request('/api/tasks', role, {
    ...demand, budget: 1000, roomId: room.id, path: 'standard', requestId: 'quote'
  })).json()
  const url = '/api/tasks/' + task.id
  const order = await (await request(url + '/confirm', role, { version: 1, requestId: 'buy' })).json()
  assert.equal(order.status, 'completed')
  assert.ok(order.orderId)
  assert.deepEqual(await (await request(url, role)).json(), order)
})

test('MCP quote → A2A delegation → merchant approval → buyer confirmation across transports', async t => {
  const request = await serve(t)
  const card = await (await request('/.well-known/agent-card.json')).json()
  assert.ok(card.skills.length)
  const mcp = async (name: string, args: object) => {
    const response = await request('/mcp', {
      ...buyer, Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25'
    }, {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args }
    })
    const { result, error } = await response.json()
    assert.ok(result && !result.isError, JSON.stringify(error ?? result))
    return result.structuredContent
  }
  const room = await mcp('open_room', { requestId: 'room' })
  const task = await mcp('quote', { roomId: room.id, requestId: 'quote', ...demand })
  assert.equal(task.status, 'escalation_suggested')
  assert.deepEqual(task.availableActions, ['delegate', 'revise', 'cancel'])
  const headers = { ...buyer, 'A2A-Version': '1.0', 'content-type': 'application/a2a+json' }
  const delegate = {
    configuration: { returnImmediately: true },
    message: {
      role: 'ROLE_USER', messageId: 'delegate', contextId: room.id, taskId: task.id,
      parts: [{ data: { action: 'delegate', version: task.version } }]
    }
  }
  const result = await (await request('/a2a/message:send', headers, delegate)).json()
  assert.equal(result.task?.status.state, 'TASK_STATE_WORKING', JSON.stringify(result))
  assert.deepEqual(result.task.artifacts[0].parts[0].data.availableActions, ['revise', 'cancel'])
  const review = await (await request('/api/tasks/' + task.id + '/approve', approver, {
    requestId: 'review', version: 2, note: 'hidden'
  })).json()
  assert.equal(review.status, 'awaiting_confirmation')
  assert.deepEqual(review.availableActions, [])
  const progress = await (await request('/a2a/tasks/' + task.id, headers)).json()
  assert.equal(progress.status.state, 'TASK_STATE_INPUT_REQUIRED')
  assert.deepEqual(progress.artifacts[0].parts[0].data.availableActions, ['confirm', 'revise', 'cancel'])
  assert.doesNotMatch(JSON.stringify(progress), /hidden|internal/)
  const order = await mcp('confirm', { taskId: task.id, version: 2, requestId: 'confirm' })
  assert.ok(order.orderId)
  assert.equal(order.status, 'completed')
  assert.deepEqual(order.availableActions, [])
  const done = await (await request('/a2a/tasks/' + task.id, headers)).json()
  assert.equal(done.status.state, 'TASK_STATE_COMPLETED')
  assert.match(JSON.stringify(done), new RegExp(order.orderId))
})
