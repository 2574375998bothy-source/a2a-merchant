import { randomUUID } from 'node:crypto'
import { Fault, type Actor } from '../../contracts.ts'
import type { MemoryLogs } from '../../resource/memory-logs/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'

const lifetime = 24 * 60 * 60_000

export class SessionRoom {
  readonly #store: Pick<MemoryLogs, 'room' | 'createRoom'>

  constructor(store: Pick<MemoryLogs, 'room' | 'createRoom'>) {
    this.#store = store
  }

  create(actor: Actor, now: number) {
    assertRole(actor, 'buyer')
    const room = { id: randomUUID(), expiresAt: new Date(now + lifetime).toISOString() }
    this.#store.createRoom(actor.id, room)
    return room
  }

  resume(actor: Actor, id: string, now: number) {
    assertRole(actor, 'buyer')
    const room = this.#store.room(actor.id, id)
    if (!room) throw new Fault(404, 'ROOM_NOT_FOUND', '会话不存在')
    if (Date.parse(room.expiresAt) <= now) throw new Fault(410, 'ROOM_EXPIRED', '会话已过期，请新建会话')
    return room
  }
}
