import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fields } from '../../contracts.ts'
import { count, dataRoot, flag, text, timestamp } from '../../resource/open-resources/index.ts'
import { loadCarrierScenario } from '../../resource/protected-business-resources/index.ts'
import {
  checkRunReadiness, collectCostEvidence, type RunFacts, type RunSegment, type RunTerms
} from './run-readiness.ts'

type Scenario = ReturnType<typeof loadCarrierScenario>
type Input = { facts: RunFacts; terms: RunTerms; plan: RunSegment[]; decisionAt: string }
const minutes = { calendar: 2880, drive: 1320, duty: 1590, rest: 1290 }
const gaps = ['deadhead', 'load', 'drive', 'unload', 'next', 'grossLb', 'payloadLb', 'minF', 'maxF', 'dock.flexible']

function profile(id: string) {
  const file = new URL('economics/synthetic/carrier-runs/' + id + '.json', dataRoot)
  return fields(JSON.parse(readFileSync(file, 'utf8')))
}

function run({ facts, terms, plan, decisionAt }: Input) {
  return checkRunReadiness(facts, terms, plan, decisionAt)
}

for (const [id, other, weight, day2] of [
  ['gala-jan', 'gala-feb', 42000, '2024-01-27'],
  ['gala-feb', 'gala-jan', 37800, '2024-02-03']
] as const) {
  const scenario = loadCarrierScenario(id)
  const { order, operations } = scenario

  test(id + ' without a supplement retains all ten gaps', () => {
    const result = run(project(scenario))
    assert.deepEqual(result, { status: 'unknown', blocked: [], missing: result.missing, minutes: undefined })
    assert.deepEqual(result.missing.toSorted(), gaps.toSorted())
  })

  test(id + ' rejects foreign, stale, future, malformed or overreaching supplements', () => {
    const raw = profile(id)
    assert.throws(() => project(scenario, profile(other)), /scenarioId/)
    for (const patch of [
      { synthetic: false }, { owner: 'shipper' }, { version: 2 }, { source: '' },
      { runId: 'other' }, { vehicleId: 'other' }, { driverId: 'other' },
      { observedAt: order.pickupAt }, { validFrom: order.pickupAt }, { validUntil: order.decisionAt },
      { pickupAt: order.deliveryAt }, { cartons: 1 }, { remainingDriveMinutes: 999 },
      { grossLb: String(weight) }, { minF: null }, { next: false }, { plan: {} },
      { docks: { flexible: 'true' } }, { plan: [{ kind: 'fly' }] }
    ]) assert.throws(() => project(scenario, { ...raw, ...patch }), JSON.stringify(patch))
    for (const patch of [{ runId: 'other' }, { driverId: 'other' }, { remainingDriveMinutes: '600' }]) {
      const copy = structuredClone(raw)
      assert.ok(Array.isArray(copy.plan))
      Object.assign(copy.plan[4].nextShift, patch)
      assert.throws(() => project(scenario, copy))
    }
    const boundary = { ...raw, validFrom: order.decisionAt, observedAt: order.decisionAt }
    assert.equal(run(project(scenario, boundary)).status, 'feasible')
  })

  test(id + ' complete plan is repeatable and preserves both sources and original shift', () => {
    const raw = profile(id)
    const sources = structuredClone({ scenario, raw })
    const input = project(scenario, raw)
    const before = structuredClone(input)
    assert.equal(input.facts.order.grossLb, weight)
    assert.equal(input.facts.vehicle.payloadLb, 44000)
    assert.deepEqual([input.facts.vehicle.minF, input.facts.vehicle.maxF], [30, 36])
    assert.deepEqual([input.facts.driver.remainingDriveMinutes, input.facts.driver.remainingDutyMinutes,
      input.facts.driver.nextRestAt], [580, 740, operations.driver.nextRestAt])
    assert.equal(input.facts.next, 'none')
    assert.equal(input.terms.dock, 'flexible')
    assert.equal(input.terms.driverAssist, false)
    for (const current of [input, input, project(scenario, raw)]) {
      assert.deepEqual(run(current), { status: 'feasible', blocked: [], missing: [], minutes })
    }
    assert.deepEqual(input, before)
    assert.deepEqual({ scenario, raw }, sources)
  })

  test(id + ' isolates dock, driver, follow-on, capacity and missing evidence cases', () => {
    const base = project(scenario, profile(id))
    const original = structuredClone(base)
    function verify(name: string, edit: (copy: Input) => void, blocked: string[] = [], missing: string[] = []) {
      const copy = structuredClone(base)
      edit(copy)
      const status = blocked.length ? 'infeasible' : missing.length ? 'unknown' : 'feasible'
      assert.deepEqual(run(copy), { status, blocked, missing, minutes }, name)
    }
    verify('reserved', x => { x.terms.dock = 'reserved' })
    verify('guaranteed', x => { x.terms.dock = 'guaranteed' }, ['dock.guaranteed'])
    verify('guarantee enabled', x => {
      x.terms.dock = 'guaranteed'
      x.facts.docks!.guaranteed = true
    })
    verify('one minute short', x => {
      const rest = x.plan[4]
      assert.ok(rest.kind === 'rest' && rest.nextShift?.remainingDriveMinutes === 600)
      rest.nextShift.remainingDriveMinutes = 599
    }, ['remainingDriveMinutes'])
    verify('overnight without new hours', x => {
      const rest = x.plan[4]
      assert.ok(rest.kind === 'rest')
      delete rest.nextShift
    }, [], ['nextShift'])
    for (const clock of ['09:00', '08:59']) {
      verify(clock, x => {
        x.facts.next = { location: 'Los Angeles', latestAt: day2 + 'T' + clock + ':00-08:00', bufferMinutes: 60 }
      }, clock === '09:00' ? [] : ['next.latestAt'])
    }
    verify('too warm', x => { x.facts.vehicle.minF = 32 }, ['temperatureF'])
    verify('one pound over', x => { x.facts.vehicle.payloadLb = weight - 1 }, ['payloadLb'])
    verify('no position', x => { delete x.facts.vehicle.location }, [], ['location', 'deadhead.from'])
    verify('unknown next', x => { delete x.facts.next }, [], ['next'])
    verify('unknown dock', x => { delete x.facts.docks }, [], ['dock.flexible'])
    verify('unknown assist', x => { x.terms.driverAssist = true }, [], ['driverAssist'])
    verify('cannot assist', x => {
      x.terms.driverAssist = true
      x.facts.driver.canAssist = false
    }, ['driverAssist'])
    assert.deepEqual(base, original)
  })

  test(id + ' incomplete costs and independent empty baseline evidence do not affect service', () => {
    const input = project(scenario, profile(id))
    const { order: trip, vehicle } = operations
    const costs = {
      weeklyDiesel: order.market.diesel, marketMiles: order.market.freight?.miles,
      directReturnMiles: trip.directReturnMiles, deadheadToPickupMiles: vehicle.deadheadToPickupMiles,
      positioningMiles: trip.positioningMiles, outboundMiles: trip.outboundMiles,
      emptyMpg: trip.emptyMpg, loadedMpg: trip.loadedMpg, reeferUsGalPerHour: trip.reeferUsGalPerHour,
      reeferHours: trip.reeferHours, costExcludingFuelUsdPerMile: trip.costExcludingFuelUsdPerMile,
      outboundNetReceiptsUsd: trip.outboundNetReceiptsUsd, backhaulDeductionsUsd: trip.backhaulDeductionsUsd
    }
    const states = [undefined, false, true]
    for (const emptyFeasible of states) for (const emptyComparable of states) {
      const { reference, empty, loaded, cycle, ledger } = collectCostEvidence(
        { ...costs, emptyFeasible, emptyComparable }, input.terms.driverAssist)
      assert.deepEqual(reference.missing, [])
      assert.equal(reference.inputs.weeklyDiesel?.frequency, 'weekly')
      assert.equal(reference.inputs.marketMiles, 1250)
      for (const [key, value] of Object.entries({ emptyFeasible, emptyComparable })) {
        assert.equal(Reflect.get(empty.inputs, key), value)
        assert.equal(Object.hasOwn(empty.inputs, key), value !== undefined)
        assert.equal(empty.missing.some(k => k === key), value !== true)
      }
      assert.equal(empty.inputs.directReturnMiles, '1135')
      assert.equal(loaded.inputs.deadheadToPickupMiles, '143')
      assert.equal(cycle.inputs.outboundNetReceiptsUsd, trip.outboundNetReceiptsUsd)
      const fuel = ['netDieselUsdPerUsGallon', 'fuelCoverage']
      assert.deepEqual(empty.missing.filter(k => k !== 'emptyFeasible' && k !== 'emptyComparable'),
        [...fuel, 'emptyReeferHours', 'emptyNonFuelUsd', 'emptyWaitUsd'])
      assert.deepEqual(loaded.missing, ['loadedMiles', ...fuel, 'loadedReeferHours', 'loadedNonFuelUsd', 'waitCoverage'])
      assert.deepEqual(cycle.missing, [...fuel, 'outboundReeferHours', 'outboundNonFuelUsd', 'allocationCoverage'])
      assert.deepEqual(ledger, { mode: 'unknown', inputs: {}, missing: ['costBasis'] })
      assert.equal(run(input).status, 'feasible')
    }
  })
}

// This adapter is private to the fixture tests. Only fields absent from the original projection can be added.
function record(value: unknown, keys: string) {
  const row = fields(value)
  const allowed = keys.split(' ')
  for (const name of Object.keys(row)) assert.ok(allowed.includes(name), 'unexpected field ' + name)
  return row
}

function segment(value: unknown, order: Scenario['order'], driverId: string): RunSegment {
  const { kind, startAt, endAt } = fields(value)
  const interval = { startAt: timestamp(startAt), endAt: timestamp(endAt) }
  const common = 'kind startAt endAt'
  switch (kind) {
    case 'drive': case 'deadhead': case 'transfer': {
      const leg = record(value, common + ' from to')
      return { kind, ...interval, from: text(leg.from), to: text(leg.to) }
    }
    case 'wait': case 'prepare': case 'load': case 'unload':
      record(value, common)
      return { kind, ...interval }
    case 'rest': {
      const rest = record(value, common + ' nextShift')
      if (rest.nextShift === undefined) return { kind, ...interval }
      const shift = record(rest.nextShift, 'runId driverId remainingDriveMinutes remainingDutyMinutes nextRestAt')
      assert.equal(shift.runId, order.runId, 'nextShift.runId')
      assert.equal(shift.driverId, driverId, 'nextShift.driverId')
      return { kind, ...interval, nextShift: {
        runId: order.runId, driverId, remainingDriveMinutes: count(shift.remainingDriveMinutes),
        remainingDutyMinutes: count(shift.remainingDutyMinutes), nextRestAt: timestamp(shift.nextRestAt)
      } }
    }
    default: throw Error('unknown segment kind')
  }
}

function project({ order, operations: ops }: Scenario, supplement?: unknown): Input {
  const { vehicle, order: trip, driver } = ops
  const [pickup, destination] = order.lane.split(' → ')
  const facts: RunFacts = {
    observedAt: ops.observedAt, validFrom: ops.validFrom, validUntil: ops.validUntil,
    order: { runId: trip.runId, vehicleId: trip.vehicleId, driverId: trip.driverId },
    vehicle: { vehicleId: vehicle.vehicleId, location: vehicle.location, availableFrom: vehicle.availableFrom },
    driver: { runId: driver.runId, driverId: driver.driverId, nextRestAt: driver.nextRestAt,
      remainingDriveMinutes: driver.remainingDriveMinutes, remainingDutyMinutes: driver.remainingDutyMinutes }
  }
  const terms: RunTerms = { runId: order.runId, pickup, destination, pickupAt: order.pickupAt,
    deliveryAt: order.deliveryAt, temperatureF: order.temperatureF, dock: 'flexible', driverAssist: false }
  const { decisionAt } = order
  if (supplement === undefined) return { facts, terms, decisionAt, plan: [] }

  const raw = record(supplement, 'synthetic owner scenarioId runId vehicleId driverId version source ' +
    'observedAt validFrom validUntil grossLb payloadLb minF maxF docks next plan')
  const identity = { synthetic: true, owner: 'carrier', scenarioId: order.scenarioId, runId: order.runId,
    vehicleId: vehicle.vehicleId, driverId: driver.driverId, version: '1' }
  for (const [key, expected] of Object.entries(identity)) assert.equal(raw[key], expected, key)
  text(raw.source)
  const at = Date.parse(decisionAt)
  assert.ok(Date.parse(timestamp(raw.observedAt)) <= at, 'observedAt')
  assert.ok(Date.parse(timestamp(raw.validFrom)) <= at && at < Date.parse(timestamp(raw.validUntil)), 'validity')

  facts.order.grossLb = count(raw.grossLb, 1)
  facts.vehicle.payloadLb = count(raw.payloadLb)
  assert.ok(typeof raw.minF === 'number' && Number.isFinite(raw.minF), 'minF')
  assert.ok(typeof raw.maxF === 'number' && Number.isFinite(raw.maxF) && raw.minF <= raw.maxF, 'maxF')
  facts.vehicle.minF = raw.minF
  facts.vehicle.maxF = raw.maxF
  const docks = record(raw.docks, 'flexible reserved guaranteed')
  facts.docks = { flexible: flag(docks.flexible), reserved: flag(docks.reserved), guaranteed: flag(docks.guaranteed) }
  if (raw.next === 'none') facts.next = 'none'
  else if (raw.next !== undefined) {
    const next = record(raw.next, 'location latestAt bufferMinutes')
    facts.next = { location: text(next.location), latestAt: timestamp(next.latestAt), bufferMinutes: count(next.bufferMinutes) }
  }
  assert.ok(Array.isArray(raw.plan), 'plan')
  return { facts, terms, decisionAt, plan: raw.plan.map(row => segment(row, order, driver.driverId)) }
}
