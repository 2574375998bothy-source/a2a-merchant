import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuditEntry, Demand, RecordState } from '../../contracts.ts'
import { buildContext, mergeDemand, taskView } from './index.ts'

test('one snapshot yields different authorized task views without mutating its history', () => {
  const at = '2026-12-12T00:00:00.000Z'
  const record: RecordState = {
    id: 't', roomId: 'r', version: 2, status: 'awaiting_approval',
    reason: 'pending', updatedAt: at, orderId: null,
    proposal: {
      demand: { quantity: 10, budget: 900, maxDays: 3 }, path: 'delegated', expiresAt: at,
      plan: {
        status: 'awaiting_approval', reason: 'pending', offer: { days: 3, total: 900 },
        internal: { rationale: 'internal', discountPercent: 10, listTotal: 1000, tokens: 0, modelCalls: 0 }
      }
    }
  }
  const history = [{ at, type: 'revise', version: 1, actor: 'buyer', label: 'revise',
    note: 'private', previous: record.proposal }]
  const buyer = taskView({ id: 'buyer', role: 'buyer' }, record, history)
  assert.deepEqual(buyer.availableActions, ['revise', 'cancel'])
  assert.doesNotMatch(JSON.stringify(buyer), /previousTerms|internal|private|offer|proposal/)
  const merchant = taskView({ id: 'merchant', role: 'merchant' }, record, history)
  assert.equal(merchant.events[0].note, 'private')
  assert.equal(merchant.events[0].previousTerms?.offer?.total, 900)
  assert.ok(merchant.availableActions.includes('approve'))
})

const terms = { quantity: 8, maxDays: 3, budget: 800 }
const at = '2026-12-13T10:00:00Z'
const buyer = { id: 'customer', role: 'buyer' } as const
const catalog = {
  name: '商品', stock: 10, options: [{ days: 1, unitPrice: 110, cost: 99 }], token: 'secret'
}

function record(version: number, demand: Demand): RecordState {
  return {
    id: 'secret-task', roomId: 'secret-room', version, status: 'awaiting_approval',
    reason: '等待审批', updatedAt: at, orderId: null,
    proposal: {
      demand, path: 'delegated', expiresAt: at,
      plan: {
        status: 'awaiting_approval', reason: 'secret-reason', offer: { days: 3, total: 888 },
        internal: { listTotal: 900, discountPercent: 5, tokens: 20, modelCalls: 1, rationale: 'secret-note' }
      }
    }
  }
}

function event(type: string, version: number, demand: Demand): AuditEntry {
  return { type, version, demand, label: '示例', at, note: 'secret', previous: null, actor: '买家' }
}

test('only revised fields change, including a later return to the original value', () => {
  const first = Object.freeze({ ...terms, hidden: 'secret' })
  const patch = { maxDays: 2, hidden: 'secret' }
  const second = mergeDemand(first, patch)
  const third = mergeDemand(second, { maxDays: 3, budget: 810 })
  assert.deepEqual(second, { ...terms, maxDays: 2 })
  assert.deepEqual(third, { ...terms, budget: 810 })
  const events = [
    event('start', 1, first), event('delegate', 2, first), event('revise', 3, second),
    event('request-revision', 3, terms), event('revise', 4, third)
  ]
  const task = record(4, third)
  const expected = [
    undefined, undefined, { maxDays: { from: 3, to: 2 } }, undefined,
    { maxDays: { from: 2, to: 3 }, budget: { from: 800, to: 810 } }
  ]
  const view = taskView(buyer, task, events)
  assert.deepEqual(view.events.map(e => e.changes), expected)
  assert.doesNotMatch(JSON.stringify(view), /hidden|note|internal|offer|previousTerms/)
  const merchant = taskView({ id: 'm', role: 'merchant' }, task, events)
  assert.deepEqual(merchant.events.map(e => e.changes), expected)
  assert.deepEqual(taskView(buyer, task, events, true).availableActions, [])
  view.demand.budget = 100
  assert.equal(task.proposal.demand.budget, 810)
})

test('decision inputs project only authorized fields and keep the latest eight versions including the current one', () => {
  const history = Array.from({ length: 10 }, (_, i) => {
    const demand = { ...terms, budget: 801 + i, token: 'secret' }
    return { ...event(i ? 'revise' : 'start', i + 1, demand), previous: record(i + 1, demand).proposal }
  })
  const current = record(10, history[9].demand!)
  const context = buildContext(current, history, catalog)
  assert.deepEqual(context.public, { name: '商品', stock: 10, options: [{ days: 1, unitPrice: 110 }] })
  assert.deepEqual(context.merchant, { listTotal: 900, discountPercent: 5 })
  assert.deepEqual(context.shared.demand, { ...terms, budget: 810 })
  assert.deepEqual(context.shared.history.map(item => item.version), [3, 4, 5, 6, 7, 8, 9, 10])
  assert.deepEqual(context.shared.history[0].changes, { budget: { from: 802, to: 803 } })
  assert.doesNotMatch(JSON.stringify(context), /secret|token|cost|rationale|offer|label|modelCalls|actor|note/)
  context.public.options[0].unitPrice = 1
  context.shared.history[0].demand.budget = 1
  assert.equal(catalog.options[0].unitPrice, 110)
  assert.equal(history[2].demand!.budget, 803)
  assert.equal(taskView(buyer, current, history).events.length, 10)
})

test('missing versions never imply a change and malformed numeric fields cannot smuggle private data', () => {
  const incomplete = [event('start', 1, terms), event('revise', 3, { ...terms, maxDays: 1 })]
  const current = record(3, incomplete[1].demand!)
  assert.equal(taskView(buyer, current, incomplete).events[1].changes, undefined)
  const malformed = { ...terms, budget: { secret: true } } as unknown as Demand
  const events = [event('start', 1, malformed)]
  assert.throws(() => taskView(buyer, current, events), { code: 'INTERNAL' })
  assert.throws(() => buildContext(current, events, catalog), { code: 'INTERNAL' })
  current.proposal.plan.internal.listTotal = { secret: true } as unknown as number
  assert.throws(() => buildContext(current, [], catalog), { code: 'INTERNAL' })
})
