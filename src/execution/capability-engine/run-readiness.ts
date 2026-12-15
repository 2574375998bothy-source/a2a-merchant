import type { BackhaulTerms, MarketSnapshot, OrderScenario } from '../../contracts.ts'
import { timestamp } from '../../resource/open-resources/index.ts'

export type RunTerms = Pick<OrderScenario, 'runId' | 'pickupAt' | 'deliveryAt' | 'temperatureF'> &
  Pick<BackhaulTerms, 'dock' | 'driverAssist'> & { pickup: string; destination: string }

type Shift = {
  runId: string; driverId: string
  remainingDriveMinutes?: number; remainingDutyMinutes?: number; nextRestAt?: string
}

export type RunFacts = {
  observedAt?: string; validFrom?: string; validUntil?: string
  order: { runId: string; vehicleId: string; driverId: string; grossLb?: number }
  vehicle: {
    vehicleId: string; location?: string; availableFrom?: string
    payloadLb?: number; minF?: number; maxF?: number
  }
  driver: Shift & { canAssist?: boolean }
  docks?: Partial<Record<RunTerms['dock'], boolean>>
  next?: 'none' | { location?: string; latestAt?: string; bufferMinutes?: number }
}

// Stops inherit the previous location. A new allowance belongs to the same driver at the end of a rest.
export type RunSegment = { startAt?: string; endAt?: string } & (
  | { kind: 'deadhead' | 'drive' | 'transfer'; from?: string; to?: string }
  | { kind: 'load' | 'unload' | 'wait' | 'prepare' }
  | { kind: 'rest'; nextShift?: Shift }
)

export type RunReadiness = {
  status: 'feasible' | 'infeasible' | 'unknown'
  blocked: string[]
  missing: string[]
  minutes?: { calendar: number; drive: number; duty: number; rest: number }
}

const minute = 60_000
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' })

function present(value?: string): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function findings() {
  const blocked = new Set<string>(), missing = new Set<string>()
  function time(value: string | undefined, key: string) {
    try {
      return Date.parse(timestamp(value))
    } catch {
      missing.add(key)
      return NaN // Comparisons with an unknown instant must not manufacture a conflict.
    }
  }
  function measure(value: number | undefined, key: string, valid = (_n: number) => true) {
    if (value !== undefined && Number.isFinite(value) && valid(value)) return value
    missing.add(key)
    return NaN
  }
  function allowance(value: number | undefined, key: string) {
    return measure(value, key, n => Number.isSafeInteger(n) && n >= 0) * minute
  }
  function match(actual: string | undefined, expected: string | undefined, key: string) {
    if (!present(actual) || !present(expected)) missing.add(key)
    else if (actual !== expected) blocked.add(key)
  }
  function capability(value: boolean | undefined, key: string) {
    if (value === false) blocked.add(key)
    else if (value !== true) missing.add(key)
  }

  return { blocked, missing, time, measure, allowance, match, capability }
}

// This simulates supplied constraints only. It neither schedules a driver nor certifies regulatory compliance.
export function checkRunReadiness(facts: RunFacts, terms: RunTerms, plan: readonly RunSegment[],
                                  decisionAt: string): RunReadiness {
  const issues = findings()
  const { blocked, missing, measure, match, capability } = issues
  const { vehicle, order, driver } = facts
  if (!present(vehicle.location)) missing.add('location')
  match(order.runId, terms.runId, 'order.runId')
  match(vehicle.vehicleId, order.vehicleId, 'vehicleId')

  const gross = measure(order.grossLb, 'grossLb', n => n > 0)
  const capacity = measure(vehicle.payloadLb, 'payloadLb', n => n >= 0)
  if (gross > capacity) blocked.add('payloadLb')
  const low = measure(vehicle.minF, 'minF'), high = measure(vehicle.maxF, 'maxF')
  const target = measure(terms.temperatureF, 'temperatureF')
  if (target < low || target > high) blocked.add('temperatureF')
  if (typeof terms.driverAssist !== 'boolean') missing.add('driverAssist')
  else if (terms.driverAssist) capability(driver.canAssist, 'driverAssist')
  capability(facts.docks?.[terms.dock], 'dock.' + terms.dock)

  checkStops(facts, terms, plan, issues)
  const minutes = checkTimeline(facts, terms, plan, decisionAt, issues)
  return {
    status: blocked.size ? 'infeasible' : missing.size ? 'unknown' : 'feasible',
    blocked: [...blocked], missing: [...missing], minutes
  }
}

function checkStops({ vehicle, next }: RunFacts, terms: RunTerms, plan: readonly RunSegment[],
                    { blocked, missing, match }: ReturnType<typeof findings>) {
  // Match each leg to its endpoints even when another leg is absent.
  function leg(kind: 'deadhead' | 'drive' | 'transfer', origin?: string, destination?: string) {
    let location = origin, found = false
    for (const trip of plan) {
      if (trip.kind !== kind) continue
      found = true
      match(trip.from, location, kind + '.from')
      location = trip.to
    }
    if (found) match(location, destination, kind + '.to')
    else if (kind === 'drive' || !present(origin) || origin !== destination) missing.add(kind)
  }
  if (!present(terms.pickup)) missing.add('pickup')
  if (!present(terms.destination)) missing.add('destination')
  leg('deadhead', vehicle.location, terms.pickup)
  leg('drive', terms.pickup, terms.destination)
  for (const kind of ['load', 'unload'] as const) {
    const count = plan.filter(s => s.kind === kind).length
    if (!count) missing.add(kind)
    if (count > 1) blocked.add(kind)
  }
  if (!next) missing.add('next')
  else if (next !== 'none') {
    if (!present(next.location)) missing.add('next.location')
    leg('transfer', terms.destination, next.location)
  } else if (plan.some(s => s.kind === 'transfer')) blocked.add('next')
}

function checkTimeline(facts: RunFacts, terms: RunTerms, plan: readonly RunSegment[], decisionAt: string,
                       { blocked, missing, time, allowance, match }: ReturnType<typeof findings>) {
  const { vehicle, driver, order, next } = facts
  const decision = time(decisionAt, 'decisionAt')
  const pickup = time(terms.pickupAt, 'pickupAt'), delivery = time(terms.deliveryAt, 'deliveryAt')
  const available = time(vehicle.availableFrom, 'availableFrom')
  const from = time(facts.validFrom, 'validFrom'), until = time(facts.validUntil, 'validUntil')
  if (decision < from || decision >= until) missing.add('validity')
  if (time(facts.observedAt, 'observedAt') > decision) missing.add('observedAt')
  if (decision > pickup || available > pickup) blocked.add('pickupAt')
  if (pickup >= delivery || decision >= delivery || available >= delivery) blocked.add('deliveryAt')

  function startShift(shift: Shift, start: number) {
    match(shift.runId, terms.runId, 'driver.runId')
    match(shift.driverId, order.driverId, 'driverId')
    const drive = allowance(shift.remainingDriveMinutes, 'remainingDriveMinutes')
    const duty = allowance(shift.remainingDutyMinutes, 'remainingDutyMinutes')
    if (drive > duty) missing.add('shift.allowances')
    return { start, drive, duty, restAt: time(shift.nextRestAt, 'nextRestAt') }
  }

  let shift: ReturnType<typeof startShift> | undefined = startShift(driver, decision)
  let drive = 0, duty = 0, rest = 0
  let first = NaN, last = NaN, complete = plan.length > 0
  // Known lower bounds still apply if a time or a segment is missing.
  let latestKnown = -Infinity
  function record(...times: number[]) {
    for (const instant of times) if (instant > latestKnown) latestKnown = instant
  }
  record(decision, available, pickup)
  const stages = ['deadhead', 'load', 'drive', 'unload', 'transfer']
  let stage = -1
  for (const [i, segment] of plan.entries()) {
    const { kind } = segment
    const start = time(segment.startAt, 'segments[' + i + '].startAt')
    const end = time(segment.endAt, 'segments[' + i + '].endAt')
    const elapsed = end - start
    if (!i) first = start
    else if (start < last) blocked.add('overlap')
    else if (start > last) {
      missing.add('gap')
      // A missing interval proves neither uninterrupted duty nor renewed allowances.
      if (shift && (start >= shift.restAt || localDay.format(start) !== localDay.format(last))) shift = undefined
    }
    if (start < decision || end <= decision) blocked.add('decisionAt')
    if (start < available || end <= available) blocked.add('availableFrom')
    if (elapsed <= 0) blocked.add('duration')
    if (!(elapsed > 0) || (i > 0 && start !== last)) complete = false
    last = end
    record(start, end)

    const position = stages.indexOf(kind)
    if (position >= 0) {
      if (position < stage) blocked.add('sequence')
      stage = position
    }
    const lateArrival = kind === 'deadhead' && (end > pickup || start >= pickup)
    const missedSlot = kind === 'load' && (start < pickup || start > pickup || end <= pickup)
    if (lateArrival || missedSlot) blocked.add('pickupAt')
    if (position >= 0 && kind !== 'transfer' && (start >= delivery || end > delivery)) blocked.add('deliveryAt')

    if (kind === 'rest') {
      if (elapsed > 0) rest += elapsed
      if (segment.nextShift && elapsed > 0) shift = startShift(segment.nextShift, end)
      else if (shift && (end >= shift.restAt || !(elapsed > 0) || localDay.format(start) !== localDay.format(end))) {
        shift = undefined
      }
      continue
    }
    const driving = kind === 'deadhead' || kind === 'drive' || kind === 'transfer'
    if (elapsed > 0) {
      duty += elapsed
      if (driving) drive += elapsed
    }
    if (!shift) {
      missing.add('nextShift')
      continue
    }
    if (end > shift.restAt || start >= shift.restAt) blocked.add('nextRestAt')
    const workThrough = elapsed > 0 ? end - 1 : start
    if (Number.isFinite(shift.start) && Number.isFinite(workThrough) &&
        localDay.format(workThrough) !== localDay.format(shift.start)) missing.add('nextShift')
    if (elapsed > 0) {
      shift.duty -= elapsed
      if (driving) shift.drive -= elapsed
      if (shift.duty < 0) blocked.add('remainingDutyMinutes')
      if (shift.drive < 0) blocked.add('remainingDriveMinutes')
    }
  }
  if (next && next !== 'none') {
    const latest = time(next.latestAt, 'next.latestAt')
    const buffer = allowance(next.bufferMinutes, 'next.bufferMinutes')
    if (latestKnown > latest || latestKnown + buffer > latest) blocked.add('next.latestAt')
  }
  if (!complete) return
  return { calendar: (last - first) / minute, drive: drive / minute, duty: duty / minute, rest: rest / minute }
}

// The field lists double as output allowlists. The cycle extends the loaded path, never the empty one.
const totals = ['deltaUsd', 'cycleUsd'] as const
const parts = ['avoidableEmptyUsd', 'avoidableLoadedUsd', 'outboundCostUsd', 'allocatedOnlyUsd'] as const
const reference = ['marketMiles', 'reeferHours', 'costExcludingFuelUsdPerMile'] as const
const fuel = ['emptyMpg', 'netDieselUsdPerUsGallon', 'fuelCoverage'] as const
const empty = ['emptyFeasible', 'emptyComparable', 'directReturnMiles', ...fuel, 'emptyReeferHours',
  'emptyNonFuelUsd', 'emptyWaitUsd'] as const
const loaded = ['deadheadToPickupMiles', 'loadedMiles', ...fuel, 'loadedMpg', 'loadedReeferHours',
  'loadedNonFuelUsd', 'waitCoverage', 'backhaulDeductionsUsd'] as const
const cycle = ['positioningMiles', 'outboundMiles', ...fuel, 'loadedMpg', 'outboundReeferHours',
  'outboundNonFuelUsd', 'allocationCoverage', 'outboundNetReceiptsUsd'] as const

type CostField = typeof totals[number] | typeof parts[number] | typeof empty[number] | typeof loaded[number] |
  typeof cycle[number] | typeof reference[number] | 'reeferUsGalPerHour' | 'assistCostUsd' | 'waitBurdenUsd'
type Coverage = 'emptyFeasible' | 'emptyComparable' | 'fuelCoverage' | 'waitCoverage' | 'allocationCoverage'
export type CarrierCosts = Partial<Record<Exclude<CostField, Coverage | 'marketMiles'>, string> &
  Record<Coverage, boolean> & {
    weeklyDiesel: MarketSnapshot['diesel']; marketMiles: number; assistAccounting: 'net' | 'in_costs'
  }>

// Inventory of already validated, local facts. No amounts are inferred, combined or sent to the protocol.
export function collectCostEvidence(costs: CarrierCosts, driverAssist: boolean) {
  type Key = keyof CarrierCosts
  const supplied = (key: Key) => Object.hasOwn(costs, key)
  function evidence(required: readonly Key[], optional: readonly Key[] = []) {
    const inputs: CarrierCosts = {}, missing: Key[] = []
    for (const key of [...required, ...optional]) {
      const value = costs[key]
      if (supplied(key) && value != null && value !== '') Object.assign(inputs, { [key]: value })
      if (required.includes(key) && (inputs[key] == null || value === false)) missing.push(key)
    }
    return { inputs, missing }
  }

  const hasTotals = totals.some(supplied), hasParts = parts.some(supplied)
  if (hasTotals && hasParts) throw Error('成本总额和分项不能混用')
  const ledger = hasTotals ? { mode: 'verified_totals', ...evidence(totals) }
    : hasParts ? { mode: 'split', ...evidence(parts) }
    : { mode: 'unknown', inputs: {}, missing: ['costBasis'] }
  const labor: Key[] = []
  if (driverAssist) {
    labor.push('assistAccounting')
    if (costs.assistAccounting === 'net') labor.push('assistCostUsd')
    if (costs.assistAccounting === 'in_costs' && supplied('assistCostUsd')) throw Error('协助已入成本，不能重复列支')
  }
  function reefer(hours?: string): Key[] {
    return hours && /^0(\.0+)?$/.test(hours) ? [] : ['reeferUsGalPerHour']
  }
  return {
    reference: evidence(['weeklyDiesel'], reference),
    empty: evidence([...empty, ...reefer(costs.emptyReeferHours)]),
    loaded: evidence([...loaded, ...reefer(costs.loadedReeferHours), ...labor], ['waitBurdenUsd']),
    cycle: evidence([...cycle, ...reefer(costs.outboundReeferHours)]),
    ledger
  }
}
