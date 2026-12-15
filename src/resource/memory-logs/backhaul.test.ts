import assert from 'node:assert/strict'
import test from 'node:test'
import type { BackhaulProposal } from '../../contracts.ts'
import { MemoryLogs, openDatabase } from './index.ts'

const at = '2026-12-15T00:00:00.000Z'
const buyer = { role: 'buyer', id: 'orchard' } as const
const merchant = { role: 'merchant', id: 'fleet' } as const
const room = { id: 'room', createdAt: at, lastActiveAt: at, closedAt: null, expiresAt: '2026-12-16T00:00:00.000Z' }

function proposed(bidCents: number): BackhaulProposal {
  const offer = {
    runId: 'private-run', lane: 'demo', cartons: 1000, cargo: 'apples', currency: 'USD',
    baseCents: bidCents, maxCents: bidCents + 10000, assistCents: 0, waitCapCents: 10000,
    freeMinutes: 120, stepMinutes: 15, stepCents: 1250
  } as const
  return {
    terms: { dock: 'reserved', driverAssist: false, bidCents }, expiresAt: room.expiresAt,
    plan: {
      status: 'awaiting_approval', reason: 'private', offer,
      advice: { action: 'alternative', message: 'private', suggestion: {
        requiresRevision: true, offer, terms: { dock: 'guaranteed', driverAssist: false, bidCents: 240000 }
      } },
      internal: { incrementalCents: 1, cycleCostCents: 2, floorCents: 3, gainCents: 4, balanceCents: 5 }
    }
  }
}

test('backhaul history belongs to one task and buyer, has one row per prior proposal and no private fields', t => {
  const db = openDatabase(':memory:', 'backhaul')
  t.after(() => db.close())
  const store = new MemoryLogs<BackhaulProposal>(db)
  const event = (id: string, version: number, type: string) => store.event(id, version, {
    type, label: type, actor: 'private actor', principal: merchant.id, requestId: 'private id', at, note: 'private note'
  })
  store.atomic(() => {
    store.createRoom(buyer.id, room)
    for (let version = 1; version <= 12; version++) {
      store.saveProposal('task', room.id, version, proposed(245000 + version), at)
      event('task', version, version === 1 ? 'start' : 'revise')
    }
    event('task', 3, 'approve')
    event('task', 4, 'request-revision')
    event('task', 5, 'reject')
    store.saveProposal('other', room.id, 6, proposed(1), at)
    event('other', 6, 'approve')
  })
  const history = store.backhaulHistory(buyer, 'task', 12)
  assert.deepEqual(history.map(row => row.version), [3, 4, 5, 6, 7, 8, 9, 10, 11])
  assert.deepEqual(history[0], {
    version: 3, terms: { dock: 'reserved', driverAssist: false, bidCents: 245003 },
    baseCents: 245003, maxCents: 255003, review: 'approve',
    suggestedTerms: { dock: 'guaranteed', driverAssist: false, bidCents: 240000 }
  })
  assert.deepEqual(history.slice(1, 4).map(row => row.review), ['request-revision', 'reject', null])
  assert.doesNotMatch(JSON.stringify(history), /private|floorCents|orchard|fleet/)
  assert.deepEqual(store.backhaulHistory(merchant, 'task', 12), history)
  assert.deepEqual(store.backhaulHistory({ ...buyer, id: 'elsewhere' }, 'task', 12), [])
  assert.deepEqual(store.backhaulHistory(merchant, 'task', 1), [])
  const events = store.events(merchant, { id: 'task', version: 12 })
  assert.ok(events.every(row => row.previous === null))
  assert.equal(events.at(-1)?.note, 'private note')
})

test('merchant product events still include the previous product snapshot', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  const store = new MemoryLogs(db)
  const product = {
    path: 'standard', expiresAt: room.expiresAt, demand: { quantity: 1, budget: 100, maxDays: 2 },
    plan: { status: 'unavailable', reason: 'x',
      internal: { listTotal: 100, discountPercent: 0, rationale: '', modelCalls: 0, tokens: 0 } }
  } as const
  store.createRoom(buyer.id, room)
  store.saveProposal('task', room.id, 1, product, at)
  store.event('task', 1, { type: 'start', label: '', actor: 'buyer', principal: buyer.id, requestId: 'req', at, note: null })
  store.saveProposal('task', room.id, 2, product, at)
  const record = { id: 'task', version: 2 }
  assert.deepEqual(store.events(merchant, record)[0].previous, product)
  assert.equal(store.events(buyer, record)[0].previous, null)
})
