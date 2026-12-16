import { priceCarrierRun, type CarrierV1 } from './carrier-v1.ts'
import { isDeepStrictEqual } from 'node:util'
import { Fault, type BackhaulOffer, type BackhaulProposal, type BackhaulTerms, type Selection } from '../../contracts.ts'
import { decimal, type BackhaulData } from '../../resource/open-resources/index.ts'
import { evaluateCandidates, InvalidCandidate, type Constraint } from './evaluation.ts'

export const backhaulRun = 'SEA-YKM-LAX-20260901'

export type FleetPolicy = {
  outboundNetCents: number; reeferHours: number; alternativeContributionCents: number
  extraCostCents: number; cycleTargetCents: number; operationsVerified: boolean
}

type Dock = BackhaulTerms['dock']
type Measure = number | string
type RateCard = Pick<BackhaulData, 'lowCents' | 'centerCents' | 'assistCents' | 'capCents' |
  'freeMinutes' | 'stepMinutes' | 'stepCents'> & {
  scenario?: {
    runId: string; cartons: number; quoteValidMinutes: number
    docks: Record<Dock, { discount: number; cap: number }>
  }
}

export type BackhaulPricing = RateCard & ({ economicsV1: true } | {
  [K in 'pickup' | 'returnMiles' | 'empty' | 'positioning' | 'outboundMiles' | 'nonFuel' |
    'lightMpg' | 'heavyMpg' | 'diesel' | 'reeferGph']: Measure
})

export type FleetPricing = { v1: CarrierV1 } | FleetPolicy | {
  outboundNetUsd: string; reeferHours: string; alternativeContributionUsd: string
  extraCostUsd: string; cycleTargetUsd: string; incrementalTargetUsd: string; operationsVerified: boolean
}

export type BackhaulCandidate = {
  selection: Selection
  terms: BackhaulTerms
  offer: BackhaulOffer
  internal: BackhaulProposal['plan']['internal']
  outcome: 'approval' | 'needs_revision'
  expiresAt: string
}

export type BackhaulAssessment = {
  plan: BackhaulProposal['plan']
  candidates: BackhaulCandidate[]
  blockedBy?: 'run_taken' | 'unverified' | 'infeasible'
}

const docks = ['flexible', 'reserved', 'guaranteed'] as const

export function isBackhaulTerms(value: unknown): value is BackhaulTerms {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { dock, driverAssist, bidCents } = value as Record<string, unknown>
  return docks.some(option => option === dock) && typeof driverAssist === 'boolean' &&
    (bidCents === undefined || (typeof bidCents === 'number' && Number.isSafeInteger(bidCents) && bidCents > 0)) &&
    Object.keys(value).every(key => ['dock', 'driverAssist', 'bidCents'].includes(key))
}

function requote(): never {
  throw new Fault(409, 'REQUOTE_REQUIRED', '运力或计价条件已更新，请重新询价')
}

function dockPolicy(data: BackhaulPricing, dock: Dock, floorCents: number) {
  const { discount, cap } = data.scenario?.docks[dock] ?? {
    flexible: { discount: 0, cap: data.capCents },
    reserved: { discount: 25000, cap: 10000 },
    guaranteed: { discount: 30000, cap: 7500 }
  }[dock]
  return { minimum: Math.max(floorCents, data.centerCents - discount), cap }
}

export function backhaulPlan(data: BackhaulPricing, fleet: FleetPricing, terms: BackhaulTerms,
                             available: boolean, alternative = false): BackhaulProposal['plan'] {
  if ('economicsV1' in data || 'v1' in fleet) {
    if (!('v1' in fleet) || !('economicsV1' in data) || data.scenario?.runId !== fleet.v1.run.terms.runId) requote()
    const dock = data.scenario.docks[terms.dock]
    const result = available ? priceCarrierRun(fleet.v1, terms, {
      lowCents: data.lowCents, centerCents: data.centerCents, discount: dock.discount, assistCents: data.assistCents
    }, alternative) : { reason: '该班次已有预订', blocker: 'blocked' as const }
    if (result.reason !== undefined) {
      // The legacy contract requires numeric internals even for unavailable plans.
      // Omit uncomputed amounts instead of recording zeros as verified costs.
      return { status: 'unavailable', reason: result.reason, blocker: result.blocker,
        internal: {} as BackhaulProposal['plan']['internal'] }
    }
    return quoted(data, result.internal, result.baseCents, result.assistCents, dock.cap)
  }
  // Legacy scenarios share the same reefer-hours assumption for both loaded legs.
  const dollars = (cents: number) => decimal(cents).div(100)
  const policy = 'outboundNetUsd' in fleet ? fleet : {
    outboundNetUsd: dollars(fleet.outboundNetCents), extraCostUsd: dollars(fleet.extraCostCents),
    cycleTargetUsd: dollars(fleet.cycleTargetCents), incrementalTargetUsd: 0,
    alternativeContributionUsd: dollars(fleet.alternativeContributionCents)
  }
  const leg = (light: Measure, heavy: Measure) => {
    const reefer = decimal(heavy).compare(0) > 0 ? decimal(fleet.reeferHours).times(data.reeferGph) : 0
    const gallons = decimal(light).div(data.lightMpg).plus(decimal(heavy).div(data.heavyMpg)).plus(reefer)
    return decimal(light).plus(heavy).times(data.nonFuel).plus(gallons.times(data.diesel))
  }
  const inbound = leg(data.pickup, data.returnMiles).plus(policy.extraCostUsd)
  const incremental = inbound.minus(leg(data.empty, 0))
  const cycle = leg(data.positioning, data.outboundMiles).plus(inbound)
  const thresholds = [
    dollars(data.lowCents),
    incremental.plus(policy.alternativeContributionUsd).plus(policy.incrementalTargetUsd),
    cycle.plus(policy.cycleTargetUsd).minus(policy.outboundNetUsd)
  ]
  const floorCents = thresholds.reduce((a, b) => a.compare(b) > 0 ? a : b).cents('ceil')
  // No discount for a flexible dock. Counter a lower bid at the best authorized rate.
  const dock = dockPolicy(data, terms.dock, floorCents)
  const baseCents = Math.max(dock.minimum, Math.min(data.centerCents, terms.bidCents ?? data.centerCents))
  const assistCents = terms.driverAssist ? data.assistCents : 0
  const internal = {
    floorCents, incrementalCents: incremental.cents('nearest'), cycleCostCents: cycle.cents('nearest'),
    gainCents: dollars(baseCents).minus(incremental).cents('nearest'),
    balanceCents: dollars(baseCents).plus(policy.outboundNetUsd).minus(cycle).cents('nearest')
  }
  if (!available || !fleet.operationsVerified) {
    return { status: 'unavailable', internal, reason: available ? '调度条件尚未核实' : '该班次已有预订' }
  }
  return quoted(data, internal, baseCents, assistCents, dock.cap)
}

function quoted(data: RateCard, internal: BackhaulProposal['plan']['internal'], baseCents: number,
                assistCents: number, waitCapCents: number): BackhaulProposal['plan'] {
  const { freeMinutes, stepMinutes, stepCents } = data
  const maxCents = baseCents + assistCents + waitCapCents
  if (!Number.isSafeInteger(maxCents)) throw Error('回程报价溢出')
  return {
    status: 'awaiting_approval', internal, reason: '回程报价需车队负责人批准，暂不占用运力。',
    offer: {
      runId: data.scenario?.runId ?? backhaulRun, lane: 'Yakima → Los Angeles', cargo: 'Gala · WA Extra Fancy · 88s Fine',
      cartons: data.scenario?.cartons ?? 1000, currency: 'USD', baseCents, assistCents, waitCapCents,
      maxCents, freeMinutes, stepMinutes, stepCents
    }
  }
}

export function assessBackhaul(data: BackhaulPricing, fleet: FleetPricing, terms: BackhaulTerms,
                               available: boolean, expiresAt: string): BackhaulAssessment {
  // Reassessment reads a persisted snapshot, independently of request validation.
  if (!isBackhaulTerms(terms)) requote()
  const plan = backhaulPlan(data, fleet, terms, available)
  if (!plan.offer) {
    const blockedBy = !available ? 'run_taken' : plan.blocker === 'blocked' ? 'infeasible' : 'unverified'
    return { plan, candidates: [], blockedBy }
  }

  // Only the current terms can enter approval. A lower rate for a stronger dock
  // commitment is an invitation for the buyer to submit a new version.
  const quotes = [{ terms: { ...terms }, offer: plan.offer, internal: plan.internal }]
  for (const dock of docks.slice(docks.indexOf(terms.dock) + 1)) {
    const suggested: BackhaulTerms = { dock, driverAssist: terms.driverAssist }
    if (!('v1' in fleet)) suggested.bidCents = dockPolicy(data, dock, plan.internal.floorCents).minimum
    const alternative = backhaulPlan(data, fleet, suggested, available, true)
    if (!alternative.offer) continue
    if ('v1' in fleet) suggested.bidCents = alternative.offer.baseCents
    quotes.push({ terms: suggested, offer: alternative.offer, internal: alternative.internal })
  }
  const evaluated = evaluateCandidates(quotes.map(({ terms: option, offer, internal }) => {
    const constraints: Constraint[] = [{ kind: 'approval', code: 'fleet_review' }]
    if (option.dock !== terms.dock) constraints.push({ kind: 'negotiable', code: 'confirm_dock' })
    return {
      resourceId: offer.runId,
      attributes: { dock: option.dock, driverAssist: String(option.driverAssist), ...('v1' in fleet && { pricing: 'v1' }) },
      terms: { ...offer, bidCents: option.bidCents ?? 'unset',
        ...('v1' in fleet && { floor: internal.floorCents, delta: internal.incrementalCents, cycle: internal.cycleCostCents }) },
      constraints
    }
  }))
  const candidates = evaluated.map<BackhaulCandidate>(({ selection, outcome }, i) => {
    if (outcome !== 'approval' && outcome !== 'needs_revision') throw new InvalidCandidate('Invalid backhaul outcome')
    return { ...quotes[i], selection, outcome, expiresAt }
  })
  return { plan: { ...plan, selection: candidates[0].selection }, candidates }
}

// A legacy snapshot without a selection can match only the current, approvable
// terms. An explicit null or invalid identity must never enable this fallback.
export function validateBackhaulQuote(proposal: BackhaulProposal, live: BackhaulAssessment): string | null {
  const { plan, terms, expiresAt } = proposal
  const current = live.candidates.filter(c => c.outcome === 'approval')
  const legacy = !Object.hasOwn(plan, 'selection')
  const candidate = current[0]
  if (current.length !== 1 || plan.status !== 'awaiting_approval' || expiresAt !== candidate.expiresAt ||
      !isDeepStrictEqual({ bidCents: undefined, ...terms }, { bidCents: undefined, ...candidate.terms }) ||
      !isDeepStrictEqual(plan.offer, candidate.offer) ||
      (legacy && candidate.selection.attributes.pricing === 'v1') ||
      (!legacy && !isDeepStrictEqual(plan.selection, candidate.selection))) {
    requote()
  }
  return legacy ? null : candidate.selection.candidateId
}
