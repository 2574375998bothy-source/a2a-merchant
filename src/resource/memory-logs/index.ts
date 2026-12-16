import type { DatabaseSync } from 'node:sqlite'
import {
  Fault, type Actor, type AuditEntry, type AuditWrite, type Proposal, type RecordState,
  type Room, type Status, type BackhaulHistoryRow, type BackhaulProposal
} from '../../contracts.ts'
import { transaction } from './database.ts'
import { PlanningJobs } from './jobs.ts'
import { roomColumns } from './rooms.ts'

export { openDatabase } from './database.ts'
export type { Claim } from './jobs.ts'

export class MemoryLogs<P extends Proposal | BackhaulProposal = Proposal> {
  readonly jobs: PlanningJobs
  readonly #db: DatabaseSync
  readonly #clock: () => number

  constructor(db: DatabaseSync, clock: () => number = Date.now) {
    this.jobs = new PlanningJobs(db)
    this.#db = db
    this.#clock = clock
  }

  read<T>(work: (now: number) => T) {
    return transaction(this.#db, () => work(this.#clock()), 'read')
  }

  // Internal scheduler transitions use claims instead of external request receipts.
  atomic<T>(work: (now: number) => T) {
    return transaction(this.#db, () => work(this.#clock()))
  }

  // Receipts point to the business record. A retry gets its current authorized view,
  // even if the quote has since expired or another request has completed the order.
  write<T>(actor: Actor, action: string, requestId: string, args: object,
           run: (now: number) => string, read: (id: string, now: number) => T,
           scope: 'action' | 'actor' = 'action') {
    const db = this.#db
    const key = [actor.role, actor.id, action, requestId]
    const fingerprint = JSON.stringify(args)
    return transaction(db, () => {
      const now = this.#clock()
      // V1 message IDs span actions for this principal. Reviewers have their own namespace.
      if (scope === 'actor' && db.prepare(`
        SELECT 1 FROM receipts WHERE role=? AND actor=? AND request_id=? AND action<>?
      `).get(actor.role, actor.id, requestId, action)) {
        throw new Fault(409, 'IDEMPOTENCY_CONFLICT', '同一请求标识已用于其他操作')
      }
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
    this.#db.prepare(`
      INSERT INTO rooms(id, buyer, created_at, expires_at, last_active_at) VALUES (?, ?, ?, ?, ?)
    `).run(room.id, buyer, room.createdAt, room.expiresAt, room.lastActiveAt)
  }

  room(buyer: string, id: string) {
    const row = this.#db.prepare(`SELECT ${roomColumns} FROM rooms WHERE id=? AND buyer=?`)
      .get(id, buyer) as Room | undefined
    return row && { ...row }
  }

  listRooms(buyer: string) {
    return this.#db.prepare(`
      SELECT ${roomColumns}, (SELECT count(*) FROM tasks WHERE room_id=rooms.id) AS taskCount
      FROM rooms WHERE buyer=? ORDER BY last_active_at DESC, rowid DESC
    `).all(buyer) as (Room & { taskCount: number })[]
  }

  roomWindow(id: string) {
    return this.#db.prepare('SELECT expires_at AS expiresAt, closed_at AS closedAt FROM rooms WHERE id=?')
      .get(id) as Pick<Room, 'expiresAt' | 'closedAt'> | undefined
  }

  closeRoom(buyer: string, id: string, at: string) {
    this.#db.prepare(`
      UPDATE rooms SET closed_at=?, last_active_at=max(last_active_at, ?)
      WHERE id=? AND buyer=? AND closed_at IS NULL
    `).run(at, at, id, buyer)
  }

  taskIds(actor: Actor, roomId?: string) {
    const rows = this.#db.prepare(`
      SELECT t.id FROM tasks t JOIN rooms r ON r.id=t.room_id
      WHERE (? IS NULL OR t.room_id=?) AND (?='merchant' OR r.buyer=?)
      ORDER BY t.updated_at DESC, t.rowid DESC
    `).all(roomId ?? null, roomId ?? null, actor.role, actor.id)
    return rows.map(row => String(row.id))
  }

  task(actor: Actor, id: string): Omit<RecordState, 'orderId' | 'proposal'> & { proposal: P } {
    const row = this.#db.prepare(`
      SELECT t.id, t.room_id AS roomId, t.version, t.status, t.reason,
             t.updated_at AS updatedAt, p.snapshot
      FROM tasks t JOIN rooms r ON r.id=t.room_id
      JOIN proposals p ON p.task_id=t.id AND p.version=t.version
      WHERE t.id=? AND (?='merchant' OR r.buyer=?)
    `).get(id, actor.role, actor.id) as (Omit<RecordState, 'proposal' | 'orderId'> & {snapshot: string}) | undefined
    if (!row) throw new Fault(404, 'TASK_NOT_FOUND', '任务不存在')
    const { snapshot, ...state } = row
    return { ...state, proposal: JSON.parse(snapshot) }
  }

  // Eight prior rounds plus one predecessor for the first visible price change.
  // Select public facts only, never full snapshots, model outputs or review notes.
  backhaulHistory(actor: Actor, id: string, version: number): BackhaulHistoryRow[] {
    if (version <= 1) return []
    const rows = this.#db.prepare(`
      SELECT p.version, json_extract(p.snapshot, '$.terms', '$.plan.offer.baseCents',
               '$.plan.offer.maxCents', '$.plan.advice.suggestion.terms') AS facts,
             (SELECT e.type FROM events e WHERE e.task_id=p.task_id AND e.version=p.version
               AND e.type IN ('approve', 'reject', 'request-revision') ORDER BY e.seq DESC LIMIT 1) AS review
      FROM proposals p JOIN tasks t ON t.id=p.task_id JOIN rooms r ON r.id=t.room_id
      WHERE p.task_id=? AND p.version < ? AND (?='merchant' OR r.buyer=?)
      ORDER BY p.version DESC LIMIT 9
    `).all(id, version, actor.role, actor.id)
    return rows.reverse().map(row => {
      const [terms, baseCents, maxCents, suggestedTerms] = JSON.parse(String(row.facts))
      return { version: Number(row.version), terms, baseCents, maxCents, suggestedTerms, review: row.review }
    })
  }

  events(actor: Actor, record: Pick<RecordState, 'id' | 'version'>): AuditEntry[] {
    return this.#db.prepare(`
      SELECT e.type, e.label, e.actor, e.at, e.version, e.task_status,
             CASE WHEN ?='merchant' THEN e.note END AS note,
             CASE WHEN e.version < ? AND ?='merchant' AND json_type(p.snapshot, '$.demand')='object'
               THEN p.snapshot END AS snapshot,
             json_extract(p.snapshot, '$.demand') AS demand
      FROM events e LEFT JOIN proposals p
        ON p.task_id=e.task_id AND p.version=e.version
        AND e.type IN ('start', 'delegate', 'revise')
      WHERE e.task_id=? ORDER BY e.seq
    `).all(actor.role, record.version, actor.role, record.id).map(row => ({
      type: String(row.type), label: String(row.label), actor: String(row.actor),
      at: String(row.at), version: Number(row.version),
      ...(row.task_status !== null && { status: row.task_status as Status }),
      note: typeof row.note === 'string' ? row.note : null,
      ...(typeof row.demand === 'string' && { demand: JSON.parse(row.demand) }),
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

  transition(id: string, status: Status, reason: string, at: string) {
    this.#db.prepare('UPDATE tasks SET status=?, reason=?, updated_at=? WHERE id=?').run(status, reason, at, id)
  }

  event(id: string, version: number, entry: AuditWrite) {
    const { type, label, actor, principal, requestId, at, note } = entry
    this.#db.prepare(`
      INSERT INTO events(task_id, version, type, label, actor, principal, request_id, at, note, task_status, candidate_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT status FROM tasks WHERE id=?),
        (SELECT json_extract(snapshot, '$.plan.selection.candidateId') FROM proposals WHERE task_id=? AND version=?))
    `).run(id, version, type, label, actor, principal, requestId, at, note, id, id, version)
  }

  matchesSelection(id: string, version: number, candidateId: string | null): boolean {
    // Async planning finalizes the choice after the initial, unpriced event.
    const event = this.#db.prepare(`
      SELECT candidate_id FROM events WHERE task_id=? AND version=?
        AND type IN ('start', 'delegate', 'revise', 'planning_finished')
      ORDER BY seq DESC LIMIT 1
    `).get(id, version)
    return event?.candidate_id === candidateId
  }

  bindFleetApproval(id: string, version: number, scope: string) {
    this.#db.prepare('INSERT INTO backhaul_approvals VALUES (?, ?, ?)').run(id, version, scope)
  }

  hasApproval(id: string, version: number, candidateId: string | null,
              proof?: { reviewer: string; scope: string }): boolean {
    if (proof) {
      return !!this.#db.prepare(`
        SELECT 1 FROM events e JOIN backhaul_approvals a ON a.task_id=e.task_id AND a.version=e.version
        WHERE e.task_id=? AND e.version=? AND e.type='approve' AND e.candidate_id=?
          AND e.principal=? AND a.scope=? AND e.task_status='awaiting_confirmation'
      `).get(id, version, candidateId, proof.reviewer, proof.scope)
    }
    return !!this.#db.prepare(`
      SELECT 1 FROM events WHERE task_id=? AND version=? AND type='approve' AND candidate_id IS ?
    `).get(id, version, candidateId)
  }
}
