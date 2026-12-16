import { createHash } from 'node:crypto'
import { backhaulQuoteDigest, type BackhaulTask } from '../../src/contracts.ts'
import { loadShipperScenario } from './index.ts'
import { evaluateShipment, loadBudgetEvidence } from './shipment-budget.ts'

type Scenario = ReturnType<typeof loadShipperScenario>
type Evidence = ReturnType<typeof loadBudgetEvidence>

export type ConfirmationPolicy = {
  synthetic: true
  version: string
  subject: string
  purpose: 'confirm-shipment'
  runId: string
  policyId: string
  validFrom: number
  validUntil: number
  revoked: boolean
  reviewer?: string
}

// Explicit simulation only. No new autonomous limit or payment authority.
export function simulatedConfirmation(scenario: Scenario, now: number): ConfirmationPolicy {
  return {
    synthetic: true, version: 'confirmation-v1', subject: 'sim-shipper-delegate',
    purpose: 'confirm-shipment', runId: scenario.order.runId, policyId: scenario.authorization.policyId,
    validFrom: now, validUntil: now + 3_600_000, revoked: false,
    ...(scenario.order.scenarioId === 'gala-jan' && { reviewer: 'sim-shipper-reviewer' })
  }
}

export type Decision = {
  scope: string
  quoteDigest: string
  revision: number
  source: 'human' | 'automatic'
  subject: string
  decision: 'approve' | 'reject' | 'revoke'
  validUntil: number
}

export function assessConfirmation(task: BackhaulTask, current: Scenario, evidence: Evidence,
                                   policy: ConfirmationPolicy | undefined, now: number, prior?: Decision) {
  if (task.status === 'completed') return { state: 'completed' } as const
  if (task.status === 'cancelled' || task.status === 'declined') return { state: 'closed' } as const
  if (task.status === 'expired' || !(now < Date.parse(task.expiresAt))) return { state: 'expired' } as const
  if (task.status === 'planning_failed') return { state: 'needs_evidence' } as const
  if (task.status === 'needs_revision') return { state: 'revise' } as const
  if (task.status === 'unavailable') {
    return { state: task.blocker ?? 'needs_evidence' } as const
  }
  const { dock, driverAssist } = task.terms
  const { offer } = task
  const budget = evaluateShipment(current, evidence, { dock, driverAssist }, offer)
  const ceiling = budget.enterpriseTotalCents ?? budget.conditionalTotalCents
  if (budget.evidence.conflicts.length || budget.fulfillment === 'conflict' ||
      budget.assessment === 'negative_limit' || budget.enterpriseAmount === 'outside' ||
      (offer && ceiling !== null && offer.maxCents > ceiling)) return { state: 'blocked' } as const
  if (task.status === 'planning' || !offer) return { state: 'awaiting_quote' } as const
  if (budget.assessment !== 'inside' || budget.fulfillment !== 'supported' ||
      budget.feesCents.maximum !== offer.maxCents) return { state: 'needs_evidence' } as const
  if (!policy || policy.synthetic !== true || !policy.version?.trim() || policy.revoked !== false ||
      policy.subject !== 'sim-shipper-delegate' || policy.purpose !== 'confirm-shipment' ||
      policy.runId !== offer.runId || policy.policyId !== current.authorization.policyId ||
      !Number.isSafeInteger(policy.validFrom) || !Number.isSafeInteger(policy.validUntil) ||
      !(policy.validFrom <= now && now < policy.validUntil) ||
      budget.confirmation === 'unknown' || budget.confirmation === 'expired') {
    return { state: 'needs_authority' } as const
  }

  const autonomous = budget.confirmation === 'complete' && budget.authorizationStatus === 'inside' &&
    budget.amountsCents.U !== null && offer.maxCents <= budget.amountsCents.U
  if (!autonomous && policy.reviewer !== 'sim-shipper-reviewer') return { state: 'needs_authority' } as const
  const quoteDigest = backhaulQuoteDigest(task)
  // The private approval also binds the exact operating and delegation evidence.
  // Only the public quote digest and the time limit travel to the carrier.
  const scope = createHash('sha256').update(JSON.stringify({
    quoteDigest, policy, evidence, rules: current.authorization, operations: current.operations
  })).digest('hex')
  const validUntil = Math.min(Date.parse(task.expiresAt), policy.validUntil)
  const grant = { scope, quoteDigest, validUntil }
  if (prior?.quoteDigest === quoteDigest && prior.decision === 'reject') return { state: 'rejected' } as const
  if (!autonomous) {
    if (!prior || prior.scope !== scope || prior.quoteDigest !== quoteDigest ||
        prior.source !== 'human' || prior.subject !== policy.reviewer ||
        prior.decision !== 'approve' || !(now < prior.validUntil && prior.validUntil <= validUntil)) {
      return { ...grant, state: 'awaiting_shipper' } as const
    }
    grant.validUntil = prior.validUntil
  }
  return {
    ...grant, source: autonomous ? 'automatic' : 'human',
    state: task.status === 'awaiting_confirmation' ? 'ready' : 'awaiting_fleet'
  } as const
}
