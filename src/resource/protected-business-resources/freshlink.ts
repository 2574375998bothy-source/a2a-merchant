import type { DatabaseSync } from 'node:sqlite'
import type { FreshCatalog } from '../../contracts.ts'
import { routeFacts } from './route.ts'
import { initialize, verify } from './seed.ts'

type Batch = { id: string; onHand: number; reserved: number; daysLeftOnArrival: number }
type Run = {
  id: string; period: 'early' | 'noon'; chilled: boolean
  capacityCases: number; loadedCases: number; arrival: string | null
}

// Internal facts for the capability engine. No buyer inputs or shared views live here.
export class FreshResources {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  initialize(catalog: FreshCatalog, variant = 'base') {
    initialize(this.#db, catalog, variant, false)
  }

  reset(catalog: FreshCatalog, variant = 'base') {
    initialize(this.#db, catalog, variant, true)
  }

  verify(catalog: FreshCatalog) {
    verify(this.#db, catalog)
  }

  storeIds() {
    return this.#db.prepare('SELECT id FROM stores ORDER BY id').all().map(row => String(row.id))
  }

  getInventoryFacts(sku: string): Batch[] {
    return this.#db.prepare(`
      SELECT id, on_hand AS onHand, reserved, days_left_on_arrival AS daysLeftOnArrival
      FROM inventory_batches WHERE sku=? ORDER BY days_left_on_arrival, id
    `).all(sku).map(row => ({ ...row }) as Batch)
  }

  getDeliveryFacts(storeId: string): { zone: string; runs: Run[] } {
    const store = this.#db.prepare('SELECT zone FROM stores WHERE id=?').get(storeId)
    if (!store) throw new Error('FreshLink 未知门店')
    const rows = this.#db.prepare(`
      SELECT r.id, r.period, r.chilled, r.capacity_cases AS capacityCases,
             r.loaded_cases AS loadedCases, s.arrival
      FROM delivery_runs r LEFT JOIN delivery_stops s ON s.run_id=r.id AND s.store_id=?
      WHERE r.zone=? ORDER BY r.period, r.id
    `).all(storeId, store.zone) as (Omit<Run, 'chilled'> & { chilled: number })[]
    return { zone: String(store.zone), runs: rows.map(r => ({ ...r, chilled: r.chilled === 1 })) }
  }

  getRouteFacts(runId: string, storeId: string) {
    return routeFacts(this.#db, runId, storeId)
  }

  getPricingAuthority(sku: string, batchId: string) {
    const row = this.#db.prepare(`
      SELECT p.unit_price_sen, p.floor_sen, p.needs_explicit_batch_acceptance
      FROM pricing_rules p JOIN inventory_batches b ON b.id=p.batch_id
      WHERE b.sku=? AND b.id=?
    `).get(sku, batchId)
    return row ? {
      unitPriceSen: Number(row.unit_price_sen), floorSen: Number(row.floor_sen),
      needsExplicitBatchAcceptance: row.needs_explicit_batch_acceptance === 1
    } : null
  }

  getFulfillmentCosts(runId: string) {
    const row = this.#db.prepare('SELECT incremental_cost_sen FROM fulfillment_costs WHERE run_id=?').get(runId)
    if (!row) throw new Error('FreshLink 缺少班次履约成本')
    return { incrementalCostSen: Number(row.incremental_cost_sen) }
  }

  getApprovalRules(runId: string) {
    const row = this.#db.prepare(`
      SELECT extra_stop_approval, waiver_requires_cost_saving_at_least_fee FROM approval_rules WHERE run_id=?
    `).get(runId)
    if (!row) throw new Error('FreshLink 缺少班次授权')
    return {
      extraStopApproval: row.extra_stop_approval as 'dispatcher' | null,
      waiverRequiresCostSavingAtLeastFee: row.waiver_requires_cost_saving_at_least_fee === 1
    }
  }
}
