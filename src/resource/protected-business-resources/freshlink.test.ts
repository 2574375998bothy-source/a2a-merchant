import assert from 'node:assert/strict'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { openDatabase } from '../memory-logs/index.ts'
import { getCatalog } from '../open-resources/index.ts'
import { FreshResources } from './index.ts'

function setup(t: TestContext, profile: 'legacy' | 'freshlink' = 'freshlink') {
  const db = openDatabase(':memory:', profile)
  t.after(() => db.close())
  const facts = new FreshResources(db)
  const catalog = getCatalog()
  facts.initialize(catalog)
  return { db, facts, catalog }
}

test('FreshLink covers both zones and all SKUs without joining buyer data', t => {
  const { db, facts, catalog } = setup(t)
  assert.equal(facts.storeIds().length, 8)
  assert.equal(catalog.products.flatMap(p => facts.getInventoryFacts(p.sku)).length, 36)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM delivery_runs').get()!.n, 4)
  assert.deepEqual(facts.getInventoryFacts('MILK-001'), [
    { id: 'M1', onHand: 10, reserved: 2, daysLeftOnArrival: 1 },
    { id: 'M2', onHand: 14, reserved: 2, daysLeftOnArrival: 5 }
  ])
  assert.deepEqual(facts.getInventoryFacts('missing'), [])
  assert.deepEqual(facts.getDeliveryFacts('BAKERY').runs.map(r => r.id), ['AM-03', 'NOON-04'])
  assert.throws(() => facts.getDeliveryFacts('missing'), /未知门店/)
  assert.deepEqual(facts.getRouteFacts('AM-01', 'BREAKFAST'), {
    depart: '06:15', directMinutes: 20, toStoreMinutes: 10, unloadMinutes: 5,
    toNextMinutes: 11, nextLatest: '06:45'
  })
  assert.equal(facts.getRouteFacts('AM-01', 'MINIMART'), null)
  assert.equal(facts.getRouteFacts('AM-01', 'DELI'), null)
  assert.equal(facts.getRouteFacts('AM-03', 'DELI')?.toNextMinutes, 8)
  assert.equal(facts.getDeliveryFacts('MINIMART').runs[1].arrival, '13:15')
})

test('FreshLink an insertion must still protect the last stop after two intermediate unloads', t => {
  const { db, facts, catalog } = setup(t)
  const limit = () => facts.getRouteFacts('AM-03', 'DELI')?.nextLatest
  assert.equal(limit(), '06:12')
  // DELI changes BISTRO arrival to 06:07. The last store now needs BISTRO by 06:06.
  db.exec("UPDATE delivery_stops SET latest_arrival='06:47' WHERE store_id='JUICE'")
  facts.verify(catalog)
  assert.equal(limit(), '06:06')
  // A revised departure must never be brought forward to make an insertion fit.
  db.exec("UPDATE delivery_stops SET depart='06:36' WHERE store_id='GROCER' AND run_id='AM-03'")
  assert.equal(limit(), undefined)
  assert.throws(() => facts.verify(catalog), /行驶时间/)
})

test('FreshLink pricing is specific to both the lot and SKU, costs and approvals to a run', t => {
  const { facts } = setup(t)
  assert.deepEqual(facts.getPricingAuthority('YOG-001', 'Y1'), {
    unitPriceSen: 2800, floorSen: 2800, needsExplicitBatchAcceptance: true
  })
  assert.equal(facts.getPricingAuthority('MILK-001', 'Y1'), null)
  assert.equal(facts.getPricingAuthority('MILK-001', 'M1'), null)
  assert.equal(facts.getPricingAuthority('YOG-001', 'Y2'), null)
  assert.equal(facts.getFulfillmentCosts('AM-01').incrementalCostSen, 1400)
  assert.equal(facts.getFulfillmentCosts('NOON-02').incrementalCostSen, 200)
  assert.equal(facts.getApprovalRules('AM-01').extraStopApproval, 'dispatcher')
  assert.deepEqual(facts.getApprovalRules('NOON-02'), {
    extraStopApproval: null, waiverRequiresCostSavingAtLeastFee: true
  })
  assert.throws(() => facts.getApprovalRules('unknown'))
  assert.throws(() => facts.getFulfillmentCosts('unknown'))
})

test('FreshLink seed is idempotent, explicit resets isolate scenarios and legacy data', t => {
  const { db, facts, catalog } = setup(t, 'legacy')
  db.exec("UPDATE inventory_batches SET reserved=7 WHERE id='M2'; UPDATE inventory SET stock=42")
  facts.initialize(catalog)
  assert.equal(facts.getInventoryFacts('MILK-001')[1].reserved, 7)
  assert.throws(() => facts.initialize(catalog, 'stock-low'), /显式重置/)
  assert.throws(() => facts.reset(catalog, 'unknown'), /未知数据场景/)
  facts.reset(catalog, 'stock-low')
  const m = facts.getInventoryFacts('MILK-001')[1]
  assert.equal(m.onHand - m.reserved, 5)
  facts.reset(catalog, 'shelf-life')
  assert.equal(facts.getInventoryFacts('MILK-001')[1].daysLeftOnArrival, 2)
  assert.equal(facts.getInventoryFacts('MILK-001')[1].reserved, 2)
  facts.reset(catalog, 'early-full')
  const [early] = facts.getDeliveryFacts('BREAKFAST').runs
  assert.equal(early.capacityCases, early.loadedCases)
  facts.reset(catalog, 'tight-stop')
  assert.equal(facts.getRouteFacts('AM-01', 'BREAKFAST')?.nextLatest, '06:40')
  facts.reset(catalog, 'noon-full')
  const noon = facts.getDeliveryFacts('MINIMART').runs[1]
  assert.equal(noon.capacityCases, noon.loadedCases)
  facts.reset(catalog, 'low-saving')
  assert.equal(facts.getFulfillmentCosts('NOON-02').incrementalCostSen, 500)
  facts.reset(catalog)
  assert.equal(facts.getFulfillmentCosts('NOON-02').incrementalCostSen, 200)
  assert.equal(db.prepare('SELECT stock FROM inventory').get()!.stock, 42)
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 1)
})

test('FreshLink persistent store retains stock and variant across restarts without legacy tables', t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'freshlink-resources-'))
  const path = join(dir.path, 'warehouse.sqlite')
  const catalog = getCatalog()
  const db = openDatabase(path, 'freshlink')
  t.after(() => {
    if (db.isOpen) db.close()
    dir.remove()
  })
  new FreshResources(db).initialize(catalog, 'tight-stop')
  db.exec("UPDATE inventory_batches SET reserved=3 WHERE id='M2'")
  db.close()
  const restored = openDatabase(path, 'freshlink')
  try {
    const facts = new FreshResources(restored)
    facts.initialize(catalog, 'tight-stop')
    assert.equal(facts.getInventoryFacts('MILK-001')[1].reserved, 3)
    assert.equal(facts.getRouteFacts('AM-01', 'BREAKFAST')?.nextLatest, '06:40')
    assert.equal(restored.prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('inventory','orders')").get(), undefined)
  } finally {
    restored.close()
  }
})

test('FreshLink rejects invalid claims, route timing, quantities and unsafe short-lot authorization', t => {
  const { db, facts, catalog } = setup(t)
  assert.throws(() => facts.verify({ ...catalog, version: '2.0.0' }), /版本/)
  assert.throws(() => facts.verify({ ...catalog, products: catalog.products.slice(1) }), /SKU/)
  for (const sql of [
    "UPDATE inventory_batches SET reserved=on_hand+1 WHERE id='M2'",
    "UPDATE delivery_runs SET loaded_cases=capacity_cases+1 WHERE id='AM-01'",
    "UPDATE pricing_rules SET floor_sen=unit_price_sen+1 WHERE batch_id='Y1'",
    "UPDATE travel_times SET to_store='missing' WHERE from_store='BREAKFAST'"
  ]) assert.throws(() => db.exec(sql), /constraint failed/)
  for (const sql of [
    "UPDATE delivery_stops SET latest_arrival='26:00' WHERE store_id='CAFE'",
    "UPDATE travel_times SET minutes=40 WHERE from_store='CAFE' AND to_store='MINIMART'",
    "UPDATE travel_times SET to_store='BAKERY' WHERE from_store='BREAKFAST'",
    "UPDATE travel_times SET to_store='GROCER' WHERE from_store='DELI' AND run_id='AM-03'",
    "UPDATE pricing_rules SET unit_price_sen=4001 WHERE batch_id='Y1'",
    "UPDATE pricing_rules SET needs_explicit_batch_acceptance=0 WHERE batch_id='Y1'",
    "DELETE FROM approval_rules WHERE run_id='AM-01'"
  ]) {
    db.exec(sql)
    assert.throws(() => facts.verify(catalog), /FreshLink/)
    facts.reset(catalog)
  }
})

test('FreshLink invalid reload rolls back, and the caller can roll back a successful reset', t => {
  const { db, facts, catalog } = setup(t)
  facts.reset(catalog, 'low-saving')
  db.exec('BEGIN IMMEDIATE')
  assert.throws(() => facts.reset({ ...catalog, products: [] }), /SKU/)
  assert.equal(facts.getFulfillmentCosts('NOON-02').incrementalCostSen, 500)
  facts.reset(catalog)
  assert.equal(facts.getFulfillmentCosts('NOON-02').incrementalCostSen, 200)
  db.exec('ROLLBACK')
  assert.equal(facts.getFulfillmentCosts('NOON-02').incrementalCostSen, 500)
  facts.verify(catalog)
})
