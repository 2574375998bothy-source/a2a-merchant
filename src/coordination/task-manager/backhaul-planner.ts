import { isDeepStrictEqual } from 'node:util'
import { Fault, type BackhaulProposal, type BackhaulTerms } from '../../contracts.ts'
import type { BackhaulAssessment } from '../../execution/capability-engine/index.ts'
import {
  backhaulModelInput, mockProvider, resolveBackhaul, type BackhaulModelInput, type BackhaulProvider
} from '../../execution/merchant-agent/index.ts'
import type { Claim, MemoryLogs } from '../../resource/memory-logs/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import type { SessionRoom } from '../session-room/index.ts'
import { buildBackhaulHistory } from '../shared-context/index.ts'
import { planningLimits, PlanningWorker, type PlanningResult, type TimedWork } from './worker.ts'

export type BackhaulPlanningOptions = {
  decide?: (input: BackhaulModelInput, signal: AbortSignal) => Promise<string>
  timeoutMs?: number
  maxAttempts?: number
}

type Work = TimedWork & { input: BackhaulModelInput; candidateIds: string[]; expiresAt: string }
type Assess = (terms: BackhaulTerms, expiresAt: string) => BackhaulAssessment
const worker = { role: 'merchant', id: 'planner' } as const

export function candidateIds(assessment: BackhaulAssessment) {
  return assessment.candidates.map(c => c.selection.candidateId).sort()
}

// Freeze the choice set at submission, including conditional offers. A changed
// run or fee schedule may invalidate it while waiting, including across restarts.
export function backhaulPlanner(store: MemoryLogs<BackhaulProposal>, rooms: SessionRoom,
                                assess: Assess, agent: 'mock' | BackhaulProvider,
                                options: BackhaulPlanningOptions) {
  const { timeout, limit } = planningLimits(options)
  const provider = agent === 'mock' ? mockProvider : agent
  const decide = options.decide ?? (async input => provider.decide(input))

  function log(job: Claim, at: string, event: string, label: string) {
    store.event(job.id, job.version, auditEntry('planning_' + event, label, worker, job.token, at))
  }

  function stopJob(job: Claim, at: string, status: 'expired' | 'planning_failed') {
    const message = status === 'expired' ? '报价失效，请重新询价' : '计价条件已变化，请重新询价'
    store.transition(job.id, status, message, at)
    log(job, at, status === 'expired' ? 'expired' : 'stale', message)
    store.jobs.remove(job.id)
  }

  function publish(job: Claim, at: string, proposal: BackhaulProposal, plan: BackhaulProposal['plan']) {
    const { terms, expiresAt } = proposal
    store.jobs.publish(job.id, job.version, JSON.stringify({ terms, expiresAt, plan }))
    store.transition(job.id, plan.status, plan.reason, at)
    log(job, at, 'finished', plan.offer ? '已复核并生成回程报价' : plan.reason)
    store.jobs.remove(job.id)
  }

  function recheck(job: Claim, now: number, work?: Work) {
    if (!store.jobs.owns(job)) return
    const task = store.task(worker, job.id)
    if (task.version !== job.version || task.status !== 'planning') {
      store.jobs.remove(job.id)
      return
    }
    const at = new Date(now).toISOString()
    const { proposal } = task
    if (!(Date.parse(proposal.expiresAt) > now) || rooms.state(task.roomId, now) !== 'active') {
      return stopJob(job, at, 'expired')
    }
    let live: BackhaulAssessment
    try {
      live = assess(proposal.terms, proposal.expiresAt)
    } catch (error) {
      if (error instanceof Fault && error.code === 'REQUOTE_REQUIRED') return stopJob(job, at, 'planning_failed')
      throw error
    }
    if (live.blockedBy) return publish(job, at, proposal, resolveBackhaul(live, 'rules'))
    const ids = candidateIds(live)
    if (!isDeepStrictEqual(ids, proposal.pendingCandidateIds) ||
        (work && (!isDeepStrictEqual(ids, work.candidateIds) || proposal.expiresAt !== work.expiresAt))) {
      return stopJob(job, at, 'planning_failed')
    }
    return { at, proposal, live, ids }
  }

  function take(now: number): Work | number | undefined {
    for (;;) {
      const next = store.jobs.next()
      if (!next) return
      if (next.availableAt > now) return next.availableAt - now
      const job = store.jobs.claim(next, now + timeout + 1000)
      const current = recheck(job, now)
      if (!current) continue
      const { at, proposal, live, ids } = current
      if (job.attempts > limit) {
        publish(job, at, proposal, resolveBackhaul(live, { failure: 'provider_error' }))
        continue
      }
      const history = buildBackhaulHistory(store.backhaulHistory(worker, job.id, job.version))
      const input = backhaulModelInput(live, job.version, history)
      const deadline = Math.min(now + timeout, Date.parse(proposal.expiresAt))
      log(job, at, 'started', '开始评估回程方案 · 第 ' + job.attempts + ' 次')
      return { job, deadline, timeout: deadline - now, input, candidateIds: ids, expiresAt: proposal.expiresAt }
    }
  }

  function finish(work: Work, result: PlanningResult<string>, now: number) {
    const { job } = work
    const current = recheck(job, now, work)
    if (!current) return
    const { at, proposal, live } = current
    if (!result.ok && job.attempts < limit) {
      log(job, at, 'retry', '评估中断，准备重试')
      store.jobs.release(job, now)
      return
    }
    const plan = resolveBackhaul(live, result.ok ? { raw: result.value }
      : { failure: result.reason === 'timeout' ? 'timeout' : 'provider_error' }, agent)
    publish(job, at, proposal, plan)
  }

  return new PlanningWorker<Work, string>(store, take, (work, signal) => decide(work.input, signal), finish)
}
