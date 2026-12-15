import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { RecordState } from '../../contracts.ts'

export class BusinessResources {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  stock() {
    return this.#db.prepare('SELECT stock FROM inventory').get()!.stock as number
  }

  orderId(taskId: string) {
    const order = this.#db.prepare('SELECT id FROM orders WHERE task_id=?').get(taskId)
    return order ? String(order.id) : null
  }

  // Allocation and insertion belong to the same transaction as the task and receipt.
  placeOrder(record: RecordState, at: string) {
    const { id, version, proposal } = record
    const { total, days } = proposal.plan.offer!
    const { quantity } = proposal.demand
    const result = this.#db.prepare('UPDATE inventory SET stock=stock-? WHERE stock>=?').run(quantity, quantity)
    if (result.changes === 0) return false
    this.#db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), id, version, quantity, total, days, at)
    return true
  }
}

export { BackhaulBookings } from './backhaul.ts'
export { loadCarrierScenario } from './scenario.ts'
export { readCarrierRun, projectCarrierRun, loadCarrierEconomics } from './carrier-v1.ts'
