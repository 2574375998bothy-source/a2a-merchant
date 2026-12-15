import assert from 'node:assert/strict'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { backhaulData, decimal, loadOrderScenario, marketSnapshot } from './index.ts'

test('exact as-of lookup keeps fractional cents, links return only, and distinguishes reference bands', () => {
  const s = marketSnapshot('2024-01-25')
  assert.equal(s.purchase?.usdPerCarton, '27.675')
  assert.equal(s.diesel?.usdPerUsGallon, '4.504')
  assert.equal(s.freight?.lowUsd, '3000')
  assert.equal(s.freight?.referenceUsd, '3350')
  assert.equal(s.freight?.basis, 'range')
  assert.equal(s.capacity?.level, 4)
  assert.deepEqual(s.missing, [])
  const mostly = marketSnapshot('2025-12-18')
  assert.equal(mostly.freight?.basis, 'mostly')
  assert.equal(mostly.freight?.referenceUsd, '2750')
  assert.equal(mostly.freight?.rangeMidUsd, '2850')
  assert.equal(mostly.freight?.mostlyLowUsd, '2600')
  assert.equal(mostly.sale, undefined)
  assert.equal(mostly.missing[0].ageDays, 64)
})

test('inclusive seven-day window, no interpolation or fallback to the legacy snapshot', () => {
  const s = marketSnapshot('2024-12-27')
  assert.equal(s.sale?.ageDays, 7)
  assert.equal(s.freight, undefined)
  assert.equal(s.capacity, undefined)
  assert.deepEqual(s.missing.map(g => [g.field, g.reason]), [
    ['freight', 'outside_window'], ['capacity', 'outside_window']
  ])
  assert.equal(marketSnapshot('2023-08-24').missing[0].reason, 'not_reported')
  assert.equal(marketSnapshot('2026-09-01').missing.length, 5)
  assert.equal(backhaulData().referenceDate, '2026-09-01')
  assert.throws(() => marketSnapshot('2024-02-30'))
  assert.throws(() => loadOrderScenario('../carrier'))
})

test('all published dates stay on their own side of the cutoff', () => {
  const dates = readFileSync('data/decision/04_agent/market_as_of.csv', 'utf8').trim().split(/\r?\n/).slice(1)
  const points = dates.map(line => marketSnapshot(line.split(',')[0]))
  assert.equal(points.length, 136)
  assert.equal(points.filter(p => !p.missing.length).length, 110)
  for (const p of points) {
    for (const field of ['purchase', 'sale', 'freight', 'diesel', 'capacity'] as const) {
      const value = p[field]
      if (value) assert.ok(value.reportDate < p.asOf && value.ageDays >= 1 && value.ageDays <= 7)
      else assert.ok(p.missing.some(gap => gap.field === field))
    }
  }
})

test('reject duplicate, future, inconsistent, unsafe or wrongly denominated observations', t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'market-'))
  t.after(() => dir.remove())
  const root = pathToFileURL(dir.path + '/')
  cpSync('data/decision', join(dir.path, 'decision'), { recursive: true })
  function corrupt(file: string, before: string, after: string) {
    const path = new URL('decision/' + file, root)
    const source = readFileSync(path, 'utf8')
    assert.ok(source.includes(before))
    writeFileSync(path, source.replaceAll(before, after))
    assert.throws(() => marketSnapshot('2024-01-25', root))
    writeFileSync(path, source)
  }
  const input = '04_agent/market_as_of.csv'
  corrupt(input, 'return_freight_usd', 'renamed')
  corrupt(input, '2024-01-19,6,32.50', '2024-01-25,0,32.50')
  corrupt(input, '2024-01-19,6,32.50', '2024-01-19,3,32.50')
  corrupt(input, '2024-01-23,2,3350', '2024-01-23,2,3300')
  corrupt(input, '2024-02-01,', '2024-01-25,')
  corrupt('01_market/01_freight.csv', '2024-01-30,return', '2024-01-23,return')
  corrupt('01_market/02_purchase.csv', 'USD/carton', 'USD/kg')
  corrupt('01_market/04_diesel_weekly.csv', 'PADD5', 'PADD1')
  corrupt('catalog.csv', '美元/车', '美元/吨')
  const path = new URL('decision/01_market/01_freight.csv', root)
  writeFileSync(path, readFileSync(path, 'utf8').replace('2024-01-23,return', '2024-01-23,outbound'))
  const incomplete = marketSnapshot('2024-01-25', root)
  assert.equal(incomplete.freight, undefined)
  assert.equal(incomplete.missing[0].reason, 'missing_source')
})

test('exact decimal arithmetic rounds only at directional cent boundaries', () => {
  assert.equal(decimal('27.675').times(1000).cents('floor'), 2767500)
  assert.equal(decimal('1.001').cents('floor'), 100)
  assert.equal(decimal('1.001').cents('ceil'), 101)
  assert.equal(decimal('0.29').cents('floor'), 29)
  assert.equal(decimal('0.99').minus('1.001').cents('floor'), -2)
  assert.equal(decimal('0.99').minus('1.001').cents('ceil'), -1)
  assert.equal(decimal('1').div('3').times('3').cents('ceil'), 100)
  for (const value of ['-1', 'NaN', '1e30', '', ' 1', 'Infinity', '0x10', null, NaN, Infinity, -1]) {
    assert.throws(() => decimal(value))
  }
  assert.throws(() => decimal('100000000000000').cents('ceil'))
  assert.throws(() => decimal('9007199254740992'))
  assert.throws(() => decimal('1').div(0))
})
