import { Fault, type Action, type Actor, type Status } from '../../contracts.ts'

function actionsFor(role: Actor['role'], status: Status): Action[] {
  if (role === 'merchant') {
    return status === 'awaiting_approval' ? ['approve', 'request-revision', 'reject'] : []
  }
  switch (status) {
    case 'escalation_suggested': return ['delegate', 'revise', 'cancel']
    case 'awaiting_confirmation': return ['confirm', 'revise', 'cancel']
    case 'planning':
    case 'planning_failed':
    case 'unavailable':
    case 'needs_revision':
    case 'expired':
    case 'awaiting_approval': return ['revise', 'cancel']
    default: return []
  }
}

function withinLimit(actor: Actor, action: Action, total?: number) {
  if (action !== 'approve' && action !== 'confirm') return true
  return total !== undefined && (actor.maxTotal === undefined || total <= actor.maxTotal)
}

export function availableActions(actor: Actor, status: Status, total?: number) {
  return actionsFor(actor.role, status).filter(action => withinLimit(actor, action, total))
}

export function assertAction(actor: Actor, status: Status, action: Action, total?: number) {
  if (!actionsFor(actor.role, status).includes(action)) {
    throw new Fault(409, 'INVALID_STATE', '当前状态无法执行此操作，请刷新任务')
  }
  if (!withinLimit(actor, action, total)) {
    throw new Fault(403, 'AMOUNT_LIMIT', '金额超过当前授权额度')
  }
}
