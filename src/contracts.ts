import { createHash } from 'node:crypto'

export class Fault extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export type Actor = {
  id: string
  role: 'buyer' | 'merchant'
  maxTotal?: number
  confirmationOnly?: true
}

export type Demand = { quantity: number; budget: number; maxDays: number }
export type Path = 'standard' | 'delegated'

// Internal proposal identity. Never include it in the public offer or merchant diagnostics.
export type Selection = {
  candidateId: string
  resourceId: string
  attributes: Readonly<Record<string, string>>
}

export type Plan = {
  status: 'unavailable' | 'needs_revision' | 'awaiting_approval' | 'escalation_suggested' | 'awaiting_confirmation'
  reason: string
  offer?: { total: number; days: number }
  selection?: Selection
  internal: {
    listTotal: number
    discountPercent: number
    rationale: string
    modelCalls: number
    tokens: number
  }
}

export type Status = Plan['status'] | 'planning' | 'planning_failed' | 'expired' | 'completed' | 'cancelled' | 'declined'
export type Review = 'approve' | 'reject' | 'request-revision'
export type Action = 'delegate' | 'revise' | 'confirm' | 'cancel' | Review

export type Proposal = {
  demand: Demand
  path: Path
  plan: Plan
  expiresAt: string
}

export type RecordState = {
  id: string
  roomId: string
  version: number
  status: Status
  reason: string
  updatedAt: string
  orderId: string | null
  proposal: Proposal
}

export type TaskEvent = {
  status?: Status
  elapsedMs?: number
  changes?: Partial<Record<keyof Demand, { from: number; to: number }>>
  type: string
  label: string
  actor: string
  at: string
  version: number
  note?: string
  previousTerms?: { demand: Demand; offer?: Plan['offer'] }
}

export type Task = Omit<RecordState, 'proposal' | 'orderId'> & {
  path: Path
  demand: Demand
  offer?: { total: number; days: number; expiresAt: string }
  events: TaskEvent[]
  availableActions: Action[]
  orderId?: string
  internal?: Plan['internal']
}

export type AuditEntry = {
  status?: Status
  demand?: Demand
  type: string
  label: string
  actor: string
  at: string
  version: number
  note: string | null
  previous: Proposal | null
}

export type AuditWrite = {
  type: string
  label: string
  actor: string
  principal: string
  requestId: string
  at: string
  note: string | null
}

export type Room = {
  id: string
  expiresAt: string
  createdAt: string
  lastActiveAt: string
  closedAt: string | null
}

// Online data contains only public observations and the booking request. Decimal
// text keeps the source precision until the two parties settle their own limits.
export type Observation = { reportDate: string; ageDays: number }
export type MarketField = 'purchase' | 'sale' | 'freight' | 'diesel' | 'capacity'
export type MarketGap = {
  field: MarketField
  reason: 'no_snapshot' | 'not_reported' | 'outside_window' | 'missing_source'
  reportDate?: string
  ageDays?: number
}
export type MarketSnapshot = {
  asOf: string
  purchase?: Observation & { usdPerCarton: string }
  sale?: Observation & { usdPerCarton: string }
  diesel?: Observation & { usdPerUsGallon: string; frequency: 'weekly' }
  capacity?: Observation & { level: number }
  freight?: Observation & {
    lane: 'return'; unit: 'USD/truck'; miles: number
    lowUsd: string; highUsd: string; rangeMidUsd: string; referenceUsd: string
    basis: 'mostly' | 'range'; mostlyLowUsd?: string; mostlyHighUsd?: string
    reportedMidpointUsd?: string
  }
  missing: MarketGap[]
}

export type ScenarioSource = {
  synthetic: true; scenarioId: string; source: string; version: string
  validFrom: string; validUntil: string
}
export type OrderScenario = ScenarioSource & {
  decisionAt: string; runId: string; cartons: number; cargo: string; lane: string
  pickupAt: string; deliveryAt: string; temperatureF: number; market: MarketSnapshot
}

// One cold-chain truck, USD cents. Commercial terms are deliberately separate from buyer economics.
export type BackhaulTerms = {
  dock: 'flexible' | 'reserved' | 'guaranteed'
  driverAssist: boolean
  bidCents?: number
}
// Only these fields are read from past snapshots before validating the role-neutral history.
export type BackhaulHistoryRow = {
  version: number
  terms: unknown
  baseCents: unknown
  maxCents: unknown
  suggestedTerms: unknown
  review: unknown
}
// A previous round of this task, shared by both parties. Monetary fields are USD cents.
export type BackhaulRound = {
  version: number
  terms: BackhaulTerms
  baseCents?: number
  maxCents?: number
  deltaMaxCents?: number
  suggestedTerms?: BackhaulTerms
  review?: Review
  adoptedSuggestion?: boolean
}
export type BackhaulOffer = {
  runId: string; lane: string; cartons: number; cargo: string; currency: 'USD'
  baseCents: number; assistCents: number; waitCapCents: number; maxCents: number
  freeMinutes: number; stepMinutes: number; stepCents: number
}
// Advice never changes the terms submitted for approval. A suggestion needs a new buyer revision.
export type BackhaulAdvice = {
  action: 'accept' | 'counter_offer' | 'conditional_concession' | 'alternative' | 'clarify' | 'escalate' | 'reject'
  message: string
  suggestion?: { requiresRevision: true; terms: BackhaulTerms; offer: BackhaulOffer }
}
export type BackhaulDecision = {
  action: BackhaulAdvice['action']
  source: 'rules' | 'mock' | 'fallback' | 'negotiation'
  reason?: string
  fallbackReason?: 'invalid_output' | 'provider_error' | 'timeout'
}
export type BackhaulProposal = {
  terms: BackhaulTerms
  expiresAt: string
  // Frozen at enqueue, checked again on claim and publication, never sent to clients.
  pendingCandidateIds?: string[]
  plan: {
    status: 'planning' | 'awaiting_approval' | 'needs_revision' | 'unavailable'
    reason: string
    offer?: BackhaulOffer
    blocker?: 'blocked' | 'needs_evidence' | 'needs_authority'
    selection?: Selection
    advice?: BackhaulAdvice
    internal: {
      incrementalCents: number; cycleCostCents: number; floorCents: number
      gainCents: number; balanceCents: number
      decision?: BackhaulDecision
    }
  }
}
export type BackhaulRecord = Omit<RecordState, 'proposal' | 'orderId'> & { proposal: BackhaulProposal }
export type BackhaulTask = Omit<BackhaulRecord, 'proposal'> & {
  terms: BackhaulTerms; expiresAt: string; offer?: BackhaulOffer
  blocker?: BackhaulProposal['plan']['blocker']
  advice?: BackhaulAdvice
  history?: BackhaulRound[]
  internal?: BackhaulProposal['plan']['internal']
  booking?: { id: string; version: number; runId: string }
  events: Omit<TaskEvent, 'previousTerms'>[]
  availableActions: Action[]
}

// Both endpoints hash the exact public snapshot. No private inputs or candidate identifiers.
export function backhaulQuoteDigest(task: Pick<BackhaulTask, 'id' | 'roomId' | 'version' | 'terms' | 'offer' | 'expiresAt'>) {
  const { id, roomId, version, terms, offer, expiresAt } = task
  return createHash('sha256').update(JSON.stringify({
    purpose: 'confirm-shipment', taskId: id, contextId: roomId, version, terms, offer, expiresAt
  })).digest('hex')
}

export function fields(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Fault(400, 'INVALID_INPUT', '请求内容应为 JSON 对象')
  }
  return input as Record<string, unknown>
}

export function identifier(value: unknown, key: string): string {
  if (typeof value !== 'string' || value.length > 96 || !value.trim() || /[\x00-\x1f]/.test(value)) {
    throw new Fault(400, 'INVALID_INPUT', key + ' 必须是 1 至 96 个字符的有效标识')
  }
  return value
}
