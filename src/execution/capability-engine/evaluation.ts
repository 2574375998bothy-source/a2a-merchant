import { createHash } from 'node:crypto'
import type { Selection } from '../../contracts.ts'

export class InvalidCandidate extends Error {}

// Only unmet constraints or required approvals are supplied by the business rules.
export type Constraint = {
  kind: 'hard' | 'negotiable' | 'approval'
  code: string
}

type Terms = Readonly<Record<string, string | number>>
export type CandidateInput<T extends Terms> = {
  resourceId: string
  attributes: Selection['attributes']
  terms: T
  constraints: readonly Constraint[]
}

function classify(constraints: readonly Constraint[]) {
  if (constraints.some(c => c.kind === 'hard')) return 'blocked'
  if (constraints.some(c => c.kind === 'negotiable')) return 'needs_revision'
  if (constraints.some(c => c.kind === 'approval')) return 'approval'
  return 'standard'
}

function entries(fields: Terms) {
  return Object.keys(fields).sort().map(key => {
    const value = fields[key]
    if (typeof value !== 'string' && !Number.isFinite(value)) throw new InvalidCandidate('Invalid candidate field')
    return [key, value]
  })
}

// Stable across reordering and restarts. Availability is checked separately so a
// change in remaining stock does not invalidate a still-fulfillable quote.
export function evaluateCandidates<T extends Terms>(inputs: readonly CandidateInput<T>[]) {
  const seen = new Set<string>()
  return inputs.map(({ resourceId, attributes, terms, constraints }) => {
    if (typeof resourceId !== 'string' || !resourceId.trim()) throw new InvalidCandidate('Missing candidate resource ID')
    const rules = constraints.map(({ kind, code }) => {
      if (!['hard', 'negotiable', 'approval'].includes(kind) || typeof code !== 'string' || !code.trim()) {
        throw new InvalidCandidate('Invalid constraint')
      }
      return [kind, code]
    }).sort()
    const payload = JSON.stringify([resourceId, entries(attributes), entries(terms), rules])
    const candidateId = createHash('sha256').update(payload).digest('hex')
    if (seen.has(candidateId)) throw new InvalidCandidate('Duplicate candidate')
    seen.add(candidateId)
    const selection: Selection = { candidateId, resourceId, attributes: { ...attributes } }
    return { selection, terms: { ...terms }, constraints: constraints.map(c => ({ ...c })), outcome: classify(constraints) }
  })
}
