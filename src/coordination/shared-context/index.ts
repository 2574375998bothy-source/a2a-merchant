import type { Actor, AuditEntry, RecordState, Task } from '../../contracts.ts'
import { availableActions } from '../../security-governance/policy-enforcement/index.ts'
import { visibleEvent, visibleTerms } from '../../security-governance/privacy-protection/index.ts'
import { validateTask } from '../../security-governance/response-validation/index.ts'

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
