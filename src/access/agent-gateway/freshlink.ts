import { Fault, type Actor } from '../../contracts.ts'
import type { FreshMerchant } from '../../coordination/task-manager/index.ts'
import { freshTools } from '../../discovery/agent-skills/index.ts'
import { freshCard } from '../../discovery/system-card/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'
import { asTask } from './a2a.ts'
import { serveMcp } from './mcp.ts'
import { serveA2a } from './protocols.ts'
import { identifier, object, type Fields, type ProtocolResponse, type WireRequest } from './wire.ts'

function call(merchant: FreshMerchant, buyer: Actor, name: string, args: Fields) {
  const { requestId, version, taskId } = args
  switch (name) {
    case 'catalog': return merchant.catalog()
    case 'open_room': return merchant.open(buyer, { requestId })
    case 'get_room': return merchant.room(buyer, identifier(args.roomId))
    case 'quote': return merchant.quote(buyer, args)
    case 'get_task': return merchant.get(buyer, identifier(taskId))
    case 'cancel': return merchant.cancel(buyer, identifier(taskId), { requestId, version })
    default: throw new Error('Missing handler for advertised FreshLink tool')
  }
}

function only(value: unknown, allowed: string[]) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Expected an object containing only supported fields')
  }
  return value
}

function send(merchant: FreshMerchant, buyer: Actor, body: unknown) {
  const request = only(body, ['message', 'configuration'])
  const config = only(request.configuration, ['returnImmediately'])
  if (config.returnImmediately !== true) {
    throw new Fault(400, 'UNSUPPORTED_OPERATION', 'Set returnImmediately=true and poll GetTask')
  }
  const message = only(request.message, ['role', 'messageId', 'taskId', 'contextId', 'parts'])
  const { parts, messageId, contextId, taskId } = message
  if (message.role !== 'ROLE_USER' || !Array.isArray(parts) || parts.length !== 1) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Expected a ROLE_USER message with a single data part')
  }
  const part = only(parts[0], ['data', 'mediaType'])
  if (part.mediaType !== undefined && part.mediaType !== 'application/json') {
    throw new Fault(400, 'CONTENT_TYPE_NOT_SUPPORTED', 'Expected a JSON data part')
  }
  const { action, ...terms } = only(part.data, [
    'action', 'version', 'cases', 'requestedBy', 'mixBatches', 'maxShortCases', 'minLongDays', 'waiveFee', 'budgetSen'
  ])
  if (action !== 'delegate' && action !== 'revise') {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Expected delegate or revise for an existing quotation')
  }
  const id = identifier(taskId)
  const roomId = identifier(contextId)
  const requestId = identifier(messageId)
  if (merchant.get(buyer, id).roomId !== roomId) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Task and context do not match')
  }
  return merchant[action](buyer, id, { requestId, ...terms })
}

function negotiate(req: WireRequest, merchant: FreshMerchant, buyer: Actor) {
  if (req.headers['a2a-version'] !== '1.0') {
    throw new Fault(400, 'VERSION_NOT_SUPPORTED', 'Send A2A-Version: 1.0')
  }
  if (req.method === 'POST' && req.path === '/a2a/message:send') {
    return { task: asTask(send(merchant, buyer, req.body)) }
  }
  const route = /^\/a2a\/tasks\/([^/:]+)(:cancel)?$/.exec(req.path)
  if (route && !route[2] && req.method === 'GET') {
    return asTask(merchant.get(buyer, identifier(route[1])))
  }
  if (route && route[2] && req.method === 'POST') {
    const body = only(req.body, ['metadata'])
    const metadata = only(body.metadata, ['requestId', 'version'])
    return asTask(merchant.cancel(buyer, identifier(route[1]), metadata))
  }
  throw new Fault(400, 'UNSUPPORTED_OPERATION', 'Use SendMessage, GetTask or CancelTask')
}

export function freshProtocol(
  req: WireRequest, merchant: FreshMerchant, identity: (headers: WireRequest['headers']) => Actor
): ProtocolResponse | undefined {
  const { method, path, headers } = req
  if (method === 'GET' && path === '/.well-known/agent-card.json') {
    return { status: 200, body: freshCard(req.baseUrl) }
  }
  if (method === 'GET' && path === '/api/catalog') return { status: 200, body: merchant.catalog() }
  if (method === 'GET' && path === '/api/tasks') return { status: 200, body: merchant.list(identity(headers)) }
  const task = /^\/api\/tasks\/([^/]+)$/.exec(path)
  if (method === 'GET' && task) {
    return { status: 200, body: merchant.get(identity(headers), identifier(task[1])) }
  }
  if (path !== '/mcp' && !path.startsWith('/a2a/')) return
  const buyer = identity(headers)
  assertRole(buyer, 'buyer')
  if (path === '/mcp') {
    return serveMcp(req, freshTools, { name: 'freshlink', version: '0.1.0' },
      (name, args) => call(merchant, buyer, name, args))
  }
  return serveA2a(path, () => negotiate(req, merchant, buyer))
}
