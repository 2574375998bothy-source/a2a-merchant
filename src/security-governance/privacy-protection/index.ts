import type { Actor, AuditEntry, RecordState, Task, TaskEvent } from '../../contracts.ts'

export function visibleEvent(actor: Actor, entry: AuditEntry): TaskEvent {
  const { type, label, at, version } = entry
  const event: TaskEvent = { type, label, actor: entry.actor, at, version }
  if (entry.status) event.status = entry.status
  if (actor.role === 'merchant') {
    if (entry.note !== null) event.note = entry.note
    if (entry.previous) {
      event.previousTerms = { demand: entry.previous.demand, offer: entry.previous.plan.offer }
    }
  }
  return event
}

export function visibleTerms(actor: Actor, record: RecordState): Pick<Task, 'offer' | 'internal'> {
  const { plan, expiresAt } = record.proposal
  const merchant = actor.role === 'merchant'
  const visible = merchant || record.status === 'awaiting_confirmation' || record.status === 'completed'
  return {
    ...(visible && plan.offer ? { offer: { ...plan.offer, expiresAt } } : {}),
    ...(merchant ? { internal: plan.internal } : {})
  }
}
