import type { Demand, Plan } from '../../contracts.ts'
import { catalog } from '../../resource/open-resources/index.ts'

const rationale = {
  list: '按目录价满足预算，选用其中最快的交付方式。',
  automatic: '目录价超出预算，选用降幅不超过 5% 的最快方案。',
  manual: '常规报价均超预算，选用降幅在 5% 以上且不超过 15% 的最快方案，需人工审批。',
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
}

export type Assessment = {
  standard: Plan
  exceptions: ExceptionQuote[]
}

function explain(listTotal: number, total: number, level: keyof typeof rationale) {
  return {
    modelCalls: 0, tokens: 0, listTotal,
    discountPercent: Math.round((listTotal - total) * 10000 / listTotal) / 100,
    rationale: rationale[level]
  }
}

// Both quotation and final validation use the same deterministic assessment.
export function assess(demand: Demand, stock: number): Assessment {
  const { quantity, budget, maxDays } = demand
  if (quantity > stock) {
    const reason = stock ? `目前仅剩 ${stock} 件，可调低数量后重新询价。` : '商品暂时缺货，请在补货后重新询价。'
    const internal = { modelCalls: 0, tokens: 0, listTotal: 0, discountPercent: 0, rationale: '库存不足，未生成报价。' }
    return { standard: { status: 'unavailable', reason, internal }, exceptions: [] }
  }

  const { options } = catalog(stock)
  const candidates = options.map(({ days, unitPrice }) => {
    const listTotal = quantity * unitPrice
    const total = Math.min(budget, listTotal)
    return { days, unitPrice, listTotal, total, level: authority(listTotal, total) }
  })
  const eligible = candidates.filter(option => option.days <= maxDays)
  // The catalog is ordered by speed. Prefer less intervention within the deadline.
  const choice = eligible.find(option => option.level === 'list')
    ?? eligible.find(option => option.level === 'automatic')
  if (choice) {
    const { days, total, listTotal, level } = choice
    return {
      standard: {
        status: 'awaiting_confirmation',
        reason: '报价可供确认，提交时将重新核验库存。',
        internal: explain(listTotal, total, level),
        offer: { total, days }
      },
      exceptions: []
    }
  }

  const exceptions = eligible.filter(option => option.level === 'manual')
    .map(({ days, total, listTotal }) => ({ total, days, internal: explain(listTotal, total, 'manual') }))
  if (exceptions.length) {
    return {
      standard: {
        status: 'escalation_suggested',
        reason: '标准报价超出预算，可委派商家协商。',
        internal: exceptions[0].internal
      },
      exceptions
    }
  }

  const later = candidates.find(option => option.days > maxDays && option.level !== 'blocked')
  const cheapest = eligible.reduce((a, b) => a.unitPrice <= b.unitPrice ? a : b)
  const affordable = Math.floor(budget / cheapest.unitPrice)
  let reason = `当前条件下无法报价，可将总预算提高至目录价 ¥${cheapest.listTotal} 后重新询价。`
  if (later) {
    reason = `当前期限内无法报价，可将交付期限放宽至 ${later.days} 天后重新询价。`
  } else if (affordable > 0) {
    reason = `当前预算按目录价可购买 ${affordable} 件，可调整数量或预算后重新询价。`
  }
  return {
    standard: {
      status: 'needs_revision', reason,
      internal: { modelCalls: 0, tokens: 0, listTotal: cheapest.listTotal, discountPercent: 0, rationale: rationale.blocked }
    },
    exceptions: []
  }
}
