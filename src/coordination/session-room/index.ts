import { randomUUID } from 'node:crypto'
import { Fault, type Actor, type Room } from '../../contracts.ts'
import type { MemoryLogs } from '../../resource/memory-logs/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'

const lifetime = 24 * 60 * 60_000
type Store = Pick<MemoryLogs, 'room' | 'createRoom' | 'listRooms' | 'roomWindow' | 'closeRoom'>

function stateOf(room: Pick<Room, 'closedAt' | 'expiresAt'> | undefined, now: number) {
  if (!room) throw new Fault(404, 'ROOM_NOT_FOUND', '会话不存在')
  if (room.closedAt !== null) return 'closed' as const
  return Date.parse(room.expiresAt) > now ? 'active' as const : 'expired' as const
}

export class SessionRoom {
  readonly #store: Store

  constructor(store: Store) {
    this.#store = store
  }

  create(actor: Actor, now: number) {
    assertRole(actor, 'buyer')
    const createdAt = new Date(now).toISOString()
    const room = {
      id: randomUUID(), createdAt, lastActiveAt: createdAt, closedAt: null,
      expiresAt: new Date(now + lifetime).toISOString()
    }
    this.#store.createRoom(actor.id, room)
    return room
  }

  list(actor: Actor, now: number) {
    assertRole(actor, 'buyer')
    return this.#store.listRooms(actor.id).map(room => ({ ...room, status: stateOf(room, now) }))
  }

  // Called only after the task lookup has already checked visibility.
  state(id: string, now: number) {
    return stateOf(this.#store.roomWindow(id), now)
  }

  inspect(actor: Actor, id: string) {
    assertRole(actor, 'buyer')
    const room = this.#store.room(actor.id, id)
    if (!room) throw new Fault(404, 'ROOM_NOT_FOUND', '会话不存在')
    return room
  }

  resume(actor: Actor, id: string, now: number) {
    const room = this.inspect(actor, id)
    const state = stateOf(room, now)
    if (state === 'closed') throw new Fault(410, 'ROOM_CLOSED', '会话已关闭，请新建会话')
    if (state === 'expired') throw new Fault(410, 'ROOM_EXPIRED', '会话已过期，请新建会话')
    return room
  }

  close(actor: Actor, id: string, now: number) {
    this.resume(actor, id, now)
    this.#store.closeRoom(actor.id, id, new Date(now).toISOString())
    return this.inspect(actor, id)
  }
}
