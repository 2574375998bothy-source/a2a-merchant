import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadShipperScenario, shipperLimitCents } from './index.ts'

test('shipper alone uses exact amounts, floors after final aggregation and respects the approved cap', () => {
  const input = loadShipperScenario('gala-jan')
  assert.equal(input.operations.purchase.netGoodsCostUsd, '27675.000')
  assert.equal(input.limitCents, 382500)
  const ops = structuredClone(input.operations)
  ops.order.additionalHandlingCostUsd = '500.001'
  assert.equal(shipperLimitCents(ops, input.authorization), 382499)
  assert.equal(shipperLimitCents(ops, { ...input.authorization, maxAllInFreightUsd: '3000.009' }), 300000)
  assert.doesNotMatch(JSON.stringify(input), /outboundNet|reeferHours|emptyMpg|driverId/)
  assert.throws(() => shipperLimitCents(ops, { ...input.authorization, maxAllInFreightUsd: '-1' }))
})

test('reject foreign, missing, expired, future and timezone-free inputs without applying defaults', t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'shipper-'))
  t.after(() => dir.remove())
  const root = pathToFileURL(dir.path + '/')
  for (const part of ['decision', 'scenarios/gala-jan']) cpSync('data/' + part, join(dir.path, part), { recursive: true })
  for (const [path, patch] of [
    ['order', { decisionAt: '2024-01-25T00:00:00Z' }],
    ['order', { pickupAt: '2024-01-25T12:00:00' }],
    ['order', { pickupAt: '2024-02-30T01:00:00-08:00' }],
    ['shipper/operations', { observedAt: '2024-01-25T17:00:00Z' }],
    ['shipper/authorization', { synthetic: false }],
    ['shipper/authorization', { owner: 'carrier' }],
    ['shipper/authorization', { validUntil: '2024-01-25T16:00:00Z' }],
    ['shipper/authorization', { maxAllInFreightUsd: null }],
    ['shipper/authorization', { minLotProfitUsd: '100000000000000' }]
  ] as const) {
    const file = new URL('scenarios/gala-jan/' + path + '.json', root)
    const original = readFileSync(file, 'utf8')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(original), ...patch }))
    assert.throws(() => loadShipperScenario('gala-jan', root))
    writeFileSync(file, original)
  }
})
