import type { BackhaulHistoryRow, BackhaulRound, BackhaulTerms } from '../../contracts.ts'

function cents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

// Stored JSON may contain older or unexpected fields. Only copy known, typed terms.
function publicTerms(value: unknown): BackhaulTerms | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { dock, driverAssist, bidCents } = value as Record<string, unknown>
  if ((dock !== 'flexible' && dock !== 'reserved' && dock !== 'guaranteed') ||
      typeof driverAssist !== 'boolean' || (bidCents !== undefined && !cents(bidCents))) return
  return { dock, driverAssist, ...(bidCents !== undefined && { bidCents }) }
}

// Input is scoped to one authorized task, oldest first. An interrupted round
// still records a request but must not invent a quote or reuse a prior approval.
export function buildBackhaulHistory(rows: readonly BackhaulHistoryRow[]): BackhaulRound[] {
  const rounds: BackhaulRound[] = []
  for (const row of rows.slice(-9)) {
    const { version, baseCents, maxCents, review } = row
    const terms = publicTerms(row.terms)
    if (!terms || !Number.isSafeInteger(version) || version < 1) continue
    const round: BackhaulRound = { version, terms }
    const previous = rounds.at(-1)
    if (cents(baseCents) && cents(maxCents) && maxCents >= baseCents) {
      round.baseCents = baseCents
      round.maxCents = maxCents
      const suggestion = publicTerms(row.suggestedTerms)
      if (suggestion) round.suggestedTerms = suggestion
      if (previous?.version === version - 1 && previous.maxCents !== undefined) {
        round.deltaMaxCents = maxCents - previous.maxCents
      }
    }
    if (review === 'approve' || review === 'reject' || review === 'request-revision') round.review = review
    if (previous?.version === version - 1 && previous.suggestedTerms) {
      const suggestion = previous.suggestedTerms
      round.adoptedSuggestion = terms.dock === suggestion.dock && terms.driverAssist === suggestion.driverAssist &&
        terms.bidCents === suggestion.bidCents
    }
    rounds.push(round)
  }
  return rounds.slice(-8)
}
