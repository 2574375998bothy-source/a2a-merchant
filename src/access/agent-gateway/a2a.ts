import { Fault, type Actor, type BackhaulTask } from '../../contracts.ts'
import type { Merchant } from '../../coordination/task-manager/index.ts'
import { identifier, object, type ProtocolRequest } from './wire.ts'

type Task = ReturnType<Merchant['get']>
const states = {
  planning: 'TASK_STATE_WORKING',
  planning_failed: 'TASK_STATE_INPUT_REQUIRED',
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

export function asTask(task: Task | BackhaulTask) {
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
  const { action, version, ...terms } = data
  const fields = ['action']
  if (action !== 'start') fields.push('version')
  if (action === 'revise' || action === 'start') fields.push('quantity', 'budget', 'maxDays')
  if (action === 'revise') fields.push('restoreVersion')
  if (Object.keys(data).some(key => !fields.includes(key))) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Unexpected field for this action')
  }
  if (action === 'start' && taskId === undefined) {
    return merchant.start(buyer, { roomId, requestId, ...terms }, 'delegated')
  }
  const task = identifier(taskId)
  if (roomId !== undefined && merchant.get(buyer, task).roomId !== roomId) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Task and context do not match')
  }
  switch (action) {
    case 'delegate': return merchant.delegate(buyer, task, { requestId, version })
    case 'revise': return merchant.revise(buyer, task, { requestId, version, ...terms })
    case 'confirm': return merchant.confirm(buyer, task, { requestId, version })
    default: throw new Fault(400, 'INVALID_ARGUMENT', 'Expected delegate, revise or confirm for an existing task')
  }
}

export function a2a(req: ProtocolRequest, buyer: Actor) {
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
