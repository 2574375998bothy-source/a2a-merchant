import type { Actor, AuditEntry, RecordState, Task, TaskEvent, FreshOffer, FreshRecord, FreshTask } from '../../contracts.ts'

function visibleOffer(offer: FreshOffer): FreshOffer {
  const { feeSen, totalSen, arriveBy, windowEnd, explicitBatchAcceptance } = offer
  const lines = offer.lines.map(({ cases, daysLeft, unitPriceSen }) => ({ cases, daysLeft, unitPriceSen }))
  return { feeSen, totalSen, arriveBy, ...(windowEnd && { windowEnd }), explicitBatchAcceptance, lines }
}

export function freshTerms(actor: Actor, record: FreshRecord): Pick<FreshTask, 'demand' | 'offer' | 'internal'> {
  const { plan, demand } = record.proposal
  const { sku, cases, requestedBy, budgetSen, mixBatches, minLongDays, maxShortCases, waiveFee } = demand
  const merchant = actor.role === 'merchant'
  return {
    demand: { sku, cases, requestedBy, ...(budgetSen !== undefined && { budgetSen }),
      ...(mixBatches !== undefined && { mixBatches }), ...(minLongDays !== undefined && { minLongDays }),
      ...(maxShortCases !== undefined && { maxShortCases }), ...(waiveFee !== undefined && { waiveFee }) },
    ...((merchant || record.status === 'awaiting_confirmation') && plan.offer && { offer: visibleOffer(plan.offer) }),
    ...(merchant && plan.internal && { internal: plan.internal })
  }
}

export function visibleEvent(actor: Actor, entry: AuditEntry): TaskEvent {
  const { type, label, at, version } = entry
  const event: TaskEvent = { type, label, actor: entry.actor, at, version }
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
