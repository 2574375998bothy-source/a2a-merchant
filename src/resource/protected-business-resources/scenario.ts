import { readFileSync } from 'node:fs'
import { fields, type OrderScenario } from '../../contracts.ts'
import { count, dataRoot, flag, loadOrderScenario, quantity, scenarioSource, text, timestamp } from '../open-resources/index.ts'

function operations(raw: Record<string, unknown>, booking: OrderScenario) {
  const source = scenarioSource(raw, booking.scenarioId, 'carrier', 'operations', booking.decisionAt)
  const observedAt = timestamp(raw.observedAt)
  const truck = fields(raw.vehicle), trip = fields(raw.order), shift = fields(raw.driver)
  const vehicle = { vehicleId: text(truck.vehicleId), location: text(truck.location),
    availableFrom: timestamp(truck.availableFrom), deadheadToPickupMiles: quantity(truck.deadheadToPickupMiles) }
  const order = {
    runId: text(trip.runId), driverId: text(trip.driverId), vehicleId: text(trip.vehicleId),
    outboundNetReceiptsUsd: quantity(trip.outboundNetReceiptsUsd),
    alternativeContributionUsd: quantity(trip.alternativeContributionUsd),
    backhaulDeductionsUsd: quantity(trip.backhaulDeductionsUsd),
    costExcludingFuelUsdPerMile: quantity(trip.costExcludingFuelUsdPerMile),
    emptyMpg: quantity(trip.emptyMpg, true), loadedMpg: quantity(trip.loadedMpg, true),
    reeferHours: quantity(trip.reeferHours), reeferUsGalPerHour: quantity(trip.reeferUsGalPerHour),
    positioningMiles: quantity(trip.positioningMiles), outboundMiles: quantity(trip.outboundMiles, true),
    directReturnMiles: quantity(trip.directReturnMiles, true),
    routeVerified: flag(trip.routeVerified), payloadVerified: flag(trip.payloadVerified),
    temperatureVerified: flag(trip.temperatureVerified)
  }
  const driver = { driverId: text(shift.driverId), runId: text(shift.runId),
    remainingDriveMinutes: count(shift.remainingDriveMinutes), remainingDutyMinutes: count(shift.remainingDutyMinutes),
    nextRestAt: timestamp(shift.nextRestAt), scheduleVerified: flag(shift.scheduleVerified) }
  if (Date.parse(observedAt) > Date.parse(booking.decisionAt) || order.runId !== booking.runId ||
      driver.runId !== booking.runId || order.vehicleId !== vehicle.vehicleId || driver.driverId !== order.driverId ||
      driver.remainingDriveMinutes > driver.remainingDutyMinutes) throw Error('班次、车辆、司机或时点不匹配')
  return { ...source, observedAt, vehicle, order, driver }
}

function dockRates(value: unknown) {
  const rates = fields(value)
  return { flexible: quantity(rates.flexible), reserved: quantity(rates.reserved), guaranteed: quantity(rates.guaranteed) }
}

function authorization(raw: Record<string, unknown>, booking: OrderScenario) {
  const source = scenarioSource(raw, booking.scenarioId, 'carrier', 'authorization', booking.decisionAt)
  const fees = fields(raw.fees), risk = fields(raw.risk)
  const quoteValidMinutes = count(raw.quoteValidMinutes, 1)
  if (quoteValidMinutes > 1440) throw Error('报价期限超出会话')
  return { ...source, policyId: text(raw.policyId),
    minCycleProfitUsd: quantity(raw.minCycleProfitUsd), minIncrementalProfitUsd: quantity(raw.minIncrementalProfitUsd),
    discountUsd: dockRates(raw.discountUsd), quoteValidMinutes,
    fees: { assistUsd: quantity(fees.assistUsd), waitCapUsd: dockRates(fees.waitCapUsd),
      freeMinutes: count(fees.freeMinutes), stepMinutes: count(fees.stepMinutes, 1), stepUsd: quantity(fees.stepUsd) },
    risk: { maxUnpaidWaitMinutes: count(risk.maxUnpaidWaitMinutes),
      minScheduleBufferMinutes: count(risk.minScheduleBufferMinutes), maxEmptyMiles: quantity(risk.maxEmptyMiles) } }
}

export function loadCarrierScenario(id: string, root = dataRoot) {
  const order = loadOrderScenario(id, root)
  const dir = new URL('scenarios/' + id + '/carrier/', root)
  const ops = operations(fields(JSON.parse(readFileSync(new URL('operations.json', dir), 'utf8'))), order)
  const rules = authorization(fields(JSON.parse(readFileSync(new URL('authorization.json', dir), 'utf8'))), order)
  return { order, operations: ops, authorization: rules }
}
