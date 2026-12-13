import type { DatabaseSync } from 'node:sqlite'
import {
  Fault, type Actor, type AuditEntry, type AuditWrite, type Proposal, type RecordState,
  type Room, type Status, type FreshProposal, type FreshStatus
} from '../../contracts.ts'
import { transaction } from './database.ts'

export { openDatabase, transaction, resetFreshHistory } from './database.ts'

type Stored<P> = Omit<RecordState, 'orderId' | 'proposal' | 'status'> & {
  proposal: P
  status: P extends FreshProposal ? FreshStatus : Status
}

export class MemoryLogs<P extends Proposal | FreshProposal = Proposal> {
  readonly #db: DatabaseSync
  readonly #clock: () => number

  constructor(db: DatabaseSync, clock: () => number = Date.now) {
    this.#db = db
    this.#clock = clock
  }

  read<T>(work: (now: number) => T) {
    return transaction(this.#db, () => work(this.#clock()), 'read')
  }

  // Receipts point to the business record. A retry gets its current authorized view,
  // even if the quote has since expired or another request has completed the order.
  write<T>(actor: Actor, action: string, requestId: string, args: object,
           run: (now: number) => string, read: (id: string, now: number) => T) {
    const db = this.#db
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

  createRoom(buyer: string, room: Room) {
    this.#db.prepare('INSERT INTO rooms VALUES (?, ?, ?)').run(room.id, buyer, room.expiresAt)
  }

  room(buyer: string, id: string) {
    const row = this.#db.prepare('SELECT id, expires_at AS expiresAt FROM rooms WHERE id=? AND buyer=?')
      .get(id, buyer)
    return row && { id: String(row.id), expiresAt: String(row.expiresAt) }
  }

  taskIds(actor: Actor, roomId?: string) {
    const rows = this.#db.prepare(`
      SELECT t.id FROM tasks t JOIN rooms r ON r.id=t.room_id
      WHERE (? IS NULL OR t.room_id=?) AND (?='merchant' OR r.buyer=?)
      ORDER BY t.updated_at DESC, t.rowid DESC
    `).all(roomId ?? null, roomId ?? null, actor.role, actor.id)
    return rows.map(row => String(row.id))
  }

  task(actor: Actor, id: string): Stored<P> {
    const row = this.#db.prepare(`
      SELECT t.id, t.room_id AS roomId, t.version, t.status, t.reason,
             t.updated_at AS updatedAt, p.snapshot
      FROM tasks t JOIN rooms r ON r.id=t.room_id
      JOIN proposals p ON p.task_id=t.id AND p.version=t.version
      WHERE t.id=? AND (?='merchant' OR r.buyer=?)
    `).get(id, actor.role, actor.id) as (Omit<Stored<P>, 'proposal'> & {snapshot: string}) | undefined
    if (!row) throw new Fault(404, 'TASK_NOT_FOUND', '任务不存在')
    const { snapshot, ...state } = row
    return { ...state, proposal: JSON.parse(snapshot) }
  }

  events(actor: Actor, record: Pick<RecordState, 'id' | 'version'>):
    (Omit<AuditEntry, 'previous'> & { previous: P | null })[] {
    return this.#db.prepare(`
      SELECT e.type, e.label, e.actor, e.at, e.version,
             CASE WHEN ?='merchant' THEN e.note END AS note, p.snapshot
      FROM events e LEFT JOIN proposals p
        ON p.task_id=e.task_id AND p.version=e.version AND e.version < ?
        AND e.type IN ('start', 'delegate', 'revise') AND ?='merchant'
      WHERE e.task_id=? ORDER BY e.seq
    `).all(actor.role, record.version, actor.role, record.id).map(row => ({
      type: String(row.type), label: String(row.label), actor: String(row.actor),
      at: String(row.at), version: Number(row.version),
      note: typeof row.note === 'string' ? row.note : null,
      previous: typeof row.snapshot === 'string' ? JSON.parse(row.snapshot) : null
    }))
  }

  saveProposal(taskId: string, roomId: string, version: number, proposal: P, at: string) {
    const { status, reason } = proposal.plan
    this.#db.prepare(`
      INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET version=excluded.version, status=excluded.status,
        reason=excluded.reason, updated_at=excluded.updated_at
    `).run(taskId, roomId, version, status, reason, at)
    this.#db.prepare('INSERT INTO proposals VALUES (?, ?, ?)').run(taskId, version, JSON.stringify(proposal))
  }

  // Complete only a pending version. A cancellation or a newer proposal wins the race.
  finishNegotiation(this: MemoryLogs<FreshProposal>, id: string, version: number,
                    proposal: FreshProposal, at: string) {
    const { status, reason } = proposal.plan
    const result = this.#db.prepare(`
      UPDATE tasks SET status=?, reason=?, updated_at=?
      WHERE id=? AND version=? AND status='negotiating'
    `).run(status, reason, at, id, version)
    if (!result.changes) return false
    this.#db.prepare('UPDATE proposals SET snapshot=? WHERE task_id=? AND version=?')
      .run(JSON.stringify(proposal), id, version)
    return true
  }

  transaction<T>(work: (now: number) => T) {
    return transaction(this.#db, () => work(this.#clock()))
  }

  transition(id: string, status: Stored<P>['status'], reason: string, at: string) {
    this.#db.prepare('UPDATE tasks SET status=?, reason=?, updated_at=? WHERE id=?').run(status, reason, at, id)
  }

  event(id: string, version: number, entry: AuditWrite) {
    const { type, label, actor, principal, requestId, at, note } = entry
    this.#db.prepare(`
      INSERT INTO events(task_id, version, type, label, actor, principal, request_id, at, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, version, type, label, actor, principal, requestId, at, note)
  }

  hasApproval(id: string, version: number) {
    return !!this.#db.prepare(`
      SELECT 1 FROM events WHERE task_id=? AND version=? AND type='approve'
    `).get(id, version)
  }
}
