import { readFileSync } from 'node:fs'
import { fields, type BackhaulTerms } from '../../contracts.ts'
import { count, dataRoot, flag, quantity, text, timestamp } from '../open-resources/index.ts'
import type { loadCarrierScenario } from './scenario.ts'

type Scenario = ReturnType<typeof loadCarrierScenario>
type Dock = BackhaulTerms['dock']
const identityKeys = 'synthetic owner scenarioId runId vehicleId driverId version source observedAt validFrom validUntil '

function requireEvidence(ok: unknown, key: string): asserts ok {
  if (!ok) throw Error('车队 V1 资料待核 · ' + key)
}

function read(id: string, group: 'carrier-runs' | 'carrier-costs', root: URL) {
  requireEvidence(/^[a-z0-9][a-z0-9-]{0,47}$/.test(id), 'scenarioId')
  const file = new URL('economics/synthetic/' + group + '/' + id + '.json', root)
  try {
    return fields(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    throw Error('车队 V1 资料缺失或格式错误 · ' + group)
  }
}

export function readCarrierRun(id: string, root = dataRoot) {
  return read(id, 'carrier-runs', root)
}

function record(value: unknown, keys: string) {
  const row = fields(value)
  const allowed = keys.split(' ')
  for (const name of Object.keys(row)) requireEvidence(allowed.includes(name), 'unexpected field ' + name)
  return row
}

function segment(value: unknown, order: Scenario['order'], driverId: string) {
  const { kind, startAt, endAt } = fields(value)
  const interval = { startAt: timestamp(startAt), endAt: timestamp(endAt) }
  const common = 'kind startAt endAt'
  switch (kind) {
    case 'drive': case 'deadhead': case 'transfer': {
      const leg = record(value, common + ' from to')
      return { kind, ...interval, from: text(leg.from), to: text(leg.to) } as const
    }
    case 'wait': case 'prepare': case 'load': case 'unload':
      record(value, common)
      return { kind, ...interval } as const
    case 'rest': {
      const rest = record(value, common + ' nextShift')
      if (rest.nextShift === undefined) return { kind, ...interval } as const
      const shift = record(rest.nextShift, 'runId driverId remainingDriveMinutes remainingDutyMinutes nextRestAt')
      requireEvidence(shift.runId === order.runId, 'nextShift.runId')
      requireEvidence(shift.driverId === driverId, 'nextShift.driverId')
      return { kind, ...interval, nextShift: {
        runId: order.runId, driverId, remainingDriveMinutes: count(shift.remainingDriveMinutes),
        remainingDutyMinutes: count(shift.remainingDutyMinutes), nextRestAt: timestamp(shift.nextRestAt)
      } } as const
    }
    default: throw Error('unknown segment kind')
  }
}

function verify(raw: Record<string, unknown>, { order, operations: ops }: Scenario) {
  const identity = { synthetic: true, owner: 'carrier', scenarioId: order.scenarioId, runId: order.runId,
    vehicleId: ops.vehicle.vehicleId, driverId: ops.driver.driverId, version: '1' }
  for (const [key, expected] of Object.entries(identity)) requireEvidence(raw[key] === expected, key)
  text(raw.source)
  const at = Date.parse(order.decisionAt)
  requireEvidence(Date.parse(timestamp(raw.observedAt)) <= at, 'observedAt')
  requireEvidence(Date.parse(timestamp(raw.validFrom)) <= at && at < Date.parse(timestamp(raw.validUntil)), 'validity')
}

export function projectCarrierRun(scenario: Scenario, supplement?: unknown) {
  const { order, operations: ops } = scenario
  const { vehicle, order: trip, driver } = ops
  const [pickup, destination] = order.lane.split(' → ')
  const facts = {
    observedAt: ops.observedAt, validFrom: ops.validFrom, validUntil: ops.validUntil,
    order: { runId: trip.runId, vehicleId: trip.vehicleId, driverId: trip.driverId },
    vehicle: { vehicleId: vehicle.vehicleId, location: vehicle.location, availableFrom: vehicle.availableFrom },
    driver: { runId: driver.runId, driverId: driver.driverId, nextRestAt: driver.nextRestAt,
      remainingDriveMinutes: driver.remainingDriveMinutes, remainingDutyMinutes: driver.remainingDutyMinutes }
  }
  const terms: Pick<BackhaulTerms, 'dock' | 'driverAssist'> & {
    runId: string; pickup: string; destination: string; pickupAt: string; deliveryAt: string; temperatureF: number
  } = { runId: order.runId, pickup, destination, pickupAt: order.pickupAt,
    deliveryAt: order.deliveryAt, temperatureF: order.temperatureF, dock: 'flexible', driverAssist: false }
  const { decisionAt } = order
  if (supplement === undefined) return { facts, terms, decisionAt, plan: [] }

  const raw = record(supplement, identityKeys + 'grossLb payloadLb minF maxF docks next plan canAssist')
  verify(raw, scenario)
  const grossLb = count(raw.grossLb, 1), payloadLb = count(raw.payloadLb)
  requireEvidence(typeof raw.minF === 'number' && Number.isFinite(raw.minF), 'minF')
  requireEvidence(typeof raw.maxF === 'number' && Number.isFinite(raw.maxF) && raw.minF <= raw.maxF, 'maxF')
  const docks = record(raw.docks, 'flexible reserved guaranteed')
  const available = (key: Dock) => docks[key] === undefined ? undefined : flag(docks[key])
  const next: 'none' | ReturnType<typeof commitment> | undefined = raw.next === undefined || raw.next === 'none' ? raw.next : commitment(raw.next)
  requireEvidence(Array.isArray(raw.plan), 'plan')
  return {
    terms, decisionAt, plan: raw.plan.map(row => segment(row, order, driver.driverId)),
    facts: {
      ...facts, next,
      order: { ...facts.order, grossLb },
      vehicle: { ...facts.vehicle, payloadLb, minF: raw.minF, maxF: raw.maxF },
      driver: { ...facts.driver, canAssist: raw.canAssist === undefined ? undefined : flag(raw.canAssist) },
      docks: { flexible: available('flexible'), reserved: available('reserved'), guaranteed: available('guaranteed') }
    }
  }
}

function commitment(value: unknown) {
  const next = record(value, 'location latestAt bufferMinutes')
  return { location: text(next.location), latestAt: timestamp(next.latestAt), bufferMinutes: count(next.bufferMinutes) }
}

function amount(row: Record<string, unknown>, key: string, positive = false) {
  try {
    return quantity(row[key], positive)
  } catch {
    throw Error('车队 V1 成本缺失或数值无效 · ' + key)
  }
}

function costsForDock(value: unknown) {
  const dock = record(value, 'loadedNonFuelUsd waitBurdenUsd assistAccounting assistCostUsd assistedNonFuelUsd')
  const { assistAccounting } = dock
  requireEvidence(assistAccounting === undefined || assistAccounting === 'net' || assistAccounting === 'in_costs', 'assistAccounting')
  requireEvidence(assistAccounting === 'in_costs' || !Object.hasOwn(dock, 'assistedNonFuelUsd'), '协助成本口径冲突')
  requireEvidence(assistAccounting !== 'in_costs' || !Object.hasOwn(dock, 'assistCostUsd'), '协助重复计费')
  return {
    loadedNonFuelUsd: amount(dock, 'loadedNonFuelUsd'), waitBurdenUsd: amount(dock, 'waitBurdenUsd'),
    assistAccounting,
    ...(dock.assistCostUsd !== undefined && { assistCostUsd: amount(dock, 'assistCostUsd') }),
    ...(dock.assistedNonFuelUsd !== undefined && { assistedNonFuelUsd: amount(dock, 'assistedNonFuelUsd') })
  } as const
}

export function loadCarrierEconomics(scenario: Scenario, root = dataRoot) {
  const { order, operations: ops, authorization } = scenario
  const run = projectCarrierRun(scenario, readCarrierRun(order.scenarioId, root))
  const raw = record(read(order.scenarioId, 'carrier-costs', root), identityKeys +
    'units scope dieselBasis nonFuelBasis emptyFeasible emptyComparable fuelCoverage waitCoverage allocationCoverage ' +
    'loadedMiles emptyReeferHours loadedReeferHours outboundReeferHours emptyNonFuelUsd emptyWaitUsd outboundNonFuelUsd ' +
    'allocatedOnlyUsd settleAt options marketLowEnabled hardFloorEnabled hardFloorUsd discountEnabled referenceBasis mayQuote docks')
  verify(raw, scenario)
  requireEvidence(raw.units === 'USD,mi,h,USgal' && raw.scope === 'single-truck-single-run', 'units/scope')
  requireEvidence(raw.nonFuelBasis === 'excludes-fuel-wait-assist-deductions-allocation', '费用覆盖')
  const weeklyDiesel = order.market.diesel
  requireEvidence(raw.dieselBasis === 'weekly-proxy' && weeklyDiesel?.frequency === 'weekly', '周柴油代理')
  requireEvidence(raw.referenceBasis === 'market-reference', '折扣基准')
  const { order: trip, vehicle } = ops
  const costs = {
    weeklyDiesel, netDieselUsdPerUsGallon: quantity(weeklyDiesel.usdPerUsGallon, true),
    emptyFeasible: flag(raw.emptyFeasible), emptyComparable: flag(raw.emptyComparable),
    fuelCoverage: flag(raw.fuelCoverage), waitCoverage: flag(raw.waitCoverage), allocationCoverage: flag(raw.allocationCoverage),
    emptyMpg: trip.emptyMpg, loadedMpg: trip.loadedMpg, reeferUsGalPerHour: quantity(trip.reeferUsGalPerHour, true),
    directReturnMiles: trip.directReturnMiles, deadheadToPickupMiles: vehicle.deadheadToPickupMiles,
    loadedMiles: amount(raw, 'loadedMiles', true), positioningMiles: trip.positioningMiles, outboundMiles: trip.outboundMiles,
    emptyReeferHours: amount(raw, 'emptyReeferHours'), loadedReeferHours: amount(raw, 'loadedReeferHours', true),
    outboundReeferHours: amount(raw, 'outboundReeferHours', true), emptyNonFuelUsd: amount(raw, 'emptyNonFuelUsd'),
    emptyWaitUsd: amount(raw, 'emptyWaitUsd'), outboundNonFuelUsd: amount(raw, 'outboundNonFuelUsd'),
    outboundNetReceiptsUsd: trip.outboundNetReceiptsUsd, backhaulDeductionsUsd: trip.backhaulDeductionsUsd
  }
  const docks = record(raw.docks, 'flexible reserved guaranteed')
  const forDock = (key: Dock) => docks[key] === undefined ? undefined : costsForDock(docks[key])
  const options = contributions(raw, order.decisionAt)
  const hardFloorEnabled = flag(raw.hardFloorEnabled)
  return {
    run, costs, allocatedOnlyUsd: amount(raw, 'allocatedOnlyUsd'),
    docks: { flexible: forDock('flexible'), reserved: forDock('reserved'), guaranteed: forDock('guaranteed') },
    policy: {
      options, incrementUsd: authorization.minIncrementalProfitUsd, cycleProfitUsd: authorization.minCycleProfitUsd,
      marketLowEnabled: flag(raw.marketLowEnabled), hardFloorUsd: hardFloorEnabled ? amount(raw, 'hardFloorUsd') : undefined,
      discountEnabled: flag(raw.discountEnabled), mayQuote: flag(raw.mayQuote)
    }
  }
}

// Direct empty contributes zero. Negative net alternatives cannot improve that baseline.
function contributions(raw: Record<string, unknown>, decisionAt: string) {
  requireEvidence(Array.isArray(raw.options), '备选未核实')
  const decision = Date.parse(decisionAt), settle = Date.parse(timestamp(raw.settleAt))
  requireEvidence(settle > decision, 'settleAt')
  const ids = new Set(['direct-empty'])
  const options: string[] = []
  for (const value of raw.options) {
    const option = record(value, 'id feasible comparable observedAt expiresAt settleAt contributionUsd')
    const id = text(option.id)
    requireEvidence(!ids.has(id), '备选编号重复')
    ids.add(id)
    if (!flag(option.feasible) || Date.parse(timestamp(option.expiresAt)) <= decision) continue
    requireEvidence(flag(option.comparable) && Date.parse(timestamp(option.observedAt)) <= decision &&
      Date.parse(timestamp(option.settleAt)) === settle, '备选不可比或未核实')
    const signed = text(option.contributionUsd)
    const magnitude = quantity(signed.replace(/^-/, ''))
    if (!signed.startsWith('-')) options.push(magnitude)
  }
  return options
}
