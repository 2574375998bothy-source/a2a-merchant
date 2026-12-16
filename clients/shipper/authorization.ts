import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Fault, type BackhaulTask } from '../../src/contracts.ts'
import { loadShipperScenario, requestQuote, shipperRequest } from './index.ts'
import { LinkFailure, negotiationLink } from './transport.ts'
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
  requestTimeoutMs?: number
}

// This process owns the confirmation credential. Neither its peer nor any
// caller can provide the local policy, approver identity or private inputs.
export function shipperService(settings: Settings) {
  const { scenarioId, origin, buyer, reviewer, confirmer, authority, clock = Date.now } = settings
  const keys = [buyer, reviewer, confirmer]
  if (keys.some(key => !key?.trim()) || new Set(keys).size !== keys.length) throw Error('货主端需要三枚独立凭证')
  const { root, negotiation } = settings
  if (negotiation) openNegotiation(clock(), negotiation)
  const link = negotiation && negotiationLink(origin, buyer, confirmer, settings.requestTimeoutMs ?? 5000)
  const sessions = new Map<string, ReturnType<typeof openNegotiation>>()
  const decisions = new Map<string, Decision>()
  const submitting = new Set<string>()
  const path = (id: string) => '/a2a/tasks/' + encodeURIComponent(id)
  async function latest(id: string, trusted = false) {
    if (link) return link.latest(id, trusted)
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

  type Session = ReturnType<typeof openNegotiation>
  const startKey = '"' + randomUUID() + '"'
  let automaticId: string | undefined
  let starting = false

  async function begin(automatic: boolean) {
    if (!negotiation || !link) throw Error('协商未启用')
    if (starting) return { state: 'submitting' }
    starting = true
    try {
      // Replaying the start key must not turn later human decisions into a resume command.
      if (automatic && automaticId) return report(await latest(automaticId), false)
      const session = openNegotiation(clock(), negotiation)
      const choice = decide(session)
      if (choice.action !== 'start' || !choice.terms) {
        return { step: { action: 'stop', reason: choice.reason, rounds: 0 } }
      }
      const terms = choice.terms
      const initial = await link.write(undefined, { action: 'start', ...terms }, () => {
        const current = decide(session)
        return current.action === 'start' && !!current.terms && termsKey(current.terms) === termsKey(terms)
      })
      session.sent.add(termsKey(terms))
      sessions.set(initial.id, session)
      if (!automatic) return { ...report(initial, false), step: { action: 'start', reason: choice.reason, rounds: 1 } }
      automaticId = initial.id
      return await advance(initial.id, 'run')
    } finally { starting = false }
  }

  // This is the only path that can dispatch a trusted confirmation, including manual resume.
  async function confirm(task: BackhaulTask, session?: Session) {
    const result = evaluate(task)
    if (result.state !== 'ready' || !task.availableActions.includes('confirm')) {
      throw new LinkFailure('stale_response')
    }
    if (result.source === 'automatic') decisions.set(task.id, {
      scope: result.scope, quoteDigest: result.quoteDigest, revision: 1,
      source: 'automatic', subject: 'sim-shipper-delegate',
      decision: 'approve', validUntil: result.validUntil
    })
    const data = { action: 'confirm' as const, quoteDigest: result.quoteDigest, validUntil: result.validUntil }
    if (!session || !link) return send(task, confirmer, data)
    return link.write(task, data, current => {
      if (!current || decide(session, current).action !== 'confirm') return false
      const fresh = evaluate(current)
      return fresh.state === 'ready' && fresh.scope === result.scope && fresh.validUntil === result.validUntil
    })
  }

  async function advance(id: string, mode: string) {
    const session = sessions.get(id)
    if (!session || !link) throw new LinkFailure('verification_required')
    if (submitting.has(id)) return { state: 'submitting' }
    submitting.add(id)
    try {
      if (mode === 'assist') session.assistanceRequired = true
      let expected: number | undefined
      let polls = 0
      for (;;) {
        let task = await latest(id)
        for (const past of task.history ?? []) session.sent.add(termsKey(past.terms))
        session.sent.add(termsKey(task.terms))
        const step = (action: string, reason: string) => ({ action, reason, rounds: session.sent.size })
        if (expected !== undefined && task.version !== expected) {
          return { ...report(task, false), step: step('stop', 'version_changed') }
        }
        let choice = decide(session, task)
        if (choice.reason === 'planning' && mode === 'run') {
          if (++polls > 60) return { ...report(task, false), step: step('wait', 'poll_limit') }
          expected = task.version
          await new Promise(resolve => setTimeout(resolve, 50))
          continue
        }
        if (choice.reason === 'needs_fleet_authority') {
          const current = await latest(id, true)
          if (current.version !== task.version) {
            return { ...report(current, false), step: step('stop', 'version_changed') }
          }
          task = current
          choice = decide(session, task)
        }
        const { action, reason, terms } = choice
        if (action === 'revise' || action === 'cancel') {
          const next = await link.write(task, { action, ...terms }, current => {
            if (!current) return false
            const retry = decide(session, current)
            return retry.action === action && (!terms || (!!retry.terms && termsKey(terms) === termsKey(retry.terms)))
          })
          if (terms) session.sent.add(termsKey(terms))
          if (mode === 'run' && action === 'revise') {
            expected = task.version + 1
            continue
          }
          return { ...report(next, false), step: step(action, reason) }
        }
        if (action === 'confirm') {
          const done = await confirm(task, session)
          if (!done.booking) return { ...report(done, false), step: step('stop', 'version_changed') }
          return { ...report(done, false), step: step('confirm', 'completed') }
        }
        return { ...report(task, false), step: step(action, reason) }
      }
    } finally { submitting.delete(id) }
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
      if (negotiation && !human && req.method === 'GET' && req.url === '/session') {
        return reply(200, { startKey })
      }
      if (!human && req.method === 'POST' && (req.url === '/start' || (negotiation && req.url === '/run'))) {
        if (negotiation) {
          const automatic = req.url === '/run'
          if (automatic && req.headers['if-match'] !== startKey) throw new LinkFailure('verification_required')
          const result = await begin(automatic)
          return reply('state' in result && result.state === 'submitting' ? 409 : 200, result)
        }
        const { order } = loadShipperScenario(scenarioId, root)
        return reply(200, report(await requestQuote(order, origin, buyer), false))
      }
      const route = /^\/tasks\/([a-f0-9-]{36})(?:\/(reserve|cancel|approve|reject|revoke|resume|step|assist|run))?$/.exec(req.url ?? '')
      if (!route) return reply(404)
      const [, id, action] = route
      if (negotiation && !sessions.has(id)) throw new LinkFailure('verification_required')
      if (!action && req.method === 'GET') return reply(200, report(await latest(id), human))
      if (!action || req.method !== 'POST') return reply(405)
      if (human !== ['approve', 'reject', 'revoke'].includes(action)) return reply(403)
      if (!negotiation && ['step', 'assist', 'run'].includes(action)) return reply(404)
      if (negotiation && action === 'reserve') return reply(409, { state: 'use_step' })
      if (negotiation && ['step', 'resume', 'assist', 'run'].includes(action)) {
        const result = await advance(id, action)
        return reply(result.state === 'submitting' ? 409 : 200, result)
      }
      let task = await latest(id)
      if (action === 'resume' && evaluate(task).state === 'ready') task = await latest(id, true)
      if (submitting.has(id)) return reply(409, { state: 'submitting' })
      if (action === 'cancel') {
        if (!link) return reply(200, report(await send(task, buyer, { action }), false))
        if (!task.availableActions.includes('cancel')) return reply(409, report(task, false))
        submitting.add(id)
        try {
          const cancelled = await link.write(task, { action }, current => !!current?.availableActions.includes('cancel'))
          return reply(200, report(cancelled, false))
        } finally { submitting.delete(id) }
      }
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
      submitting.add(id)
      try {
        return reply(200, report(await confirm(task), false))
      } finally { submitting.delete(id) }
    } catch (error) {
      if (error instanceof LinkFailure) {
        return reply(error.message === 'unreachable' ? 503 : 409, { state: error.message,
          ...(error.message === 'verification_required' && { message: '待核实，请人工核对原任务和预订，勿重新下单。' }) })
      }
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
    requestTimeoutMs: Number(process.env.A2A_REQUEST_TIMEOUT_MS ?? 5000),
    negotiation: negotiate ? {
      maxRounds: Number(process.env.NEGOTIATION_MAX_ROUNDS ?? 6),
      timeoutMs: Number(process.env.NEGOTIATION_TIMEOUT_MS ?? 900000)
    } : undefined,
    scenarioId, origin, buyer: process.env.A2A_BUYER_TOKEN ?? '',
    reviewer: process.env.A2A_SHIPPER_REVIEW_TOKEN ?? '', confirmer: process.env.A2A_CONFIRM_TOKEN ?? '',
    authority: () => policy
  })
  server.listen(Number(process.env.SHIPPER_PORT ?? 4313), '127.0.0.1', () => {
    const address = server.address()
    if (negotiate && address && typeof address !== 'string') console.log('货主模拟服务 · http://127.0.0.1:' + address.port)
  })
}
