import { randomUUID } from 'node:crypto'
import { Fault, type BackhaulTask } from '../../src/contracts.ts'
import { shipperRequest } from './index.ts'

export class LinkFailure extends Error {
  constructor(state: 'incompatible_service' | 'unreachable' | 'stale_response' | 'verification_required') {
    super(state)
  }
}

type Interface = { url: string; protocolBinding: string; protocolVersion: string }
type Write = { action: 'start' | 'revise' | 'cancel' | 'confirm' }

// Only the local negotiation client pins an instance. In particular a replay of
// start (which has no taskId yet) must not reach a replacement in-memory store.
export function negotiationLink(origin: string, buyer: string, confirmer: string, timeoutMs: number) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 ||
      timeoutMs > 65000) throw Error('需要本机协商地址及有效超时')
  let instance: string | undefined
  let unknownStart = false
  const uncertain = new Map<string, number>()
  const seen = new Map<string, { room: string; version: number; events: number; status: string }>()

  async function discover() {
    let response, card
    try {
      response = await fetch(origin + '/.well-known/agent-card.json', { redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
      card = await response.json()
    } catch { throw new LinkFailure('unreachable') }
    const key = response.headers.get('x-backhaul-instance')
    if (!response.ok || !key || !Array.isArray(card?.supportedInterfaces) ||
        !card.supportedInterfaces.some((i: Interface) => i?.protocolVersion === '1.0' &&
          i.protocolBinding === 'HTTP+JSON' && i.url === origin + '/a2a') ||
        card.securitySchemes?.buyer?.httpAuthSecurityScheme?.scheme !== 'Bearer' ||
        !Array.isArray(card.skills) || !card.skills.some((s: { id: string }) => s?.id === 'apple-backhaul')) {
      throw new LinkFailure('incompatible_service')
    }
    if (instance && key !== instance) throw new LinkFailure('verification_required')
    instance = key
  }

  function observe(task: BackhaulTask, id = task.id) {
    const prior = seen.get(id)
    if (task.id !== id || (prior && (task.roomId !== prior.room || task.version < prior.version ||
        (task.version === prior.version && (task.events.length < prior.events ||
          (prior.status !== 'planning' && task.status === 'planning') ||
          (['completed', 'cancelled', 'declined', 'expired'].includes(prior.status) &&
            task.status !== prior.status)))))) throw new LinkFailure('stale_response')
    if (task.status === 'completed' && (!task.booking?.id || task.booking.version !== task.version ||
        task.booking.runId !== task.offer?.runId)) throw Error('预订结果不完整')
    seen.set(id, { room: task.roomId, version: task.version, events: task.events.length, status: task.status })
    return task
  }

  async function latest(id: string, trusted = false) {
    if (!instance) throw new LinkFailure('verification_required')
    try {
      const read = shipperRequest(origin, trusted ? confirmer : buyer, instance, timeoutMs)
      const task = observe(await read('/a2a/tasks/' + encodeURIComponent(id)), id)
      const pending = uncertain.get(id)
      if (pending !== undefined) {
        if (!resolved(task, pending)) throw new LinkFailure('verification_required')
        uncertain.delete(id)
      }
      return task
    } catch (error) {
      if (error instanceof LinkFailure) throw error
      if (uncertain.has(id) || (error instanceof Fault && (error.status === 404 || error.code === 'INSTANCE_CHANGED'))) {
        throw new LinkFailure('verification_required')
      }
      if (error instanceof Fault && error.status < 500) throw error
      throw new LinkFailure('unreachable')
    }
  }

  function resolved(task: BackhaulTask, version: number) {
    return task.version > version || ['completed', 'declined', 'cancelled', 'expired'].includes(task.status)
  }

  async function write(task: BackhaulTask | undefined, data: Write, canRetry: (current?: BackhaulTask) => boolean) {
    if (!task) {
      if (unknownStart || uncertain.size) throw new LinkFailure('verification_required')
      await discover()
      if (!canRetry()) throw new LinkFailure('stale_response')
    }
    const token = data.action === 'confirm' ? confirmer : buyer
    const body = JSON.stringify({ message: { role: 'ROLE_USER', messageId: randomUUID(),
      taskId: task?.id, contextId: task?.roomId, parts: [{ data: { version: task?.version, ...data } }] },
      configuration: { returnImmediately: true } })
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const request = shipperRequest(origin, token, instance, timeoutMs)
        return observe(await request('/a2a/message:send', body), task?.id)
      } catch (error) {
        if (error instanceof Fault && error.status < 500 && ![408, 429].includes(error.status)) {
          if (error.code === 'INSTANCE_CHANGED') throw new LinkFailure('verification_required')
          if (!attempt) throw error
        }
      }
      // Never associate an unknown first request with a similar-looking order.
      // With an ID, read before a replay and recheck permission on the current view.
      try {
        if (task) {
          const current = await latest(task.id, data.action === 'confirm')
          if (resolved(current, task.version)) return current
          if (!canRetry(current)) break
        } else {
          if (attempt) break
          await discover()
          if (!canRetry()) break
        }
      } catch { break }
    }
    if (task) uncertain.set(task.id, task.version)
    else unknownStart = true
    throw new LinkFailure('verification_required')
  }
  return { latest, write }
}
