import type { Demand } from '../../contracts.ts'
import { assess, findException, InvalidCandidate } from '../../execution/capability-engine/index.ts'
import { proposeTerms } from '../../execution/merchant-agent/index.ts'
import type { Claim, MemoryLogs } from '../../resource/memory-logs/index.ts'
import { catalog, type ServiceOption } from '../../resource/open-resources/index.ts'
import type { BusinessResources } from '../../resource/protected-business-resources/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import type { SessionRoom } from '../session-room/index.ts'
import { buildContext, type DecisionContext } from '../shared-context/index.ts'

type Option = { candidateId: string; service: string; total: number; days: number }
export type PlanningOptions = {
  decide?: (context: DecisionContext, options: readonly Option[], signal: AbortSignal) => Promise<number | string>
  timeoutMs?: number
  maxAttempts?: number
}

type Work = { job: Claim; context: DecisionContext; choices: Option[]; timeout: number; deadline: number }
type Result = Option | 'timeout' | 'error' | 'invalid'
const worker = { role: 'merchant', id: 'planner' } as const
const parallelism = 4

// Snapshot and claim in one transaction, run the selector outside SQLite, then
// re-evaluate against live facts. Accept only an ID or index from the claim snapshot.
export class Planner {
  readonly #memory: MemoryLogs
  readonly #rooms: SessionRoom
  readonly #business: BusinessResources
  readonly #services: () => readonly ServiceOption[]
  readonly #decide: PlanningOptions['decide']
  readonly #timeout: number
  readonly #limit: number
  readonly #active = new Map<Claim, { controller: AbortController; done: Promise<void> }>()
  #stopped = false
  #timer?: NodeJS.Timeout

  constructor(memory: MemoryLogs, rooms: SessionRoom, business: BusinessResources, options: PlanningOptions,
              services: () => readonly ServiceOption[]) {
    this.#memory = memory
    this.#rooms = rooms
    this.#business = business
    this.#services = services
    this.#decide = options.decide
    this.#timeout = options.timeoutMs ?? 30_000
    this.#limit = options.maxAttempts ?? 2
    if (!Number.isInteger(this.#timeout) || this.#timeout < 1 || this.#timeout > 900_000 ||
        !Number.isInteger(this.#limit) || this.#limit < 1 || this.#limit > 5) {
      throw new RangeError('Invalid planning timeout or attempt limit')
    }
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

  #finish(job: Claim, result: Result, now: number) {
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

  async #run(work: Work, controller: AbortController) {
    const { job, context, choices, timeout } = work
    const { signal } = controller
    if (signal.aborted) return
    const deadline = setTimeout(() => controller.abort(), timeout)
    let result: Result
    try {
      if (this.#decide && choices.length) {
        const aborted = new Promise<undefined>(resolve => {
          signal.addEventListener('abort', () => resolve(undefined), { once: true })
        })
        const choice = await Promise.race([this.#decide(context, structuredClone(choices), signal), aborted])
        const selected = typeof choice === 'string' ? choices.find(c => c.candidateId === choice)
          : typeof choice === 'number' && Number.isInteger(choice) ? choices[choice] : undefined
        result = signal.aborted ? 'timeout' : selected ?? 'invalid'
      } else {
        result = choices[0] ?? 'invalid'
      }
    } catch {
      result = signal.aborted ? 'timeout' : 'error'
    } finally {
      clearTimeout(deadline)
    }
    // A slow callback can return before the event loop delivers the timeout.
    if (!this.#stopped) this.#memory.atomic(now =>
      this.#finish(job, now >= work.deadline ? 'timeout' : result, now))
  }

  // Wake only after commit. Aborting an obsolete local request is an optimization;
  // version + claim checks also guard against remote cancellation and process loss.
  wake() {
    if (this.#stopped) return
    clearTimeout(this.#timer)
    try {
      for (const [job, active] of this.#active) {
        if (!this.#memory.jobs.owns(job)) active.controller.abort()
      }
      while (this.#active.size < parallelism) {
        const next = this.#memory.atomic(now => this.#take(now))
        if (next === undefined) return
        if (typeof next === 'number') {
          this.#timer = setTimeout(() => this.wake(), next).unref()
          return
        }
        const controller = new AbortController()
        const done = Promise.resolve().then(() => this.#run(next, controller))
          .catch(() => console.error('规划结果未能持久化，将在租约到期后恢复'))
          .finally(() => {
            this.#active.delete(next.job)
            this.wake()
          })
        this.#active.set(next.job, { controller, done })
      }
    } catch {
      console.error('暂时无法读取规划队列，稍后重试')
      this.#timer = setTimeout(() => this.wake(), 1000).unref()
    }
  }

  async settle() {
    while (this.#active.size) await Promise.all([...this.#active.values()].map(a => a.done))
  }

  stop() {
    this.#stopped = true
    clearTimeout(this.#timer)
    for (const [job, active] of this.#active) {
      active.controller.abort()
      this.#memory.atomic(now => this.#memory.jobs.release(job, now, true))
    }
  }
}
