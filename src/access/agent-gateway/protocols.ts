import { Fault } from '../../contracts.ts'
import { agentCard } from '../../discovery/system-card/index.ts'
import { a2a } from './a2a.ts'
import { mcp } from './mcp.ts'
import type { ProtocolRequest, ProtocolResponse } from './wire.ts'

export function protocol(req: ProtocolRequest): ProtocolResponse | undefined {
  if (req.method === 'GET' && req.path === '/.well-known/agent-card.json') {
    return { status: 200, body: agentCard(req.baseUrl) }
  }
  if (req.path !== '/mcp' && !req.path.startsWith('/a2a/')) return
  if (req.headers.origin !== undefined && req.headers.origin !== req.baseUrl) return { status: 403 }
  const buyer = req.authenticate()
  if (buyer.role !== 'buyer') throw new Fault(403, 'FORBIDDEN', 'Buyer credentials required')
  if (req.path === '/mcp') return mcp(req, buyer)
  return serveA2a(req.path, () => a2a(req, buyer))
}

export function serveA2a(path: string, run: () => unknown): ProtocolResponse {
  const headers = { 'Content-Type': 'application/a2a+json' }
  try {
    return { status: 200, headers, body: run() }
  } catch (e) {
    if (!(e instanceof Fault)) throw e
    const cancelConflict = path.endsWith(':cancel') && e.status === 409
    const reason = cancelConflict ? 'TASK_NOT_CANCELABLE' : e.code
    const code = cancelConflict ? 400 : e.status
    const details = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'a2a-protocol.org' }]
    return { status: code, headers, body: { error: { code, message: e.message, details } } }
  }
}
