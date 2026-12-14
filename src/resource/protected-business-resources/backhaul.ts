import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { Fault, type BackhaulTask } from '../../contracts.ts'

export class BackhaulBookings {
  readonly #db: DatabaseSync
  constructor(db: DatabaseSync) { this.#db = db }

  available(runId: string) {
    return !this.#db.prepare('SELECT 1 FROM bookings WHERE run_id=?').get(runId)
  }

  find(taskId: string) {
    return this.#db.prepare('SELECT id, version, run_id AS runId FROM bookings WHERE task_id=?')
      .get(taskId) as BackhaulTask['booking']
  }

  book(id: string, version: number, runId: string, at: string) {
    const result = this.#db.prepare(`
      INSERT INTO bookings (id, run_id, task_id, version, created_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(run_id) DO NOTHING
    `).run(randomUUID(), runId, id, version, at)
    if (!result.changes) throw new Fault(409, 'RUN_TAKEN', '该回程班次已被预订')
  }
}
