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

// The V1 pricing mandate covers quoting only. Even a human release of the quote
// does not confer authority on the booking service.
export type FleetAuthority = {
  synthetic: true
  runId: string
  version: string
  validFrom: number
  validUntil: number
  revoked: boolean
  reviewer: string
  mayApprove: boolean
  booker: string
  mayBook: boolean
}

export function simulatedFleetAuthority(runId: string, now: number): FleetAuthority {
  return {
    synthetic: true, runId, version: 'fleet-review-v1', validFrom: now, validUntil: now + 3_600_000,
    revoked: false, reviewer: 'api-approver', mayApprove: true, booker: 'sim-booking', mayBook: true
  }
}

export function fleetPermission(policy: FleetAuthority | undefined, actor: Actor, action: 'approve' | 'confirm',
                                runId: string, now: number) {
  if (!policy || policy.synthetic !== true || policy.runId !== runId || policy.revoked !== false ||
      typeof policy.version !== 'string' || !policy.version.trim() || policy.mayApprove !== true ||
      policy.reviewer !== 'api-approver' || !Number.isSafeInteger(policy.validFrom) ||
      !Number.isSafeInteger(policy.validUntil) || !(policy.validFrom <= now && now < policy.validUntil)) return false
  return action === 'approve'
    ? actor.role === 'merchant' && actor.id === policy.reviewer
    : actor.role === 'buyer' && actor.id === 'api-buyer' && actor.confirmationOnly === true &&
      policy.booker === 'sim-booking' && policy.mayBook === true
}
