import { randomUUID } from 'node:crypto'
import {
  Fault, fields, identifier, type Action, type Actor, type Demand, type Path,
  type Review, type Task
} from '../../contracts.ts'
import { commitOrder, validateApproval } from '../../execution/capability-engine/index.ts'
import { reviewNote, reviewOutcomes } from '../../execution/human-approver/index.ts'
import type { MemoryLogs } from '../../resource/memory-logs/index.ts'
import { catalog, deliveryOptions, type ServiceOption } from '../../resource/open-resources/index.ts'
import type { BusinessResources } from '../../resource/protected-business-resources/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'
import { assertAction } from '../../security-governance/policy-enforcement/index.ts'
import { SessionRoom } from '../session-room/index.ts'
import { mergeDemand, taskView } from '../shared-context/index.ts'
import { change, demand, revision } from './inputs.ts'
import { plan } from './quotes.ts'
import { Planner, type PlanningOptions } from './planner.ts'

export type { PlanningOptions } from './planner.ts'

const quoteLifetime = 15 * 60_000
const finalStates = new Set(['cancelled', 'completed', 'declined'])

export class TaskManager {
  readonly #memory: MemoryLogs
  readonly #business: BusinessResources
  readonly #services: () => readonly ServiceOption[]
  readonly #rooms: SessionRoom
  readonly #planner?: Planner

  constructor(memory: MemoryLogs, business: BusinessResources, options?: PlanningOptions,
              services: () => readonly ServiceOption[] = deliveryOptions) {
    this.#memory = memory
    this.#business = business
    this.#services = services
    this.#rooms = new SessionRoom(memory)
    if (options) {
      this.#planner = new Planner(memory, this.#rooms, business, options, services)
      this.#planner.wake()
    }
  }

  async settle() { await this.#planner?.settle() }

  stop() { this.#planner?.stop() }

  catalog() {
    return catalog(this.#business.stock(), this.#services())
  }

  #record(actor: Actor, id: string, now: number) {
    const task = this.#memory.task(actor, id)
    const state = this.#rooms.state(task.roomId, now)
    if (state !== 'active' && !finalStates.has(task.status)) {
      task.status = 'expired'
      task.reason = '会话已结束，历史记录仅供查阅。'
    } else if (['awaiting_approval', 'awaiting_confirmation', 'planning'].includes(task.status)
        && Date.parse(task.proposal.expiresAt) <= now) {
      task.status = 'expired'
      task.reason = '报价已过期，请重新询价。'
    }
    return { record: { ...task, orderId: this.#business.orderId(id) }, state }
  }

  #view(actor: Actor, id: string, now: number) {
    const { record, state } = this.#record(actor, id, now)
    return taskView(actor, record, this.#memory.events(actor, record), state !== 'active')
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

  rooms(actor: Actor) {
    return this.#memory.read(now => this.#rooms.list(actor, now))
  }

  closeRoom(actor: Actor, roomId: string, input: unknown) {
    assertRole(actor, 'buyer')
    const requestId = identifier(fields(input).requestId, 'requestId')
    const result = this.#memory.write(actor, 'close_room', requestId, { roomId }, now => {
      this.#rooms.close(actor, roomId, now)
      const at = new Date(now).toISOString()
      for (const id of this.#memory.taskIds(actor, roomId)) {
        const task = this.#memory.task(actor, id)
        if (finalStates.has(task.status)) continue
        this.#memory.jobs.remove(id)
        this.#memory.transition(id, 'cancelled', '会话已关闭，任务已取消。', at)
        this.#memory.event(id, task.version, auditEntry('close_room', '关闭会话并取消任务', actor, requestId, at))
      }
      return roomId
    }, id => this.#rooms.inspect(actor, id))
    this.#planner?.wake()
    return result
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
    const result = this.#memory.write(actor, 'start', requestId, { path, roomId, terms }, now => {
      const room = roomId ? this.#rooms.resume(actor, roomId, now) : this.#rooms.create(actor, now)
      const id = randomUUID()
      this.#propose(id, room.id, 1, terms, path, now)
      const label = path === 'standard' ? '提交标准询价' : '直接委派商家'
      this.#memory.event(id, 1, auditEntry('start', label, actor, requestId, new Date(now).toISOString()))
      return id
    }, (id, now) => this.#view(actor, id, now))
    this.#planner?.wake()
    return result
  }

  #propose(id: string, roomId: string, version: number, terms: Demand, path: Path, now: number) {
    // Queue only delegated exceptions. Standard results need no external choice.
    const quote = plan(terms, this.#planner ? 'standard' : path, this.#business.stock(), this.#services())
    const at = new Date(now).toISOString()
    this.#memory.jobs.remove(id)
    this.#memory.saveProposal(id, roomId, version, {
      demand: terms, path, plan: quote,
      expiresAt: new Date(now + quoteLifetime).toISOString()
    }, at)
    if (this.#planner && path === 'delegated' && quote.status === 'escalation_suggested') {
      this.#memory.transition(id, 'planning', '商家正在评估可行方案。', at)
      this.#memory.jobs.enqueue(id, version, now)
    }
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
    const terms = action === 'revise' ? revision(data) : undefined
    const note = review ? reviewNote(data.note) : undefined

    const result = this.#memory.write(actor, action, requestId, { id, version, terms, note }, now => {
      const { record: current, state } = this.#record(actor, id, now)
      if (version !== current.version) {
        throw new Fault(409, 'STALE_VERSION', '方案已更新，请刷新后核对新版本')
      }
      const { status, proposal } = current
      if (status === 'completed' && action === 'confirm') return id
      if (state !== 'active') {
        throw new Fault(410, state === 'closed' ? 'ROOM_CLOSED' : 'ROOM_EXPIRED', '会话已结束，请新建会话')
      }
      assertAction(actor, status, action, proposal.plan.offer?.total)
      if (action === 'approve' || action === 'confirm') {
        const candidateId = proposal.plan.selection?.candidateId ?? null
        if (!this.#memory.matchesSelection(id, version, candidateId)) {
          throw new Fault(409, 'INVALID_STATE', '方案与原报价不一致，请重新询价')
        }
      }

      const at = new Date(now).toISOString()
      switch (action) {
        case 'delegate':
        case 'revise': {
          const path = action === 'delegate' ? 'delegated' : proposal.path
          let next = proposal.demand
          let label = action === 'delegate' ? '委派商家协商' : '更新需求并重新询价'
          if (terms && 'restoreVersion' in terms) {
            const source = terms.restoreVersion
            if (source >= version) throw new Fault(400, 'INVALID_INPUT', '请选择当前任务的历史版本')
            const prior = this.#memory.events(actor, current).find(e => e.version === source && e.demand)
            if (!prior?.demand) throw new Fault(400, 'INVALID_INPUT', '未找到该版需求')
            next = demand(prior.demand)
            label = '恢复第 ' + source + ' 版需求并重新询价'
          } else if (terms) next = mergeDemand(proposal.demand, terms)
          this.#propose(id, current.roomId, version + 1, next, path, now)
          this.#memory.event(id, version + 1, auditEntry(action, label, actor, requestId, at))
          break
        }
        case 'cancel':
          this.#memory.jobs.remove(id)
          this.#memory.transition(id, 'cancelled', '用户已取消任务。', at)
          this.#memory.event(id, version, auditEntry(action, '取消任务', actor, requestId, at))
          break
        case 'confirm': {
          this.#memory.event(id, version, auditEntry(action, '确认本版报价', actor, requestId, at))
          const outcome = commitOrder(current, at, {
            stock: () => this.#business.stock(),
            options: this.#services(),
            hasApproval: (taskId, revision, candidateId) => this.#memory.hasApproval(taskId, revision, candidateId),
            placeOrder: (record, time) => this.#business.placeOrder(record, time)
          })
          this.#memory.transition(id, outcome.status, outcome.reason, at)
          this.#memory.event(id, version, auditEntry(outcome.type, outcome.label, actor, requestId, at))
          break
        }
        default: {
          if (action === 'approve') validateApproval(proposal, this.#business.stock(), this.#services())
          const [next, reason, label] = reviewOutcomes[action]
          this.#memory.transition(id, next, reason, at)
          this.#memory.event(id, version, auditEntry(action, label, actor, requestId, at, note))
        }
      }
      return id
    }, (taskId, now) => this.#view(actor, taskId, now))
    this.#planner?.wake()
    return result
  }
}

// Gateway adapters consume only the public command and query surface.
export type Merchant = Omit<TaskManager, 'settle' | 'stop'>

export { BackhaulManager } from './backhaul.ts'
export type { BackhaulPlanningOptions } from './backhaul-planner.ts'
