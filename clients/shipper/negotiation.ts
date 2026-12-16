import type { BackhaulOffer, BackhaulTask, BackhaulTerms } from '../../src/contracts.ts'
import { decimal } from '../../src/resource/open-resources/index.ts'
import { assessConfirmation, type ConfirmationPolicy, type Decision } from './confirmation.ts'
import { evaluateShipment } from './shipment-budget.ts'

type Scenario = Parameters<typeof evaluateShipment>[0]
type Evidence = Parameters<typeof evaluateShipment>[1]
type Quote = { terms: BackhaulTerms; offer: BackhaulOffer }
export type Limits = { maxRounds: number; timeoutMs: number }
type Input = {
  scenario: Scenario
  evidence: Evidence
  task?: BackhaulTask
  policy?: ConfirmationPolicy
  prior?: Decision
  session: ReturnType<typeof openNegotiation>
  now: number
}
type Step = {
  action: 'start' | 'revise' | 'cancel' | 'wait' | 'stop' | 'confirm'
  reason: string
  terms?: BackhaulTerms
}

export function openNegotiation(now: number, limits: Limits) {
  const { maxRounds, timeoutMs } = limits
  if (![maxRounds, timeoutMs].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(now + timeoutMs)) throw Error('请设置有效的协商轮数与毫秒数')
  return { maxRounds, deadline: now + timeoutMs, sent: new Set<string>(), assistanceRequired: false }
}

export function termsKey({ dock, driverAssist, bidCents }: BackhaulTerms) {
  return JSON.stringify([dock, driverAssist, bidCents])
}

const service = ({ dock, driverAssist }: BackhaulTerms) => ({ dock, driverAssist })
const docks = ['reserved', 'flexible', 'guaranteed'] as const

// Only the unknown public charges can wait for a quote. Never borrow another dock's evidence.
function inquiry(scenario: Scenario, evidence: Evidence, terms: BackhaulTerms) {
  const result = evaluateShipment(scenario, evidence, service(terms))
  if (result.evidence.conflicts.length) return 'blocked'
  const charges = ['assistCents', 'waitCapCents', 'maxAccessorialsUsd']
  if (result.fulfillment !== 'supported' || result.evidence.missing.some(key => !charges.includes(key)) ||
      result.enterpriseTotalCents === null) return 'needs_evidence'
  if (result.amountsCents.K === null) return 'needs_evidence'
  return result.enterpriseTotalCents > 0 ? result.amountsCents.K : 'blocked'
}

// Risk bounds and executable alternatives already constrain evaluateShipment.
// K affects the preference score once, never the amount tested against the net ceiling.
export function rankQuotes(scenario: Scenario, evidence: Evidence, quotes: Quote[]) {
  return quotes.flatMap(({ terms, offer }) => {
    const result = evaluateShipment(scenario, evidence, service(terms), offer)
    const cost = result.amountsCents.K
    if (result.assessment !== 'inside' || result.fulfillment !== 'supported' || cost === null) return []
    const burdenCents = offer.maxCents + cost
    if (!Number.isSafeInteger(burdenCents)) throw Error('费用溢出')
    return [{ terms, offer, burdenCents }]
  }).sort((a, b) => a.burdenCents - b.burdenCents ||
    docks.indexOf(a.terms.dock) - docks.indexOf(b.terms.dock) ||
    termsKey(a.terms).localeCompare(termsKey(b.terms)))
}

function decide({ scenario, evidence, task, policy, prior, session, now }: Input): Step {
  const stop = (reason: string): Step => ({ action: 'stop', reason })
  const wait = (reason: string): Step => ({ action: 'wait', reason })
  if (task && ['completed', 'cancelled', 'declined'].includes(task.status)) return stop(task.status)
  if (task && (task.status === 'expired' || !(now < Date.parse(task.expiresAt)))) return stop('expired')
  if (!(now < session.deadline)) return stop('time_limit')
  if (!task) {
    // No freight yet. Minimize proven dock work, preserving dock order on ties.
    let missing = false
    let best: { terms: BackhaulTerms; cost: number } | undefined
    for (const dock of docks) {
      const terms = { dock, driverAssist: session.assistanceRequired }
      const cost = inquiry(scenario, evidence, terms)
      if (typeof cost === 'number' && (!best || cost < best.cost)) best = { terms, cost }
      if (cost === 'needs_evidence') missing = true
    }
    return best ? { action: 'start', reason: 'verified_service', terms: best.terms }
      : stop(missing ? 'needs_evidence' : 'blocked')
  }
  if (task.status === 'planning') return wait('planning')
  if (task.status === 'planning_failed') return stop('planning_failed')
  const { terms, offer, availableActions } = task
  const seen = new Set(session.sent)
  for (const round of task.history ?? []) seen.add(termsKey(round.terms))
  seen.add(termsKey(terms))
  if (seen.size >= session.maxRounds) return stop('round_limit')
  const exit = (reason: string): Step => availableActions.includes('cancel') ? { action: 'cancel', reason } : stop(reason)
  function revise(next: BackhaulTerms, reason: string): Step {
    if (!availableActions.includes('revise')) return stop('revision_unavailable')
    if (seen.has(termsKey(next))) return exit('no_improvement')
    return { action: 'revise', reason, terms: next }
  }

  const authorization = assessConfirmation(task, scenario, evidence, policy, now, prior)
  if (authorization.state === 'rejected') return stop('rejected')
  if (session.assistanceRequired && !terms.driverAssist) {
    const next = { dock: terms.dock, driverAssist: true }
    const state = inquiry(scenario, evidence, next)
    return typeof state === 'number' ? revise(next, 'assistance_required') : stop(state)
  }
  if (task.status === 'unavailable') {
    return task.blocker === 'blocked' ? exit('infeasible') : stop(task.blocker ?? 'needs_evidence')
  }
  if (!offer) return wait('awaiting_quote')

  // An explicit human choice takes precedence over voluntary savings. The
  // fresh scope check prevents an old approval from freezing a new version.
  const selected = prior?.source === 'human' && 'scope' in authorization && prior.scope === authorization.scope
  if (selected && task.status === 'awaiting_approval' && authorization.state === 'awaiting_fleet') {
    return wait('awaiting_fleet')
  }
  const suggestion = selected ? undefined : task.advice?.suggestion
  const options: Quote[] = [{ terms, offer }]
  if (suggestion?.requiresRevision && suggestion.terms.driverAssist === terms.driverAssist &&
      suggestion.terms.bidCents === suggestion.offer.baseCents && !seen.has(termsKey(suggestion.terms))) {
    options.push({ terms: { ...service(suggestion.terms), bidCents: suggestion.offer.baseCents }, offer: suggestion.offer })
  }
  const ranked = rankQuotes(scenario, evidence, options)
  const best = ranked[0]
  const accepted = ranked.find(q => q.terms === terms)
  if (best && best !== accepted && (!accepted || best.burdenCents < accepted.burdenCents)) {
    return revise(best.terms, 'better_terms')
  }
  if (accepted) {
    if (task.status === 'needs_revision') return stop('revision_requested')
    const { state } = authorization
    if (state === 'ready') {
      return availableActions.includes('confirm') ? { action: 'confirm', reason: 'authorized' } : wait('needs_fleet_authority')
    }
    if (state === 'awaiting_shipper' || state === 'awaiting_fleet') return wait(state)
    return stop(state)
  }
  const current = evaluateShipment(scenario, evidence, service(terms), offer)
  if (current.evidence.conflicts.length || current.assessment === 'negative_limit') return exit('hard_conflict')
  if (current.assessment !== 'outside') return stop('needs_evidence')

  // One public market anchor, never the private ceiling. Only reuse the charges
  // for a price-only request on exactly the same dock and assistance terms.
  const market = scenario.order.market
  const freight = market.freight
  if (!freight || market.missing.length || freight.lane !== 'return' || freight.unit !== 'USD/truck' ||
      !Number.isInteger(freight.ageDays) || freight.ageDays < 1 || freight.ageDays > 7) return stop('needs_evidence')
  const bidCents = decimal(freight.lowUsd).cents('exact')
  const next = { ...service(terms), bidCents }
  if (bidCents <= 0 || bidCents >= offer.baseCents || seen.has(termsKey(next))) return exit('no_improvement')
  const trial = evaluateShipment(scenario, evidence, {
    ...service(next), assistCents: offer.assistCents, waitCapCents: offer.waitCapCents, baseCents: bidCents
  })
  return trial.assessment === 'inside' ? revise(next, 'market_bid') : exit('no_supported_bid')
}

export function shipperStep(input: Input): Step {
  try {
    return decide(input)
  } catch {
    return { action: 'stop', reason: 'needs_evidence' }
  }
}
