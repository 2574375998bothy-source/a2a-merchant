import { Fault, fields, type Actor } from '../../contracts.ts'
import type { Merchant } from '../../coordination/task-manager/index.ts'

export function api(merchant: Merchant, actor: Actor, method: string, path: string, body: unknown) {
  if (method === 'GET' && path === '/api/tasks') return merchant.list(actor)
  if (method === 'GET' && path === '/api/rooms') return merchant.rooms(actor)
  if (method === 'POST' && path === '/api/rooms') return merchant.open(actor, body)
  if (method === 'POST' && path === '/api/tasks') {
    const { path: flow } = fields(body)
    if (flow !== 'standard' && flow !== 'delegated') throw new Fault(400, 'INVALID_PATH', '请选择办理方式')
    return merchant.start(actor, body, flow)
  }
  const room = path.match(/^\/api\/rooms\/([^/]+)(\/close)?$/)
  if (room && method === 'GET' && !room[2]) return merchant.room(actor, room[1])
  if (room && method === 'POST' && room[2]) return merchant.closeRoom(actor, room[1], body)
  const task = path.match(/^\/api\/tasks\/([^/]+)(?:\/([^/]+))?$/)
  if (task) {
    const [, id, action] = task
    if (method === 'GET' && !action) return merchant.get(actor, id)
    if (method === 'POST') {
      switch (action) {
        case 'approve':
        case 'reject':
        case 'request-revision':
          return merchant.review(actor, id, body, action)
        case 'cancel':
        case 'delegate':
        case 'revise':
        case 'confirm':
          return merchant[action](actor, id, body)
      }
    }
  }
  throw new Fault(404, 'NOT_FOUND', '未找到请求的操作')
}
