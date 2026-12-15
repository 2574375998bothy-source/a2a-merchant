import type { Demand } from '../../contracts.ts'
import { assess, findException, InvalidCandidate } from '../../execution/capability-engine/index.ts'
import { proposeTerms } from '../../execution/merchant-agent/index.ts'
import type { Claim, MemoryLogs } from '../../resource/memory-logs/index.ts'
import { catalog, type ServiceOption } from '../../resource/open-resources/index.ts'
import type { BusinessResources } from '../../resource/protected-business-resources/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import type { SessionRoom } from '../session-room/index.ts'
import { buildContext, type DecisionContext } from '../shared-context/index.ts'
import { PlanningWorker, planningLimits, type TimedWork } from './worker.ts'

type Option = { candidateId: string; service: string; total: number; days: number }
export type PlanningOptions = {
  decide?: (context: DecisionContext, options: readonly Option[], signal: AbortSignal) => Promise<number | string>
  timeoutMs?: number
  maxAttempts?: number
}

type Work = TimedWork & { context: DecisionContext; choices: Option[] }
type Choice = Option | 'invalid'
const worker = { role: 'merchant', id: 'planner' } as const

async function select({ context, choices }: Work, signal: AbortSignal,
                      decide: PlanningOptions['decide']): Promise<Choice> {
  if (!decide || !choices.length) return choices[0] ?? 'invalid'
  const choice = await decide(structuredClone(context), structuredClone(choices), signal)
  const selected = typeof choice === 'string' ? choices.find(c => c.candidateId === choice)
    : typeof choice === 'number' && Number.isInteger(choice) ? choices[choice] : undefined
  return selected ?? 'invalid'
}

// Snapshot and claim in one transaction, run the selector outside SQLite, then
// re-evaluate against live facts. Accept only an ID or index from the claim snapshot.
export class Planner {
  readonly #memory: MemoryLogs
  readonly #rooms: SessionRoom
  readonly #business: BusinessResources
  readonly #services: () => readonly ServiceOption[]
  readonly #timeout: number
  readonly #limit: number
  readonly #worker: PlanningWorker<Work, Choice>

  constructor(memory: MemoryLogs, rooms: SessionRoom, business: BusinessResources, options: PlanningOptions,
              services: () => readonly ServiceOption[]) {
    this.#memory = memory
    this.#rooms = rooms
    this.#business = business
    this.#services = services
    const { timeout, limit } = planningLimits(options)
    this.#timeout = timeout
    this.#limit = limit
    const { decide } = options
    this.#worker = new PlanningWorker<Work, Choice>(memory, now => this.#take(now),
      (work, signal) => select(work, signal, decide),
      ({ job }, result, now) => this.#finish(job, result.ok ? result.value : result.reason, now))
  }

  #log(job: Claim, at: string, type: string, label: string) {
    this.#memory.event(job.id, job.version, auditEntry('planning_' + type, label, worker, job.token, at))
  }

  #valid(job: Claim, now: number) {
    const store = this.#memory
    if (!store.jobs.owns(job)) return
    const task = store.task(worker, job.id)
    if (task.version !== job.version || task.status !== 'planning') {
      store.jobs.remove(job.id)
      return
    }
    if (this.#rooms.state(task.roomId, now) !== 'active' || Date.parse(task.proposal.expiresAt) <= now) {
      const at = new Date(now).toISOString()
      store.transition(job.id, 'expired', '协商时限已过，请重新询价。', at)
      this.#log(job, at, 'expired', '协商已过期')
      store.jobs.remove(job.id)
      return
    }
    return { ...task, orderId: null }
  }

  #evaluate(job: Claim, demand: Demand, at: string) {
    const stock = this.#business.stock()
    const services = this.#services()
    try {
      return { stock, services, assessment: assess(demand, stock, services) }
    } catch (error) {
      // A malformed catalog must not keep rolling back the claim at the head of the queue.
      if (!(error instanceof InvalidCandidate)) throw error
      this.#failed(job, 'invalid_catalog', at)
    }
  }

  #take(now: number): Work | number | undefined {
    const store = this.#memory
    for (;;) {
      const next = store.jobs.next()
      if (!next) return
      if (next.availableAt > now) return next.availableAt - now
      const job = store.jobs.claim(next, now + this.#timeout + 1_000)
      const task = this.#valid(job, now)
      if (!task) continue
      const at = new Date(now).toISOString()
      if (job.attempts > this.#limit) {
        this.#failed(job, 'interrupted', at)
        continue
      }
      const live = this.#evaluate(job, task.proposal.demand, at)
      if (!live) continue
      const { stock, services, assessment } = live
      const choices = assessment.exceptions.map(({ days, total, selection }) => ({
        days, total, candidateId: selection.candidateId, service: selection.attributes.service
      }))
      const context = buildContext(task, store.events(worker, task), catalog(stock, services))
      this.#log(job, at, 'started', '开始评估方案 · 第 ' + job.attempts + ' 次')
      const deadline = Math.min(now + this.#timeout, Date.parse(task.proposal.expiresAt))
      return { job, context, choices, timeout: deadline - now, deadline }
    }
  }

  #failed(job: Claim, reason: string, at: string) {
    this.#memory.transition(job.id, 'planning_failed', '评估未完成，请修改需求重试或取消任务。', at)
    this.#log(job, at, reason, '方案评估失败')
    this.#memory.jobs.remove(job.id)
  }

  #finish(job: Claim, result: Choice | 'timeout' | 'error', now: number) {
    const task = this.#valid(job, now)
    if (!task) return
    const at = new Date(now).toISOString()
    const { proposal } = task
    const current = this.#evaluate(job, proposal.demand, at)?.assessment
    if (!current) return
    let plan = current.standard
    // A change of tier cannot implicitly replace a delegated exception with a different offer.
    if (plan.offer) return this.#failed(job, 'stale', at)
    if (current.exceptions.length) {
      if (typeof result === 'string') {
        if (result !== 'invalid' && job.attempts < this.#limit) {
          this.#log(job, at, result, '评估中断，准备重试')
          this.#memory.jobs.release(job, now)
        } else this.#failed(job, result, at)
        return
      }
      const selected = findException(current, result.candidateId)
      if (!selected) return this.#failed(job, 'stale', at)
      plan = proposeTerms({ ...current, exceptions: [selected] })
    }
    this.#memory.jobs.publish(job.id, job.version, JSON.stringify({ ...proposal, plan }))
    this.#memory.transition(job.id, plan.status, plan.reason, at)
    this.#log(job, at, 'finished', '已复核并完成方案评估')
    this.#memory.jobs.remove(job.id)
  }

  wake() { this.#worker.wake() }
  settle() { return this.#worker.settle() }
  stop() { this.#worker.stop() }
}
