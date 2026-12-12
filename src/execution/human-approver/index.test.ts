import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewNote, reviewOutcomes } from './index.ts'

test('approval only permits confirmation and distinguishes rejection from a revision request', () => {
  assert.equal(reviewOutcomes.approve[0], 'awaiting_confirmation')
  assert.equal(reviewOutcomes.reject[0], 'declined')
  assert.equal(reviewOutcomes['request-revision'][0], 'needs_revision')
})

test('review notes are optional and bounded before trimming', () => {
  assert.equal(reviewNote(undefined), '')
  assert.equal(reviewNote(' 核对完成 '), '核对完成')
  assert.equal(reviewNote('a'.repeat(500)).length, 500)
  for (const invalid of [null, 42, ' '.repeat(501)]) {
    assert.throws(() => reviewNote(invalid), { status: 400, code: 'INVALID_INPUT' })
  }
})
