import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { availableActions, type Action, type Status } from './actions.ts'
import { Fault, type Actor } from './commands.ts'
import type { Demand, Path, Plan } from './planner.ts'

export type Proposal = {
  demand: Demand
  path: Path
  plan: Plan
  expiresAt: string
}

export type RecordState = {
  id: string
  roomId: string
  version: number
  status: Status
  reason: string
  updatedAt: string
  orderId: string | null
  proposal: Proposal
}

type Event = {
  type: string
  label: string
  actor: string
  at: string
  version: number
  note?: string
  previousTerms?: { demand: Demand; offer?: Plan['offer'] }
}

export type Task = Omit<RecordState, 'proposal' | 'orderId'> & {
  path: Path
  demand: Demand
  offer?: { total: number; days: number; expiresAt: string }
  events: Event[]
  availableActions: Action[]
  orderId?: string
  internal?: Plan['internal']
}

export class Ledger {
  readonly db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.db = db
  }

  stock() {
    return this.db.prepare('SELECT stock FROM inventory').get()!.stock as number
  }

  createRoom(actor: Actor, now: number) {
    const id = randomUUID()
    this.db.prepare('INSERT INTO rooms VALUES (?, ?, ?)').run(
      id, actor.id, new Date(now + 24 * 60 * 60_000).toISOString()
    )
    return id
  }

  room(actor: Actor, id: string, now: number) {
    const room = this.db.prepare('SELECT id, expires_at AS expiresAt FROM rooms WHERE id=? AND buyer=?')
      .get(id, actor.id) as { id: string; expiresAt: string } | undefined
    if (!room) throw new Fault(404, 'ROOM_NOT_FOUND', '会话不存在')
    if (Date.parse(room.expiresAt) <= now) throw new Fault(410, 'ROOM_EXPIRED', '会话已过期，请新建会话')
    return { ...room }
  }

  list(actor: Actor, now: number, roomId?: string) {
    const rows = this.db.prepare(`
      SELECT t.id FROM tasks t JOIN rooms r ON r.id=t.room_id
      WHERE (? IS NULL OR t.room_id=?) AND (?='merchant' OR r.buyer=?)
      ORDER BY t.updated_at DESC, t.rowid DESC
    `).all(roomId ?? null, roomId ?? null, actor.role, actor.id)
    return rows.map(row => this.view(actor, this.load(actor, row.id as string, now)))
  }

  load(actor: Actor, id: string, now: number): RecordState {
    const row = this.db.prepare(`
      SELECT t.id, t.room_id AS roomId, t.version, t.status, t.reason,
             t.updated_at AS updatedAt, p.snapshot, o.id AS orderId
      FROM tasks t JOIN rooms r ON r.id=t.room_id
      JOIN proposals p ON p.task_id=t.id AND p.version=t.version
      LEFT JOIN orders o ON o.task_id=t.id
      WHERE t.id=? AND (?='merchant' OR r.buyer=?)
    `).get(id, actor.role, actor.id) as (Omit<RecordState, 'proposal'> & {snapshot: string}) | undefined
    if (!row) throw new Fault(404, 'TASK_NOT_FOUND', '任务不存在')
    const { snapshot, ...state } = row
    const proposal: Proposal = JSON.parse(snapshot)
    if ((state.status === 'awaiting_approval' || state.status === 'awaiting_confirmation')
        && Date.parse(proposal.expiresAt) <= now) {
      state.status = 'expired'
      state.reason = '报价已过期，请重新询价。'
    }
    return { ...state, proposal }
  }

  view(actor: Actor, record: RecordState): Task {
    const { proposal, orderId, ...state } = record
    const { demand, path, plan, expiresAt } = proposal
    const merchant = actor.role === 'merchant'
    const events = this.db.prepare(`
      SELECT e.type, e.label, e.actor, e.at, e.version, e.note, p.snapshot
      FROM events e LEFT JOIN proposals p
        ON p.task_id=e.task_id AND p.version=e.version AND e.version < ?
        AND e.type IN ('start', 'delegate', 'revise') AND ?='merchant'
      WHERE e.task_id=? ORDER BY e.seq
    `).all(state.version, actor.role, state.id).map(row => {
      const { note, snapshot } = row
      const event: Event = {
        type: String(row.type), label: String(row.label), actor: String(row.actor),
        at: String(row.at), version: Number(row.version)
      }
      if (merchant && typeof note === 'string') event.note = note
      if (merchant && typeof snapshot === 'string') {
        const previous: Proposal = JSON.parse(snapshot)
        event.previousTerms = { demand: previous.demand, offer: previous.plan.offer }
      }
      return event
    })
    const visible = merchant || state.status === 'awaiting_confirmation' || state.status === 'completed'
    return {
      ...state, demand, path, events,
      availableActions: availableActions(actor, state.status, plan.offer?.total),
      ...(visible && plan.offer ? { offer: { ...plan.offer, expiresAt } } : {}),
      ...(merchant ? { internal: plan.internal } : {}),
      ...(orderId ? { orderId } : {})
    }
  }

  saveProposal(taskId: string, roomId: string, version: number, proposal: Proposal, at: string) {
    const { status, reason } = proposal.plan
    this.db.prepare(`
      INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET version=excluded.version, status=excluded.status,
        reason=excluded.reason, updated_at=excluded.updated_at
    `).run(taskId, roomId, version, status, reason, at)
    this.db.prepare('INSERT INTO proposals VALUES (?, ?, ?)').run(taskId, version, JSON.stringify(proposal))
  }

  transition(id: string, status: Status, reason: string, at: string) {
    this.db.prepare('UPDATE tasks SET status=?, reason=?, updated_at=? WHERE id=?').run(status, reason, at, id)
  }

  event(id: string, version: number, type: string, label: string, principal: Actor,
        requestId: string, at: string, note?: string) {
    const system = type === 'ordered' || type === 'unavailable'
    const actor = system ? '业务系统' : principal.role === 'buyer' ? '个人代理' : '商家'
    this.db.prepare(`
      INSERT INTO events(task_id, version, type, label, actor, principal, request_id, at, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, version, type, label, actor, system ? 'inventory' : principal.id, requestId, at, note || null)
  }

  placeOrder(record: RecordState, at: string) {
    const { id, version, proposal } = record
    const { total, days } = proposal.plan.offer!
    const { quantity } = proposal.demand
    const result = this.db.prepare('UPDATE inventory SET stock=stock-? WHERE stock>=?').run(quantity, quantity)
    if (result.changes === 0) return false
    this.db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), id, version, quantity, total, days, at)
    return true
  }
}
