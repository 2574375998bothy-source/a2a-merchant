import type { ScenarioSource } from '../../src/contracts.ts'
import { count, decimal, flag, quantity, text, timestamp } from '../../src/resource/open-resources/index.ts'
import type { loadShipperScenario } from './index.ts'

type Scenario = ReturnType<typeof loadShipperScenario>
type Operations = Scenario['operations']
type Booking = Partial<ScenarioSource & Pick<Scenario['order'], 'runId' | 'cartons'>>
type Policy = Partial<ScenarioSource & Pick<Scenario['authorization'],
  'policyId' | 'minLotProfitUsd' | 'maxAllInFreightUsd'>> & {
  mayConfirm?: boolean
  confirmLimitUsd?: string
}
type Sale = Partial<Operations['order']> & {
  // Optional local evidence for 02. Neither field is supplied by the 01 loader.
  openUnitUsd?: string
  additionalHandlingServices?: readonly string[]
}
type Records = Partial<ScenarioSource & Pick<Operations, 'observedAt'>> & {
  inventory?: Partial<Operations['inventory']>
  purchase?: Partial<Operations['purchase']>
  order?: Sale
}

// Missing evidence is recoverable. Bad values and contradictory records are input errors.
function read<T>(value: unknown, field: string, parse: (input: unknown) => T, gaps?: string[]): T | null {
  if (value == null) {
    gaps?.push(field)
    return null
  }
  try {
    return parse(value)
  } catch (cause) {
    throw Error('无效字段 ' + field, { cause })
  }
}

function source(record: Partial<ScenarioSource>, name: string, scenarioId: string | null, at: number, gaps: string[]) {
  const id = read(record.scenarioId, name + '.scenarioId', text, gaps)
  if (id && scenarioId && id !== scenarioId) throw Error(name + '.scenarioId 不匹配')
  if (record.synthetic == null) gaps.push(name + '.synthetic')
  else if (record.synthetic !== true) throw Error(name + '.synthetic 必须为 true')
  const origin = read(record.source, name + '.source', text, gaps)
  const version = read(record.version, name + '.version', text, gaps)
  const from = read(record.validFrom, name + '.validFrom', timestamp, gaps)
  const until = read(record.validUntil, name + '.validUntil', timestamp, gaps)
  if (!from || !until) return null
  if (Date.parse(from) >= Date.parse(until)) throw Error(name + ' 有效期无效')
  if (at < Date.parse(from) || at >= Date.parse(until)) {
    gaps.push(name + '.validity')
    return null
  }
  if (!scenarioId || !id || !record.synthetic || !origin || !version) return null
  return { source: origin, version, validFrom: from, validUntil: until }
}

function services(input: unknown) {
  if (!Array.isArray(input)) throw Error('服务清单格式无效')
  const names = Array.from(input, item => text(item).trim().toLowerCase())
  if (new Set(names).size !== names.length) throw Error('服务重复')
  return names
}

function checkHandling(sale: Sale, included: string[] | null, gaps: string[]) {
  const cost = read(sale.additionalHandlingCostUsd, 'order.additionalHandlingCostUsd', quantity, gaps)
  const extra = read(sale.additionalHandlingServices, 'order.additionalHandlingServices', services)
  if (extra?.some(item => included?.includes(item))) throw Error('additionalHandlingServices 重复计入已含服务')
  const needsDetails = cost !== null && decimal(cost).compare(0) > 0
  if (needsDetails && !extra?.length) gaps.push('order.additionalHandlingServices')
  const verified = !needsDetails || (included !== null && !!extra?.length)
  return { cost, extra, handlingUsd: verified ? cost : null }
}

function checkSales(sale: Sale, cartons: number, reported: string | null, gaps: string[]) {
  const lockedCartons = read(sale.confirmedSaleCartons, 'order.confirmedSaleCartons', count, gaps)
  if (lockedCartons === null) return null
  if (lockedCartons > cartons) throw Error('confirmedSaleCartons 超过发运量')
  const openCartons = cartons - lockedCartons
  const locked = read(sale.confirmedNetSaleUsd, 'order.confirmedNetSaleUsd', quantity, lockedCartons ? gaps : undefined)
  if (!lockedCartons && locked && decimal(locked).compare(0)) throw Error('无锁售箱数却有 confirmedNetSaleUsd')
  // A group of zero cartons contributes zero. A missing amount for a non-empty group stays unknown.
  const lockedNetUsd = lockedCartons ? locked : '0'
  const openUnitUsd = openCartons ? read(sale.openUnitUsd, 'openUnitUsd', quantity, gaps) : null
  const openNetUsd = !openCartons ? decimal(0) : openUnitUsd ? decimal(openUnitUsd).times(openCartons) : null
  openNetUsd?.checkRange()
  if (reported && openNetUsd && openNetUsd.compare(reported)) throw Error('unsoldExpectedNetRevenueUsd 与未锁组不符')
  const revenueUsd = lockedNetUsd && openNetUsd ? openNetUsd.plus(lockedNetUsd) : null
  revenueUsd?.checkRange()
  return { lockedCartons, lockedNetUsd, openCartons, openUnitUsd, openNetUsd, revenueUsd }
}

function checkPurchase(purchase: NonNullable<Records['purchase']>, cartons: number | null, gaps: string[]) {
  const bought = read(purchase.purchasedCartons, 'purchase.purchasedCartons', value => count(value, 1), gaps)
  const unit = read(purchase.unitCostUsd, 'purchase.unitCostUsd', quantity, gaps)
  const net = read(purchase.netGoodsCostUsd, 'purchase.netGoodsCostUsd', quantity, gaps)
  const included = read(purchase.includedServices, 'purchase.includedServices', services, gaps)
  const total = unit && bought ? decimal(unit).times(bought) : null
  total?.checkRange()
  if (net && total && total.compare(net)) throw Error('netGoodsCostUsd 与实购量乘净单价不符')
  if (bought && cartons && bought !== cartons) gaps.push(bought > cartons ? 'purchase.allocation' : 'purchase.coverage')
  const reconciled = bought === cartons && unit && total && net ? { unitPaidUsd: unit, goodsCostUsd: total } : null
  return { bought, net, included, reconciled }
}

function checkInventory(stock: NonNullable<Records['inventory']>, gaps: string[]) {
  const warehouseId = read(stock.warehouseId, 'inventory.warehouseId', text, gaps)
  const onHand = read(stock.onHandCartons, 'inventory.onHandCartons', count, gaps)
  const reserved = read(stock.reservedCartons, 'inventory.reservedCartons', count, gaps)
  const unusable = read(stock.unusableUnreservedCartons, 'inventory.unusableUnreservedCartons', count, gaps)
  const unreserved = onHand !== null && reserved !== null ? onHand - reserved : null
  if ((unreserved !== null && unreserved < 0) ||
      (onHand !== null && unusable !== null && unusable > (unreserved ?? onHand))) {
    throw Error('inventory 扣减超过在库量')
  }
  const available = warehouseId && unreserved !== null && unusable !== null ? unreserved - unusable : null
  return { warehouseId, onHand, reserved, unusable, available }
}

// This conclusion covers the documented lot and stock only, never a dock or transport commitment.
function fulfillment(cartons: number | null, availableCartons: number | null, bought: number | null) {
  if (cartons === null || availableCartons === null || bought === null) {
    return { status: 'unknown', availableCartons, shortfallCartons: null } as const
  }
  const shortfallCartons = Math.max(0, cartons - availableCartons)
  if (shortfallCartons) return { status: 'infeasible', availableCartons, shortfallCartons } as const
  if (bought < cartons) return { status: 'unknown', availableCartons, shortfallCartons: null } as const
  return { status: 'sufficient', availableCartons, shortfallCartons } as const
}

export function prepareShipperOperatingInputs(order: Booking, operations: Records, authorization: Policy | undefined,
                                               decisionAt: string) {
  const at = Date.parse(timestamp(decisionAt))
  const operatingGaps = ['checks.inventory', 'checks.temperature', 'checks.deadline', 'checks.assist',
    'checks.coverage', 'purchase.nonRefundable', 'dock.ready', 'dockCostUsd', 'options', 'profitMode', 'input.S.lossBound']
  const scenarioId = order.scenarioId ?? null
  const bookingSource = source(order, 'order', scenarioId, at, operatingGaps)
  const runId = read(order.runId, 'order.runId', text, operatingGaps)
  const cartons = read(order.cartons, 'order.cartons', value => count(value, 1), operatingGaps)
  const operationsSource = source(operations, 'operations', scenarioId, at, operatingGaps)
  const observedAt = read(operations.observedAt, 'operations.observedAt', timestamp, operatingGaps)
  const future = observedAt !== null && Date.parse(observedAt) > at
  if (future) operatingGaps.push('operations.observedAt')
  const current = bookingSource && runId && operationsSource && observedAt && !future

  // Suppress downstream field gaps when the entire source needs replacement.
  const gaps = current ? operatingGaps : []
  const records = current ? operations : undefined
  const inventory = records?.inventory ?? {}, purchase = records?.purchase ?? {}, sale = records?.order ?? {}
  const shipmentId = read(sale.shipmentId, 'order.shipmentId', text, gaps)
  if (shipmentId && shipmentId !== scenarioId) throw Error('shipmentId 不匹配')
  const requested = read(sale.requestedCartons, 'order.requestedCartons', value => count(value, 1), gaps)
  if (requested && cartons && requested !== cartons) throw Error('requestedCartons 与订舱量不符')
  const stockLot = read(inventory.lotId, 'inventory.lotId', text, gaps)
  const paidLot = read(purchase.lotId, 'purchase.lotId', text, gaps)
  const salesLot = read(sale.lotId, 'order.lotId', text, gaps)
  if (new Set([stockLot, paidLot, salesLot].filter(Boolean)).size > 1) throw Error('lotId 不匹配')
  const lotId = stockLot && paidLot && salesLot
  const plan = shipmentId && requested && salesLot ? cartons : null
  const stock = checkInventory(inventory, gaps)
  const paid = checkPurchase(purchase, plan, gaps)
  const handling = checkHandling(sale, paid.included, gaps)
  const reported = read(sale.unsoldExpectedNetRevenueUsd, 'order.unsoldExpectedNetRevenueUsd', quantity)
  const sales = plan ? checkSales(sale, plan, reported, gaps) : null

  const authorizationSource = authorization && source(authorization, 'authorization', scenarioId, at, operatingGaps)
  const rules = authorizationSource ? authorization : undefined
  const policyId = read(rules?.policyId, 'authorization.policyId', text, operatingGaps)
  const minLotProfitUsd = read(rules?.minLotProfitUsd, 'minLotProfitUsd', quantity, operatingGaps)
  const budgetUsd = read(rules?.maxAllInFreightUsd, 'budgetUsd', quantity, operatingGaps)

  // Check only independent evidence. Never infer a confirmation limit from payment or emit an approval.
  const permissionGaps: string[] = []
  const grant = policyId ? rules : undefined
  const mayConfirm = read(grant?.mayConfirm, 'mayConfirm', flag, permissionGaps)
  if (mayConfirm === false) permissionGaps.push('mayConfirm.denied')
  else read(grant?.confirmLimitUsd, 'confirmLimitUsd', quantity, permissionGaps)

  return {
    fulfillment: fulfillment(plan, lotId ? stock.available : null, paid.bought),
    purchase: plan && paidLot ? paid.reconciled : null,
    handlingUsd: plan && paidLot ? handling.handlingUsd : null,
    sales,
    policy: policyId ? { minLotProfitUsd, budgetUsd } : null,
    operatingGaps, permissionGaps,
    evidence: {
      scenarioId, runId, decisionAt, cartons, bookingSource, operationsSource, observedAt,
      authorizationSource: authorizationSource ?? null, policyId, shipmentId, lotId,
      warehouseId: stock.warehouseId, onHandCartons: stock.onHand, reservedCartons: stock.reserved,
      unusableUnreservedCartons: stock.unusable, purchasedCartons: paid.bought,
      netGoodsCostUsd: paid.net, includedServices: paid.included,
      additionalHandlingCostUsd: handling.cost, additionalHandlingServices: handling.extra,
      unsoldExpectedNetRevenueUsd: reported
    }
  }
}
