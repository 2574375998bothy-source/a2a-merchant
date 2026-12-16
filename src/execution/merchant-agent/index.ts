import type { Plan } from '../../contracts.ts'
import type { Assessment } from '../capability-engine/index.ts'

export { backhaulModelInput, proposeBackhaul, resolveBackhaul } from './backhaul.ts'
export { fleetStep, negotiationProvider } from './negotiation.ts'
export { mockProvider, type BackhaulAgent, type BackhaulProvider, type BackhaulModelInput } from './provider.ts'

// Delegation permits proposing an exception, never granting its approval.
export function proposeTerms({ standard, exceptions, candidates }: Assessment): Plan {
  if (!exceptions.length) return standard
  const fastest = exceptions.reduce((best, option) => option.days < best.days ? option : best)
  const { total, days, internal, selection } = fastest
  const sameTerms = candidates.some(c => c.outcome === 'approval' && c.terms.total === total &&
    c.terms.days === days && c.selection.candidateId !== selection.candidateId)
  const service = sameTerms ? `服务方式为${selection.attributes.service}。` : ''
  return {
    status: 'awaiting_approval',
    reason: '商家正在审核特殊报价。',
    selection,
    internal: { ...internal, rationale: `拟报价 ${total} 元，${days} 天交付。${service}${internal.rationale}` },
    offer: { total, days }
  }
}
