import { Fault, type Action, type Actor, type Status, type FreshRecord, type FreshTask } from '../../contracts.ts'

// Preview-only. A valid standard quote may still exceed an undisclosed local budget.
export function freshActions(actor: Actor, record: FreshRecord): FreshTask['availableActions'] {
  if (actor.role !== 'buyer' || record.status === 'cancelled' || record.status === 'expired') return []
  if (record.proposal.path === 'standard') return ['delegate', 'cancel']
  return ['revise', 'cancel']
}

function actionsFor(role: Actor['role'], status: Status): Action[] {
  if (role === 'merchant') {
    return status === 'awaiting_approval' ? ['approve', 'request-revision', 'reject'] : []
  }
  if (status === 'completed' || status === 'declined' || status === 'cancelled') return []
  const actions: Action[] = ['revise', 'cancel']
  if (status === 'escalation_suggested') actions.unshift('delegate')
  if (status === 'awaiting_confirmation') actions.unshift('confirm')
  return actions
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
