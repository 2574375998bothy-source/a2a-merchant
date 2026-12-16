import {
  Fault, type Actor, type AuditEntry, type Demand, type RecordState, type Task, type TaskEvent,
  type BackhaulRecord, type BackhaulRound, type BackhaulTask
} from '../../contracts.ts'
import { availableActions } from '../../security-governance/policy-enforcement/index.ts'
import { visibleEvent, visibleTerms } from '../../security-governance/privacy-protection/index.ts'
import { validateTask } from '../../security-governance/response-validation/index.ts'

export { buildBackhaulHistory } from './backhaul.ts'

export function backhaulView(actor: Actor, record: BackhaulRecord, events: Omit<AuditEntry, 'previous'>[],
                             booking: BackhaulTask['booking'], history: BackhaulRound[] = [],
                             readOnly = false): BackhaulTask {
  const { proposal, ...state } = record
  const { terms, expiresAt, plan } = proposal
  const merchant = actor.role === 'merchant'
  const pending = record.status === 'planning' || plan.status === 'planning'
  const offer = pending ? undefined : plan.offer
  const advice = !pending && record.status === plan.status ? plan.advice : undefined
  return {
    ...state, terms, expiresAt, offer, booking,
    ...(record.status === 'unavailable' && plan.blocker && { blocker: plan.blocker }),
    ...(history.length > 0 && { history }),
    ...(advice && { advice }),
    ...(merchant && !pending ? { internal: plan.internal } : {}),
    events: events.map(({ type, label, actor, at, version, note }) =>
      ({ type, label, actor, at, version, ...(merchant && note ? { note } : {}) })),
    availableActions: readOnly ? [] : availableActions(actor, record.status, offer?.maxCents)
  }
}

type Changes = NonNullable<TaskEvent['changes']>
type Revision = { version: number; demand: Demand; changes: Changes }
type PublicCatalog = { name: string; stock: number; options: { days: number; unitPrice: number }[] }

// Request validation belongs to Task Manager. Also guard the projection from malformed stored snapshots.
function demandSnapshot({ quantity, budget, maxDays }: Demand): Demand {
  if (![quantity, budget, maxDays].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new Fault(500, 'INTERNAL', '需求快照无效')
  }
  return { quantity, budget, maxDays }
}

export function mergeDemand(previous: Demand, patch: Partial<Demand>): Demand {
  return demandSnapshot({ ...previous, ...patch })
}

function revisions(history: AuditEntry[], record: RecordState) {
  const versions = new Map<number, Revision>()
  function append(version: number, snapshot: Demand) {
    const demand = demandSnapshot(snapshot)
    const before = versions.get(version - 1)?.demand
    const changes: Changes = {}
    if (before) {
      for (const key of ['quantity', 'budget', 'maxDays'] as const) {
        if (before[key] !== demand[key]) changes[key] = { from: before[key], to: demand[key] }
      }
    }
    versions.set(version, { version, demand, changes })
  }
  // Events are in audit order. Only the next version's proposal can change demand.
  for (const entry of history) {
    if (entry.version < record.version && entry.demand &&
        (entry.type === 'start' || entry.type === 'delegate' || entry.type === 'revise')) {
      append(entry.version, entry.demand)
    }
  }
  append(record.version, record.proposal.demand)
  return versions
}

// Only the decision input is bounded. Audit history and the two role views keep all versions.
const recentVersions = 8

export function buildContext(record: RecordState, history: AuditEntry[], catalog: PublicCatalog) {
  const { version, proposal } = record
  const { listTotal, discountPercent } = proposal.plan.internal
  if (!Number.isFinite(listTotal) || !Number.isFinite(discountPercent) ||
      (proposal.path !== 'standard' && proposal.path !== 'delegated')) {
    throw new Fault(500, 'INTERNAL', '方案快照无效')
  }
  return {
    public: {
      name: catalog.name, stock: catalog.stock,
      options: catalog.options.map(({ days, unitPrice }) => ({ days, unitPrice }))
    },
    shared: {
      version, demand: demandSnapshot(proposal.demand), path: proposal.path,
      history: Array.from(revisions(history, record).values()).slice(-recentVersions)
    },
    merchant: { listTotal, discountPercent }
  }
}

export type DecisionContext = ReturnType<typeof buildContext>

// All transports share this projection. Only explicitly listed fields leave the runtime.
export function taskView(actor: Actor, record: RecordState, history: AuditEntry[], readOnly = false): Task {
  const { id, roomId, version, status, reason, updatedAt, proposal, orderId } = record
  const timeline = revisions(history, record)
  const events = history.map((entry, index) => {
    const event = visibleEvent(actor, entry)
    const elapsed = index ? Date.parse(entry.at) - Date.parse(history[index - 1].at) : 0
    if (elapsed >= 0) event.elapsedMs = elapsed
    const changes = timeline.get(entry.version)?.changes
    if (entry.type === 'revise' && changes && Object.keys(changes).length) event.changes = changes
    return event
  })
  return validateTask(actor, {
    id, roomId, version, status, reason, updatedAt,
    demand: demandSnapshot(proposal.demand),
    path: proposal.path,
    events,
    availableActions: readOnly ? [] : availableActions(actor, status, proposal.plan.offer?.total),
    ...visibleTerms(actor, record),
    ...(orderId ? { orderId } : {})
  })
}
