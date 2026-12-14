import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export function createJobs(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE planning_jobs (
      task_id TEXT PRIMARY KEY, version INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      available_at INTEGER NOT NULL, claim TEXT,
      FOREIGN KEY(task_id, version) REFERENCES proposals(task_id, version)
    ) STRICT;
    CREATE INDEX planning_due ON planning_jobs(available_at);
  `)
}

type Job = { id: string; version: number; attempts: number; availableAt: number }
export type Claim = Job & { token: string }

// All mutations run in the task's write transaction. An expired lease can be
// reclaimed by another process. Only the current claim can publish a decision.
export class PlanningJobs {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  enqueue(id: string, version: number, now: number) {
    this.#db.prepare('INSERT INTO planning_jobs(task_id, version, available_at) VALUES (?, ?, ?)')
      .run(id, version, now)
  }

  remove(id: string) {
    this.#db.prepare('DELETE FROM planning_jobs WHERE task_id=?').run(id)
  }

  next(): Job | undefined {
    return this.#db.prepare(`
      SELECT task_id AS id, version, attempts, available_at AS availableAt
      FROM planning_jobs ORDER BY available_at, rowid LIMIT 1
    `).get() as Job | undefined
  }

  claim(job: Job, until: number): Claim {
    const token = randomUUID()
    const result = this.#db.prepare(`
      UPDATE planning_jobs SET claim=?, attempts=attempts+1, available_at=?
      WHERE task_id=? AND version=? AND available_at=?
    `).run(token, until, job.id, job.version, job.availableAt)
    if (!result.changes) throw new Error('Planning claim lost')
    return { ...job, attempts: job.attempts + 1, token }
  }

  owns(job: Claim) {
    return !!this.#db.prepare('SELECT 1 FROM planning_jobs WHERE task_id=? AND version=? AND claim=?')
      .get(job.id, job.version, job.token)
  }

  release(job: Claim, at: number, interrupted = false) {
    this.#db.prepare(`
      UPDATE planning_jobs SET claim=NULL, available_at=?, attempts=attempts-?
      WHERE task_id=? AND version=? AND claim=?
    `).run(at, interrupted ? 1 : 0, job.id, job.version, job.token)
  }

  publish(id: string, version: number, snapshot: string) {
    const result = this.#db.prepare(`
      UPDATE proposals SET snapshot=?
      WHERE task_id=? AND version=? AND json_type(snapshot, '$.plan.offer') IS NULL
        AND EXISTS (SELECT 1 FROM tasks WHERE id=proposals.task_id
          AND version=proposals.version AND status='planning')
    `).run(snapshot, id, version)
    if (result.changes !== 1) throw new Error('Planning proposal is no longer writable')
  }
}
