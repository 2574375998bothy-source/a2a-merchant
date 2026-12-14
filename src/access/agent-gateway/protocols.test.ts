import assert from 'node:assert/strict'
import test from 'node:test'
import { Fault, type Actor } from '../../contracts.ts'
import type { Merchant } from '../../coordination/task-manager/index.ts'
import { protocol } from './index.ts'

function request(path: string, body: unknown, handlers: object = {}, headers = {}) {
  return protocol({
    method: body === undefined ? 'GET' : 'POST', path, body,
    headers: { 'a2a-version': '1.0', 'mcp-protocol-version': '2025-11-25', ...headers },
    merchant: handlers as Merchant,
    authenticate: () => ({ role: 'buyer', id: 'u1' } as Actor),
    baseUrl: 'http://127.0.0.1:4310',
  })
}

test('MCP handles notification and rejects tools/call without an id before writing', () => {
  const jsonrpc = '2.0'
  assert.deepEqual(request('/mcp', { jsonrpc, method: 'notifications/initialized' }), { status: 202 })
  assert.equal(request('/mcp', { jsonrpc, method: 'tools/call', params: { name: 'cancel' } })?.status, 400)
  assert.equal(request('/mcp', {}, {}, { origin: 'http://other.example' })?.status, 403)
  assert.equal(request('/mcp', {}, {}, { 'mcp-protocol-version': '0' })?.status, 400)
})

test('MCP distinguishes unknown tools from tool execution errors', () => {
  const invoke = (name: string) => request('/mcp', {
    jsonrpc: '2.0', id: 0, method: 'tools/call', params: { name, arguments: { taskId: 'missing' } },
  }, { get() { throw new Fault(404, 'TASK_NOT_FOUND', 'Not found') } })?.body
  assert.deepEqual(invoke('approve'), { jsonrpc: '2.0', id: 0, error: { code: -32602, message: 'Unknown tool' } })
  assert.deepEqual(invoke('get_task'), {
    jsonrpc: '2.0', id: 0, result: { isError: true, content: [{ type: 'text', text: 'TASK_NOT_FOUND: Not found' }] },
  })
})

test('A2A keeps merchant approval distinct from buyer input and task completion', () => {
  const task = { id: 't', roomId: 'r', version: 1, status: 'planning' }
  const get = () => request('/a2a/tasks/t', undefined, { get: () => task })?.body as { status: { state: string } }
  assert.equal(get().status.state, 'TASK_STATE_WORKING')
  task.status = 'planning_failed'
  assert.equal(get().status.state, 'TASK_STATE_INPUT_REQUIRED')
  task.status = 'awaiting_approval'
  assert.equal(get().status.state, 'TASK_STATE_WORKING')
  task.status = 'awaiting_confirmation'
  assert.equal(get().status.state, 'TASK_STATE_INPUT_REQUIRED')
  task.status = 'completed'
  assert.equal(get().status.state, 'TASK_STATE_COMPLETED')
})

test('A2A rejects mismatched context, extra parts or unsupported version before confirmation', () => {
  const message = {
    role: 'ROLE_USER', messageId: 'confirm-1', taskId: 't', contextId: 'wrong',
    parts: [{ data: { action: 'confirm', version: 1 } }],
  }
  const send = (headers = {}) => request('/a2a/message:send',
    { configuration: { returnImmediately: true }, message }, { get: () => ({ roomId: 'r' }) }, headers)
  assert.equal(send()?.status, 400)
  message.contextId = 'r'
  assert.equal(send({ 'a2a-version': '0.3' })?.status, 400)
  message.parts.push(message.parts[0]!)
  assert.equal(send()?.status, 400)
})
