import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assess } from '../capability-engine/index.ts'
import { proposeTerms } from './index.ts'

test('delegation uses the fastest eligible exception and preserves the price approval requirement', () => {
  const options = assess({ quantity: 10, budget: 900, maxDays: 5 }, 10)
  assert.equal(options.exceptions.length, 2)
  options.exceptions.reverse()
  const proposed = proposeTerms(options)
  assert.equal(proposed.status, 'awaiting_approval')
  assert.deepEqual(proposed.offer, { days: 3, total: 900 })
  assert.deepEqual(proposed.selection, options.exceptions.find(c => c.days === 3)!.selection)
  assert.equal(proposed.internal.discountPercent, 10)
  assert.match(proposed.internal.rationale, /900 元，3 天交付/)
  assert.doesNotMatch(options.standard.internal.rationale, /拟报价|最快/)
  assert.equal(options.standard.status, 'escalation_suggested')
  assert.equal(options.standard.offer, undefined)
})
