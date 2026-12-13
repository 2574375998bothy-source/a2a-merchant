import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { FreshCatalog } from '../../contracts.ts'
import { minute, routeFacts } from './route.ts'

const schema = `
  CREATE TABLE IF NOT EXISTS stores (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, zone TEXT NOT NULL,
    unload_minutes INTEGER NOT NULL CHECK(unload_minutes > 0)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS inventory_batches (
    id TEXT PRIMARY KEY, sku TEXT NOT NULL, on_hand INTEGER NOT NULL CHECK(on_hand >= 0),
    reserved INTEGER NOT NULL CHECK(reserved BETWEEN 0 AND on_hand),
    days_left_on_arrival INTEGER NOT NULL CHECK(days_left_on_arrival >= 0)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS delivery_runs (
    id TEXT PRIMARY KEY, zone TEXT NOT NULL, period TEXT NOT NULL CHECK(period IN ('early','noon')),
    chilled INTEGER NOT NULL CHECK(chilled IN (0,1)),
    capacity_cases INTEGER NOT NULL CHECK(capacity_cases > 0),
    loaded_cases INTEGER NOT NULL CHECK(loaded_cases BETWEEN 0 AND capacity_cases),
    UNIQUE(zone, period)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS delivery_stops (
    run_id TEXT NOT NULL REFERENCES delivery_runs(id), position INTEGER NOT NULL CHECK(position > 0),
    store_id TEXT NOT NULL REFERENCES stores(id), arrival TEXT NOT NULL, depart TEXT NOT NULL,
    latest_arrival TEXT NOT NULL, CHECK(arrival <= latest_arrival AND arrival < depart),
    PRIMARY KEY(run_id, position), UNIQUE(run_id, store_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS travel_times (
    run_id TEXT NOT NULL REFERENCES delivery_runs(id), from_store TEXT NOT NULL REFERENCES stores(id),
    to_store TEXT NOT NULL REFERENCES stores(id), minutes INTEGER NOT NULL CHECK(minutes > 0),
    PRIMARY KEY(run_id, from_store, to_store), CHECK(from_store <> to_store)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS pricing_rules (
    batch_id TEXT PRIMARY KEY REFERENCES inventory_batches(id), unit_price_sen INTEGER NOT NULL,
    floor_sen INTEGER NOT NULL CHECK(floor_sen BETWEEN 1 AND unit_price_sen),
    needs_explicit_batch_acceptance INTEGER NOT NULL CHECK(needs_explicit_batch_acceptance IN (0,1))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS fulfillment_costs (
    run_id TEXT PRIMARY KEY REFERENCES delivery_runs(id),
    incremental_cost_sen INTEGER NOT NULL CHECK(incremental_cost_sen >= 0)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS approval_rules (
    run_id TEXT PRIMARY KEY REFERENCES delivery_runs(id), extra_stop_approval TEXT CHECK(extra_stop_approval='dispatcher'),
    waiver_requires_cost_saving_at_least_fee INTEGER NOT NULL CHECK(waiver_requires_cost_saving_at_least_fee IN (0,1))
  ) STRICT;
`

// Insert in dependency order. The table and binding names are fixed here, never supplied by a request.
const bindings = {
  stores: 'id, name, zone, unloadMinutes',
  inventory_batches: 'id, sku, onHand, reserved, daysLeftOnArrival',
  delivery_runs: 'id, zone, period, chilled, capacityCases, loadedCases',
  delivery_stops: 'runId, position, storeId, arrival, depart, latestArrival',
  travel_times: 'runId, fromStore, toStore, minutes',
  pricing_rules: 'batchId, unitPriceSen, floorSen, needsExplicitBatchAcceptance',
  fulfillment_costs: 'runId, incrementalCostSen',
  approval_rules: 'runId, extraStopApproval, waiverRequiresCostSavingAtLeastFee'
}
const tables = Object.keys(bindings) as (keyof typeof bindings)[]
type Seed = { version: string; catalogVersion: string } &
  Record<keyof typeof bindings, Record<string, string | number | boolean | null>[]>

const variants = {
  base: '',
  'stock-low': "UPDATE inventory_batches SET reserved=on_hand-5 WHERE id='M2'",
  'shelf-life': "UPDATE inventory_batches SET days_left_on_arrival=2 WHERE id='M2'",
  'early-full': "UPDATE delivery_runs SET loaded_cases=capacity_cases WHERE id='AM-01'",
  'tight-stop': "UPDATE delivery_stops SET latest_arrival='06:40' WHERE run_id='AM-01' AND store_id='MINIMART'",
  'noon-full': "UPDATE delivery_runs SET loaded_cases=capacity_cases WHERE id='NOON-02'",
  'low-saving': "UPDATE fulfillment_costs SET incremental_cost_sen=500 WHERE run_id='NOON-02'"
}

function loadSeed() {
  const data = JSON.parse(readFileSync(new URL('./freshlink.v1.json', import.meta.url), 'utf8')) as Seed
  if (data.version !== '1.0.0' || data.stores.length !== 8 ||
      data.inventory_batches.length !== 36 || data.delivery_runs.length !== 4 ||
      data.approval_rules.length !== data.delivery_runs.length ||
      data.fulfillment_costs.length !== data.delivery_runs.length) {
    throw new Error('FreshLink 受保护资源版本或数量不匹配')
  }
  return data
}

function insertSeed(db: DatabaseSync, data: Seed, variant: string) {
  db.exec(schema)
  for (const table of tables) {
    const keys = bindings[table].split(', ')
    const insert = db.prepare(`INSERT INTO ${table} VALUES (${keys.map(() => '?').join(', ')})`)
    for (const row of data[table]) {
      if (Object.keys(row).length !== keys.length || !keys.every(k => Object.hasOwn(row, k))) {
        throw new Error('FreshLink 种子字段异常 ' + table)
      }
      insert.run(...keys.map(key => {
        const value = row[key]
        if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('FreshLink 数值异常 ' + key)
        return typeof value === 'boolean' ? Number(value) : value
      }))
    }
  }
  db.exec(variants[variant as keyof typeof variants])
  db.prepare('INSERT INTO freshlink_seed VALUES (1, ?, ?, ?)').run(data.version, data.catalogVersion, variant)
}

export function initialize(db: DatabaseSync, catalog: FreshCatalog, variant: string, reset: boolean) {
  if (!Object.hasOwn(variants, variant)) throw new Error('FreshLink 未知数据场景')
  const data = loadSeed()
  // SAVEPOINT works both standalone and inside a caller's task-reset transaction.
  db.exec('SAVEPOINT freshlink_init')
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS freshlink_seed (
        id INTEGER PRIMARY KEY CHECK(id=1), version TEXT NOT NULL,
        catalog_version TEXT NOT NULL, variant TEXT NOT NULL
      ) STRICT;
    `)
    const current = db.prepare('SELECT variant FROM freshlink_seed').get()
    if (reset && current) {
      for (const table of tables.toReversed()) db.exec('DELETE FROM ' + table)
      db.exec('DELETE FROM freshlink_seed')
    }
    if (!current || reset) insertSeed(db, data, variant)
    else if (current.variant !== variant) throw new Error('FreshLink 数据场景不同，请显式重置')
    verify(db, catalog, data)
    db.exec('RELEASE freshlink_init')
  } catch (error) {
    db.exec('ROLLBACK TO freshlink_init; RELEASE freshlink_init')
    throw error
  }
}

export function verify(db: DatabaseSync, catalog: FreshCatalog, data = loadSeed()) {
  const meta = db.prepare('SELECT version, catalog_version, variant FROM freshlink_seed').get()
  if (meta?.version !== data.version || meta.catalog_version !== data.catalogVersion ||
      catalog.version !== data.catalogVersion || !Object.hasOwn(variants, String(meta.variant))) {
    throw new Error('FreshLink 种子、目录版本或数据场景不一致')
  }
  for (const table of tables) {
    if (db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n !== data[table].length ||
        db.prepare(`PRAGMA foreign_key_check(${table})`).get() ||
        db.prepare(`PRAGMA quick_check(${table})`).get()!.quick_check !== 'ok') {
      throw new Error('FreshLink 表校验失败 ' + table)
    }
  }
  const products = new Map(catalog.products.map(p => [p.sku, p]))
  const seen = new Set<string>()
  const batches = db.prepare(`
    SELECT b.sku, b.days_left_on_arrival, p.unit_price_sen, p.needs_explicit_batch_acceptance
    FROM inventory_batches b LEFT JOIN pricing_rules p ON p.batch_id=b.id
  `).all()
  for (const b of batches) {
    const product = products.get(String(b.sku))
    if (!product) throw new Error('FreshLink 库存引用未知 SKU')
    seen.add(product.sku)
    if (b.unit_price_sen !== null && (Number(b.unit_price_sen) > product.unitPriceSen ||
        (Number(b.days_left_on_arrival) < product.standardDaysLeft && b.needs_explicit_batch_acceptance !== 1))) {
      throw new Error('FreshLink 批次授权价或短保同意条件异常')
    }
  }
  if (seen.size !== catalog.products.length) throw new Error('FreshLink 目录缺少对应批次')
  verifyRoutes(db, catalog)
}

function verifyRoutes(db: DatabaseSync, catalog: FreshCatalog) {
  const zones = new Map(catalog.delivery.map(d => [d.zone, d]))
  // Each delivery zone has exactly one early and one noon run in this seed version.
  const runs = db.prepare('SELECT id, zone, period, chilled FROM delivery_runs').all()
  if (runs.length !== zones.size * 2) throw new Error('FreshLink 配送区域缺少班次')
  const invalidTravel = db.prepare(`
    SELECT 1 FROM travel_times t JOIN delivery_runs r ON r.id=t.run_id
    JOIN stores a ON a.id=t.from_store JOIN stores b ON b.id=t.to_store
    WHERE a.zone<>r.zone OR b.zone<>r.zone
  `).get()
  if (invalidTravel) throw new Error('FreshLink 路段跨区')
  const stops = db.prepare(`
    SELECT s.position, s.arrival, s.depart, s.latest_arrival, shop.zone, shop.unload_minutes, t.minutes
    FROM delivery_stops s JOIN stores shop ON shop.id=s.store_id
    LEFT JOIN delivery_stops prev ON prev.run_id=s.run_id AND prev.position=s.position-1
    LEFT JOIN travel_times t ON t.run_id=s.run_id AND t.from_store=prev.store_id AND t.to_store=s.store_id
    WHERE s.run_id=? ORDER BY s.position
  `)
  for (const run of runs) {
    const terms = zones.get(String(run.zone))
    const route = stops.all(run.id)
    if (!terms || !route.length || run.chilled !== 1) throw new Error('FreshLink 冷链班次异常')
    let previousDeparture = 0
    for (const [i, stop] of route.entries()) {
      const arrival = minute(String(stop.arrival))
      const depart = minute(String(stop.depart))
      const latest = minute(String(stop.latest_arrival))
      if (stop.zone !== run.zone || stop.position !== i + 1 ||
          (i > 0 && (stop.minutes === null || previousDeparture + Number(stop.minutes) > arrival)) ||
          depart < arrival + Number(stop.unload_minutes) ||
          (run.period === 'early' && (arrival < minute(terms.from) || latest > minute(terms.until)))) {
        throw new Error('FreshLink 站序、配送区域或行驶时间异常')
      }
      previousDeparture = depart
    }
  }
  const unscheduled = db.prepare(`
    SELECT s.id, r.id AS run FROM stores s
    LEFT JOIN delivery_runs r ON r.zone=s.zone AND r.period='early'
    LEFT JOIN delivery_stops t ON t.run_id=r.id AND t.store_id=s.id
    WHERE t.store_id IS NULL
  `).all()
  for (const store of unscheduled) {
    if (!store.run || !routeFacts(db, String(store.run), String(store.id))) {
      throw new Error('FreshLink 门店缺少早班站点或完整插单路段')
    }
  }
}
