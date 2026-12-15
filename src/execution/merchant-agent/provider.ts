import type { BackhaulTerms } from '../../contracts.ts'

// A local fixture gets detached, public commercial terms only. It returns untrusted JSON.
type Option = Readonly<{
  candidateId: string
  dock: BackhaulTerms['dock']
  driverAssist: boolean
  baseCents: number
  assistCents: number
  waitCapCents: number
  maxCents: number
}>

export type BackhaulModelInput = Readonly<{
  bidCents?: number
  current: Option
  alternatives: readonly Option[]
}>

export interface BackhaulProvider {
  decide(input: BackhaulModelInput): string
}

export type BackhaulAgent = 'rules' | 'mock' | BackhaulProvider

// Prefer the smallest new commitment that meets the bid. With driver assistance,
// look for a reduction in the total cap even when the base rate already fits.
export const mockProvider: BackhaulProvider = {
  decide({ current, alternatives, bidCents }) {
    const better = alternatives.filter(option => option.maxCents < current.maxCents &&
      (bidCents === undefined || option.baseCents <= bidCents))
    const next = better.find(option => option.dock === 'reserved') ?? better[0]
    const short = bidCents !== undefined && bidCents < current.baseCents
    if (next && (short || bidCents === undefined || current.driverAssist)) {
      return JSON.stringify({
        action: short ? 'conditional_concession' : 'alternative', candidateId: next.candidateId
      })
    }
    const action = bidCents === undefined ? 'clarify' : short ? 'counter_offer' : 'accept'
    return JSON.stringify({ action, candidateId: current.candidateId })
  }
}
