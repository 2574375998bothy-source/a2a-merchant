import { Fault, type RecordState } from '../../contracts.ts'
import { assess } from './pricing.ts'

export { assess, type Assessment } from './pricing.ts'
export { assessFresh, type FreshAssessment, type FreshFacts } from './freshlink.ts'

type OrderResources = {
  stock(): number
  hasApproval(id: string, version: number): boolean
  placeOrder(record: RecordState, at: string): boolean
}

type OrderResult =
  | { status: 'completed'; type: 'ordered'; reason: string; label: string }
  | { status: 'unavailable'; type: 'unavailable'; reason: string; label: string }

function conflict(message: string): never {
  throw new Fault(409, 'INVALID_STATE', message)
}

// The task manager runs confirmation, this operation and audit in one transaction.
export function commitOrder(current: RecordState, at: string, resources: OrderResources): OrderResult {
  const { proposal, id, version } = current
  const { offer } = proposal.plan
  if (!offer) conflict('当前版本没有可确认的有效报价')
  const { standard, exceptions } = assess(proposal.demand, resources.stock())
  if (standard.status === 'unavailable') {
    return {
      status: 'unavailable', reason: standard.reason, type: 'unavailable', label: '库存不足，未生成订单'
    }
  }

  const requiresApproval = proposal.plan.status === 'awaiting_approval'
  if (requiresApproval) {
    const eligible = exceptions.some(option => option.days === offer.days && option.total === offer.total)
    if (proposal.path !== 'delegated' || !eligible) conflict('报价条件已变化，请重新询价')
    if (!resources.hasApproval(id, version)) conflict('缺少当前版本的商家审批')
  } else if (standard.status !== proposal.plan.status ||
             standard.offer?.days !== offer.days || standard.offer.total !== offer.total) {
    conflict('报价条件已变化，请重新询价')
  }
  if (!resources.placeOrder(current, at)) conflict('库存已变化，请重新询价')
  return { status: 'completed', reason: '模拟订单已生效。', type: 'ordered', label: '生成模拟订单' }
}
