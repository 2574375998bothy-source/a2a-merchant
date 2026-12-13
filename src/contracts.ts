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
}

export type Demand = { quantity: number; budget: number; maxDays: number }
export type Path = 'standard' | 'delegated'

export type Plan = {
  status: 'unavailable' | 'needs_revision' | 'awaiting_approval' | 'escalation_suggested' | 'awaiting_confirmation'
  reason: string
  offer?: { total: number; days: number }
  internal: {
    listTotal: number
    discountPercent: number
    rationale: string
    modelCalls: number
    tokens: number
  }
}

export type Status = Plan['status'] | 'expired' | 'completed' | 'cancelled' | 'declined'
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

export type Room = { id: string; expiresAt: string }

// FreshLink has its own units and lifecycle. Legacy CNY quotes keep their original contract.
export type FreshProduct = {
  sku: string; name: string; pack: string; unit: 'case'; coldChain: string
  unitPriceSen: number; minimumCases: number; standardDaysLeft: number
}
export type FreshDeliveryTerms = {
  zone: string; service: string; from: string; until: string; minimumCases: number; feeSen: number
}
export type FreshCatalog = {
  version: string; supplier: string; currency: 'MYR'; timeZone: 'Asia/Kuala_Lumpur'; deliveryDay: 'D+1'
  products: FreshProduct[]
  delivery: FreshDeliveryTerms[]
  policies: {
    scope: string; discounts: string[]; batchMix: boolean; deliveryAdjustment: boolean; exceptions: boolean
  }
}
export type FreshDemand = {
  sku: string; cases: number; requestedBy: string
  budgetSen?: number; mixBatches?: boolean; maxShortCases?: number; minLongDays?: number; waiveFee?: boolean
}
export type FreshOffer = {
  lines: { cases: number; daysLeft: number; unitPriceSen: number }[]
  feeSen: number; totalSen: number; arriveBy: string; windowEnd?: string; explicitBatchAcceptance: boolean
}
export type FreshChoice = {
  id: string; offer: FreshOffer; approvalRequired: boolean; canSuggestLater: boolean
}
export type FreshAdvice = {
  id: string; suggestion: 'offer' | 'ask_later' | 'request_dispatch'; modelCalls: number; tokens: number
}
export type FreshAdvisor = {
  mode: 'rules' | 'model'
  choose: (choices: FreshChoice[]) => Promise<FreshAdvice>
}
export type FreshStatus = 'negotiating' | 'escalation_suggested' | 'awaiting_approval'
  | 'awaiting_confirmation' | 'unavailable' | 'cancelled' | 'expired' | 'needs_revision'
export type FreshInternal = {
  storeId: string
  allocation: { batchId: string; cases: number }[]
  runId: string
  route?: { direct: string; after: string; delayMin: number; slackMin: number }
  incrementalCostSen: number
  contributionDeltaSen?: number
  decision?: { mode: FreshAdvisor['mode']; modelCalls: number; tokens: number }
}
export type FreshPlan = {
  status: FreshStatus; reason: string; estimateSen: number; enough: boolean; meetsMin: boolean
  offer?: FreshOffer; internal?: FreshInternal; suggestion?: FreshAdvice['suggestion']
}
export type FreshProposal = { demand: FreshDemand; path: Path; plan: FreshPlan; expiresAt: string }
export type FreshRecord = {
  id: string; roomId: string; version: number; status: FreshStatus; reason: string
  updatedAt: string; proposal: FreshProposal
}
export type FreshTask = Omit<FreshRecord, 'proposal'> & {
  path: Path; demand: FreshDemand; expiresAt: string; currency: 'MYR'; estimateSen: number
  enough: boolean; meetsMin: boolean; offer?: FreshOffer; internal?: FreshInternal
  suggestion?: FreshAdvice['suggestion']; availableActions: ('delegate' | 'revise' | 'cancel')[]
  events: Pick<TaskEvent, 'type' | 'label' | 'actor' | 'at' | 'version'>[]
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
