import type { Actor, AuditEntry, RecordState, Task, FreshRecord, FreshTask } from '../../contracts.ts'
import { availableActions, freshActions } from '../../security-governance/policy-enforcement/index.ts'
import { visibleEvent, visibleTerms, freshTerms } from '../../security-governance/privacy-protection/index.ts'
import { validateTask, validateFreshTask } from '../../security-governance/response-validation/index.ts'

export function freshView(actor: Actor, record: FreshRecord, history: FreshTask['events']): FreshTask {
  const { id, roomId, version, status, reason, updatedAt, proposal } = record
  const { plan, path, expiresAt } = proposal
  const { estimateSen, enough, meetsMin, suggestion } = plan
  return validateFreshTask(actor, {
    id, roomId, version, status, reason, updatedAt, path, expiresAt, estimateSen, enough, meetsMin, currency: 'MYR',
    ...freshTerms(actor, record), ...(suggestion && { suggestion }), availableActions: freshActions(actor, record),
    events: history.map(({ type, label, actor, at, version }) => ({ type, label, actor, at, version }))
  })
}

// All transports share this projection. Only explicitly listed fields leave the runtime.
export function taskView(actor: Actor, record: RecordState, history: AuditEntry[]): Task {
  const { id, roomId, version, status, reason, updatedAt, proposal, orderId } = record
  return validateTask(actor, {
    id, roomId, version, status, reason, updatedAt,
    demand: proposal.demand,
    path: proposal.path,
    events: history.map(entry => visibleEvent(actor, entry)),
    availableActions: availableActions(actor, status, proposal.plan.offer?.total),
    ...visibleTerms(actor, record),
    ...(orderId ? { orderId } : {})
  })
}
