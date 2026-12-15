import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadCarrierScenario } from './index.ts'

test('carrier private documents must be synthetic, current, linked, zoned and valid', t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'fleet-'))
  t.after(() => temp.remove())
  const root = pathToFileURL(temp.path + '/')
  for (const part of ['decision', 'scenarios']) cpSync('data/' + part, join(temp.path, part), { recursive: true })
  const read = () => loadCarrierScenario('gala-jan', root)
  assert.doesNotMatch(JSON.stringify(read()), /netGoodsCost|confirmedNetSale|maxAllInFreight/)
  for (const [key, value] of Object.entries({ synthetic: false, owner: 'shipper', scenarioId: 'gala-feb',
    validFrom: '2024-01-01T00:00:00', validUntil: '2024-01-25T00:00:00-08:00', version: '' })) {
    const file = new URL('scenarios/gala-jan/carrier/authorization.json', root)
    const original = readFileSync(file, 'utf8')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(original), [key]: value }))
    assert.throws(read, key)
    writeFileSync(file, original)
  }
  const ops = new URL('scenarios/gala-jan/carrier/operations.json', root)
  const original = JSON.parse(readFileSync(ops, 'utf8'))
  for (const invalid of [0, null, -1, 'NaN', '0', '1e999']) {
    original.order.loadedMpg = invalid
    writeFileSync(ops, JSON.stringify(original))
    assert.throws(read)
  }
})
