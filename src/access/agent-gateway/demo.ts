import { randomUUID } from 'node:crypto'
import type { BackhaulManager } from '../../coordination/task-manager/index.ts'
import { authenticate, type Credentials } from '../../security-governance/authn-authz/index.ts'
import { Fault, type BackhaulTask, type BackhaulTerms } from '../../contracts.ts'

type Workspace = { manager: BackhaulManager; close(): void }
type Visit = Workspace & { tokens: Credentials; expires: number; writes: number }

// Same two unapproved examples as the fleet console. Never accept caller-supplied
// actions or prices here. Pricing and approval rules stay in the task manager.
const rounds: BackhaulTerms[] = [
  { dock: 'flexible', driverAssist: false },
  { dock: 'reserved', driverAssist: false, bidCents: 245000 },
  { dock: 'reserved', driverAssist: true, bidCents: 245000 },
  { dock: 'guaranteed', driverAssist: true, bidCents: 240000 }
]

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

  #release(visit: Visit) {
    this.#byToken.delete(visit.tokens.buyer)
    this.#byToken.delete(visit.tokens.merchant)
    visit.close()
  }

  sweep(all = false) {
    const now = this.#clock()
    for (const visit of this.#byToken.values()) {
      if (!all && now < visit.expires) continue
      this.#release(visit)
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

  // Only the creator receives both projections, and only for a fresh workspace.
  async startConsole(preview: 'fleet' | 'empty') {
    const tokens = this.start()
    const visit = this.resolve('Bearer ' + tokens.buyer, false)
    const { manager } = visit
    try {
      const buyer = authenticate({ authorization: 'Bearer ' + tokens.buyer }, tokens)
      const merchant = authenticate({ authorization: 'Bearer ' + tokens.merchant }, tokens)
      if (preview === 'fleet') {
        for (const example of [rounds.slice(0, 1), rounds]) {
          let row: BackhaulTask | undefined
          for (const terms of example) {
            visit.writes++
            const result: BackhaulTask = manager.execute(buyer, {
              ...terms, requestId: randomUUID(),
              ...(row ? { action: 'revise', version: row.version } : { action: 'start' })
            }, row?.id, row?.roomId)
            await manager.settle()
            row = manager.get(buyer, result.id)
            if (row.status !== 'awaiting_approval') break
          }
        }
      }
      return { ...tokens, initial: { buyer: manager.list(buyer), merchant: manager.list(merchant) } }
    } catch (error) {
      this.#release(visit)
      throw error
    }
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
