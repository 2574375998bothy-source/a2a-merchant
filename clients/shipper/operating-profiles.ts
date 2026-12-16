import { fields } from '../../src/contracts.ts'
import { count, decimal, flag, quantity, text, timestamp } from '../../src/resource/open-resources/index.ts'
import type { loadShipperScenario } from './index.ts'
import { prepareShipperOperatingInputs } from './operating-inputs.ts'

type Scenario = ReturnType<typeof loadShipperScenario>
type RecordFields = Record<string, unknown>
const time = (value: unknown) => Date.parse(timestamp(value))

function verify(record: RecordFields, kind: string, scenario: Scenario) {
  const { order, operations } = scenario
  const at = time(order.decisionAt)
  const from = time(record.validFrom), until = time(record.validUntil)
  text(record.source)
  text(record.version)
  if (record.synthetic !== true || record.owner !== 'shipper' || record.kind !== kind ||
      record.scenarioId !== order.scenarioId || record.shipmentId !== operations.order.shipmentId ||
      record.lotId !== operations.purchase.lotId || record.lotId !== operations.inventory.lotId ||
      record.lotId !== operations.order.lotId || from >= until || time(record.observedAt) > at || from > at) {
    throw Error('补证归属、批次或时点无效')
  }
  return at < until
}

function handling(fees: unknown, declared: string) {
  if (fees == null) return
  if (!Array.isArray(fees)) throw Error('fees 格式无效')
  if (!fees.length) return
  let total = decimal(0)
  const services = fees.map(item => {
    const row = fields(item)
    const service = text(row.service)
    const scope = service === 'sorting' ? 'outbound grade sorting'
      : service === 'reinspection' ? 'final lot quality recheck' : null
    if (!scope || row.scope !== scope || row.unit !== 'shipment') throw Error('fees 项目或范围不符')
    total = total.plus(quantity(row.usd))
    return service
  })
  if (total.compare(declared) || new Set(services).size !== services.length) throw Error('fees 重复或合计不符')
  return services
}

function reviewOptions(facts: RecordFields, at: number) {
  if (facts.options == null) return 'unknown'
  if (!Array.isArray(facts.options)) throw Error('options 格式无效')
  if (!facts.options.length) return 'none'
  const deadline = time(facts.settleAt)
  for (const item of facts.options) {
    const option = fields(item)
    text(option.id)
    if (time(option.observedAt) > time(facts.observedAt)) throw Error('备选观测晚于补证')
    if (time(option.expiresAt) <= at || option.comparable !== true || option.feasible !== true ||
        option.settleAt == null || time(option.settleAt) !== deadline || deadline <= at ||
        option.futureNetUsd == null) return 'unknown'
    quantity(option.futureNetUsd)
  }
  return 'executable'
}

function checkRelease(facts: RecordFields, order: Scenario['order'], dock: 'flexible' | 'reserved' | 'guaranteed',
                      stock: string) {
  const conflicts: string[] = [], missing: string[] = []
  function check(key: string, matches: (value: unknown) => boolean) {
    if (facts[key] == null) missing.push(key)
    else if (!matches(facts[key])) conflicts.push(key)
  }
  if (stock === 'infeasible') conflicts.push('stock')
  if (stock === 'unknown') missing.push('stock')
  check('release', flag)
  check('releaseCartons', value => count(value) >= order.cartons)
  check('releaseFrom', value => time(value) <= time(order.pickupAt))
  check('releaseUntil', value => time(order.pickupAt) < time(value))
  check('temperatureF', value => count(value) === order.temperatureF)
  check('acceptUntil', value => time(order.deliveryAt) <= time(value))
  check(dock, flag)
  const readiness = conflicts.length ? 'conflict' : missing.length ? 'unknown' : 'supported'
  return { readiness, conflicts, missing }
}

// Additional evidence stays local. Only the four optional 02A fields cross this boundary.
export function checkShipperProfile(scenario: Scenario, evidence?: unknown, confirmationPolicy?: unknown,
                                    dock: 'flexible' | 'reserved' | 'guaranteed' = 'guaranteed') {
  const { order, operations, authorization } = scenario
  const facts = evidence == null ? {} : fields(evidence)
  if (evidence != null && !verify(facts, 'operations', scenario)) throw Error('经营补证已过期')
  const policy = confirmationPolicy == null ? undefined : fields(confirmationPolicy)
  if (policy && (policy.subject !== 'sim-shipper-delegate' || policy.purpose !== 'confirm-shipment' ||
      policy.policyId !== authorization.policyId)) throw Error('确认政策绑定不符')
  const expired = policy && !verify(policy, 'confirmation', scenario)
  const grant = expired ? undefined : policy
  const mayConfirm = grant?.mayConfirm == null ? undefined : flag(grant.mayConfirm)
  const confirmLimitUsd = grant?.confirmLimitUsd == null ? undefined : quantity(grant.confirmLimitUsd)

  const sale = operations.order
  const additionalHandlingServices = handling(facts.fees, sale.additionalHandlingCostUsd)
  let openUnitUsd: string | undefined
  if (facts.openSale != null) {
    const open = fields(facts.openSale)
    text(open.channel)
    if (count(open.cartons, 1) !== order.cartons - sale.confirmedSaleCartons) throw Error('未锁组数量不符')
    openUnitUsd = quantity(open.openUnitUsd)
  }
  const inputs = prepareShipperOperatingInputs(order,
    { ...operations, order: { ...sale, additionalHandlingServices, openUnitUsd } },
    { ...authorization, mayConfirm, confirmLimitUsd }, order.decisionAt)
  const confirmation = expired ? 'expired' : mayConfirm === false ? 'denied'
    : inputs.permissionGaps.length ? 'unknown' : 'complete'
  const openRisk = !inputs.sales ? 'unknown'
    : inputs.sales.openCartons > authorization.risk.maxUncommittedCartons ? 'conflict' : 'within'

  const nonRefundableUsd = facts.nonRefundableUsd == null ? null : quantity(facts.nonRefundableUsd)
  if (nonRefundableUsd && (!inputs.purchase || inputs.purchase.goodsCostUsd.compare(nonRefundableUsd) < 0)) {
    throw Error('不可退金额超出本批采购')
  }
  const profitMode = facts.profitMode ?? null
  if (profitMode !== null && profitMode !== 'hard' && profitMode !== 'soft') throw Error('利润口径不符')
  const cost = facts.dockCostUsd == null ? null : fields(facts.dockCostUsd)[dock]
  const dockCostUsd = cost == null ? null : quantity(cost)
  const alternative = reviewOptions(facts, time(order.decisionAt))
  return { inputs, ...checkRelease(facts, order, dock, inputs.fulfillment.status),
    confirmation, openRisk, nonRefundableUsd, profitMode, dockCostUsd, alternative }
}
