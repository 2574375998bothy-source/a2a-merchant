import { isDeepStrictEqual } from 'node:util'
import { Fault, type Proposal, type RecordState } from '../../contracts.ts'
import { deliveryOptions, type ServiceOption } from '../../resource/open-resources/index.ts'
import { assess, type Assessment } from './pricing.ts'

export { assess, type Assessment } from './pricing.ts'
export { evaluateCandidates, InvalidCandidate, type CandidateInput, type Constraint } from './evaluation.ts'

type OrderResources = {
  stock(): number
  options?: readonly ServiceOption[]
  hasApproval(id: string, version: number, candidateId: string | null): boolean
  placeOrder(record: RecordState, at: string): boolean
}

type OrderResult =
  | { status: 'completed'; type: 'ordered'; reason: string; label: string }
  | { status: 'unavailable'; type: 'unavailable'; reason: string; label: string }

function conflict(message: string): never {
  throw new Fault(409, 'INVALID_STATE', message)
}

// A selector's original index is only meaningful within its own snapshot.
export function findException(current: Assessment, candidateId: string) {
  return current.exceptions.find(c => c.selection.candidateId === candidateId)
}

function validateQuote({ plan, path }: Proposal, live: Assessment) {
  const { offer, selection } = plan
  if (!offer) conflict('当前版本没有可确认的有效报价')
  const manual = plan.status === 'awaiting_approval' && path === 'delegated'
  const standard = plan.status === 'awaiting_confirmation' && live.standard.status === 'awaiting_confirmation'
  if (!manual && !standard) conflict('报价授权条件已变化，请重新询价')

  const matching = live.candidates.filter(c => c.outcome === (manual ? 'approval' : 'standard') &&
    c.terms.total === offer.total && c.terms.days === offer.days && c.terms.listTotal === plan.internal.listTotal)
  const legacy = !Object.hasOwn(plan, 'selection')
  const selected = legacy ? matching[0] : matching.find(c => isDeepStrictEqual(c.selection, selection))
  if (!selected) conflict('报价条件已变化，请重新询价')
  if (legacy) {
    // Only the original mock catalog can resolve a pre-identity quote, and only uniquely.
    const original = deliveryOptions().some(o => o.resourceId === selected.selection.resourceId &&
      o.service === selected.selection.attributes.service && o.unitPrice === selected.terms.unitPrice &&
      o.days === selected.terms.days)
    if (!original || matching.length !== 1) conflict('旧报价无法唯一匹配，请重新询价')
  }
  const id = selected.selection.candidateId
  if (manual ? !findException(live, id) : live.standard.selection?.candidateId !== id) {
    conflict('报价条件已变化，请重新询价')
  }
  return legacy ? null : id
}

export function validateApproval(proposal: Proposal, stock: number, options?: readonly ServiceOption[]) {
  if (proposal.plan.status !== 'awaiting_approval') conflict('此方案无需审批')
  validateQuote(proposal, assess(proposal.demand, stock, options))
}

// The task manager runs confirmation, this operation and audit in one transaction.
export function commitOrder(current: RecordState, at: string, resources: OrderResources): OrderResult {
  const { proposal, id, version } = current
  if (!proposal.plan.offer) conflict('当前版本没有可确认的有效报价')
  const live = assess(proposal.demand, resources.stock(), resources.options)
  const { standard } = live
  if (standard.status === 'unavailable') {
    return {
      status: 'unavailable', reason: standard.reason, type: 'unavailable',
      label: live.candidates.length ? '库存不足，未生成订单' : '交付方式不可用，未生成订单'
    }
  }

  const candidateId = validateQuote(proposal, live)
  if (proposal.plan.status === 'awaiting_approval' && !resources.hasApproval(id, version, candidateId)) {
    conflict('缺少当前版本及候选方案的商家审批')
  }
  if (!resources.placeOrder(current, at)) conflict('库存已变化，请重新询价')
  return { status: 'completed', reason: '模拟订单已生效。', type: 'ordered', label: '生成模拟订单' }
}

export {
  assessBackhaul, backhaulRun, backhaulPlan, isBackhaulTerms, validateBackhaulQuote,
  type BackhaulAssessment, type BackhaulCandidate, type BackhaulPricing, type FleetPricing, type FleetPolicy
} from './backhaul.ts'
