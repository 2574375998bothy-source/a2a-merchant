import { Fault, type Actor } from '../../contracts.ts'
import type { BackhaulManager } from '../../coordination/task-manager/index.ts'
import { backhaulCard } from '../../discovery/system-card/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'
import { asTask } from './a2a.ts'
import { serveA2a } from './protocols.ts'
import { identifier, object, type WireRequest } from './wire.ts'

export function backhaulProtocol(req: WireRequest, manager: BackhaulManager, authenticate: () => Actor) {
  const { method, path, body } = req
  if (method === 'GET' && path === '/.well-known/agent-card.json') {
    const headers = manager.negotiationInstance ? { 'X-Backhaul-Instance': manager.negotiationInstance,
      'Cache-Control': 'no-store' } : undefined
    return { status: 200, headers, body: backhaulCard(req.baseUrl) }
  }
  const actor = authenticate()
  if (path.startsWith('/api/')) {
    assertRole(actor, 'merchant')
    if (path === '/api/tasks' && method === 'GET') return { status: 200, body: manager.list(actor) }
    const review = /^\/api\/tasks\/([^/]+)\/review$/.exec(path)
    if (review && method === 'POST') return { status: 200, body: manager.execute(actor, body, review[1]) }
    return
  }
  if (!path.startsWith('/a2a/')) return
  assertRole(actor, 'buyer')
  return serveA2a(path, () => {
    const expected = req.headers['x-backhaul-instance']
    if (expected !== undefined && expected !== manager.negotiationInstance) {
      throw new Fault(409, 'INSTANCE_CHANGED', '模拟实例已更换，请人工核对原任务')
    }
    if (req.headers['a2a-version'] !== '1.0') throw new Fault(400, 'VERSION_NOT_SUPPORTED', 'A2A-Version: 1.0')
    if (path === '/a2a/tasks' && method === 'GET') {
      const tasks = manager.list(actor).map(asTask)
      return { tasks, totalSize: tasks.length, nextPageToken: '' }
    }
    const route = /^\/a2a\/tasks\/([^/:]+)(:cancel)?$/.exec(path)
    if (route && !route[2] && method === 'GET') return asTask(manager.get(actor, route[1]))
    if (route?.[2] && method === 'POST' && object(body) && object(body.metadata)) {
      return asTask(manager.execute(actor, { ...body.metadata, action: 'cancel' }, route[1]))
    }
    if (path !== '/a2a/message:send' || method !== 'POST' || !object(body) || !object(body.message) ||
        !object(body.configuration) || body.configuration.returnImmediately !== true) {
      throw new Fault(400, 'INVALID_ARGUMENT', '请使用 SendMessage 并设置 returnImmediately=true')
    }
    const { role, parts, messageId, taskId, contextId } = body.message
    if (role !== 'ROLE_USER' || !Array.isArray(parts) || parts.length !== 1 ||
        !object(parts[0]) || !object(parts[0].data) || ['text','raw','url'].some(k => k in parts[0])) {
      throw new Fault(400, 'INVALID_ARGUMENT', '请提交单个 JSON 数据部分')
    }
    const input = { ...parts[0].data, requestId: identifier(messageId) }
    const task = manager.execute(actor, input, taskId === undefined ? undefined : identifier(taskId),
      contextId === undefined ? undefined : identifier(contextId))
    return { task: asTask(task) }
  })
}
