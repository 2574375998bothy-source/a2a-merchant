import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { evaluateShipment, loadBudgetEvidence, type Candidate } from './shipment-budget.ts'
import { Fault, fields, type BackhaulTask, type OrderScenario } from '../../src/contracts.ts'
import {
  count, dataRoot, decimal, flag, loadOrderScenario, quantity, scenarioSource, text, timestamp
} from '../../src/resource/open-resources/index.ts'

function operations(raw: Record<string, unknown>, booking: OrderScenario) {
  const source = scenarioSource(raw, booking.scenarioId, 'shipper', 'operations', booking.decisionAt)
  const observedAt = timestamp(raw.observedAt)
  const stock = fields(raw.inventory), paid = fields(raw.purchase), sales = fields(raw.order)
  const inventory = {
    lotId: text(stock.lotId), warehouseId: text(stock.warehouseId), onHandCartons: count(stock.onHandCartons),
    reservedCartons: count(stock.reservedCartons), unusableUnreservedCartons: count(stock.unusableUnreservedCartons)
  }
  if (!Array.isArray(paid.includedServices)) throw Error('缺少已含服务')
  const purchase = {
    lotId: text(paid.lotId), purchasedCartons: count(paid.purchasedCartons, 1), unitCostUsd: quantity(paid.unitCostUsd),
    netGoodsCostUsd: quantity(paid.netGoodsCostUsd), includedServices: paid.includedServices.map(text)
  }
  const order = {
    shipmentId: text(sales.shipmentId), lotId: text(sales.lotId), requestedCartons: count(sales.requestedCartons, 1),
    confirmedSaleCartons: count(sales.confirmedSaleCartons), confirmedNetSaleUsd: quantity(sales.confirmedNetSaleUsd),
    unsoldExpectedNetRevenueUsd: quantity(sales.unsoldExpectedNetRevenueUsd),
    additionalHandlingCostUsd: quantity(sales.additionalHandlingCostUsd)
  }
  if (Date.parse(observedAt) > Date.parse(booking.decisionAt) || order.shipmentId !== booking.scenarioId ||
      purchase.lotId !== inventory.lotId || order.lotId !== inventory.lotId ||
      inventory.onHandCartons - inventory.reservedCartons - inventory.unusableUnreservedCartons < booking.cartons ||
      order.requestedCartons !== booking.cartons || order.confirmedSaleCartons > booking.cartons ||
      purchase.purchasedCartons !== booking.cartons ||
      decimal(purchase.unitCostUsd).times(purchase.purchasedCartons).compare(purchase.netGoodsCostUsd) !== 0) {
    throw Error('货主批次、库存、采购净额或时点不符')
  }
  return { ...source, observedAt, inventory, purchase, order }
}

function authorization(raw: Record<string, unknown>, booking: OrderScenario) {
  const source = scenarioSource(raw, booking.scenarioId, 'shipper', 'authorization', booking.decisionAt)
  const payment = fields(raw.payment), risk = fields(raw.risk)
  const maxRevenueLossPct = quantity(risk.maxRevenueLossPct)
  if (decimal(maxRevenueLossPct).compare(100) > 0 || flag(payment.mayAutoPay)) throw Error('情境不支持该风险或支付设置')
  return { ...source, policyId: text(raw.policyId), minLotProfitUsd: quantity(raw.minLotProfitUsd),
    maxAllInFreightUsd: quantity(raw.maxAllInFreightUsd),
    payment: { mayAutoPay: false, automaticLimitUsd: quantity(payment.automaticLimitUsd), approverRole: text(payment.approverRole) },
    risk: { maxRevenueLossPct, maxUncommittedCartons: count(risk.maxUncommittedCartons),
      maxAccessorialsUsd: quantity(risk.maxAccessorialsUsd) } }
}

export function shipperLimitCents(ops: ReturnType<typeof operations>, rules: ReturnType<typeof authorization>) {
  if (ops.scenarioId !== rules.scenarioId) throw Error('授权情境不匹配')
  const { purchase, order } = ops
  const headroom = decimal(order.confirmedNetSaleUsd).plus(order.unsoldExpectedNetRevenueUsd)
    .minus(purchase.netGoodsCostUsd).minus(order.additionalHandlingCostUsd).minus(rules.minLotProfitUsd)
  const cap = decimal(rules.maxAllInFreightUsd)
  return (headroom.compare(cap) < 0 ? headroom : cap).cents('floor')
}

export function loadShipperScenario(id: string, root = dataRoot) {
  const order = loadOrderScenario(id, root)
  const dir = new URL('scenarios/' + id + '/shipper/', root)
  const ops = operations(fields(JSON.parse(readFileSync(new URL('operations.json', dir), 'utf8'))), order)
  const rules = authorization(fields(JSON.parse(readFileSync(new URL('authorization.json', dir), 'utf8'))), order)
  return { order, operations: ops, authorization: rules, limitCents: shipperLimitCents(ops, rules) }
}

export function shipperRequest(origin: string, buyerToken: string, instance?: string, timeoutMs = 65000) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !buyerToken.trim()) throw Error('需要本机服务与货主凭证')
  const headers = { Authorization: 'Bearer ' + buyerToken, 'A2A-Version': '1.0', 'Content-Type': 'application/json',
    ...(instance && { 'X-Backhaul-Instance': instance }) }
  const signal = AbortSignal.timeout(timeoutMs)
  return async function request(path: string, body?: string) {
    const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', body, headers, signal, redirect: 'error' })
    if (!response.ok) {
      const failure = await response.json().catch(() => undefined)
      const reason = failure?.error?.details?.[0]?.reason
      throw new Fault(response.status, typeof reason === 'string' ? reason : 'REQUEST_FAILED',
        '询价请求未成功 · ' + response.status)
    }
    const result = await response.json()
    const task = body ? result.task : result
    const data: BackhaulTask = task.artifacts[0].parts[0].data
    if (!data.id || !data.roomId || task.id !== data.id || task.contextId !== data.roomId ||
        !Number.isSafeInteger(data.version) || data.version < 1 || !Array.isArray(data.availableActions) ||
        !Array.isArray(data.events)) throw Error('任务标识或可用动作不符')
    return data
  }
}

// A single inquiry only. No carrier credential, factory, database or simulated approval here.
export async function requestQuote(order: OrderScenario, origin: string, buyerToken: string,
                                   terms: Pick<Candidate, 'dock' | 'driverAssist'> = { dock: 'flexible', driverAssist: false }): Promise<BackhaulTask> {
  const request = shipperRequest(origin, buyerToken)
  const initial = await request('/a2a/message:send', JSON.stringify({
    message: { role: 'ROLE_USER', messageId: randomUUID(),
      parts: [{ data: { action: 'start', dock: terms.dock, driverAssist: terms.driverAssist } }] },
    configuration: { returnImmediately: true }
  }))
  let current = initial
  while (current.status === 'planning') {
    await new Promise(resolve => setTimeout(resolve, 30))
    current = await request('/a2a/tasks/' + encodeURIComponent(initial.id))
    if (current.id !== initial.id || current.version !== initial.version) throw Error('等待期间报价已变更')
  }
  const offer = current.offer
  if (offer && (offer.runId !== order.runId || offer.cartons !== order.cartons ||
      offer.lane !== order.lane || offer.cargo !== order.cargo || offer.currency !== 'USD')) throw Error('报价与订舱场景不符')
  return current
}

export async function runEconomicsV1(id: string, args: string[]) {
  const scenario = loadShipperScenario(id)
  const evidence = loadBudgetEvidence(scenario)
  const terms: Candidate = { dock: 'reserved', driverAssist: false }
  const seen = new Set<string>()
  let origin: string | undefined
  for (const arg of args) {
    if (!origin && /^http:\/\/127\.0\.0\.1:\d+$/.test(arg)) {
      origin = arg
      continue
    }
    const match = /^--(dock|driverAssist|assistCents|waitCapCents|baseCents)=(.+)$/.exec(arg)
    if (!match || seen.has(match[1])) throw Error('V1 参数无效或重复')
    const [, key, value] = match
    seen.add(key)
    if (key === 'dock' && (value === 'reserved' || value === 'guaranteed' || value === 'flexible')) terms.dock = value
    else if (key === 'driverAssist' && /^(true|false)$/.test(value)) terms.driverAssist = value === 'true'
    else if ((key === 'assistCents' || key === 'waitCapCents' || key === 'baseCents') && /^\d+$/.test(value)) {
      terms[key] = count(Number(value))
    } else throw Error('V1 条款或金额无效')
  }
  if (!origin) return evaluateShipment(scenario, evidence, terms)
  if (terms.baseCents !== undefined || terms.assistCents !== undefined || terms.waitCapCents !== undefined) {
    throw Error('本机询价不能混用试算金额')
  }
  const pending = evaluateShipment(scenario, evidence, terms)
  const task = await requestQuote(scenario.order, origin, process.env.A2A_BUYER_TOKEN ?? '', terms)
  if (task.terms.dock !== terms.dock || task.terms.driverAssist !== terms.driverAssist ||
      task.terms.bidCents !== undefined) throw Error('返回的公开条款不符')
  if (!task.offer) return { ...pending, quoteStatus: task.status }
  if (Date.parse(timestamp(task.expiresAt)) <= Date.now()) throw Error('报价已过期')
  return { ...evaluateShipment(scenario, evidence, terms, task.offer), quoteStatus: task.status }
}

if (import.meta.main && process.argv.slice(3).includes('--economics-v1')) {
  const args = process.argv.slice(3)
  args.splice(args.indexOf('--economics-v1'), 1)
  console.log(JSON.stringify(await runEconomicsV1(process.argv[2], args), null, 2))
} else if (import.meta.main) {
  const { order, limitCents } = loadShipperScenario(process.argv[2])
  const quote = process.argv[3] ? await requestQuote(order, process.argv[3], process.env.A2A_BUYER_TOKEN ?? '') : undefined
  console.log(JSON.stringify({ scenarioId: order.scenarioId, asOf: order.market.asOf, runId: order.runId,
    missing: order.market.missing, limitCents, status: quote?.status, offer: quote?.offer }, null, 2))
}
