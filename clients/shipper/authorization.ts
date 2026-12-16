import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Fault, type BackhaulTask } from '../../src/contracts.ts'
import { loadShipperScenario, requestQuote, shipperRequest } from './index.ts'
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
}

// This process owns the confirmation credential. Neither its peer nor any
// caller can provide the local policy, approver identity or private inputs.
export function shipperService(settings: Settings) {
  const { scenarioId, origin, buyer, reviewer, confirmer, authority, clock = Date.now } = settings
  const keys = [buyer, reviewer, confirmer]
  if (keys.some(key => !key?.trim()) || new Set(keys).size !== keys.length) throw Error('货主端需要三枚独立凭证')
  const decisions = new Map<string, Decision>()
  const submitting = new Set<string>()
  const path = (id: string) => '/a2a/tasks/' + encodeURIComponent(id)
  async function latest(id: string, trusted = false) {
    const task = await shipperRequest(origin, trusted ? confirmer : buyer)(path(id))
    if (task.id !== id) throw Error('任务标识不符')
    return task
  }
  function evaluate(task: BackhaulTask) {
    const scenario = loadShipperScenario(scenarioId)
    return assessConfirmation(task, scenario, loadBudgetEvidence(scenario), authority(), clock(), decisions.get(task.id))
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
  async function send(task: BackhaulTask, token: string, data: object) {
    const response = await shipperRequest(origin, token)('/a2a/message:send', JSON.stringify({
      message: { role: 'ROLE_USER', messageId: randomUUID(), taskId: task.id, contextId: task.roomId,
        parts: [{ data: { version: task.version, ...data } }] },
      configuration: { returnImmediately: true }
    }))
    if (response.id !== task.id || response.roomId !== task.roomId) throw Error('会话不符')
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
        const { order } = loadShipperScenario(scenarioId)
        return reply(200, report(await requestQuote(order, origin, buyer), false))
      }
      const route = /^\/tasks\/([a-f0-9-]{36})(?:\/(reserve|cancel|approve|reject|revoke|resume))?$/.exec(req.url ?? '')
      if (!route) return reply(404)
      const [, id, action] = route
      if (!action && req.method === 'GET') return reply(200, report(await latest(id), human))
      if (!action || req.method !== 'POST') return reply(405)
      if (human !== ['approve', 'reject', 'revoke'].includes(action)) return reply(403)
      let task = await latest(id)
      if (action === 'resume' && evaluate(task).state === 'ready') task = await latest(id, true)
      if (submitting.has(id)) return reply(409, { state: 'submitting' })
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
        return reply(200, report(done, false))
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
  const server = shipperService({
    scenarioId, origin, buyer: process.env.A2A_BUYER_TOKEN ?? '',
    reviewer: process.env.A2A_SHIPPER_REVIEW_TOKEN ?? '', confirmer: process.env.A2A_CONFIRM_TOKEN ?? '',
    authority: () => policy
  })
  server.listen(Number(process.env.SHIPPER_PORT ?? 4313), '127.0.0.1')
}
