import assert from 'node:assert/strict'
import test from 'node:test'
import { auditEntry } from './index.ts'

test('buyer confirmation and its inventory effects retain separate principals', () => {
  const buyer = { role: 'buyer', id: 'b' } as const
  const at = '2026-12-12T10:00:00Z'
  const confirm = auditEntry('confirm', '确认本版报价', buyer, 'req', at)
  assert.equal(confirm.principal, buyer.id)
  for (const type of ['ordered', 'unavailable']) {
    const entry = auditEntry(type, type, buyer, 'req', at)
    assert.equal(entry.actor, '业务系统')
    assert.equal(entry.principal, 'inventory')
    assert.equal(entry.requestId, confirm.requestId)
    assert.equal(entry.note, null)
  }
})
