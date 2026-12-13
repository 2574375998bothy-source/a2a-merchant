import { Fault, type Actor } from '../../contracts.ts'
import type { Merchant } from '../../coordination/task-manager/index.ts'
import { tools } from '../../discovery/agent-skills/index.ts'
import { identifier, object, type Fields, type ProtocolRequest, type ProtocolResponse } from './wire.ts'

const mcpVersion = '2025-11-25'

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

export function mcp(req: ProtocolRequest, buyer: Actor): ProtocolResponse {
  return serveMcp(req, tools, { name: 'a2a-merchant', version: '0.1.0' },
    (name, args) => call(req.merchant, buyer, name, args))
}

export function serveMcp(
  req: Pick<ProtocolRequest, 'method' | 'headers' | 'body'>,
  specs: typeof tools,
  serverInfo: { name: string; version: string },
  invoke: (name: string, args: Fields) => unknown
): ProtocolResponse {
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
      serverInfo,
    })
  }
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools: specs })
  if (method !== 'tools/call') return error(-32601, 'Method not found')
  if (!object(params)) return error(-32602, 'Expected tool call parameters')
  const spec = specs.find(entry => entry.name === params.name)
  if (!spec) return error(-32602, 'Unknown tool')
  const args = params.arguments === undefined ? {} : params.arguments
  if (!object(args) || Object.keys(args).some(key => !Object.hasOwn(spec.inputSchema.properties, key))) {
    return error(-32602, 'Invalid tool arguments')
  }
  try {
    const value = invoke(spec.name, args)
    const structuredContent = object(value) ? value : { items: value }
    const content = [{ type: 'text', text: JSON.stringify(structuredContent) }]
    return reply({ content, structuredContent })
  } catch (e) {
    if (!(e instanceof Fault)) throw e
    return reply({ isError: true, content: [{ type: 'text', text: e.code + ': ' + e.message }] })
  }
}
