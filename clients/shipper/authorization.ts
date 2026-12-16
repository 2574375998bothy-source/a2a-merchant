import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Fault, type BackhaulTask } from '../../src/contracts.ts'
import { loadShipperScenario, requestQuote, shipperRequest } from './index.ts'
import { openNegotiation, shipperStep, termsKey, type Limits } from './negotiation.ts'
import { loadBudgetEvidence } from './shipment-budget.ts'
import { assessConfirmation, simulatedConfirmation, type ConfirmationPolicy, type Decision } from './confirmation.ts'

type Settings = {
  scenarioId: string
  origin: string
  buyer: string
  reviewer: string
  confirmer: string
  authority: () => ConfirmationPolicy | undefined
  clock?: () => number
  root?: URL
  negotiation?: Limits
}

// This process owns the confirmation credential. Neither its peer nor any
// caller can provide the local policy, approver identity or private inputs.
export function shipperService(settings: Settings) {
  const { scenarioId, origin, buyer, reviewer, confirmer, authority, clock = Date.now } = settings
  const keys = [buyer, reviewer, confirmer]
  if (keys.some(key => !key?.trim()) || new Set(keys).size !== keys.length) throw Error('货主端需要三枚独立凭证')
  const { root, negotiation } = settings
  if (negotiation) openNegotiation(clock(), negotiation)
  const sessions = new Map<string, ReturnType<typeof openNegotiation>>()
  const decisions = new Map<string, Decision>()
  const submitting = new Set<string>()
  const path = (id: string) => '/a2a/tasks/' + encodeURIComponent(id)
  async function latest(id: string, trusted = false) {
    const task = await shipperRequest(origin, trusted ? confirmer : buyer)(path(id))
    if (task.id !== id) throw Error('任务标识不符')
    return task
  }
  function evaluate(task: BackhaulTask) {
    const scenario = loadShipperScenario(scenarioId, root)
    return assessConfirmation(task, scenario, loadBudgetEvidence(scenario, root), authority(), clock(), decisions.get(task.id))
  }
  function decide(session: ReturnType<typeof openNegotiation>, task?: BackhaulTask) {
    const scenario = loadShipperScenario(scenarioId, root)
    return shipperStep({ scenario, evidence: loadBudgetEvidence(scenario, root), session, task, policy: authority(),
      prior: task && decisions.get(task.id), now: clock() })
  }
  function reviewKey(id: string, scope: string) {
    return '"' + scope + '-' + (decisions.get(id)?.revision ?? 0) + '"'
  }
  function report(task: BackhaulTask, human: boolean) {
    const { id, roomId, version, status, terms, offer, expiresAt, booking } = task
    const result = evaluate(task)
    const prior = decisions.get(id)
    return {
      id, roomId, version, status, terms, offer, expiresAt, booking, state: result.state,
      ...(human && 'scope' in result && { reviewKey: reviewKey(id, result.scope) }),
      ...(prior && 'scope' in result && prior.scope === result.scope && { source: prior.source }),
      actions: task.availableActions.filter(action => action === 'revise' || action === 'cancel')
    }
  }
  async function send(task: BackhaulTask | undefined, token: string, data: object) {
    const response = await shipperRequest(origin, token)('/a2a/message:send', JSON.stringify({
      message: { role: 'ROLE_USER', messageId: randomUUID(), taskId: task?.id, contextId: task?.roomId,
        parts: [{ data: { version: task?.version, ...data } }] },
      configuration: { returnImmediately: true }
    }))
    if (task && (response.id !== task.id || response.roomId !== task.roomId)) throw Error('会话不符')
    return response
  }

  return createServer(async (req, res) => {
    function reply(status: number, body: object = {}) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort || req.headers.origin) return reply(403)
    const human = req.headers.authorization === 'Bearer ' + reviewer
    if (!human && req.headers.authorization !== 'Bearer ' + buyer) return reply(401)
    try {
      if (req.method === 'POST' && req.url === '/start' && !human) {
        if (negotiation) {
          const session = openNegotiation(clock(), negotiation)
          const choice = decide(session)
          if (choice.action !== 'start' || !choice.terms) {
            return reply(200, { step: { action: 'stop', reason: choice.reason, rounds: 0 } })
          }
          const initial = await send(undefined, buyer, { action: 'start', ...choice.terms })
          session.sent.add(termsKey(choice.terms))
          sessions.set(initial.id, session)
          return reply(200, { ...report(initial, false), step: { action: 'start', reason: choice.reason, rounds: 1 } })
        }
        const { order } = loadShipperScenario(scenarioId, root)
        return reply(200, report(await requestQuote(order, origin, buyer), false))
      }
      const route = /^\/tasks\/([a-f0-9-]{36})(?:\/(reserve|cancel|approve|reject|revoke|resume|step|assist))?$/.exec(req.url ?? '')
      if (!route) return reply(404)
      const [, id, action] = route
      if (!action && req.method === 'GET') return reply(200, report(await latest(id), human))
      if (!action || req.method !== 'POST') return reply(405)
      if (human !== ['approve', 'reject', 'revoke'].includes(action)) return reply(403)
      if (!negotiation && (action === 'step' || action === 'assist')) return reply(404)
      if (negotiation && action === 'reserve') return reply(409, { state: 'use_step' })
      const session = sessions.get(id)
      if (negotiation && !session) return reply(409, { state: 'unknown_session' })
      const advance = action === 'step' || action === 'resume' || action === 'assist'
      let task = await latest(id)
      if (submitting.has(id)) return reply(409, { state: 'submitting' })
      if (session && advance) {
        if (action === 'assist') session.assistanceRequired = true
        for (const past of task.history ?? []) session.sent.add(termsKey(past.terms))
        session.sent.add(termsKey(task.terms))
      }
      // A confirmed offer may still need a revision after an external event.
      // Use the restricted identity only for the last read before confirmation.
      let choice = session && advance ? decide(session, task) : undefined
      if (choice?.reason === 'needs_fleet_authority' ||
          (!session && action === 'resume' && evaluate(task).state === 'ready')) {
        task = await latest(id, true)
        if (submitting.has(id)) return reply(409, { state: 'submitting' })
        if (session) choice = decide(session, task)
      }
      if (action === 'cancel') return reply(200, report(await send(task, buyer, { action }), false))
      if (action === 'reserve') {
        const option = task.advice?.suggestion
        if (!option?.requiresRevision || option.terms.dock !== 'reserved' ||
            option.terms.driverAssist !== task.terms.driverAssist || !task.availableActions.includes('revise')) {
          return reply(409, report(task, false))
        }
        // Adopt the carrier's actual invitation. The new top-level quote still needs review.
        const revised = await send(task, buyer, { action: 'revise', ...option.terms })
        return reply(200, report(revised, false))
      }

      // Only the shipper's local response contains its private stop reason.
      let step: { action: string; reason: string; rounds: number } | undefined
      if (session && choice) {
        step = { action: choice.action, reason: choice.reason, rounds: session.sent.size }
        if (choice.action === 'revise' || choice.action === 'cancel') {
          submitting.add(id)
          try {
            const next = await send(task, buyer, { action: choice.action, ...choice.terms })
            if (choice.terms) session.sent.add(termsKey(choice.terms))
            step.rounds = session.sent.size
            return reply(200, { ...report(next, false), step })
          } finally {
            submitting.delete(id)
          }
        }
        if (choice.action !== 'confirm') return reply(200, { ...report(task, false), step })
      }
      // No await between this fresh decision and dispatch. Reviews cannot be
      // changed while a confirmation for the same task is in flight.
      const result = evaluate(task)
      if (action === 'approve' || action === 'reject' || action === 'revoke') {
        const permitted = action === 'revoke'
          ? 'source' in result && result.source === 'human' : result.state === 'awaiting_shipper'
        if (!permitted || !('scope' in result) || req.headers['if-match'] !== reviewKey(id, result.scope)) {
          return reply(409, report(task, human))
        }
        decisions.set(id, {
          scope: result.scope, quoteDigest: result.quoteDigest, revision: (decisions.get(id)?.revision ?? 0) + 1,
          source: 'human', subject: 'sim-shipper-reviewer',
          decision: action, validUntil: result.validUntil
        })
        return reply(200, report(task, human))
      }
      if (result.state !== 'ready') return reply(200, report(task, false))
      if (!task.availableActions.includes('confirm')) return reply(409, { state: 'needs_fleet_authority' })
      if (result.source === 'automatic') decisions.set(id, {
        scope: result.scope, quoteDigest: result.quoteDigest, revision: 1,
        source: 'automatic', subject: 'sim-shipper-delegate',
        decision: 'approve', validUntil: result.validUntil
      })
      submitting.add(id)
      try {
        const done = await send(task, confirmer, {
          action: 'confirm', quoteDigest: result.quoteDigest, validUntil: result.validUntil
        })
        return reply(200, { ...report(done, false), step })
      } finally {
        submitting.delete(id)
      }
    } catch (error) {
      if (error instanceof Fault) {
        if (error.code === 'RUN_TAKEN') return reply(409, { state: 'blocked' })
        if (error.status === 401 || error.status === 403) return reply(403, { state: 'needs_authority' })
      }
      return reply(409, { state: 'recheck_required' })
    }
  })
}

if (import.meta.main) {
  const [, , scenarioId, origin] = process.argv
  const policy = process.argv.includes('--authorization-v1')
    ? simulatedConfirmation(loadShipperScenario(scenarioId), Date.now()) : undefined
  const negotiate = process.argv.includes('--negotiation-v1')
  if (negotiate && !policy) throw Error('协商模式需要 --authorization-v1')
  const server = shipperService({
    negotiation: negotiate ? {
      maxRounds: Number(process.env.NEGOTIATION_MAX_ROUNDS ?? 6),
      timeoutMs: Number(process.env.NEGOTIATION_TIMEOUT_MS ?? 900000)
    } : undefined,
    scenarioId, origin, buyer: process.env.A2A_BUYER_TOKEN ?? '',
    reviewer: process.env.A2A_SHIPPER_REVIEW_TOKEN ?? '', confirmer: process.env.A2A_CONFIRM_TOKEN ?? '',
    authority: () => policy
  })
  server.listen(Number(process.env.SHIPPER_PORT ?? 4313), '127.0.0.1')
}
