import type { DatabaseSync } from 'node:sqlite'

export const roomColumns = `
  id, created_at AS createdAt, expires_at AS expiresAt,
  last_active_at AS lastActiveAt, closed_at AS closedAt
`

// Version 1 used a fixed 24-hour lifetime, so its creation times are recoverable.
export function migrateRooms(db: DatabaseSync) {
  db.exec(`
    ALTER TABLE rooms ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
    ALTER TABLE rooms ADD COLUMN last_active_at TEXT NOT NULL DEFAULT '';
    ALTER TABLE rooms ADD COLUMN closed_at TEXT;
    UPDATE rooms SET created_at=strftime('%Y-%m-%dT%H:%M:%fZ', expires_at, '-1 day');
    UPDATE rooms SET last_active_at=max(created_at, coalesce(
      (SELECT max(updated_at) FROM tasks WHERE room_id=rooms.id), created_at));
    CREATE INDEX buyer_rooms ON rooms(buyer, last_active_at);
    CREATE TRIGGER room_task_created AFTER INSERT ON tasks BEGIN
      UPDATE rooms SET last_active_at=max(last_active_at, NEW.updated_at) WHERE id=NEW.room_id;
    END;
    CREATE TRIGGER room_task_changed AFTER UPDATE OF updated_at ON tasks BEGIN
      UPDATE rooms SET last_active_at=max(last_active_at, NEW.updated_at) WHERE id=NEW.room_id;
    END;
  `)
}
