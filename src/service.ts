import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { assertAction, type Action, type Review } from './actions.ts'
import {
  assertRole, change, demand, Fault, fields, identifier, reviewNote, type Actor
} from './commands.ts'
import { transaction } from './database.ts'
import { Ledger, type RecordState, type Task } from './ledger.ts'
import { catalog, plan, type Demand, type Path } from './planner.ts'

export { Fault, type Actor, type Task }

const reviewOutcomes = {
  approve: ['awaiting_confirmation', '商家已批准报价，提交时将重新核验库存。', '批准本版报价'],
  reject: ['declined', '商家已拒绝本次请求。', '拒绝本版报价'],
  'request-revision': ['needs_revision', '请调整数量、总预算或交期，重新提交需求。', '要求重新报价']
} as const

function conflict(message: string): never {
  throw new Fault(409, 'INVALID_STATE', message)
}

export class Merchant {
  readonly #ledger: Ledger
  readonly #clock: () => number

  constructor(db: DatabaseSync, clock: () => number = Date.now) {
    this.#ledger = new Ledger(db)
    this.#clock = clock
  }

  catalog() {
    return catalog(this.#ledger.stock())
  }

  room(actor: Actor, roomId: string) {
    assertRole(actor, 'buyer')
    return transaction(this.#ledger.db, () => {
      const now = this.#clock()
      const room = this.#ledger.room(actor, roomId, now)
      return { ...room, tasks: this.#ledger.list(actor, now, roomId) }
    }, 'read')
  }

  list(actor: Actor) {
    return transaction(this.#ledger.db, () => this.#ledger.list(actor, this.#clock()), 'read')
  }

  get(actor: Actor, taskId: string) {
    return transaction(this.#ledger.db, () => {
      return this.#ledger.view(actor, this.#ledger.load(actor, taskId, this.#clock()))
    }, 'read')
  }

  // Receipts point to the business record. A retry gets its current authorized view,
  // even if the quote has since expired or another request has completed the order.
  #write<T>(actor: Actor, action: string, requestId: string, args: object,
            run: (now: number) => string, read: (id: string, now: number) => T) {
    const db = this.#ledger.db
    const key = [actor.role, actor.id, action, requestId]
    const fingerprint = JSON.stringify(args)
    return transaction(db, () => {
      const now = this.#clock()
      const receipt = db.prepare(`
        SELECT fingerprint, target FROM receipts WHERE role=? AND actor=? AND action=? AND request_id=?
      `).get(...key)
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) {
          throw new Fault(409, 'IDEMPOTENCY_CONFLICT', '同一请求标识已用于不同参数')
        }
        return read(receipt.target as string, now)
      }
      const id = run(now)
      db.prepare('INSERT INTO receipts VALUES (?, ?, ?, ?, ?, ?)').run(...key, fingerprint, id)
      return read(id, now)
    })
  }

  open(actor: Actor, input: unknown) {
    assertRole(actor, 'buyer')
    const requestId = identifier(fields(input).requestId, 'requestId')
    return this.#write(actor, 'open', requestId, {},
      now => this.#ledger.createRoom(actor, now),
      (id, now) => this.#ledger.room(actor, id, now))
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
    return this.#write(actor, 'start', requestId, { path, roomId, terms }, now => {
      const room = roomId ? this.#ledger.room(actor, roomId, now).id : this.#ledger.createRoom(actor, now)
      const id = randomUUID()
      this.#propose(id, room, 1, terms, path, now)
      this.#ledger.event(id, 1, 'start', path === 'standard' ? '提交标准询价' : '直接委派商家',
        actor, requestId, new Date(now).toISOString())
      return id
    }, (id, now) => this.#ledger.view(actor, this.#ledger.load(actor, id, now)))
  }

  #propose(id: string, roomId: string, version: number, terms: Demand, path: Path, now: number) {
    this.#ledger.saveProposal(id, roomId, version, {
      demand: terms, path, plan: plan(terms, path, this.#ledger.stock()),
      expiresAt: new Date(now + 15 * 60_000).toISOString()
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

    return this.#write(actor, action, requestId, { id, version, terms, note }, now => {
      const ledger = this.#ledger
      const current = ledger.load(actor, id, now)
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
          ledger.event(id, version + 1, action, action === 'delegate' ? '委派商家协商' : '更新需求并重新询价',
            actor, requestId, at)
          break
        }
        case 'cancel':
          ledger.transition(id, 'cancelled', '用户已取消任务。', at)
          ledger.event(id, version, action, '取消任务', actor, requestId, at)
          break
        case 'confirm':
          this.#commit(actor, current, requestId, at)
          break
        default: {
          const [next, reason, label] = reviewOutcomes[action]
          ledger.transition(id, next, reason, at)
          ledger.event(id, version, action, label, actor, requestId, at, note)
        }
      }
      return id
    }, (taskId, now) => this.#ledger.view(actor, this.#ledger.load(actor, taskId, now)))
  }

  #commit(actor: Actor, current: RecordState, requestId: string, at: string) {
    const { proposal, id, version } = current
    const { offer } = proposal.plan
    if (!offer) conflict('当前版本没有可确认的有效报价')

    const ledger = this.#ledger
    const check = plan(proposal.demand, proposal.path, ledger.stock())
    ledger.event(id, version, 'confirm', '确认本版报价', actor, requestId, at)
    if (check.status === 'unavailable') {
      ledger.transition(id, 'unavailable', check.reason, at)
      ledger.event(id, version, 'unavailable', '库存不足，未生成订单', actor, requestId, at)
      return
    }
    if (check.offer?.days !== offer.days || check.offer.total !== offer.total ||
        check.status !== proposal.plan.status) conflict('报价条件已变化，请重新询价')
    if (check.status === 'awaiting_approval') {
      const approval = ledger.db.prepare(`
        SELECT 1 FROM events WHERE task_id=? AND version=? AND type='approve'
      `).get(id, version)
      if (!approval) conflict('缺少当前版本的商家审批')
    }
    if (!ledger.placeOrder(current, at)) conflict('库存已变化，请重新询价')
    ledger.transition(id, 'completed', '模拟订单已生效。', at)
    ledger.event(id, version, 'ordered', '生成模拟订单', actor, requestId, at)
  }
}
