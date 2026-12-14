import type { BackhaulProposal, BackhaulTerms } from '../../contracts.ts'
import type { BackhaulData } from '../../resource/open-resources/index.ts'

export const backhaulRun = 'SEA-YKM-LAX-20260901'

export type FleetPolicy = {
  outboundNetCents: number; reeferHours: number; alternativeContributionCents: number
  extraCostCents: number; cycleTargetCents: number; operationsVerified: boolean
}

// Keep sub-cent precision until the final floor. Both loaded legs use the same reefer-hours assumption.
export function backhaulPlan(data: BackhaulData, fleet: FleetPolicy, terms: BackhaulTerms,
                             available: boolean): BackhaulProposal['plan'] {
  const leg = (light: number, heavy: number) => 100 * ((light + heavy) * data.nonFuel +
    (light / data.lightMpg + heavy / data.heavyMpg + (heavy ? fleet.reeferHours * data.reeferGph : 0)) * data.diesel)
  const inbound = leg(data.pickup, data.returnMiles) + fleet.extraCostCents
  const incremental = inbound - leg(data.empty, 0)
  const cycle = leg(data.positioning, data.outboundMiles) + inbound
  const floorCents = Math.ceil(Math.max(data.lowCents, incremental + fleet.alternativeContributionCents,
    cycle + fleet.cycleTargetCents - fleet.outboundNetCents))
  // No discount for a flexible dock. Counter a lower bid at the best authorized rate.
  const dock = {
    flexible: { discount: 0, cap: data.capCents },
    reserved: { discount: 25000, cap: 10000 },
    guaranteed: { discount: 30000, cap: 7500 }
  }[terms.dock]
  const target = Math.max(data.centerCents - dock.discount, terms.bidCents ?? data.centerCents)
  const baseCents = Math.max(floorCents, Math.min(data.centerCents, target))
  const assistCents = terms.driverAssist ? data.assistCents : 0
  const internal = {
    floorCents, incrementalCents: Math.round(incremental), cycleCostCents: Math.round(cycle),
    gainCents: Math.round(baseCents - incremental),
    balanceCents: Math.round(fleet.outboundNetCents + baseCents - cycle)
  }
  if (!available || !fleet.operationsVerified) {
    return { status: 'unavailable', internal, reason: available ? '调度条件尚未核实' : '该班次已有预订' }
  }
  const { freeMinutes, stepMinutes, stepCents } = data
  return {
    status: 'awaiting_approval', internal, reason: '回程报价需车队负责人批准，暂不占用运力。',
    offer: {
      runId: backhaulRun, lane: 'Yakima → Los Angeles', cargo: 'Gala · WA Extra Fancy · 88s Fine',
      cartons: 1000, currency: 'USD', baseCents, assistCents, waitCapCents: dock.cap,
      maxCents: baseCents + assistCents + dock.cap, freeMinutes, stepMinutes, stepCents
    }
  }
}
