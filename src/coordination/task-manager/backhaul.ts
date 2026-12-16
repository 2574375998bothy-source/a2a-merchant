import { randomUUID } from 'node:crypto'
import {
  Fault, fields, identifier, type Actor, type BackhaulProposal, type BackhaulTask, type BackhaulTerms
} from '../../contracts.ts'
import {
  assessBackhaul, backhaulRun, isBackhaulTerms, validateBackhaulQuote, type FleetPricing, type BackhaulPricing
} from '../../execution/capability-engine/index.ts'
import { proposeBackhaul, type BackhaulAgent } from '../../execution/merchant-agent/index.ts'
import { reviewNote } from '../../execution/human-approver/index.ts'
import type { BackhaulBookings } from '../../resource/protected-business-resources/index.ts'
import type { MemoryLogs } from '../../resource/memory-logs/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'
import { assertAction } from '../../security-governance/policy-enforcement/index.ts'
import { SessionRoom } from '../session-room/index.ts'
import { backhaulView, buildBackhaulHistory } from '../shared-context/index.ts'
import { backhaulPlanner, candidateIds, type BackhaulPlanningOptions } from './backhaul-planner.ts'
import { change } from './inputs.ts'

function termsOf(input: Record<string, unknown>): BackhaulTerms {
  const { dock, driverAssist, bidCents } = input
  const terms = { dock, driverAssist, bidCents }
  if (!isBackhaulTerms(terms)) {
    throw new Fault(400, 'INVALID_INPUT', '须提供月台条件和司机协助选项，出价为正整数美分')
  }
  return terms
}

const labels = {
  start: '询问回程运价', revise: '调整条件，重新报价', confirm: '接受本版条款并预订',
  approve: '批准本版回程报价', reject: '拒绝本次运输', 'request-revision': '请修改条件', cancel: '取消询价'
}

export class BackhaulManager {
  readonly #memory: MemoryLogs<BackhaulProposal>
  readonly #rooms: SessionRoom
  readonly #bookings: BackhaulBookings
  readonly #data: BackhaulPricing
  readonly #fleet: FleetPricing
  readonly #agent: BackhaulAgent
  readonly #planner?: ReturnType<typeof backhaulPlanner>

  constructor(memory: MemoryLogs<BackhaulProposal>, bookings: BackhaulBookings,
              data: BackhaulPricing, fleet: FleetPricing, agent: BackhaulAgent = 'mock', planning?: BackhaulPlanningOptions) {
    this.#memory = memory
    this.#rooms = new SessionRoom(memory)
    this.#bookings = bookings
    this.#data = data
    this.#fleet = fleet
    this.#agent = agent
    if (planning && agent !== 'rules') {
      this.#planner = backhaulPlanner(memory, this.#rooms, (terms, expiry) => this.#assess(terms, expiry), agent, planning)
      this.#planner.wake()
    }
  }

  async settle() { await this.#planner?.settle() }

  stop() { this.#planner?.stop() }

  #assess(terms: BackhaulTerms, expiresAt: string) {
    const runId = this.#data.scenario?.runId ?? backhaulRun
    return assessBackhaul(this.#data, this.#fleet, terms, this.#bookings.available(runId), expiresAt)
  }

  #history(actor: Actor, id: string, version: number) {
    return buildBackhaulHistory(this.#memory.backhaulHistory(actor, id, version))
  }

  #quote(actor: Actor, id: string, roomId: string, version: number, terms: BackhaulTerms,
         expiresAt: string, now: number) {
    const assessment = this.#assess(terms, expiresAt)
    const at = new Date(now).toISOString()
    this.#memory.jobs.remove(id)
    if (this.#planner && !assessment.blockedBy) {
      this.#memory.saveProposal(id, roomId, version, {
        terms, expiresAt, pendingCandidateIds: candidateIds(assessment),
        plan: { status: 'planning', reason: '车队正在评估回程方案。', internal: assessment.plan.internal }
      }, at)
      this.#memory.jobs.enqueue(id, version, now)
    } else {
      const plan = proposeBackhaul(assessment, this.#agent, version, this.#history(actor, id, version))
      this.#memory.saveProposal(id, roomId, version, { terms, expiresAt, plan }, at)
    }
  }

  #record(actor: Actor, id: string, now: number) {
    const record = this.#memory.task(actor, id)
    const roomState = this.#rooms.state(record.roomId, now)
    if (!['completed', 'cancelled', 'declined'].includes(record.status) &&
        (roomState !== 'active' || !(Date.parse(record.proposal.expiresAt) > now))) {
      record.status = 'expired'
      record.reason = roomState === 'active' ? '报价失效，请重新询价' : '会话已结束，历史记录仅供查阅。'
    }
    return { record, roomState }
  }

  #read(actor: Actor, id: string, now: number): BackhaulTask {
    const { record, roomState } = this.#record(actor, id, now)
    return backhaulView(actor, record, this.#memory.events(actor, record), this.#bookings.find(id),
      this.#history(actor, id, record.version), roomState !== 'active')
  }

  get(actor: Actor, id: string) {
    return this.#memory.read(now => this.#read(actor, id, now))
  }

  list(actor: Actor) {
    return this.#memory.read(now => this.#memory.taskIds(actor).map(id => this.#read(actor, id, now)))
  }

  execute(actor: Actor, input: unknown, id?: string, contextId?: string) {
    const data = fields(input)
    const requestId = identifier(data.requestId, 'requestId')
    const action = data.action
    if (action !== 'start' && action !== 'revise' && action !== 'confirm' && action !== 'cancel' &&
        action !== 'approve' && action !== 'reject' && action !== 'request-revision') {
      throw new Fault(400, 'INVALID_INPUT', '未知回程操作')
    }
    const isReview = action === 'approve' || action === 'reject' || action === 'request-revision'
    assertRole(actor, isReview ? 'merchant' : 'buyer')
    const allowed = ['requestId', 'action']
    if (action !== 'start') allowed.push('version')
    if (action === 'start' || action === 'revise') allowed.push('dock', 'driverAssist', 'bidCents')
    if (isReview) allowed.push('note')
    if ((action === 'start') !== (id === undefined) || Object.keys(data).some(k => !allowed.includes(k))) {
      throw new Fault(400, 'INVALID_INPUT', '任务标识或参数与操作不匹配')
    }
    const version = action === 'start' ? 0 : change(data).version
    const terms = action === 'start' || action === 'revise' ? termsOf(data) : undefined
    const note = isReview ? reviewNote(data.note) : undefined
    const result = this.#memory.write(actor, action, requestId, { id, contextId, version, terms, note }, now => {
      const at = new Date(now).toISOString()
      const taskId = id ?? randomUUID()
      const { record: current, roomState } = id === undefined ? {} : this.#record(actor, id, now)
      if (current && action !== 'start') {
        if (contextId !== undefined && current.roomId !== contextId) {
          throw new Fault(400, 'INVALID_INPUT', '会话与任务不符')
        }
        if (current.version !== version) throw new Fault(409, 'STALE_VERSION', '请核对最新报价')
        if (current.status === 'completed' && action === 'confirm') return taskId
        assertAction(actor, current.status, action, current.proposal.plan.offer?.maxCents)
        // An expired quote still allows revision and cancellation, but only in an active room.
        if (roomState !== 'active') {
          throw new Fault(410, roomState === 'closed' ? 'ROOM_CLOSED' : 'ROOM_EXPIRED', '会话已结束，请新建会话')
        }
      }
      if (terms) {
        const existing = current?.roomId ?? contextId
        const room = existing ? this.#rooms.resume(actor, existing, now) : this.#rooms.create(actor, now)
        const roomId = room.id
        const minutes = this.#data.scenario?.quoteValidMinutes ?? 15
        const expiresAt = new Date(Math.min(now + minutes * 60_000, Date.parse(room.expiresAt))).toISOString()
        this.#quote(actor, taskId, roomId, version + 1, terms, expiresAt, now)
      } else if (action === 'confirm' || action === 'approve') {
        const offer = current?.proposal.plan.offer
        if (!current || !offer || !this.#bookings.available(offer.runId)) {
          throw new Fault(409, 'RUN_TAKEN', '该回程班次不可用')
        }
        const { proposal } = current
        const fresh = assessBackhaul(this.#data, this.#fleet, proposal.terms, true, proposal.expiresAt)
        const candidateId = validateBackhaulQuote(proposal, fresh)
        if (!this.#memory.matchesSelection(taskId, version, candidateId)) {
          throw new Fault(409, 'REQUOTE_REQUIRED', '本版报价与原候选不符，请重新询价')
        }
        if (action === 'confirm') {
          if (!this.#memory.hasApproval(taskId, version, candidateId)) {
            throw new Fault(409, 'MISSING_APPROVAL', '当前版本未批准')
          }
          this.#bookings.book(taskId, version, offer.runId, at)
          this.#memory.transition(taskId, 'completed', '模拟预订完成，最终费用按等候记录结算。', at)
        } else {
          this.#memory.transition(taskId, 'awaiting_confirmation', '本版已批准，等待货主确认。', at)
        }
      } else {
        if (action === 'cancel') this.#memory.jobs.remove(taskId)
        const status = action === 'cancel' ? 'cancelled' : action === 'reject' ? 'declined' : 'needs_revision'
        this.#memory.transition(taskId, status, labels[action], at)
      }
      this.#memory.event(taskId, version + (terms ? 1 : 0), auditEntry(action, labels[action], actor, requestId, at, note))
      return taskId
    }, (target, now) => this.#read(actor, target, now))
    this.#planner?.wake()
    return result
  }
}
