import assert from 'node:assert/strict'
import test from 'node:test'
import { loadCarrierScenario } from '../../resource/protected-business-resources/index.ts'
import {
  checkRunReadiness, collectCostEvidence, type RunFacts, type RunSegment, type RunTerms
} from './run-readiness.ts'

const at = (time: string, day = '15') => '2026-12-' + day + 'T' + time + ':00-08:00'
const decision = at('08:00')
const terms: RunTerms = {
  runId: 'run', pickup: 'B', destination: 'C', pickupAt: at('09:00'), deliveryAt: at('12:00'),
  temperatureF: 31, driverAssist: true, dock: 'reserved'
}
const shift = {
  runId: 'run', driverId: 'd', remainingDriveMinutes: 180, remainingDutyMinutes: 255, nextRestAt: at('12:30')
}
const facts: RunFacts = {
  observedAt: at('07:00'), validFrom: at('07:00'), validUntil: at('09:00'),
  order: { runId: 'run', vehicleId: 'v', driverId: 'd', grossLb: 40000 },
  vehicle: { vehicleId: 'v', location: 'A', availableFrom: decision, payloadLb: 40000, minF: 31, maxF: 35 },
  driver: { ...shift, canAssist: true }, docks: { reserved: true, guaranteed: false },
  next: { location: 'D', latestAt: at('13:00'), bufferMinutes: 30 }
}
const segments: RunSegment[] = [
  { kind: 'deadhead', from: 'A', to: 'B', startAt: decision, endAt: at('09:00') },
  { kind: 'load', startAt: at('09:00'), endAt: at('09:30') },
  { kind: 'drive', from: 'B', to: 'C', startAt: at('09:30'), endAt: at('11:00') },
  { kind: 'rest', startAt: at('11:00'), endAt: at('11:15') },
  { kind: 'wait', startAt: at('11:15'), endAt: at('11:30') },
  { kind: 'unload', startAt: at('11:30'), endAt: at('12:00') },
  { kind: 'transfer', from: 'C', to: 'D', startAt: at('12:00'), endAt: at('12:30') }
]

function check(change: Partial<RunFacts> = {}, service: Partial<RunTerms> = {}, plan = segments) {
  return checkRunReadiness({ ...facts, ...change }, { ...terms, ...service }, plan, decision)
}

test('exact pickup, unloading, rest deadline, payload, temperature, next buffer and both budgets fit', () => {
  const before = structuredClone({ facts, terms, segments })
  const result = check()
  assert.equal(result.status, 'feasible')
  assert.deepEqual(result.blocked, [])
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.minutes, { calendar: 270, duty: 255, drive: 180, rest: 15 })
  assert.deepEqual({ facts, terms, segments }, before)
  assert.deepEqual(checkRunReadiness(facts, { ...terms, pickupAt: '2026-12-15T17:00:00Z' },
    segments.map(s => ({ ...s, endAt: new Date(s.endAt!).toISOString() })), '2026-12-15T16:00:00Z'), result)
})

test('one minute late or one minute short is enough, even after a break', () => {
  for (const [result, reason] of [
    [check({}, { pickupAt: at('08:59') }), 'pickupAt'],
    [check({}, { deliveryAt: at('11:59') }), 'deliveryAt'],
    [check({ driver: { ...facts.driver, remainingDriveMinutes: 179 } }), 'remainingDriveMinutes'],
    [check({ driver: { ...facts.driver, remainingDutyMinutes: 254 } }), 'remainingDutyMinutes'],
    [check({ driver: { ...facts.driver, nextRestAt: at('12:29') } }), 'nextRestAt'],
    [check({ next: { location: 'D', latestAt: at('12:59'), bufferMinutes: 30 } }), 'next.latestAt'],
    [check({ vehicle: { ...facts.vehicle, availableFrom: at('08:01') } }), 'availableFrom']
  ] as const) {
    assert.equal(result.status, 'infeasible', reason)
    assert.ok(result.blocked.includes(reason), reason)
  }
})

test('a known time conflict survives an absent route, including an impossible onward commitment', () => {
  const result = check({ vehicle: { ...facts.vehicle, availableFrom: at('09:01') },
    next: { latestAt: at('08:50') } }, {}, [])
  assert.equal(result.status, 'infeasible')
  assert.ok(result.blocked.includes('pickupAt'))
  assert.ok(result.blocked.includes('next.latestAt'))
  for (const kind of ['deadhead', 'load', 'drive', 'unload', 'transfer']) assert.ok(result.missing.includes(kind))
})

test('retain every mismatch, overload, unsupported service and missing fact together', () => {
  const result = check({
    order: { runId: 'other', driverId: 'other', vehicleId: 'other', grossLb: 40001 },
    driver: { ...facts.driver, runId: 'other', canAssist: false },
    vehicle: { ...facts.vehicle, minF: 32, location: undefined }, next: undefined
  }, { dock: 'guaranteed' })
  assert.equal(result.status, 'infeasible')
  for (const key of ['order.runId', 'driver.runId', 'driverId', 'vehicleId', 'payloadLb', 'temperatureF',
    'driverAssist', 'dock.guaranteed']) assert.ok(result.blocked.includes(key), key)
  assert.ok(result.missing.includes('location'))
  assert.ok(result.missing.includes('next'))
})

test('unknown is distinct from unavailable or confirmed absent', () => {
  for (const [change, reason] of [
    [{ vehicle: { ...facts.vehicle, location: '' } }, 'location'],
    [{ observedAt: at('08:01') }, 'observedAt'],
    [{ validUntil: decision }, 'validity'],
    [{ vehicle: { ...facts.vehicle, minF: undefined } }, 'minF'],
    [{ vehicle: { ...facts.vehicle, payloadLb: undefined } }, 'payloadLb'],
    [{ driver: { ...facts.driver, canAssist: undefined } }, 'driverAssist'],
    [{ docks: { guaranteed: true } }, 'dock.reserved'],
    [{ next: undefined }, 'next'],
    [{ next: { latestAt: at('12:59'), location: 'D' } }, 'next.bufferMinutes']
  ] as const) {
    const result = check(change)
    assert.equal(result.status, 'unknown', reason)
    assert.ok(result.missing.includes(reason), reason)
  }
  assert.equal(check({ next: 'none' }, {}, segments.slice(0, -1)).status, 'feasible')
  assert.equal(check({ driver: shift }, { driverAssist: false }).status, 'feasible')
  assert.equal(check({}, { dock: 'guaranteed' }).status, 'infeasible')
  assert.equal(check().status, 'feasible')
})

test('missing, unzoned or invalid times and unexplained intervals cannot certify the plan', () => {
  for (const endAt of [undefined, '2026-12-15T09:00:00', '2026-02-30T09:00:00Z', at('08:59')]) {
    assert.equal(check({}, {}, [{ ...segments[0], endAt }, ...segments.slice(1)]).status, 'unknown')
  }
  assert.equal(checkRunReadiness(facts, terms, segments, '2026-12-15T08:00:00').status, 'unknown')
  assert.equal(check({}, {}, segments.filter(s => s.kind !== 'wait')).status, 'unknown')
  assert.equal(check({}, {}, segments.filter(s => s.kind !== 'transfer')).status, 'unknown')
  assert.equal(check({}, {}, [{ ...segments[0], endAt: at('09:01') }, ...segments.slice(1)]).status, 'infeasible')
})

test('a late start proves a missed deadline even if the finish time is missing', () => {
  const unload = { kind: 'unload', startAt: at('12:01') } as const
  const late = check({ next: 'none' }, {}, [...segments.slice(0, 5), unload])
  assert.equal(late.status, 'infeasible')
  assert.ok(late.blocked.includes('deliveryAt'))
  assert.ok(late.missing.includes('segments[5].endAt'))
  assert.equal(late.minutes, undefined)
})

test('early arrival needs an explicit wait and cannot hide a minute of duty or a break', () => {
  const early = [{ ...segments[0], endAt: at('08:59') },
    { kind: 'wait', startAt: at('08:59'), endAt: at('09:00') } as const, ...segments.slice(1)]
  assert.equal(check({}, {}, early).status, 'feasible')
  assert.deepEqual(check({}, {}, early).minutes, { calendar: 270, duty: 255, drive: 179, rest: 15 })
  const due = check({ driver: { ...facts.driver, nextRestAt: at('10:59') } }, {}, early)
  assert.ok(due.blocked.includes('nextRestAt'))
  assert.equal(check({ driver: { ...facts.driver, nextRestAt: at('11:00') } }, {}, early).status, 'unknown')
})

test('route continuity includes the observed origin, both stops and the next site', () => {
  for (const i of [0, 2, 6]) {
    const plan = structuredClone(segments)
    Object.assign(plan[i], { from: 'wrong' })
    assert.equal(check({}, {}, plan).status, 'infeasible')
  }
  assert.equal(check({ next: { location: 'E', latestAt: at('13:00'), bufferMinutes: 30 } }).status, 'infeasible')
})

test('an overnight rest cannot create hours or a new shift for a different driver', () => {
  const startAt = at('07:00', '16')
  const nextShift = { ...shift, remainingDutyMinutes: 30, remainingDriveMinutes: 0, nextRestAt: at('07:30', '16') }
  const overnight = (rest: RunSegment) => check({ next: 'none',
    driver: { ...facts.driver, remainingDriveMinutes: 150, remainingDutyMinutes: 180, nextRestAt: at('11:00') }
  }, { deliveryAt: at('07:30', '16') }, [...segments.slice(0, 3), rest,
    { kind: 'unload', startAt, endAt: at('07:30', '16') }])
  const rest = { kind: 'rest', startAt: at('11:00'), endAt: startAt } as const
  assert.equal(overnight(rest).status, 'unknown')
  assert.equal(overnight({ ...rest, nextShift }).status, 'feasible')
  assert.equal(overnight({ ...rest, nextShift: { ...nextShift, driverId: 'other' } }).status, 'infeasible')
  assert.equal(overnight({ ...rest, nextShift: { ...nextShift, remainingDutyMinutes: 29 } }).status, 'infeasible')
})

test('an undocumented overnight gap needs evidence, explicit work through the rest deadline conflicts', () => {
  const resume = at('07:00', '16')
  const service = { deliveryAt: at('07:30', '16') }
  const unload = { kind: 'unload', startAt: resume, endAt: service.deliveryAt } as const
  const preceding = segments.slice(0, 3)
  const gap = check({ next: 'none' }, service, [...preceding, unload])
  assert.equal(gap.status, 'unknown')
  assert.ok(gap.missing.includes('nextShift'))
  assert.ok(gap.missing.includes('gap'))
  assert.equal(gap.minutes, undefined)
  const waiting = check({ next: 'none' }, service, [
    ...preceding, { kind: 'wait', startAt: at('11:00'), endAt: resume }, unload
  ])
  assert.equal(waiting.status, 'infeasible')
  assert.ok(waiting.blocked.includes('nextRestAt'))
  assert.ok(waiting.blocked.includes('remainingDutyMinutes'))
})

// Only the test adapter reads the fixture. No pricing, policy or private loader types enter the checker.
for (const [id, reportDate, diesel, hours, receipts] of [
  ['gala-jan', '2024-01-22', '4.504', '40', '5000'],
  ['gala-feb', '2024-01-29', '4.508', '41.5', '3300.001']
]) test(id + ' has a verified snapshot but no timed route, load evidence, next commitment or split ledger', () => {
  const { order, operations: ops } = loadCarrierScenario(id)
  const { order: trip, vehicle, driver } = ops
  assert.ok(trip.routeVerified && driver.scheduleVerified && trip.payloadVerified && trip.temperatureVerified)
  const [pickup, destination] = order.lane.split(' → ')
  const result = checkRunReadiness({
    observedAt: ops.observedAt, validFrom: ops.validFrom, validUntil: ops.validUntil,
    order: { runId: trip.runId, vehicleId: trip.vehicleId, driverId: trip.driverId },
    vehicle: { vehicleId: vehicle.vehicleId, location: vehicle.location, availableFrom: vehicle.availableFrom },
    driver: { runId: driver.runId, driverId: driver.driverId, nextRestAt: driver.nextRestAt,
      remainingDriveMinutes: driver.remainingDriveMinutes, remainingDutyMinutes: driver.remainingDutyMinutes }
  }, { runId: order.runId, pickup, destination, pickupAt: order.pickupAt, deliveryAt: order.deliveryAt,
    temperatureF: order.temperatureF, dock: 'flexible', driverAssist: false }, [], order.decisionAt)
  assert.equal(result.status, 'unknown')
  assert.deepEqual(result.blocked, [])
  assert.deepEqual(result.missing.toSorted(), ['deadhead', 'load', 'drive', 'unload', 'next', 'grossLb',
    'payloadLb', 'minF', 'maxF', 'dock.flexible'].sort())
  assert.equal(result.minutes, undefined)

  const evidence = collectCostEvidence({
    weeklyDiesel: order.market.diesel, marketMiles: order.market.freight?.miles,
    directReturnMiles: trip.directReturnMiles, deadheadToPickupMiles: vehicle.deadheadToPickupMiles,
    positioningMiles: trip.positioningMiles, outboundMiles: trip.outboundMiles,
    emptyMpg: trip.emptyMpg, loadedMpg: trip.loadedMpg, reeferUsGalPerHour: trip.reeferUsGalPerHour,
    reeferHours: trip.reeferHours, costExcludingFuelUsdPerMile: trip.costExcludingFuelUsdPerMile,
    outboundNetReceiptsUsd: trip.outboundNetReceiptsUsd, backhaulDeductionsUsd: trip.backhaulDeductionsUsd
  }, false)
  assert.deepEqual(evidence.reference.missing, [])
  assert.deepEqual(evidence.reference.inputs, { marketMiles: 1250, reeferHours: hours, costExcludingFuelUsdPerMile: '1.854',
    weeklyDiesel: { reportDate, ageDays: 3, usdPerUsGallon: diesel, frequency: 'weekly' } })
  assert.equal(evidence.empty.inputs.directReturnMiles, '1135')
  assert.equal(evidence.loaded.inputs.deadheadToPickupMiles, '143')
  assert.equal(evidence.loaded.inputs.backhaulDeductionsUsd, '0')
  assert.equal(evidence.cycle.inputs.outboundNetReceiptsUsd, receipts)
  assert.ok(evidence.empty.missing.includes('emptyFeasible'))
  assert.ok(evidence.loaded.missing.includes('loadedMiles'))
  assert.ok(evidence.loaded.missing.includes('loadedReeferHours'))
  assert.ok(evidence.cycle.missing.includes('outboundReeferHours'))
  assert.equal(evidence.ledger.mode, 'unknown')
  assert.deepEqual(evidence.ledger.missing, ['costBasis'])
  for (const path of [evidence.empty, evidence.loaded, evidence.cycle]) {
    assert.ok(path.missing.includes('netDieselUsdPerUsGallon'))
    assert.ok(path.missing.includes('fuelCoverage'))
  }
})

test('no empty baseline affects only comparison, no implied wait, assist cost or guaranteed savings', () => {
  for (const emptyFeasible of [false, undefined]) {
    const input = { emptyFeasible, emptyComparable: true, emptyReeferHours: '0', waitCapUsd: '75', discountUsd: '300' }
    const before = structuredClone(input)
    const evidence = collectCostEvidence(input, true)
    assert.deepEqual(input, before)
    assert.ok(evidence.empty.missing.includes('emptyFeasible'))
    assert.equal(evidence.empty.inputs.emptyFeasible, emptyFeasible)
    assert.equal(evidence.empty.inputs.emptyReeferHours, '0')
    assert.ok(evidence.loaded.missing.includes('waitCoverage'))
    assert.ok(evidence.loaded.missing.includes('assistAccounting'))
    assert.ok(evidence.cycle.missing.includes('allocationCoverage'))
    assert.deepEqual(evidence.ledger.inputs, {})
    assert.doesNotMatch(JSON.stringify(evidence), /waitCap|discount|saving/)
    assert.equal(check().status, 'feasible')
  }
})

test('keep independently supplied hours, net diesel, waiting and labor evidence in their own scopes', () => {
  const inputs = {
    emptyComparable: false, emptyFeasible: true, emptyReeferHours: '0.00', loadedReeferHours: '5.25',
    outboundReeferHours: '9', netDieselUsdPerUsGallon: '4.23', waitCoverage: true, waitBurdenUsd: '0',
    assistAccounting: 'net', assistCostUsd: '12.345'
  } as const
  const { reference, empty, loaded, cycle } = collectCostEvidence(inputs, true)
  assert.deepEqual(reference.missing, ['weeklyDiesel'])
  assert.ok(empty.missing.includes('emptyComparable'))
  assert.ok(!empty.missing.includes('reeferUsGalPerHour'))
  assert.ok(loaded.missing.includes('reeferUsGalPerHour'))
  assert.equal(loaded.inputs.loadedReeferHours, '5.25')
  assert.equal(loaded.inputs.assistCostUsd, '12.345')
  assert.equal(loaded.inputs.waitBurdenUsd, '0')
  assert.equal(cycle.inputs.outboundReeferHours, '9')
  assert.equal(cycle.inputs.netDieselUsdPerUsGallon, '4.23')
  assert.equal(cycle.inputs.assistCostUsd, undefined)
})

test('3B requires a pair of totals or all four parts, no mixing or duplicate labor', () => {
  const totals = { deltaUsd: '-1.25', cycleUsd: '500.01' }
  const parts = { avoidableLoadedUsd: '1', avoidableEmptyUsd: '2', outboundCostUsd: '4', allocatedOnlyUsd: '0' }
  assert.deepEqual(collectCostEvidence(totals, false).ledger, { mode: 'verified_totals', inputs: totals, missing: [] })
  assert.deepEqual(collectCostEvidence(parts, false).ledger, { mode: 'split', inputs: parts, missing: [] })
  assert.deepEqual(collectCostEvidence({ deltaUsd: '0' }, false).ledger.missing, ['cycleUsd'])
  assert.deepEqual(collectCostEvidence({ outboundCostUsd: '3' }, false).ledger.missing,
    ['avoidableEmptyUsd', 'avoidableLoadedUsd', 'allocatedOnlyUsd'])
  assert.throws(() => collectCostEvidence({ ...totals, allocatedOnlyUsd: '0' }, false), /混用/)
  assert.throws(() => collectCostEvidence({ cycleUsd: '0', ...parts }, false), /混用/)
  assert.ok(collectCostEvidence({ assistAccounting: 'net' }, true).loaded.missing.includes('assistCostUsd'))
  assert.throws(() => collectCostEvidence({ assistAccounting: 'in_costs', assistCostUsd: '0' }, true), /协助/)
})
