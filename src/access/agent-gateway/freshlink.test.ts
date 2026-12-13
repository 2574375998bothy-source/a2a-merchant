import assert from 'node:assert/strict'
import test from 'node:test'
import type { FreshTask } from '../../contracts.ts'
import type { FreshMerchant } from '../../coordination/task-manager/index.ts'
import { freshIdentity } from '../../security-governance/authn-authz/index.ts'
import { freshProtocol } from './freshlink.ts'

const identity = freshIdentity({ buyers: { MINIMART: 'store' }, merchant: 'owner' })
const task = { id: 't', roomId: 'r', version: 2, status: 'negotiating' } as FreshTask
const mcp = (name: string, args: object) => ({
  jsonrpc: '2.0', method: 'tools/call', id: 0, params: { name, arguments: args },
})
const send = (data: object, contextId = 'r') => ({
  configuration: { returnImmediately: true },
  message: { role: 'ROLE_USER', messageId: 'm', taskId: 't', contextId, parts: [{ data }] },
})

function request(path: string, body?: unknown, handlers: Partial<FreshMerchant> = {}, token = 'store') {
  return freshProtocol({
    method: body === undefined ? 'GET' : 'POST', path, body, baseUrl: 'http://127.0.0.1:4311',
    headers: { authorization: 'Bearer ' + token, 'a2a-version': '1.0' },
  }, handlers as FreshMerchant, identity)
}

test('FreshLink exposes no workbench, purchase, approval or cross-role buyer tools', () => {
  assert.equal(request('/.well-known/agent-card.json', undefined, {}, '')?.status, 200)
  assert.equal(request('/'), undefined)
  assert.equal(request('/api/tasks/t/approve', {}, {}, 'owner'), undefined)
  assert.equal(request('/api/tasks/t/confirm', {}), undefined)
  assert.throws(() => request('/api/tasks', undefined, {}, ''), { code: 'UNAUTHENTICATED' })
  assert.throws(() => request('/mcp', mcp('catalog', {}), {}, 'owner'), { code: 'FORBIDDEN' })
  assert.throws(() => request('/a2a/tasks/t', undefined, {}, 'owner'), { code: 'FORBIDDEN' })
  const list = request('/api/tasks', undefined, { list(actor) {
    assert.deepEqual(actor, { role: 'merchant', id: 'fresh-merchant' })
    return [task]
  } }, 'owner')
  assert.deepEqual(list?.body, [task])
})

test('FreshLink MCP uses the authenticated store and rejects extra arguments before dispatch', () => {
  const quote = { requestId: 'q', roomId: 'r', sku: 'YOG-001', cases: 8, requestedBy: '07:00' }
  const called = request('/mcp', mcp('quote', quote), { quote(actor, input) {
    assert.deepEqual(actor, { role: 'buyer', id: 'MINIMART' })
    assert.deepEqual(input, quote)
    return task
  } })
  assert.match(JSON.stringify(called?.body), /structuredContent/)
  for (const extra of [{ store: 'CAFE' }, { budgetSen: 30000 }, { privateSalesForecastCasesInThreeDays: 2 }]) {
    const reply = request('/mcp', mcp('quote', { ...quote, ...extra }))
    assert.match(JSON.stringify(reply?.body), /Invalid tool arguments/)
  }
  assert.match(JSON.stringify(request('/mcp', mcp('confirm', {}))?.body), /Unknown tool/)
})

test('FreshLink A2A forwards structured conditions for the current room, supports polling and cancellation', () => {
  const get = () => task
  const terms = { version: 1, mixBatches: true, maxShortCases: 2, minLongDays: 7 }
  for (const action of ['delegate', 'revise']) {
    const reply = request('/a2a/message:send', send({ action, ...terms }), {
      get, [action](actor: unknown, id: string, input: unknown) {
        assert.deepEqual(actor, { role: 'buyer', id: 'MINIMART' })
        assert.equal(id, 't')
        assert.deepEqual(input, { requestId: 'm', ...terms })
        return task
      },
    })
    assert.match(JSON.stringify(reply?.body), /TASK_STATE_WORKING/)
  }
  assert.match(JSON.stringify(request('/a2a/tasks/t', undefined, { get })?.body), /TASK_STATE_WORKING/)
  const metadata = { requestId: 'c', version: 2 }
  const cancelled = request('/a2a/tasks/t:cancel', { metadata }, { cancel(actor, id, input) {
    assert.equal(actor.id, 'MINIMART')
    assert.equal(id, 't')
    assert.deepEqual(input, metadata)
    return { ...task, status: 'cancelled' }
  } })
  assert.match(JSON.stringify(cancelled?.body), /TASK_STATE_CANCELED/)
})

test('FreshLink A2A rejects wrong contexts, extra fields and unsupported actions before changing a task', () => {
  const data = { action: 'delegate', version: 1 }
  for (const body of [
    send(data, 'other'), send({ ...data, store: 'CAFE' }), send({ ...data, action: 'confirm' }),
    send({ ...data, sku: 'OAT-001' }), send({ ...data, privateSalesForecastCasesInThreeDays: 2 }),
    { ...send(data), private: 'unknown' },
  ]) {
    assert.equal(request('/a2a/message:send', body, { get: () => task })?.status, 400)
  }
  assert.equal(request('/a2a/tasks/t:cancel', { metadata: { version: 1, store: 'CAFE' } })?.status, 400)
})
