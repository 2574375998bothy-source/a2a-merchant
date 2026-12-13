import { Fault, type FreshChoice, type FreshDemand, type FreshInternal, type FreshOffer,
  type FreshPlan, type FreshProduct, type Path } from '../../contracts.ts'
import { getDeliveryTerms, getProduct, getPublicPolicies } from '../../resource/open-resources/index.ts'
import type { FreshResources } from '../../resource/protected-business-resources/index.ts'

export type FreshFacts = Pick<FreshResources, 'getInventoryFacts' | 'getDeliveryFacts' | 'getRouteFacts'
  | 'getPricingAuthority' | 'getFulfillmentCosts' | 'getApprovalRules'>
type Run = ReturnType<FreshFacts['getDeliveryFacts']>['runs'][number]
type Candidate = { choice: FreshChoice; internal: FreshInternal }
export type FreshAssessment = { plan: FreshPlan; candidates: Candidate[] }

const minute = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3))
const time = (m: number) => [Math.floor(m / 60), m % 60].map(n => String(n).padStart(2, '0')).join(':')

function earlyStop(facts: FreshFacts, run: Run, store: string) {
  if (run.arrival) return { arriveBy: run.arrival }
  const leg = facts.getRouteFacts(run.id, store)
  if (!leg) return
  const depart = minute(leg.depart)
  const direct = depart + leg.directMinutes
  const arrival = depart + leg.toStoreMinutes
  const finish = arrival + leg.unloadMinutes
  const next = finish + leg.toNextMinutes
  const slackMin = minute(leg.nextLatest) - next
  if (slackMin < 0) return
  return {
    arriveBy: time(arrival), windowEnd: time(finish),
    route: { direct: time(direct), after: time(next), delayMin: next - direct, slackMin }
  }
}

// Only explicitly authorized short lots can enter an alternative. For each permitted
// quantity use earliest expiry first within each class, retaining exact internal allocations.
function combinations(facts: FreshFacts, product: FreshProduct, demand: FreshDemand, mix: boolean) {
  const batches = facts.getInventoryFacts(product.sku)
    .filter(b => b.onHand > b.reserved && b.daysLeftOnArrival > 0)
    .sort((a, b) => a.daysLeftOnArrival - b.daysLeftOnArrival || a.id.localeCompare(b.id))
  const standard = batches.filter(b => b.daysLeftOnArrival >= product.standardDaysLeft)
  const enough = standard.reduce((n, b) => n + b.onHand - b.reserved, 0) >= demand.cases
  const regular = standard.filter(b => b.daysLeftOnArrival >= (demand.minLongDays ?? 0))
    .map(b => ({ ...b, price: product.unitPriceSen }))
  const short = mix ? batches.flatMap(b => {
    if (b.daysLeftOnArrival >= product.standardDaysLeft) return []
    const rule = facts.getPricingAuthority(product.sku, b.id)
    if (!rule?.needsExplicitBatchAcceptance || rule.unitPriceSen < rule.floorSen ||
        rule.unitPriceSen > product.unitPriceSen) return []
    return [{ ...b, price: rule.unitPriceSen }]
  }) : []
  const mixes = []
  const limit = Math.min(demand.cases, demand.maxShortCases ?? demand.cases,
    short.reduce((n, b) => n + b.onHand - b.reserved, 0))
  for (let n = limit; n >= 0; n--) {
    const allocation: FreshInternal['allocation'] = []
    const lines: FreshOffer['lines'] = []
    function take(lots: typeof regular, needed: number) {
      for (const b of lots) {
        if (!needed) break
        const cases = Math.min(b.onHand - b.reserved, needed)
        allocation.push({ batchId: b.id, cases })
        lines.push({ cases, daysLeft: b.daysLeftOnArrival, unitPriceSen: b.price })
        needed -= cases
      }
      return needed === 0
    }
    if (take(short, n) && take(regular, demand.cases - n)) {
      mixes.push({ allocation, lines, explicitBatchAcceptance: n > 0 })
    }
  }
  return { enough, mixes }
}

export function assessFresh(facts: FreshFacts, store: string, demand: FreshDemand, path: Path): FreshAssessment {
  const product = getProduct(demand.sku)
  if (!product) throw new Fault(400, 'INVALID_SKU', '目录中没有该商品')
  const { zone, runs } = facts.getDeliveryFacts(store)
  const terms = getDeliveryTerms(zone)
  if (!terms) throw new Fault(400, 'INVALID_ZONE', '门店不在配送区域内')
  const policies = getPublicPolicies()
  const delegated = path === 'delegated'
  const { enough, mixes } = combinations(facts, product, demand,
    delegated && policies.batchMix && !!demand.mixBatches)
  const meetsMin = demand.cases >= terms.minimumCases
  const estimateSen = demand.cases * product.unitPriceSen + terms.feeSen
  const summary = { enough, meetsMin, estimateSen }
  const blocked = (reason: string, status: FreshPlan['status'] = 'unavailable'): FreshAssessment =>
    ({ plan: { ...summary, status, reason }, candidates: [] })
  if (demand.cases < product.minimumCases) return blocked('未达到商品起订量。')
  if (!mixes.length) return blocked('没有满足数量和到货保质期要求的组合。')
  if (!meetsMin && !delegated) return policies.exceptions
    ? blocked('仅为目录估算。未达早班起送量，可委派商家申请调度例外。', 'escalation_suggested')
    : blocked('未达到早班起送量。')

  const early = runs.find(r => r.period === 'early')
  const carries = (r: Run) => r.chilled && r.capacityCases - r.loadedCases >= demand.cases
  const cost = (r: Run) => facts.getFulfillmentCosts(r.id).incrementalCostSen
  const earlyCost = early && cost(early)
  // A later slot is evaluated independently of early capacity. It is never
  // substituted until the buyer explicitly relaxes the deadline and requests a waiver.
  const noon = runs.find(r => r.period === 'noon' && r.arrival && carries(r))
  const savesFee = policies.deliveryAdjustment && !!noon && earlyCost !== undefined &&
    facts.getApprovalRules(noon.id).waiverRequiresCostSavingAtLeastFee &&
    earlyCost - cost(noon) >= terms.feeSen
  const waiver = delegated && demand.waiveFee === true
  const run = waiver ? noon : early
  if (!run || !carries(run) || (waiver && (!savesFee || !meetsMin))) {
    return blocked('当前配送条件下没有可授权的方案。')
  }
  const stop = waiver ? { arriveBy: run.arrival! } : earlyStop(facts, run, store)
  if (!stop || (stop.windowEnd ?? stop.arriveBy) >= demand.requestedBy ||
      (!waiver && (stop.arriveBy < terms.from || (stop.windowEnd ?? stop.arriveBy) >= terms.until))) {
    return blocked('当前配送条件无法满足交付时限。')
  }
  const approvalRequired = !meetsMin
  if (approvalRequired && (!policies.exceptions || !stop.route ||
      facts.getApprovalRules(run.id).extraStopApproval !== 'dispatcher')) {
    return blocked('不符合调度例外的申请条件。')
  }
  const feeSen = waiver ? 0 : terms.feeSen
  const incrementalCostSen = cost(run)
  const candidates: Candidate[] = []
  for (const { allocation, lines, explicitBatchAcceptance } of mixes) {
    const totalSen = lines.reduce((n, line) => n + line.cases * line.unitPriceSen, feeSen)
    if (demand.budgetSen !== undefined && totalSen > demand.budgetSen) continue
    const offer = { lines, explicitBatchAcceptance, feeSen, totalSen, arriveBy: stop.arriveBy,
      ...(stop.windowEnd && { windowEnd: stop.windowEnd }) }
    const internal = { storeId: store, allocation, runId: run.id, incrementalCostSen,
      ...(stop.route && { route: stop.route }),
      ...(waiver && { contributionDeltaSen: earlyCost! - incrementalCostSen - terms.feeSen }) }
    candidates.push({
      choice: { id: String(candidates.length + 1), offer, approvalRequired,
        canSuggestLater: !waiver && !approvalRequired && savesFee },
      internal
    })
  }
  if (!candidates.length) return blocked('未找到符合已授权预算的方案。')
  if (delegated) return { plan: { ...summary, status: 'negotiating', reason: '商家正在比较可行方案。' }, candidates }
  const { choice, internal } = candidates[0]
  return { plan: { ...summary, status: 'awaiting_confirmation', reason: '标准报价，待店主确认。',
    offer: choice.offer, internal }, candidates }
}
