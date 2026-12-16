import type { BackhaulModelInput, BackhaulProvider } from './provider.ts'

// Internal reason codes are derived from the validated action, never from free text.
export const fleetReasons = {
  accept: 'bid_covers_quote', counter_offer: 'keep_authorized_quote',
  alternative: 'lower_eligible_cap', conditional_concession: 'bid_requires_new_terms'
} as const

// Only the engine's eligible offers reach the selector. It cannot change a
// rate, assert availability, grant approval, or reserve a truck.
export function fleetStep({ current, alternatives, bidCents, history }: BackhaulModelInput) {
  if (bidCents !== undefined && bidCents >= current.baseCents) {
    return { action: 'accept', candidateId: current.candidateId, reason: fleetReasons.accept } as const
  }
  const order = { reserved: 0, guaranteed: 1, flexible: 2 }
  const better = alternatives.filter(option => {
    if (option.maxCents >= current.maxCents || option.driverAssist !== current.driverAssist) return false
    return !history.some(({ terms, suggestedTerms: prior }) =>
      terms.dock === current.dock && terms.driverAssist === current.driverAssist &&
      terms.bidCents === bidCents && prior?.dock === option.dock &&
      prior.driverAssist === option.driverAssist && prior.bidCents === option.baseCents)
  }).sort((a, b) => a.maxCents - b.maxCents || a.baseCents - b.baseCents ||
    order[a.dock] - order[b.dock] || a.candidateId.localeCompare(b.candidateId))
  const next = better[0]
  if (next) {
    const matching = bidCents !== undefined && next.baseCents <= bidCents
    return { action: matching ? 'conditional_concession' : 'alternative', candidateId: next.candidateId,
      reason: matching ? fleetReasons.conditional_concession : fleetReasons.alternative } as const
  }
  return { action: 'counter_offer', candidateId: current.candidateId, reason: fleetReasons.counter_offer } as const
}

export const negotiationProvider: BackhaulProvider = {
  decide(input) {
    const { action, candidateId } = fleetStep(input)
    return JSON.stringify({ action, candidateId })
  }
}
