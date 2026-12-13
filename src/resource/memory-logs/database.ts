import { DatabaseSync } from 'node:sqlite'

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

const freshApplication = 0x46524c4b

export function openDatabase(filename: string, profile: 'legacy' | 'freshlink' = 'legacy') {
  const db = new DatabaseSync(filename, { timeout: 5000 })
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;')
    transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get()!.user_version
      const application = db.prepare('PRAGMA application_id').get()!.application_id
      const expected = profile === 'freshlink' ? freshApplication : 0
      if (version !== 0 && application !== expected) throw new Error('演示库类型与当前服务不匹配')
      if (version === 1) return
      if (version !== 0) throw new Error('不支持此版本的数据库')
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
        PRAGMA user_version=1;
      `)
      if (profile === 'freshlink') {
        db.exec('PRAGMA application_id=' + freshApplication)
        return
      }
      db.exec(`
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
      `)
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

// Only callable for a dedicated, marked FreshLink database, in the same transaction as its seed reset.
export function resetFreshHistory(db: DatabaseSync) {
  if (!db.isTransaction || db.prepare('PRAGMA application_id').get()?.application_id !== freshApplication) {
    throw new Error('仅允许在 FreshLink 专用数据库的重置事务中清空演示历史')
  }
  db.exec('DELETE FROM receipts; DELETE FROM events; DELETE FROM proposals; DELETE FROM tasks; DELETE FROM rooms;')
}
