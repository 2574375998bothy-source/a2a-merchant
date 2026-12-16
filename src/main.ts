import { isDeepStrictEqual } from 'node:util'
import { simulatedFleetAuthority, type FleetAuthority } from './security-governance/policy-enforcement/index.ts'
import { mkdirSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { BackhaulProposal, BackhaulTerms } from './contracts.ts'
import type { FleetPolicy } from './execution/capability-engine/index.ts'
import { negotiationProvider, type BackhaulAgent } from './execution/merchant-agent/index.ts'
import { backhaulData, dataRoot, decimal } from './resource/open-resources/index.ts'
import { backhaulGateway, demoGateway, gateway } from './access/agent-gateway/index.ts'
import { BackhaulManager, TaskManager, type BackhaulPlanningOptions, type PlanningOptions } from './coordination/task-manager/index.ts'
import { MemoryLogs, openDatabase } from './resource/memory-logs/index.ts'
import { BackhaulBookings, BusinessResources, loadCarrierScenario, loadCarrierEconomics } from './resource/protected-business-resources/index.ts'

// One connection keeps task transitions and protected business writes atomic.
export function createMerchant(db: DatabaseSync, clock: () => number = Date.now, options?: PlanningOptions) {
  return new TaskManager(new MemoryLogs(db, clock), new BusinessResources(db), options)
}

// Scenario assumptions, never read from a buyer's message or represented as public market facts.
type BackhaulOptions = Partial<FleetPolicy> & {
  costModel?: 'atri' | 'marten_26h1'
  agent?: BackhaulAgent
  planning?: BackhaulPlanningOptions
}

export function createBackhaul(db: DatabaseSync, options: BackhaulOptions = {}, clock = Date.now) {
  const { costModel, agent, planning, ...overrides } = options
  const fleet: FleetPolicy = {
    outboundNetCents: 500000, reeferHours: 40, alternativeContributionCents: 0,
    extraCostCents: 0, cycleTargetCents: 0, operationsVerified: true, ...overrides
  }
  if (typeof fleet.operationsVerified !== 'boolean' || Object.entries(fleet).some(([key, value]) =>
      key !== 'operationsVerified' && (typeof value !== 'number' || !Number.isSafeInteger(value) ||
        value < 0 || value > 100000000))) {
    throw new Error('请检查回程演示参数')
  }
  return new BackhaulManager(new MemoryLogs<BackhaulProposal>(db, clock), new BackhaulBookings(db),
    backhaulData(costModel), fleet, agent, planning)
}

export function createScenarioBackhaul(db: DatabaseSync, id: string, root = dataRoot, clock = Date.now,
                                       options: { economicsV1?: boolean; negotiationV1?: boolean;
                                         fleetAuthority?: () => FleetAuthority | undefined } = {}) {
  if (options.negotiationV1 && !options.economicsV1) throw Error('协商需要 V1 核价')
  const scenario = loadCarrierScenario(id, root)
  const { order, operations, authorization } = scenario
  const { market, runId, cartons } = order
  const { freight, diesel } = market
  if (!freight || !diesel || market.missing.length) {
    throw Error('情境市场参考不完整 · ' + JSON.stringify(market.missing))
  }
  const { order: trip, vehicle, driver } = operations
  const { fees, quoteValidMinutes } = authorization
  const cents = (value: string) => decimal(value).cents('exact')
  const rate = (dock: BackhaulTerms['dock']) => ({
    discount: cents(authorization.discountUsd[dock]), cap: cents(fees.waitCapUsd[dock])
  })
  const card = {
    scenario: { runId, cartons, quoteValidMinutes,
      docks: { flexible: rate('flexible'), reserved: rate('reserved'), guaranteed: rate('guaranteed') } },
    lowCents: cents(freight.lowUsd), centerCents: cents(freight.referenceUsd),
    assistCents: cents(fees.assistUsd), capCents: cents(fees.waitCapUsd.flexible),
    freeMinutes: fees.freeMinutes, stepMinutes: fees.stepMinutes, stepCents: cents(fees.stepUsd)
  }
  const logs = new MemoryLogs<BackhaulProposal>(db, clock), bookings = new BackhaulBookings(db)
  if (options.economicsV1) {
    const v1 = loadCarrierEconomics(scenario, root)
    // Historical facts are fixed at decisionAt. A changed archive needs a fresh
    // scenario, never an implicit switch to different evidence during a review.
    function unchanged() {
      try {
        const latest = loadCarrierScenario(id, root)
        return isDeepStrictEqual(latest, scenario) && isDeepStrictEqual(loadCarrierEconomics(latest, root), v1)
      } catch {
        return false
      }
    }
    const agent = options.negotiationV1 ? negotiationProvider : 'mock'
    return new BackhaulManager(logs, bookings, { ...card, economicsV1: true }, { v1 }, agent, {},
      { authority: options.fleetAuthority, unchanged, negotiationV1: options.negotiationV1 })
  }
  return new BackhaulManager(logs, bookings, {
    ...card, returnMiles: freight.miles,
    pickup: vehicle.deadheadToPickupMiles, empty: trip.directReturnMiles, positioning: trip.positioningMiles,
    outboundMiles: trip.outboundMiles, nonFuel: trip.costExcludingFuelUsdPerMile,
    diesel: diesel.usdPerUsGallon, lightMpg: trip.emptyMpg, heavyMpg: trip.loadedMpg, reeferGph: trip.reeferUsGalPerHour
  }, {
    outboundNetUsd: trip.outboundNetReceiptsUsd, reeferHours: trip.reeferHours,
    alternativeContributionUsd: trip.alternativeContributionUsd, extraCostUsd: trip.backhaulDeductionsUsd,
    cycleTargetUsd: authorization.minCycleProfitUsd, incrementalTargetUsd: authorization.minIncrementalProfitUsd,
    operationsVerified: trip.routeVerified && trip.payloadVerified && trip.temperatureVerified && driver.scheduleVerified &&
      driver.remainingDriveMinutes > 0 && Date.parse(vehicle.availableFrom) <= Date.parse(order.pickupAt)
  }, 'mock', {})
}

export function createDemo(origin: string) {
  return demoGateway(origin, () => {
    const db = openDatabase(':memory:', 'backhaul')
    try {
      const manager = createBackhaul(db, { agent: 'mock', planning: {} })
      return { manager, close() { manager.stop(); db.close() } }
    } catch (error) {
      db.close()
      throw error
    }
  })
}

if (import.meta.main && process.argv[2] === 'public-demo') {
  const server = createDemo(process.env.DEMO_ORIGIN ?? '')
  server.listen(Number(process.env.BACKHAUL_PORT ?? 4312), '127.0.0.1')
  process.once('SIGTERM', () => server.close())
  process.once('SIGINT', () => server.close())
} else if (import.meta.main && (process.argv[2] === 'backhaul' || process.argv[2] === 'scenario')) {
  const scenario = process.argv[2] === 'scenario'
  const buyer = process.env.A2A_BUYER_TOKEN ?? randomUUID()
  const merchant = process.env.A2A_MERCHANT_TOKEN ?? randomUUID()
  const temporary = scenario || process.argv.includes('--memory')
  if (!temporary) mkdirSync('.local', { recursive: true })
  const db = openDatabase(temporary ? ':memory:' : '.local/backhaul.sqlite', 'backhaul')
  const agent = process.argv.includes('--rules') ? 'rules' : 'mock'
  const planning = process.argv.includes('--async-planning') ? {} : undefined
  const economicsV1 = scenario && process.argv.includes('--economics-v1')
  const enableReview = process.argv.includes('--authorization-v1')
  const negotiationV1 = process.argv.includes('--negotiation-v1')
  if (negotiationV1 && !enableReview) throw Error('协商模式需要 --authorization-v1')
  if (enableReview && !economicsV1) throw Error('授权模式需要 scenario 和 --economics-v1')
  const authority = enableReview
    ? simulatedFleetAuthority(loadCarrierScenario(process.argv[3]).order.runId, Date.now()) : undefined
  const manager = scenario ? createScenarioBackhaul(db, process.argv[3], dataRoot, Date.now,
    { economicsV1, negotiationV1, fleetAuthority: () => authority })
    : createBackhaul(db, { agent, planning })
  const confirmer = enableReview ? process.env.A2A_CONFIRM_TOKEN : undefined
  if (enableReview && (!confirmer || !process.env.A2A_BUYER_TOKEN || !process.env.A2A_MERCHANT_TOKEN)) {
    throw Error('请分别设置本机询价、车队审核和受信确认凭证')
  }
  const server = backhaulGateway(manager, { buyer, merchant, confirmer })
  server.listen(Number(process.env.BACKHAUL_PORT ?? 4312), '127.0.0.1', () => {
    const address = server.address()
    if (address && typeof address !== 'string') console.log('回程运输控制台 · http://127.0.0.1:' + address.port,
      temporary ? '· 临时内存库' : '· .local/backhaul.sqlite',
      scenario ? '· 异步合成场景 ' + process.argv[3] + (economicsV1 ? ' · economics-v1' : '') : agent === 'rules' ? '· 纯规则' : planning ? '· 异步模拟' : '· 同步模拟')
    if (economicsV1) {
      if (!process.env.A2A_BUYER_TOKEN || !process.env.A2A_MERCHANT_TOKEN) {
        console.log('V1 不显示临时令牌。联调请在启动前设置两个不同的本机模拟令牌。')
      }
      return
    }
    if (!process.env.A2A_BUYER_TOKEN) console.log('本机临时货主令牌', buyer)
    if (!process.env.A2A_MERCHANT_TOKEN) console.log('本机临时车队令牌', merchant)
  })
  server.on('close', () => {
    manager.stop()
    db.close()
  })
  process.once('SIGINT', () => server.close())
  process.once('SIGTERM', () => server.close())
} else if (import.meta.main) {
  const { A2A_BUYER_TOKEN, A2A_MERCHANT_TOKEN, PORT = '4310' } = process.env
  const credentials = A2A_BUYER_TOKEN !== undefined || A2A_MERCHANT_TOKEN !== undefined
    ? { buyer: A2A_BUYER_TOKEN ?? '', merchant: A2A_MERCHANT_TOKEN ?? '' }
    : undefined

  mkdirSync('.local', { recursive: true })
  const db = openDatabase(credentials ? '.local/api.sqlite' : '.local/demo.sqlite')
  const asyncPlanning = process.argv.includes('--async-planning')
  const merchant = createMerchant(db, Date.now, asyncPlanning ? {} : undefined)
  const server = gateway(merchant, credentials)
  server.listen(Number(PORT), '127.0.0.1', () => {
    const mode = credentials ? 'Bearer API' : '本地模拟工作台'
    console.log('A2A Merchant · ' + mode + '  http://127.0.0.1:' + PORT)
  })
  server.on('close', () => {
    merchant.stop()
    db.close()
  })
  process.once('SIGINT', () => server.close())
  process.once('SIGTERM', () => server.close())
}
