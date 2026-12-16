import type { BackhaulTerms } from '../../contracts.ts'
import { decimal } from '../../resource/open-resources/index.ts'
import { checkRunReadiness, collectCostEvidence, type CarrierCosts, type RunFacts,
  type RunSegment, type RunTerms } from './run-readiness.ts'

type Amount = ReturnType<typeof decimal>
type Dock = BackhaulTerms['dock']
type PathCosts = Required<Pick<CarrierCosts, 'weeklyDiesel' | 'netDieselUsdPerUsGallon' |
  'emptyFeasible' | 'emptyComparable' | 'fuelCoverage' | 'waitCoverage' | 'allocationCoverage' |
  'emptyMpg' | 'loadedMpg' | 'reeferUsGalPerHour' | 'directReturnMiles' | 'deadheadToPickupMiles' |
  'loadedMiles' | 'positioningMiles' | 'outboundMiles' | 'emptyReeferHours' | 'loadedReeferHours' |
  'outboundReeferHours' | 'emptyNonFuelUsd' | 'emptyWaitUsd' | 'outboundNonFuelUsd' |
  'outboundNetReceiptsUsd' | 'backhaulDeductionsUsd'>>
type DockCosts = {
  loadedNonFuelUsd: string; waitBurdenUsd: string
  assistAccounting?: 'net' | 'in_costs'; assistCostUsd?: string; assistedNonFuelUsd?: string
}

export type CarrierV1 = {
  run: { facts: RunFacts; terms: RunTerms; plan: readonly RunSegment[]; decisionAt: string }
  costs: PathCosts
  allocatedOnlyUsd: string
  docks: Partial<Record<Dock, DockCosts>>
  policy: {
    options: readonly string[]; incrementUsd: string; cycleProfitUsd: string
    marketLowEnabled: boolean; hardFloorUsd?: string; discountEnabled: boolean; mayQuote: boolean
  }
}

function max(a: Amount, b: Amount) {
  return a.compare(b) >= 0 ? a : b
}

// Both thresholds refer to the same base fee. Alternatives compete with the contribution target.
export function economicFloor(delta: Amount, cycle: Amount, outbound: Amount, netExtras: Amount,
                              policy: Pick<CarrierV1['policy'], 'incrementUsd' | 'cycleProfitUsd' | 'options'>) {
  const alternative = policy.options.reduce((best, value) => max(best, decimal(value)), decimal(0))
  const incremental = delta.plus(max(decimal(policy.incrementUsd), alternative)).minus(netExtras)
  const full = cycle.plus(policy.cycleProfitUsd).minus(outbound).minus(netExtras)
  return max(incremental, full)
}

type Rates = { lowCents: number; centerCents: number; discount: number; assistCents: number }
const dollars = (cents: number) => decimal(cents).div(100)

export function priceCarrierRun(input: CarrierV1, terms: BackhaulTerms, rates: Rates,
                                alternative = false) {
  const { run, costs, policy } = input
  const readiness = checkRunReadiness(run.facts, { ...run.terms, ...terms }, run.plan, run.decisionAt)
  if (readiness.status !== 'feasible') {
    return readiness.status === 'unknown'
      ? { reason: '当前方案履约资料待核', blocker: 'needs_evidence' as const }
      : { reason: '当前方案不可履约', blocker: 'blocked' as const }
  }
  const dock = input.docks[terms.dock]
  if (!dock) return { reason: '当前月台成本资料待核', blocker: 'needs_evidence' as const }
  const laborIncluded = terms.driverAssist && dock.assistAccounting === 'in_costs'
  const loadedNonFuelUsd = laborIncluded ? dock.assistedNonFuelUsd : dock.loadedNonFuelUsd
  const evidence = collectCostEvidence({ ...costs, ...dock, loadedNonFuelUsd,
    allocatedOnlyUsd: input.allocatedOnlyUsd }, terms.driverAssist)
  // E, D and C_out are derived below, never accepted as additional inputs alongside their components.
  if (dock.waitBurdenUsd === undefined || [evidence.reference, evidence.empty, evidence.loaded, evidence.cycle].some(group => group.missing.length) ||
      evidence.ledger.missing.includes('allocatedOnlyUsd')) {
    return { reason: '车队成本或空返基准待核', blocker: 'needs_evidence' as const }
  }
  if (policy.mayQuote !== true) return { reason: '当前报价权限待核', blocker: 'needs_authority' as const }

  function fuel(emptyMiles: string, loadedMiles: string, hours: string) {
    return decimal(emptyMiles).div(costs.emptyMpg).plus(decimal(loadedMiles).div(costs.loadedMpg))
      .plus(decimal(hours).times(costs.reeferUsGalPerHour)).times(costs.netDieselUsdPerUsGallon)
  }
  const empty = fuel(costs.directReturnMiles, '0', costs.emptyReeferHours)
    .plus(costs.emptyNonFuelUsd).plus(costs.emptyWaitUsd)
  const loaded = fuel(costs.deadheadToPickupMiles, costs.loadedMiles, costs.loadedReeferHours)
    .plus(loadedNonFuelUsd).plus(dock.waitBurdenUsd)
  const outbound = fuel(costs.positioningMiles, costs.outboundMiles, costs.outboundReeferHours)
    .plus(costs.outboundNonFuelUsd)
  const delta = loaded.minus(empty)
  const cycle = outbound.plus(loaded).plus(input.allocatedOnlyUsd)
  const assist = terms.driverAssist ? rates.assistCents : 0
  const separate = terms.driverAssist && dock.assistAccounting === 'net' ? decimal(dock.assistCostUsd) : decimal(0)
  const netExtras = dollars(assist).minus(separate).minus(costs.backhaulDeductionsUsd)
  const receipts = decimal(costs.outboundNetReceiptsUsd)
  const economic = economicFloor(delta, cycle, receipts, netExtras, policy)
  let enterprise = max(decimal(0), economic)
  if (policy.marketLowEnabled) enterprise = max(enterprise, dollars(rates.lowCents))
  if (policy.hardFloorUsd !== undefined) enterprise = max(enterprise, decimal(policy.hardFloorUsd))
  const authorized = policy.discountEnabled
    ? max(enterprise, dollars(rates.centerCents).minus(dollars(rates.discount))) : enterprise
  const minimum = authorized.cents('ceil')
  const baseCents = alternative ? Math.max(1, minimum) : Math.max(minimum, Math.min(rates.centerCents, terms.bidCents ?? rates.centerCents))
  const net = dollars(baseCents).plus(netExtras)
  return {
    baseCents, assistCents: assist,
    internal: {
      incrementalCents: delta.cents('nearest'), cycleCostCents: cycle.cents('nearest'),
      floorCents: enterprise.cents('ceil'), gainCents: net.minus(delta).cents('nearest'),
      balanceCents: net.plus(receipts).minus(cycle).cents('nearest')
    },
    economicCents: economic.cents('ceil'), authorizedCents: minimum,
    emptyCents: empty.cents('nearest'), loadedCents: loaded.cents('nearest'), outboundCents: outbound.cents('nearest')
  }
}
