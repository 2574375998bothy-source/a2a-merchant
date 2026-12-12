import type { IncomingHttpHeaders } from 'node:http'
import { Fault, type Actor, type Merchant } from './service.ts'

type Request = {
  method: string
  path: string
  headers: IncomingHttpHeaders
  body: unknown
  merchant: Merchant
  authenticate: () => Actor
  baseUrl: string
}
type Response = { status: number; headers?: Record<string, string>; body?: unknown }
type Fields = Record<string, unknown>

function object(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 96) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Expected a non-empty identifier of at most 96 characters')
  }
  return value
}

const mcpVersion = '2025-11-25'
const id = { type: 'string', minLength: 1, maxLength: 96 }
const update = { taskId: id, requestId: id, version: { type: 'integer', minimum: 1 } }

function tool(name: string, description: string, properties: Fields) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  }
}

const tools = [
  tool('catalog', 'Inspect public pricing and fulfillment options.', {}),
  tool('open_room', 'Open a buyer session. Reuse requestId only for retries.', { requestId: id }),
  tool('get_room', 'Resume a session and inspect its visible tasks.', { roomId: id }),
  tool('quote', 'Request standard terms. For escalation_suggested, obtain permission before delegating via A2A.', {
    requestId: id, roomId: id,
    quantity: { type: 'integer', minimum: 1, maximum: 100 },
    budget: { type: 'integer', minimum: 1, maximum: 1_000_000, description: 'Total budget in whole CNY' },
    maxDays: { type: 'integer', minimum: 1, maximum: 30 },
  }),
  tool('get_task', 'Check a quote, outstanding action, or order result.', { taskId: id }),
  tool('confirm', 'Place the order only after the buyer accepts these exact terms.', update),
  tool('cancel', 'Cancel an open task at the indicated version.', update),
]

function call(merchant: Merchant, buyer: Actor, name: string, args: Fields) {
  const { requestId, version, taskId } = args
  switch (name) {
    case 'catalog': return merchant.catalog()
    case 'open_room': return merchant.open(buyer, { requestId })
    case 'get_room': return merchant.room(buyer, identifier(args.roomId))
    case 'quote': return merchant.start(buyer, args, 'standard')
    case 'get_task': return merchant.get(buyer, identifier(taskId))
    case 'confirm': return merchant.confirm(buyer, identifier(taskId), { requestId, version })
    case 'cancel': return merchant.cancel(buyer, identifier(taskId), { requestId, version })
    default: throw new Error('Missing handler for advertised tool')
  }
}

function mcp(req: Request, buyer: Actor): Response {
  if (req.method !== 'POST') return { status: 405, headers: { Allow: 'POST' } }
  const version = req.headers['mcp-protocol-version']
  if (version !== undefined && version !== mcpVersion) return { status: 400 }
  const body = req.body
  if (!object(body) || body.jsonrpc !== '2.0') return { status: 400 }

  const { id, method, params } = body
  if (id === undefined && typeof method === 'string' && method.startsWith('notifications/')) {
    return { status: 202 }
  }
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return { status: 400 }
  const reply = (result: unknown) => ({ status: 200, body: { jsonrpc: '2.0', id, result } })
  const error = (code: number, message: string) =>
    ({ status: 200, body: { jsonrpc: '2.0', id, error: { code, message } } })

  if (method === 'initialize') {
    if (!object(params) || typeof params.protocolVersion !== 'string') return error(-32602, 'Missing protocolVersion')
    return reply({
      protocolVersion: mcpVersion, capabilities: { tools: {} },
      serverInfo: { name: 'a2a-merchant', version: '0.1.0' },
    })
  }
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools })
  if (method !== 'tools/call') return error(-32601, 'Method not found')
  if (!object(params)) return error(-32602, 'Expected tool call parameters')
  const spec = tools.find(entry => entry.name === params.name)
  if (!spec) return error(-32602, 'Unknown tool')
  const args = params.arguments === undefined ? {} : params.arguments
  if (!object(args) || Object.keys(args).some(key => !Object.hasOwn(spec.inputSchema.properties, key))) {
    return error(-32602, 'Invalid tool arguments')
  }
  try {
    const value = call(req.merchant, buyer, spec.name, args)
    const structuredContent = object(value) ? value : { items: value }
    const content = [{ type: 'text', text: JSON.stringify(structuredContent) }]
    return reply({ content, structuredContent })
  } catch (e) {
    if (!(e instanceof Fault)) throw e
    return reply({ isError: true, content: [{ type: 'text', text: e.code + ': ' + e.message }] })
  }
}

function agentCard(baseUrl: string) {
  return {
    name: 'A2A Merchant', version: '0.1.0',
    description: 'Negotiate and confirm a merchant quote. Use returnImmediately=true and poll for approval.',
    supportedInterfaces: [{ url: baseUrl + '/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
    capabilities: {},
    securitySchemes: { buyer: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    securityRequirements: [{ schemes: { buyer: { list: [] } } }],
    defaultInputModes: ['application/json'], defaultOutputModes: ['application/json'],
    skills: [{
      id: 'negotiate', name: 'Negotiate terms', tags: ['quote', 'order'],
      description: 'Send one data part with action=start, quantity, budget (total CNY), maxDays. ' +
        'For an existing task send taskId and action=delegate, revise or confirm with version. ' +
        'Revise requires all three constraints. Confirm places an order after buyer acceptance.',
    }],
  }
}

type Task = ReturnType<Merchant['get']>
const states = {
  escalation_suggested: 'TASK_STATE_INPUT_REQUIRED',
  awaiting_approval: 'TASK_STATE_WORKING',
  awaiting_confirmation: 'TASK_STATE_INPUT_REQUIRED',
  needs_revision: 'TASK_STATE_INPUT_REQUIRED',
  completed: 'TASK_STATE_COMPLETED',
  cancelled: 'TASK_STATE_CANCELED',
  declined: 'TASK_STATE_REJECTED',
  expired: 'TASK_STATE_INPUT_REQUIRED',
  unavailable: 'TASK_STATE_INPUT_REQUIRED',
}

function asTask(task: Task) {
  return {
    id: task.id, contextId: task.roomId, status: { state: states[task.status] },
    artifacts: [{
      artifactId: task.id + '-' + task.version + '-' + task.status,
      parts: [{ mediaType: 'application/json', data: task }],
    }],
  }
}

function send(merchant: Merchant, buyer: Actor, body: unknown) {
  if (!object(body) || !object(body.message) || body.message.role !== 'ROLE_USER') {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Expected a ROLE_USER message')
  }
  if (!object(body.configuration) || body.configuration.returnImmediately !== true) {
    throw new Fault(400, 'UNSUPPORTED_OPERATION', 'Set configuration.returnImmediately=true and poll GetTask')
  }
  if (body.configuration.taskPushNotificationConfig !== undefined) {
    throw new Fault(400, 'PUSH_NOTIFICATION_NOT_SUPPORTED', 'Use GetTask to retrieve updates')
  }
  const { parts, messageId, contextId, taskId } = body.message
  if (!Array.isArray(parts) || parts.length !== 1 || !object(parts[0]) || !object(parts[0].data)
    || ['text', 'raw', 'url'].some(key => key in parts[0])) {
    throw new Fault(400, 'CONTENT_TYPE_NOT_SUPPORTED', 'Expected a single JSON data part')
  }
  const requestId = identifier(messageId)
  const roomId = contextId === undefined ? undefined : identifier(contextId)
  const data = parts[0].data
  const { action, version, quantity, budget, maxDays } = data
  const fields = ['action']
  if (action !== 'start') fields.push('version')
  if (action === 'revise' || action === 'start') fields.push('quantity', 'budget', 'maxDays')
  if (Object.keys(data).some(key => !fields.includes(key))) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Unexpected field for this action')
  }
  if (action === 'start' && taskId === undefined) {
    return merchant.start(buyer, { roomId, requestId, quantity, budget, maxDays }, 'delegated')
  }
  const task = identifier(taskId)
  if (roomId !== undefined && merchant.get(buyer, task).roomId !== roomId) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Task and context do not match')
  }
  switch (action) {
    case 'delegate': return merchant.delegate(buyer, task, { requestId, version })
    case 'revise': return merchant.revise(buyer, task, { requestId, version, quantity, budget, maxDays })
    case 'confirm': return merchant.confirm(buyer, task, { requestId, version })
    default: throw new Fault(400, 'INVALID_ARGUMENT', 'Expected delegate, revise or confirm for an existing task')
  }
}

function a2a(req: Request, buyer: Actor) {
  if (req.headers['a2a-version'] !== '1.0') {
    throw new Fault(400, 'VERSION_NOT_SUPPORTED', 'Send A2A-Version: 1.0')
  }
  if (req.method === 'POST' && req.path === '/a2a/message:send') {
    return { task: asTask(send(req.merchant, buyer, req.body)) }
  }
  const route = /^\/a2a\/tasks\/([^/:]+)(:cancel)?$/.exec(req.path)
  if (route && !route[2] && req.method === 'GET') {
    return asTask(req.merchant.get(buyer, route[1]))
  }
  if (route && route[2] && req.method === 'POST') {
    if (!object(req.body) || !object(req.body.metadata)) {
      throw new Fault(400, 'INVALID_ARGUMENT', 'Expected metadata with requestId and version')
    }
    const { requestId, version } = req.body.metadata
    return asTask(req.merchant.cancel(buyer, route[1], { requestId, version }))
  }
  throw new Fault(400, 'UNSUPPORTED_OPERATION', 'Use SendMessage, GetTask or CancelTask')
}

export function protocol(req: Request): Response | undefined {
  if (req.method === 'GET' && req.path === '/.well-known/agent-card.json') {
    return { status: 200, body: agentCard(req.baseUrl) }
  }
  if (req.path !== '/mcp' && !req.path.startsWith('/a2a/')) return
  if (req.headers.origin !== undefined && req.headers.origin !== req.baseUrl) return { status: 403 }
  const buyer = req.authenticate()
  if (buyer.role !== 'buyer') throw new Fault(403, 'FORBIDDEN', 'Buyer credentials required')
  if (req.path === '/mcp') return mcp(req, buyer)

  const headers = { 'Content-Type': 'application/a2a+json' }
  try {
    return { status: 200, headers, body: a2a(req, buyer) }
  } catch (e) {
    if (!(e instanceof Fault)) throw e
    const cancelConflict = req.path.endsWith(':cancel') && e.status === 409
    const reason = cancelConflict ? 'TASK_NOT_CANCELABLE' : e.code
    const code = cancelConflict ? 400 : e.status
    const details = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'a2a-protocol.org' }]
    return { status: code, headers, body: { error: { code, message: e.message, details } } }
  }
}
