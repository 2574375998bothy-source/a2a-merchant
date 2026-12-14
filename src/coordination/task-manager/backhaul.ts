import { randomUUID } from 'node:crypto'
import {
  Fault, fields, identifier, type Actor, type BackhaulProposal, type BackhaulTask, type BackhaulTerms
} from '../../contracts.ts'
import { backhaulRun, backhaulPlan, type FleetPolicy } from '../../execution/capability-engine/index.ts'
import { reviewNote } from '../../execution/human-approver/index.ts'
import type { BackhaulData } from '../../resource/open-resources/index.ts'
import type { BackhaulBookings } from '../../resource/protected-business-resources/index.ts'
import type { MemoryLogs } from '../../resource/memory-logs/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'
import { assertAction } from '../../security-governance/policy-enforcement/index.ts'
import { SessionRoom } from '../session-room/index.ts'
import { backhaulView } from '../shared-context/index.ts'
import { change } from './inputs.ts'

function termsOf(input: Record<string, unknown>): BackhaulTerms {
  const { dock, driverAssist, bidCents } = input
  if ((dock !== 'flexible' && dock !== 'reserved' && dock !== 'guaranteed') ||
      typeof driverAssist !== 'boolean' || (bidCents !== undefined &&
      (typeof bidCents !== 'number' || !Number.isSafeInteger(bidCents) || bidCents <= 0))) {
    throw new Fault(400, 'INVALID_INPUT', '须提供月台条件和司机协助选项，出价为正整数美分')
  }
  return { dock, driverAssist, bidCents }
}

const labels = {
  start: '询问回程运价', revise: '调整条件，重新报价', confirm: '接受本版条款并预订',
  approve: '批准本版回程报价', reject: '拒绝本次运输', 'request-revision': '请修改条件', cancel: '取消询价'
}

export class BackhaulManager {
  readonly #memory: MemoryLogs<BackhaulProposal>
  readonly #rooms: SessionRoom
  readonly #bookings: BackhaulBookings
  readonly #data: BackhaulData
  readonly #fleet: FleetPolicy

  constructor(memory: MemoryLogs<BackhaulProposal>, bookings: BackhaulBookings,
              data: BackhaulData, fleet: FleetPolicy) {
    this.#memory = memory
    this.#rooms = new SessionRoom(memory)
    this.#bookings = bookings
    this.#data = data
    this.#fleet = fleet
  }

  #read(actor: Actor, id: string, now: number): BackhaulTask {
    const record = this.#memory.task(actor, id)
    if (!['completed', 'cancelled', 'declined'].includes(record.status) &&
        (Date.parse(record.proposal.expiresAt) <= now || this.#rooms.state(record.roomId, now) !== 'active')) {
      record.status = 'expired'
      record.reason = '报价失效，请重新询价'
    }
    return backhaulView(actor, record, this.#memory.events(actor, record), this.#bookings.find(id))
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
    return this.#memory.write(actor, action, requestId, { id, contextId, version, terms, note }, now => {
      const at = new Date(now).toISOString()
      const taskId = id ?? randomUUID()
      const current = id === undefined ? undefined : this.#read(actor, id, now)
      if (current && action !== 'start') {
        if (contextId !== undefined && current.roomId !== contextId) {
          throw new Fault(400, 'INVALID_INPUT', '会话与任务不符')
        }
        if (current.version !== version) throw new Fault(409, 'STALE_VERSION', '请核对最新报价')
        if (current.status === 'completed' && action === 'confirm') return taskId
        assertAction(actor, current.status, action, current.offer?.maxCents)
      }
      if (terms) {
        const existing = current?.roomId ?? contextId
        const room = existing ? this.#rooms.resume(actor, existing, now) : this.#rooms.create(actor, now)
        const roomId = room.id
        const plan = backhaulPlan(this.#data, this.#fleet, terms, this.#bookings.available(backhaulRun))
        const expiresAt = new Date(Math.min(now + 15 * 60_000, Date.parse(room.expiresAt))).toISOString()
        this.#memory.saveProposal(taskId, roomId, version + 1, { terms, plan, expiresAt }, at)
      } else if (action === 'confirm' || action === 'approve') {
        const offer = current?.offer
        if (!offer || !this.#bookings.available(offer.runId)) {
          throw new Fault(409, 'RUN_TAKEN', '该回程班次不可用')
        }
        const fresh = backhaulPlan(this.#data, this.#fleet, current.terms, true)
        if (JSON.stringify(fresh.offer) !== JSON.stringify(offer)) {
          throw new Fault(409, 'REQUOTE_REQUIRED', '运力或计价条件已更新，请重新询价')
        }
        if (action === 'confirm') {
          // This profile verifies the run and the full offer above, without a product candidate.
          if (!this.#memory.hasApproval(taskId, version, null)) {
            throw new Fault(409, 'MISSING_APPROVAL', '当前版本未批准')
          }
          this.#bookings.book(taskId, version, offer.runId, at)
          this.#memory.transition(taskId, 'completed', '模拟预订完成，最终费用按等候记录结算。', at)
        } else {
          this.#memory.transition(taskId, 'awaiting_confirmation', '本版已批准，等待货主确认。', at)
        }
      } else {
        const status = action === 'cancel' ? 'cancelled' : action === 'reject' ? 'declined' : 'needs_revision'
        this.#memory.transition(taskId, status, labels[action], at)
      }
      this.#memory.event(taskId, version + (terms ? 1 : 0), auditEntry(action, labels[action], actor, requestId, at, note))
      return taskId
    }, (target, now) => this.#read(actor, target, now))
  }
}
