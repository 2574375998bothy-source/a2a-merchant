import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { gateway } from '../src/access/agent-gateway/index.ts'
import { createMerchant } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'

const terms = { quantity: 10, budget: 900, maxDays: 3 }

async function client(t: TestContext, options?: Parameters<typeof createMerchant>[2]) {
  const db = openDatabase(':memory:')
  const merchant = createMerchant(db, Date.now, options)
  const server = gateway(merchant, { buyer: 'buyer', merchant: 'merchant' })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    merchant.stop()
    db.close()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port
  async function request(path: string, data?: object, status = 200, role = 'buyer') {
    const a2a = path.startsWith('/a2a/')
    const res = await fetch(base + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + role,
        'Content-Type': a2a ? 'application/a2a+json' : 'application/json',
        ...(a2a && { 'A2A-Version': '1.0' }),
        ...(path === '/mcp' && { 'MCP-Protocol-Version': '2025-11-25' })
      },
      body: JSON.stringify(data)
    })
    const result = await res.json()
    assert.equal(res.status, status, JSON.stringify(result))
    return result
  }
  async function mcp(name: string, args: object = {}) {
    const { result, error } = await request('/mcp', {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args }
    })
    assert.ok(result && !result.isError, JSON.stringify(error ?? result))
    return result.structuredContent
  }
  function send(messageId: string, data: object, taskId?: string, status = 200) {
    return request('/a2a/message:send', {
      configuration: { returnImmediately: true },
      message: { role: 'ROLE_USER', messageId, taskId, parts: [{ data }] }
    }, status)
  }
  return { request, mcp, send, merchant }
}

test('MCP and REST can find and close only buyer rooms, with one closure across retries', async t => {
  const { request, mcp } = await client(t)
  const { id } = await mcp('open_room', { requestId: 'open' })
  const task = await mcp('quote', { roomId: id, requestId: 'quote', ...terms })
  const rooms = await request('/api/rooms')
  assert.deepEqual((await mcp('list_rooms')).items, rooms)
  assert.equal(rooms[0].id, id)
  assert.equal(rooms[0].taskCount, 1)
  assert.equal(rooms[0].status, 'active')
  assert.equal(rooms[0].tasks, undefined)
  const close = '/api/rooms/' + id + '/close'
  await request('/api/rooms', undefined, 403, 'merchant')
  await request(close, { requestId: 'denied' }, 403, 'merchant')
  const closed = await mcp('close_room', { roomId: id, requestId: 'close' })
  assert.ok(closed.closedAt)
  assert.deepEqual(await request(close, { requestId: 'close' }), closed)
  assert.equal((await mcp('list_rooms')).items[0].status, 'closed')
  await request('/api/rooms/' + id, undefined, 410)
  const cancelled = await mcp('get_task', { taskId: task.id })
  assert.equal(cancelled.status, 'cancelled')
  assert.deepEqual(cancelled.availableActions, [])
})

test('partial revisions retain omitted constraints across A2A and REST and reject invalid changes', async t => {
  const { request, mcp, send } = await client(t)
  const { id } = await mcp('open_room', { requestId: 'open' })
  const task = await mcp('quote', { roomId: id, requestId: 'quote', ...terms })
  const revise = { action: 'revise', version: 1 }
  await send('empty', revise, task.id, 400)
  await send('null', { ...revise, budget: null }, task.id, 400)
  await send('extra', { ...revise, quantity: 8, internal: {} }, task.id, 400)
  const amended = { ...revise, budget: 1000 }
  const result = await send('amend', amended, task.id)
  const v2 = result.task.artifacts[0].parts[0].data
  assert.equal(v2.version, 2)
  assert.deepEqual(v2.demand, { ...terms, budget: 1000 })
  assert.deepEqual(v2.events.at(-1).changes, { budget: { from: 900, to: 1000 } })
  await send('stale', amended, task.id, 409)
  const v3 = await request('/api/tasks/' + task.id + '/revise', { requestId: 'amend-2', version: 2, quantity: 8 })
  assert.equal(v3.version, 3)
  assert.deepEqual(v3.demand, { ...terms, budget: 1000, quantity: 8 })
  assert.deepEqual((await send('amend', amended, task.id)).task.artifacts[0].parts[0].data, v3)
  assert.deepEqual((await mcp('get_room', { roomId: id })).tasks, [v3])
  assert.doesNotMatch(JSON.stringify(v3), /previousTerms|internal|rationale/)
})

test('A2A restores earlier demands into a new version without inheriting approval or duplicating retries', async t => {
  const { request, send } = await client(t)
  await send('invalid-start', { action: 'start', ...terms, restoreVersion: 1 }, undefined, 400)
  const { task } = await send('start', { action: 'start', ...terms })
  const url = '/api/tasks/' + task.id
  await request(url + '/approve', { requestId: 'approve', version: 1 }, 200, 'merchant')
  await request(url + '/revise', { requestId: 'change', version: 1, quantity: 8, budget: 1000 })
  const restore = { action: 'revise', version: 2, restoreVersion: 1 }
  await send('mixed', { ...restore, budget: 950 }, task.id, 400)
  await send('invalid', { ...restore, restoreVersion: 2 }, task.id, 400)
  const restored = (await send('undo', restore, task.id)).task.artifacts[0].parts[0].data
  assert.equal(restored.version, 3)
  assert.deepEqual(restored.demand, terms)
  assert.equal(restored.status, 'awaiting_approval')
  assert.equal(restored.offer, undefined)
  assert.match(restored.events.at(-1).label, /1/)
  assert.deepEqual((await send('undo', restore, task.id)).task.artifacts[0].parts[0].data, restored)
  assert.deepEqual(await request(url + '/revise', { requestId: 'undo', version: 2, restoreVersion: 1 }), restored)
})

test('A2A delegated planning can be polled before merchant approval without leaking candidate terms', async t => {
  const { send, request, merchant } = await client(t, { decide: async () => 0 })
  const { task } = await send('start', { action: 'start', ...terms })
  assert.equal(task.status.state, 'TASK_STATE_WORKING')
  assert.equal(task.artifacts[0].parts[0].data.status, 'planning')
  await merchant.settle()
  const progress = await request('/a2a/tasks/' + task.id)
  assert.equal(progress.status.state, 'TASK_STATE_WORKING')
  const data = progress.artifacts[0].parts[0].data
  assert.equal(data.status, 'awaiting_approval')
  assert.equal(data.offer, undefined)
  assert.equal(data.internal, undefined)
  const supervisor = await request('/api/tasks/' + task.id, undefined, 200, 'merchant')
  assert.ok(supervisor.offer)
  assert.ok(supervisor.internal)
})

test('failed planning exposes a recoverable A2A task and lets the buyer revise through REST', async t => {
  const { send, request, merchant } = await client(t, { decide: async () => -1 })
  const { task } = await send('start', { action: 'start', ...terms })
  await merchant.settle()
  const progress = await request('/a2a/tasks/' + task.id)
  assert.equal(progress.status.state, 'TASK_STATE_INPUT_REQUIRED')
  const failed = progress.artifacts[0].parts[0].data
  assert.equal(failed.status, 'planning_failed')
  assert.deepEqual(failed.availableActions, ['revise', 'cancel'])
  assert.equal(failed.offer, undefined)
  const next = await request('/api/tasks/' + task.id + '/revise', {
    requestId: 'adjust', version: failed.version, budget: 1000
  })
  assert.equal(next.status, 'awaiting_confirmation')
  assert.equal(next.version, failed.version + 1)
  assert.equal(next.roomId, task.contextId)
})
