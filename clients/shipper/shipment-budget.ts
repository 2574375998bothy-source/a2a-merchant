import { readFileSync } from 'node:fs'
import { fields, type BackhaulOffer, type BackhaulTerms } from '../../src/contracts.ts'
import { count, dataRoot, decimal, flag, quantity, text, timestamp } from '../../src/resource/open-resources/index.ts'
import type { loadShipperScenario } from './index.ts'
import { prepareShipperOperatingInputs } from './operating-inputs.ts'
import { checkShipperProfile } from './operating-profiles.ts'

type Scenario = ReturnType<typeof loadShipperScenario>
type Row = Record<string, unknown>
type Money = ReturnType<typeof decimal>
export type Candidate = Pick<BackhaulTerms, 'dock' | 'driverAssist'> & {
  assistCents?: number
  waitCapCents?: number
  baseCents?: number
}
type Evidence = { facts?: Row; policy?: Row; checks?: Row }

export function loadBudgetEvidence(scenario: Scenario, root = dataRoot): Evidence {
  const dir = new URL('economics/synthetic/shipper-lots/', root)
  function read(file: string) {
    try {
      return fields(JSON.parse(readFileSync(new URL(file, dir), 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  const id = scenario.order.scenarioId
  return { facts: read(id + '/operations.json'), policy: read(id + '/confirmation.json'), checks: read('v1-checks.json') }
}

function supplemental(checks: Row | undefined, facts: Row | undefined, scenario: Scenario): Row {
  if (!checks || !facts) return {}
  if (checks.synthetic !== true || checks.owner !== 'shipper' || !Array.isArray(checks.records)) throw Error('补证格式错误')
  text(checks.source)
  text(checks.version)
  const basis = fields(checks.basis)
  text(basis.coverage)
  text(basis.assist)
  text(basis.loss)
  const matches = checks.records.map(fields).filter(r => r.scenarioId === scenario.order.scenarioId)
  if (!matches.length) return {}
  const r = matches[0], at = Date.parse(scenario.order.decisionAt)
  if (matches.length !== 1 || r.lotId !== facts.lotId || r.operationsVersion !== facts.version) throw Error('补证批次或版本不符')
  if (Date.parse(timestamp(r.observedAt)) > at || Date.parse(timestamp(r.validFrom)) > at ||
      Date.parse(timestamp(r.validUntil)) <= at) return {}
  return r
}

function publicAmounts({ order }: Scenario, terms: Candidate, offer?: BackhaulOffer) {
  if (!['flexible', 'reserved', 'guaranteed'].includes(terms.dock) ||
      Object.keys(terms).some(k => !['dock', 'driverAssist', 'assistCents', 'waitCapCents', 'baseCents'].includes(k))) {
    throw Error('未知条款')
  }
  flag(terms.driverAssist)
  if (offer) {
    if (offer.runId !== order.runId || offer.lane !== order.lane || offer.cargo !== order.cargo ||
        offer.cartons !== order.cartons || offer.currency !== 'USD') throw Error('报价与订单不符')
    count(offer.freeMinutes)
    count(offer.stepMinutes, 1)
    count(offer.stepCents)
  }
  function amount(key: 'baseCents' | 'assistCents' | 'waitCapCents') {
    if (offer && terms[key] !== undefined && terms[key] !== offer[key]) throw Error('报价条款金额不匹配')
    if (offer) return count(offer[key])
    return terms[key] === undefined ? null : count(terms[key])
  }
  const base = amount('baseCents'), wait = amount('waitCapCents'), assist = amount('assistCents')
  if (!terms.driverAssist && assist) throw Error('未选协助却计费')
  const fixed = terms.driverAssist ? assist : 0
  const extras = fixed === null || wait === null ? null : count(fixed + wait)
  const maximum = base === null || extras === null ? null : count(base + extras)
  if (offer && count(offer.maxCents) !== maximum) throw Error('报价 maxCents 加总不符')
  return { base, wait, assist: fixed, extras, maximum }
}

const cents = (amount: Money | null) => amount?.cents('floor') ?? null
const usd = (value: number) => decimal(value).div(100)
const min = (a: Money, b: Money) => a.compare(b) <= 0 ? a : b

export function evaluateShipment(scenario: Scenario, evidence: Evidence, terms: Candidate, offer?: BackhaulOffer) {
  const { facts, policy } = evidence
  const { order, operations, authorization } = scenario
  const fees = publicAmounts(scenario, terms, offer)
  const raw = prepareShipperOperatingInputs(order, operations, authorization, order.decisionAt)
  const profile = checkShipperProfile(scenario, facts, policy, terms.dock)
  const { inputs, profitMode, nonRefundableUsd, dockCostUsd, alternative } = profile
  const checks = supplemental(evidence.checks, facts, scenario)
  const verified: string[] = [], notApplicable: string[] = [], missing: string[] = [], conflicts: string[] = []
  function record(key: string, value: boolean | undefined) {
    if (value === undefined) missing.push(key)
    else if (value) verified.push(key)
    else conflicts.push(key)
  }
  function condition(key: string, ...names: string[]) {
    const blocked = names.some(n => profile.conflicts.includes(n))
    record(key, blocked ? false : names.some(n => profile.missing.includes(n)) ? undefined : true)
  }
  const stock = inputs.fulfillment.status
  record('stock', stock === 'unknown' ? undefined : stock === 'sufficient')
  condition('checks.inventory', 'release', 'releaseCartons', 'releaseFrom', 'releaseUntil')
  condition('checks.temperature', 'temperatureF')
  condition('checks.deadline', 'acceptUntil')
  condition('dock.ready', terms.dock)
  if (terms.driverAssist) record('checks.assist', checks.assist == null ? undefined : flag(checks.assist))
  else notApplicable.push('checks.assist')
  record('checks.coverage', checks.coverage == null ? undefined : flag(checks.coverage))
  record('dockCostUsd', dockCostUsd !== null ? true : undefined)
  record('profitMode', profitMode ? true : undefined)
  record('options', alternative === 'unknown' ? undefined : true)
  const P = inputs.purchase?.goodsCostUsd ?? null
  const paid = P && nonRefundableUsd !== null && P.compare(nonRefundableUsd) === 0
  record('purchase.nonRefundable', paid ? true : undefined)
  const R = inputs.sales?.revenueUsd ?? null
  const H = inputs.handlingUsd === null ? null : decimal(inputs.handlingUsd)
  const K = dockCostUsd === null ? null : decimal(dockCostUsd)
  if (raw.operatingGaps.includes('order.additionalHandlingServices')) record('order.additionalHandlingServices', H ? true : undefined)
  if (!R) missing.push('revenue')
  if (!P) missing.push('purchase')
  if (!H) missing.push('handling')
  const risk = authorization.risk
  const loss = checks.lossBasis === 'netRevenue' && checks.lossBoundPct != null ? decimal(quantity(checks.lossBoundPct)) : null
  record('input.S.lossBound', loss ? loss.compare(quantity(risk.maxRevenueLossPct)) <= 0 : undefined)
  record('maxUncommittedCartons', profile.openRisk === 'unknown' ? undefined : profile.openRisk === 'within')
  record('maxAccessorialsUsd', fees.extras === null ? undefined : usd(fees.extras).compare(quantity(risk.maxAccessorialsUsd)) <= 0)
  if (fees.assist === null) missing.push('assistCents')
  if (fees.wait === null) missing.push('waitCapCents')
  for (const gap of inputs.operatingGaps) {
    if (![verified, notApplicable, missing, conflicts].some(list => list.includes(gap))) missing.push(gap)
  }

  const M = R && P && H && K ? R.minus(P).minus(H).minus(K) : null
  const L = inputs.policy?.minLotProfitUsd
  const B = inputs.policy?.budgetUsd ? decimal(inputs.policy.budgetUsd) : null
  const U = profile.confirmation === 'complete' ? decimal(quantity(policy?.confirmLimitUsd)) : null
  let V: Money | null = null
  if (paid && P && alternative === 'executable' && Array.isArray(facts?.options)) {
    for (const item of facts.options) {
      const profit = decimal(quantity(fields(item).futureNetUsd)).minus(P)
      if (!V || profit.compare(V) > 0) V = profit
    }
  }
  const constraints: Record<string, Money> = {}
  if (M && profitMode === 'hard' && L) constraints.profit = M.minus(L)
  if (M && V) constraints.alternative = M.minus(V)
  const known = Object.values(constraints)
  const economic = known.length ? known.reduce(min) : null
  const unbounded = profitMode === 'soft' && alternative === 'none'
  const economicKnown = !!M && !!paid && !!profitMode && (profitMode === 'soft' || !!L) &&
    alternative !== 'unknown' && verified.includes('checks.coverage')
  const enterprise = B && economic ? min(B, economic) : B
  if (B) constraints.budget = B
  const binding = Object.keys(constraints).filter(key => enterprise && !constraints[key].compare(enterprise))
  const netBase = (cap: Money | null) => cap && fees.extras !== null ? cap.minus(usd(fees.extras)) : null
  const base = netBase(enterprise)
  const auto = enterprise && U ? netBase(min(enterprise, U)) : null
  const enterpriseReady = economicKnown && B !== null && !missing.length && !conflicts.length
  function compare(cap: Money | null) {
    if (!cap || fees.base === null) return 'unknown'
    return cap.compare(usd(fees.base)) >= 0 ? 'inside' : 'outside'
  }
  const enterpriseAmount = economicKnown ? compare(base) : 'unknown'
  const autonomousAmount = economicKnown ? compare(auto) : 'unknown'
  const assessment = conflicts.length ? 'blocked' : !enterpriseReady ? 'conditional'
    : base && base.compare(0) < 0 ? 'negative_limit' : fees.base === null ? 'range_only' : enterpriseAmount
  return {
    scenarioId: order.scenarioId, dock: terms.dock, driverAssist: terms.driverAssist,
    source: offer ? 'offer' : fees.base === null ? 'awaiting_quote' : 'simulation',
    feesCents: fees,
    // Display only. Every constraint and comparison above uses the original precision.
    amountsCents: { R: cents(R), P: cents(P), H: cents(H), K: cents(K), M: cents(M),
      L: profitMode === 'hard' && L ? cents(decimal(L)) : null, V: cents(V), B: cents(B), U: cents(U) },
    preferenceUsd: profitMode === 'soft' ? L : null,
    economicStatus: !economicKnown ? 'conditional' : unbounded ? 'unbounded' : 'bounded',
    economicTotalCents: economicKnown ? cents(economic) : null,
    enterpriseTotalCents: economicKnown ? cents(enterprise) : null,
    baseLimitCents: economicKnown ? cents(base) : null,
    autoBaseLimitCents: economicKnown ? cents(auto) : null,
    conditionalTotalCents: economicKnown ? null : cents(enterprise),
    conditionalBaseCents: economicKnown ? null : cents(base),
    binding, alternative, confirmation: profile.confirmation,
    enterpriseAmount, autonomousAmount, assessment,
    authorizationStatus: profile.confirmation === 'denied' ? 'forbidden'
      : conflicts.length || assessment === 'negative_limit' || enterpriseAmount === 'outside' ? 'blocked'
      : !enterpriseReady || !U ? 'unknown' : fees.base === null ? 'range_only' : autonomousAmount,
    fulfillment: profile.readiness,
    evidence: { original: raw.operatingGaps, verified, notApplicable, missing, conflicts,
      permissionGaps: inputs.permissionGaps, originalPermissionGaps: raw.permissionGaps }
  }
}
