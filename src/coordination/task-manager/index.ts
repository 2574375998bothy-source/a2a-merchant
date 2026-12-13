import { randomUUID } from 'node:crypto'
import {
  Fault, fields, identifier, type Action, type Actor, type Demand, type Path,
  type RecordState, type Review, type Task
} from '../../contracts.ts'
import { commitOrder } from '../../execution/capability-engine/index.ts'
import { reviewNote, reviewOutcomes } from '../../execution/human-approver/index.ts'
import type { MemoryLogs } from '../../resource/memory-logs/index.ts'
import { catalog } from '../../resource/open-resources/index.ts'
import type { BusinessResources } from '../../resource/protected-business-resources/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'
import { assertAction } from '../../security-governance/policy-enforcement/index.ts'
import { SessionRoom } from '../session-room/index.ts'
import { taskView } from '../shared-context/index.ts'
import { change, demand } from './inputs.ts'
import { plan } from './quotes.ts'

const quoteLifetime = 15 * 60_000

export class TaskManager {
  readonly #memory: MemoryLogs
  readonly #business: BusinessResources
  readonly #rooms: SessionRoom

  constructor(memory: MemoryLogs, business: BusinessResources) {
    this.#memory = memory
    this.#business = business
    this.#rooms = new SessionRoom(memory)
  }

  catalog() {
    return catalog(this.#business.stock())
  }

  #record(actor: Actor, id: string, now: number): RecordState {
    const task = this.#memory.task(actor, id)
    if ((task.status === 'awaiting_approval' || task.status === 'awaiting_confirmation')
        && Date.parse(task.proposal.expiresAt) <= now) {
      task.status = 'expired'
      task.reason = '报价已过期，请重新询价。'
    }
    return { ...task, orderId: this.#business.orderId(id) }
  }

  #view(actor: Actor, id: string, now: number) {
    const record = this.#record(actor, id, now)
    return taskView(actor, record, this.#memory.events(actor, record))
  }

  #list(actor: Actor, now: number, roomId?: string) {
    return this.#memory.taskIds(actor, roomId).map(id => this.#view(actor, id, now))
  }

  room(actor: Actor, roomId: string) {
    return this.#memory.read(now => {
      const room = this.#rooms.resume(actor, roomId, now)
      return { ...room, tasks: this.#list(actor, now, roomId) }
    })
  }

  list(actor: Actor) {
    return this.#memory.read(now => this.#list(actor, now))
  }

  get(actor: Actor, taskId: string) {
    return this.#memory.read(now => this.#view(actor, taskId, now))
  }

  open(actor: Actor, input: unknown) {
    assertRole(actor, 'buyer')
    const requestId = identifier(fields(input).requestId, 'requestId')
    return this.#memory.write(actor, 'open', requestId, {},
      now => this.#rooms.create(actor, now).id,
      (id, now) => this.#rooms.resume(actor, id, now))
  }

  start(actor: Actor, input: unknown, path: Path): Task {
    assertRole(actor, 'buyer')
    if (path !== 'standard' && path !== 'delegated') {
      throw new Fault(400, 'INVALID_PATH', '请选择标准办理或委派')
    }
    const data = fields(input)
    const requestId = identifier(data.requestId, 'requestId')
    const roomId = data.roomId === undefined && path === 'delegated'
      ? undefined : identifier(data.roomId, 'roomId')
    const terms = demand(data)
    return this.#memory.write(actor, 'start', requestId, { path, roomId, terms }, now => {
      const room = roomId ? this.#rooms.resume(actor, roomId, now) : this.#rooms.create(actor, now)
      const id = randomUUID()
      this.#propose(id, room.id, 1, terms, path, now)
      const label = path === 'standard' ? '提交标准询价' : '直接委派商家'
      this.#memory.event(id, 1, auditEntry('start', label, actor, requestId, new Date(now).toISOString()))
      return id
    }, (id, now) => this.#view(actor, id, now))
  }

  #propose(id: string, roomId: string, version: number, terms: Demand, path: Path, now: number) {
    this.#memory.saveProposal(id, roomId, version, {
      demand: terms, path, plan: plan(terms, path, this.#business.stock()),
      expiresAt: new Date(now + quoteLifetime).toISOString()
    }, new Date(now).toISOString())
  }

  delegate(actor: Actor, id: string, input: unknown) {
    return this.#change(actor, id, input, 'delegate')
  }

  revise(actor: Actor, id: string, input: unknown) {
    return this.#change(actor, id, input, 'revise')
  }

  confirm(actor: Actor, id: string, input: unknown) {
    return this.#change(actor, id, input, 'confirm')
  }

  cancel(actor: Actor, id: string, input: unknown) {
    return this.#change(actor, id, input, 'cancel')
  }

  review(actor: Actor, id: string, input: unknown, action: Review) {
    assertRole(actor, 'merchant')
    return this.#change(actor, id, input, action)
  }

  #change(actor: Actor, id: string, input: unknown, action: Action): Task {
    const review = Object.hasOwn(reviewOutcomes, action)
    assertRole(actor, review ? 'merchant' : 'buyer')
    const data = fields(input)
    const { requestId, version } = change(data)
    const terms = action === 'revise' ? demand(data) : undefined
    const note = review ? reviewNote(data.note) : undefined

    return this.#memory.write(actor, action, requestId, { id, version, terms, note }, now => {
      const current = this.#record(actor, id, now)
      if (version !== current.version) {
        throw new Fault(409, 'STALE_VERSION', '方案已更新，请刷新后核对新版本')
      }
      const { status, proposal } = current
      if (status === 'completed' && action === 'confirm') return id
      assertAction(actor, status, action, proposal.plan.offer?.total)

      const at = new Date(now).toISOString()
      switch (action) {
        case 'delegate':
        case 'revise': {
          const path = action === 'delegate' ? 'delegated' : proposal.path
          this.#propose(id, current.roomId, version + 1, terms ?? proposal.demand, path, now)
          const label = action === 'delegate' ? '委派商家协商' : '更新需求并重新询价'
          this.#memory.event(id, version + 1, auditEntry(action, label, actor, requestId, at))
          break
        }
        case 'cancel':
          this.#memory.transition(id, 'cancelled', '用户已取消任务。', at)
          this.#memory.event(id, version, auditEntry(action, '取消任务', actor, requestId, at))
          break
        case 'confirm': {
          this.#memory.event(id, version, auditEntry(action, '确认本版报价', actor, requestId, at))
          const outcome = commitOrder(current, at, {
            stock: () => this.#business.stock(),
            hasApproval: (taskId, revision) => this.#memory.hasApproval(taskId, revision),
            placeOrder: (record, time) => this.#business.placeOrder(record, time)
          })
          this.#memory.transition(id, outcome.status, outcome.reason, at)
          this.#memory.event(id, version, auditEntry(outcome.type, outcome.label, actor, requestId, at))
          break
        }
        default: {
          const [next, reason, label] = reviewOutcomes[action]
          this.#memory.transition(id, next, reason, at)
          this.#memory.event(id, version, auditEntry(action, label, actor, requestId, at, note))
        }
      }
      return id
    }, (taskId, now) => this.#view(actor, taskId, now))
  }
}

// Gateway adapters consume only the public command and query surface.
export type Merchant = Pick<TaskManager, keyof TaskManager>

export { FreshTaskManager, type FreshMerchant } from './freshlink.ts'
