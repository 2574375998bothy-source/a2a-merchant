import { DatabaseSync } from 'node:sqlite'
import { createJobs } from './jobs.ts'
import { migrateRooms } from './rooms.ts'

export function transaction<T>(db: DatabaseSync, work: () => T, mode: 'read' | 'write' = 'write'): T {
  db.exec(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function createV1(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE rooms (
      id TEXT PRIMARY KEY, buyer TEXT NOT NULL, expires_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id),
      version INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX room_tasks ON tasks(room_id);
    CREATE TABLE proposals (
      task_id TEXT NOT NULL REFERENCES tasks(id), version INTEGER NOT NULL,
      snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
      PRIMARY KEY(task_id, version)
    ) STRICT;
    CREATE TABLE events (
      seq INTEGER PRIMARY KEY, task_id TEXT NOT NULL, version INTEGER NOT NULL,
      type TEXT NOT NULL, label TEXT NOT NULL, actor TEXT NOT NULL,
      principal TEXT NOT NULL, request_id TEXT NOT NULL, at TEXT NOT NULL, note TEXT,
      FOREIGN KEY(task_id, version) REFERENCES proposals(task_id, version)
    ) STRICT;
    CREATE INDEX task_events ON events(task_id, seq);
    CREATE TABLE receipts (
      role TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, request_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL, target TEXT NOT NULL,
      PRIMARY KEY(role, actor, action, request_id)
    ) STRICT;
    CREATE TABLE inventory (
      id INTEGER PRIMARY KEY CHECK(id = 1), stock INTEGER NOT NULL CHECK(stock >= 0)
    ) STRICT;
    INSERT INTO inventory VALUES (1, 100);
    CREATE TABLE orders (
      id TEXT PRIMARY KEY, task_id TEXT UNIQUE NOT NULL, version INTEGER NOT NULL,
      quantity INTEGER NOT NULL, total INTEGER NOT NULL, days INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(task_id, version) REFERENCES proposals(task_id, version)
    ) STRICT;
    PRAGMA user_version=1;
  `)
}

const backhaulApplication = 0x4241434b

export function migrateV2(db: DatabaseSync) {
  migrateRooms(db)
  createJobs(db)
  db.exec('ALTER TABLE events ADD COLUMN task_status TEXT')
  db.exec('PRAGMA user_version=2')
}

export function openDatabase(filename: string, profile: 'legacy' | 'backhaul' = 'legacy') {
  const db = new DatabaseSync(filename, { timeout: 5000 })
  try {
    const expected = profile === 'backhaul' ? backhaulApplication : 0
    const checkProfile = (version: unknown) => {
      const application = db.prepare('PRAGMA application_id').get()!.application_id
      if (application !== expected && !(version === 0 && application === 0)) {
        throw new Error('数据库属于其他应用，类型与当前服务不匹配')
      }
    }
    checkProfile(db.prepare('PRAGMA user_version').get()!.user_version)
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;')
    transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get()!.user_version
      checkProfile(version)
      // Additive V1 evidence. Older events alone never authorize a V1 booking.
      if (profile === 'backhaul') db.exec(`
        CREATE TABLE IF NOT EXISTS backhaul_approvals (
          task_id TEXT NOT NULL, version INTEGER NOT NULL, scope TEXT NOT NULL,
          PRIMARY KEY(task_id, version),
          FOREIGN KEY(task_id, version) REFERENCES proposals(task_id, version)
        ) STRICT;
      `)
      if (version === 3) return
      if (version !== 0 && version !== 1 && version !== 2) throw new Error('不支持此版本的数据库')
      if (version === 0) {
        createV1(db)
        if (profile === 'backhaul') {
          db.exec(`
            PRAGMA application_id=${backhaulApplication};
            CREATE TABLE bookings (
              id TEXT PRIMARY KEY, run_id TEXT UNIQUE NOT NULL, task_id TEXT UNIQUE NOT NULL,
              version INTEGER NOT NULL, created_at TEXT NOT NULL,
              FOREIGN KEY(task_id, version) REFERENCES proposals(task_id, version)
            ) STRICT;
          `)
        }
      }
      if (version < 2) migrateV2(db)
      // Historical approvals and independent backhaul bookings have no product candidate.
      db.exec('ALTER TABLE events ADD COLUMN candidate_id TEXT')
      db.exec('PRAGMA user_version=3')
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
