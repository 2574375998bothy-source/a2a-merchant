import type { Claim, MemoryLogs } from '../../resource/memory-logs/index.ts'

export type TimedWork = { job: Claim; timeout: number; deadline: number }
export type PlanningResult<R> = { ok: true; value: R } | { ok: false; reason: 'timeout' | 'error' }
type Queue = Pick<MemoryLogs, 'jobs' | 'atomic'>
const parallelism = 4

export function planningLimits(options: { timeoutMs?: number; maxAttempts?: number }) {
  const timeout = options.timeoutMs ?? 30_000
  const limit = options.maxAttempts ?? 2
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 900_000 ||
      !Number.isInteger(limit) || limit < 1 || limit > 5) {
    throw new RangeError('Invalid planning timeout or attempt limit')
  }
  return { timeout, limit }
}

// Only take and finish run inside a write transaction. Each domain planner
// validates its claim, task version, expiry and business resources there.
export class PlanningWorker<W extends TimedWork, R> {
  readonly #memory: Queue
  readonly #take: (now: number) => W | number | undefined
  readonly #decide: (work: W, signal: AbortSignal) => Promise<R>
  readonly #finish: (work: W, result: PlanningResult<R>, now: number) => void
  readonly #active = new Map<Claim, { controller: AbortController; done: Promise<void> }>()
  #stopped = false
  #timer?: NodeJS.Timeout

  constructor(memory: Queue, take: (now: number) => W | number | undefined,
              decide: (work: W, signal: AbortSignal) => Promise<R>,
              finish: (work: W, result: PlanningResult<R>, now: number) => void) {
    this.#memory = memory
    this.#take = take
    this.#decide = decide
    this.#finish = finish
  }

  async #run(work: W, controller: AbortController) {
    const { signal } = controller
    if (signal.aborted) return
    const timer = setTimeout(() => controller.abort(), work.timeout)
    const timeout = { ok: false, reason: 'timeout' } as const
    let result: PlanningResult<R>
    try {
      const aborted = new Promise<typeof timeout>(resolve => {
        signal.addEventListener('abort', () => resolve(timeout), { once: true })
      })
      const decision = this.#decide(work, signal).then(value => ({ ok: true, value } as const))
      result = await Promise.race([decision, aborted])
    } catch (error) {
      result = error instanceof Error && error.name === 'TimeoutError' ? timeout : { ok: false, reason: 'error' }
    } finally {
      clearTimeout(timer)
    }
    // A slow callback can return before the event loop delivers the timeout.
    if (!this.#stopped) this.#memory.atomic(now =>
      this.#finish(work, signal.aborted || now >= work.deadline ? timeout : result, now))
  }

  // Wake only after commit. Abort obsolete local requests promptly. The token
  // check in the planner also covers remote cancellation and process loss.
  wake() {
    if (this.#stopped) return
    clearTimeout(this.#timer)
    try {
      for (const [job, active] of this.#active) {
        if (!this.#memory.jobs.owns(job)) active.controller.abort()
      }
      while (!this.#stopped && this.#active.size < parallelism) {
        const next = this.#memory.atomic(this.#take)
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
    if (this.#stopped) return
    this.#stopped = true
    clearTimeout(this.#timer)
    for (const [job, active] of this.#active) {
      active.controller.abort()
      this.#memory.atomic(now => this.#memory.jobs.release(job, now, true))
    }
  }
}
