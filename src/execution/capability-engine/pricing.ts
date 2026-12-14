import type { Demand, Plan, Selection } from '../../contracts.ts'
import { deliveryOptions, type ServiceOption } from '../../resource/open-resources/index.ts'
import { evaluateCandidates, InvalidCandidate, type Constraint } from './evaluation.ts'

const rationale = {
  list: '按目录价满足预算，选用其中最快的交付方式。',
  automatic: '目录价超出预算，选用降幅不超过 5% 的最快方案。',
  manual: '相对目录价的降幅超过 5% 且不超过 15%，需人工审批。',
  blocked: '期限内各方案所需降幅均超过 15%，建议调整需求。'
}

// Compare whole-yuan amounts before rounding the percentage for display.
function authority(listTotal: number, total: number): keyof typeof rationale {
  const reduction = (listTotal - total) * 100
  if (reduction === 0) return 'list'
  if (reduction <= listTotal * 5) return 'automatic'
  if (reduction <= listTotal * 15) return 'manual'
  return 'blocked'
}

type ExceptionQuote = {
  total: number
  days: number
  internal: Plan['internal']
  selection: Selection
}

export type Assessment = {
  standard: Plan
  exceptions: ExceptionQuote[]
  candidates: ReturnType<typeof evaluateProducts>
}

function explain(listTotal: number, total: number, level: keyof typeof rationale) {
  return {
    modelCalls: 0, tokens: 0, listTotal,
    discountPercent: Math.round((listTotal - total) * 10000 / listTotal) / 100,
    rationale: rationale[level]
  }
}

function evaluateProducts(demand: Demand, stock: number, options: readonly ServiceOption[]) {
  const { quantity, budget, maxDays } = demand
  const inputs = options.map(({ resourceId, service, days, unitPrice }) => {
    if (typeof service !== 'string' || !service.trim() ||
        !Number.isSafeInteger(days) || days < 1 ||
        !Number.isSafeInteger(unitPrice) || unitPrice < 1 || !Number.isSafeInteger(unitPrice * quantity * 100)) {
      throw new InvalidCandidate('Invalid delivery option')
    }
    const listTotal = quantity * unitPrice
    const total = Math.min(budget, listTotal)
    const level = authority(listTotal, total)
    const constraints: Constraint[] = []
    if (quantity > stock) constraints.push({ kind: 'hard', code: 'insufficient_stock' })
    if (days > maxDays) constraints.push({ kind: 'negotiable', code: 'extend_deadline' })
    if (level === 'blocked') {
      constraints.push({ kind: 'hard', code: 'price_floor' }, { kind: 'negotiable', code: 'raise_budget' })
    }
    if (level === 'manual') constraints.push({ kind: 'approval', code: 'special_discount' })
    return {
      resourceId, attributes: { service }, constraints,
      terms: { quantity, budget, maxDays, days, unitPrice, listTotal, total, level }
    }
  })
  return evaluateCandidates(inputs).sort((a, b) => a.terms.days - b.terms.days ||
    a.selection.candidateId.localeCompare(b.selection.candidateId))
}

// Product pricing chooses the standard tier. Only delegated exceptions are selectable.
export function assess(demand: Demand, stock: number, options: readonly ServiceOption[] = deliveryOptions()): Assessment {
  const { quantity, budget } = demand
  const candidates = evaluateProducts(demand, stock, options)
  if (quantity > stock) {
    const reason = stock ? `目前仅剩 ${stock} 件，可调低数量后重新询价。` : '商品暂时缺货，请在补货后重新询价。'
    const internal = { modelCalls: 0, tokens: 0, listTotal: 0, discountPercent: 0, rationale: '库存不足，未生成报价。' }
    return { standard: { status: 'unavailable', reason, internal }, exceptions: [], candidates }
  }
  if (!candidates.length) {
    const reason = '当前没有可用的交付方式，请稍后重新询价。'
    const internal = { modelCalls: 0, tokens: 0, listTotal: 0, discountPercent: 0, rationale: reason }
    return { standard: { status: 'unavailable', reason, internal }, exceptions: [], candidates }
  }
  const standard = candidates.filter(c => c.outcome === 'standard')
  const choice = standard.find(c => c.terms.level === 'list') ?? standard[0]
  if (choice) {
    const { days, total, listTotal, level } = choice.terms
    return {
      candidates,
      standard: {
        status: 'awaiting_confirmation',
        reason: '报价可供确认，提交时将重新核验库存。',
        internal: explain(listTotal, total, level),
        selection: choice.selection,
        offer: { total, days }
      },
      exceptions: []
    }
  }

  const exceptions = candidates.filter(c => c.outcome === 'approval')
    .map(({ selection, terms: { days, total, listTotal } }) =>
      ({ selection, total, days, internal: explain(listTotal, total, 'manual') }))
  if (exceptions.length) {
    return {
      candidates,
      standard: {
        status: 'escalation_suggested',
        reason: '标准报价超出预算，可委派商家协商。',
        internal: exceptions[0].internal
      },
      exceptions
    }
  }

  const later = candidates.find(c => c.outcome === 'needs_revision')?.terms
  const eligible = candidates.filter(c => c.terms.days <= demand.maxDays)
  const pool = eligible.length ? eligible : candidates
  const cheapest = pool.map(c => c.terms).reduce((a, b) => a.unitPrice <= b.unitPrice ? a : b)
  const affordable = Math.floor(budget / cheapest.unitPrice)
  let reason = `当前条件下无法报价，可将总预算提高至目录价 ¥${cheapest.listTotal} 后重新询价。`
  if (later) {
    reason = `当前期限内无法报价，可将交付期限放宽至 ${later.days} 天后重新询价。`
  } else if (!eligible.length) {
    reason = '当前预算和期限内无法报价，请调整预算或交付期限后重新询价。'
  } else if (affordable > 0) {
    reason = `当前预算按目录价可购买 ${affordable} 件，可调整数量或预算后重新询价。`
  }
  return {
    candidates,
    standard: {
      status: 'needs_revision', reason,
      internal: { modelCalls: 0, tokens: 0, listTotal: cheapest.listTotal, discountPercent: 0,
        rationale: eligible.length ? rationale.blocked : '期限内没有可用交付方式。' }
    },
    exceptions: []
  }
}
