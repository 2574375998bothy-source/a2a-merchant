import assert from 'node:assert/strict'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { createV1 } from './database.ts'
import { MemoryLogs, openDatabase } from './index.ts'

const createdAt = '2026-12-12T00:00:00.321Z'
const expiresAt = '2026-12-13T00:00:00.321Z'
const firstTaskAt = '2026-12-12T00:01:00.000Z'

function previousDatabase(t: TestContext, extra = '') {
  const folder = mkdtempDisposableSync(join(tmpdir(), 'a2a-rooms-'))
  t.after(() => folder.remove())
  const path = join(folder.path, 'previous.sqlite')
  const db = new DatabaseSync(path)
  try {
    createV1(db)
    const insert = db.prepare('INSERT INTO rooms VALUES (?, ?, ?)')
    insert.run('r1', 'buyer', expiresAt)
    insert.run('r2', 'buyer', expiresAt)
    db.prepare("INSERT INTO tasks VALUES ('t1', 'r1', 1, 'cancelled', '', ?)").run(firstTaskAt)
    if (extra) db.exec(extra)
  } finally {
    db.close()
  }
  return path
}

test('v1 upgrade restores creation and activity; new tasks and updates change only activity', t => {
  const path = previousDatabase(t)
  const db = openDatabase(path)
  const updatedAt = '2026-12-12T00:03:00.000Z'
  try {
    const store = new MemoryLogs(db)
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 2)
    assert.deepEqual(store.listRooms('buyer').map(room => ({ ...room })), [
      { id: 'r1', createdAt, expiresAt, closedAt: null, lastActiveAt: firstTaskAt, taskCount: 1 },
      { id: 'r2', createdAt, expiresAt, closedAt: null, lastActiveAt: createdAt, taskCount: 0 }
    ])
    db.prepare("INSERT INTO tasks VALUES ('t2', 'r2', 1, 'unavailable', '', ?)")
      .run('2026-12-12T00:02:00.000Z')
    assert.equal(store.listRooms('buyer')[0].id, 'r2')
    store.transition('t2', 'cancelled', '', updatedAt)
    assert.equal(store.room('buyer', 'r2')!.lastActiveAt, updatedAt)
    assert.equal(store.room('buyer', 'r1')!.lastActiveAt, firstTaskAt)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
  const reopened = openDatabase(path)
  try {
    assert.deepEqual(new MemoryLogs(reopened).room('buyer', 'r2'),
      { id: 'r2', createdAt, expiresAt, closedAt: null, lastActiveAt: updatedAt })
  } finally {
    reopened.close()
  }
})

test('a failed migration leaves the previous schema and user version intact', t => {
  const path = previousDatabase(t, 'CREATE TABLE planning_jobs (id TEXT)')
  assert.throws(() => openDatabase(path), /planning_jobs already exists/)
  const db = new DatabaseSync(path)
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 1)
    assert.deepEqual(db.prepare('PRAGMA table_info(rooms)').all().map(row => row.name),
      ['id', 'buyer', 'expires_at'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM rooms').get()!.n, 2)
  } finally {
    db.close()
  }
})
