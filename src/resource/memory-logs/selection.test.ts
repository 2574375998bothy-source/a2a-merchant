import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryLogs, openDatabase } from './index.ts'

const at = '2026-12-15T00:00:00.000Z'
const pending = {
  demand: { quantity: 10, budget: 900, maxDays: 3 }, path: 'delegated',
  expiresAt: '2026-12-15T00:15:00.000Z',
  plan: {
    status: 'escalation_suggested', reason: '',
    internal: { listTotal: 1000, discountPercent: 10, rationale: '', tokens: 0, modelCalls: 0 }
  }
} as const

function snapshot(candidateId: string | null) {
  return JSON.stringify({
    ...pending,
    plan: {
      ...pending.plan, status: 'awaiting_approval', offer: { total: 900, days: 3 },
      ...(candidateId && { selection: { candidateId, resourceId: 'mock-' + candidateId, attributes: {} } })
    }
  })
}

test('a published candidate and its approval stay bound to the version even if a snapshot is replaced', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  const store = new MemoryLogs(db)
  const event = (type: string) => store.event('t', 2, {
    type, label: type, actor: 'actor', principal: 'p', requestId: type, at, note: null
  })
  const publish = (version: number, candidate: string) => store.jobs.publish('t', version, snapshot(candidate))
  store.atomic(() => {
    store.createRoom('b', {
      id: 'r', createdAt: at, lastActiveAt: at, closedAt: null, expiresAt: '2026-12-16T00:00:00.000Z'
    })
    store.saveProposal('t', 'r', 1, pending, at)
    store.saveProposal('t', 'r', 2, pending, at)
    assert.throws(() => publish(2, 'A'), /no longer writable/)
    store.transition('t', 'planning', '', at)
    event('revise')
    assert.throws(() => publish(1, 'A'), /no longer writable/)
    publish(2, 'A')
    assert.throws(() => publish(2, 'B'), /no longer writable/)
    store.transition('t', 'awaiting_approval', '', at)
    event('planning_finished')
    assert.equal(store.hasApproval('t', 2, 'A'), false)
    store.transition('t', 'awaiting_confirmation', '', at)
    event('approve')
  })
  assert.equal(store.matchesSelection('t', 1, null), false)
  assert.equal(store.hasApproval('t', 1, 'A'), false)
  for (const replacement of ['B', null]) {
    db.prepare("UPDATE proposals SET snapshot=? WHERE task_id='t' AND version=2").run(snapshot(replacement))
    assert.equal(store.matchesSelection('t', 2, replacement), false)
    assert.equal(store.hasApproval('t', 2, replacement), false)
    assert.equal(store.matchesSelection('t', 2, 'A'), true)
    assert.equal(store.hasApproval('t', 2, 'A'), true)
  }
  const buyer = { role: 'buyer', id: 'b' } as const
  const record = { ...store.task(buyer, 't'), orderId: null }
  assert.doesNotMatch(JSON.stringify(store.events(buyer, record)), /candidate/)
})
