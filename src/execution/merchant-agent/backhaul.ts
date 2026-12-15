import type { BackhaulAdvice, BackhaulDecision, BackhaulProposal } from '../../contracts.ts'
import type { BackhaulAssessment, BackhaulCandidate } from '../capability-engine/index.ts'
import { mockProvider, type BackhaulAgent, type BackhaulProvider } from './provider.ts'

type Action = Exclude<BackhaulAdvice['action'], 'escalate' | 'reject'>
type Choice = { action: Action; candidate: BackhaulCandidate }
type Fallback = NonNullable<BackhaulDecision['fallbackReason']>

function option({ selection, terms, offer }: BackhaulCandidate) {
  const { baseCents, assistCents, waitCapCents, maxCents } = offer
  return {
    candidateId: selection.candidateId, dock: terms.dock, driverAssist: terms.driverAssist,
    baseCents, assistCents, waitCapCents, maxCents
  }
}

// Always resolve against the original engine results, never against model-mutated input.
function validate(raw: string, current: BackhaulCandidate, alternatives: BackhaulCandidate[]): Choice | undefined {
  if (typeof raw !== 'string' || raw.length > 512) return
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || !('action' in parsed) || !('candidateId' in parsed) ||
      Object.keys(parsed).length !== 2) return
  const { action, candidateId } = parsed
  const bid = current.terms.bidCents
  if (candidateId === current.selection.candidateId) {
    if ((action === 'clarify' && bid === undefined) ||
        (action === 'accept' && bid !== undefined && bid >= current.offer.baseCents) ||
        (action === 'counter_offer' && (bid === undefined || bid < current.offer.baseCents))) {
      return { action, candidate: current }
    }
    return
  }
  const other = alternatives.find(c => c.selection.candidateId === candidateId)
  if (!other || other.offer.maxCents >= current.offer.maxCents) return
  if (action === 'alternative' || (action === 'conditional_concession' && bid !== undefined &&
      other.offer.baseCents <= bid && bid < current.offer.baseCents)) {
    return { action, candidate: other }
  }
}

function choose(provider: BackhaulProvider, current: BackhaulCandidate,
                alternatives: BackhaulCandidate[]): Choice | Fallback {
  let raw: string
  try {
    raw = provider.decide({
      bidCents: current.terms.bidCents, current: option(current), alternatives: alternatives.map(option)
    })
  } catch (error) {
    return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'provider_error'
  }
  try {
    return validate(raw, current, alternatives) ?? 'invalid_output'
  } catch {
    return 'invalid_output'
  }
}

function adviceFor({ action, candidate }: Choice): BackhaulAdvice {
  const { terms, offer } = candidate
  const usd = (cents: number) => (cents / 100).toFixed(2) + ' 美元'
  if (action === 'alternative' || action === 'conditional_concession') {
    const dock = terms.dock === 'reserved' ? '预约月台' : '保证有月台'
    return {
      action,
      message: `如能${dock}，可改报基础运费 ${usd(offer.baseCents)}，最高总价 ${usd(offer.maxCents)}。请修改条件后重新送审。`,
      suggestion: { requiresRevision: true, terms: { ...terms }, offer: { ...offer } }
    }
  }
  if (action === 'clarify') return { action, message: '如需协商价格，请补充基础运费出价。' }
  const intro = action === 'accept' ? '可按本轮条件送审' : '按当前条件建议还价'
  return { action, message: `${intro}，基础运费 ${usd(offer.baseCents)}，仍需车队批准。` }
}

// Only a local, synchronous selector runs here. No I/O or external model calls in a write transaction.
export function proposeBackhaul(assessment: BackhaulAssessment, agent: BackhaulAgent = 'mock'): BackhaulProposal['plan'] {
  const { plan, candidates, blockedBy } = assessment
  function result(advice: BackhaulAdvice, source: BackhaulDecision['source'], fallbackReason?: Fallback) {
    const decision = { action: advice.action, source, ...(fallbackReason && { fallbackReason }) }
    return { ...plan, advice, internal: { ...plan.internal, decision } }
  }
  if (blockedBy) {
    return result({ action: blockedBy === 'unverified' ? 'escalate' : 'reject', message: plan.reason }, 'rules')
  }
  const current = candidates.find(c => c.outcome === 'approval')
  if (!current || current.selection.candidateId !== plan.selection?.candidateId) {
    throw new Error('回程报价缺少匹配的当前候选')
  }
  const bid = current.terms.bidCents
  const basic: Choice = {
    action: bid !== undefined && bid >= current.offer.baseCents ? 'accept' : 'counter_offer',
    candidate: current
  }
  if (agent === 'rules') return result(adviceFor(basic), 'rules')
  const decision = choose(agent === 'mock' ? mockProvider : agent, current,
    candidates.filter(c => c.outcome === 'needs_revision'))
  if (typeof decision === 'string') return result(adviceFor(basic), 'fallback', decision)
  return result(adviceFor(decision), 'mock')
}
