import { randomUUID } from 'node:crypto'
import type { BackhaulManager } from '../../coordination/task-manager/index.ts'
import type { Credentials } from '../../security-governance/authn-authz/index.ts'
import { Fault } from '../../contracts.ts'

type Workspace = { manager: BackhaulManager; close(): void }
type Visit = Workspace & { tokens: Credentials; expires: number; writes: number }

// An invitation to try both simulated roles never grants access to a shared fleet.
export class DemoVisits {
  readonly origin: string
  readonly #create: () => Workspace
  readonly #clock: () => number
  readonly #byToken = new Map<string, Visit>()

  constructor(origin: string, create: () => Workspace, clock = Date.now) {
    const url = new URL(origin)
    if (url.protocol !== 'https:' || url.origin !== origin) throw Error('Expected an exact HTTPS origin')
    this.origin = origin
    this.#create = create
    this.#clock = clock
  }

  sweep(all = false) {
    const now = this.#clock()
    for (const visit of this.#byToken.values()) {
      if (!all && now < visit.expires) continue
      this.#byToken.delete(visit.tokens.buyer)
      this.#byToken.delete(visit.tokens.merchant)
      visit.close()
    }
  }

  start() {
    this.sweep()
    if (this.#byToken.size >= 2 * 64) throw new Fault(503, 'DEMO_FULL', 'Demo busy. Please try again later.')
    const tokens = { buyer: randomUUID(), merchant: randomUUID() }
    const visit = { ...this.#create(), tokens, expires: this.#clock() + 30 * 60_000, writes: 0 }
    for (const token of Object.values(tokens)) this.#byToken.set(token, visit)
    return tokens
  }

  resolve(header: string | undefined, write: boolean) {
    const visit = header?.startsWith('Bearer ') ? this.#byToken.get(header.slice(7)) : undefined
    if (!visit || visit.expires <= this.#clock()) {
      throw new Fault(401, 'UNAUTHENTICATED', 'Demo expired. Reload to start again.')
    }
    if (write && ++visit.writes > 60) throw new Fault(429, 'DEMO_LIMIT', 'Demo limit reached. Reload to start again.')
    return visit
  }
}
