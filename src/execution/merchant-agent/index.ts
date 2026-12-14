import type { Plan } from '../../contracts.ts'
import type { Assessment } from '../capability-engine/index.ts'

// Delegation permits proposing an exception, never granting its approval.
export function proposeTerms({ standard, exceptions }: Assessment): Plan {
  if (!exceptions.length) return standard
  const fastest = exceptions.reduce((best, option) => option.days < best.days ? option : best)
  const { total, days, internal } = fastest
  return {
    status: 'awaiting_approval',
    reason: '商家正在审核特殊报价。',
    internal: { ...internal, rationale: `拟报价 ${total} 元，${days} 天交付。${internal.rationale}` },
    offer: { total, days }
  }
}
