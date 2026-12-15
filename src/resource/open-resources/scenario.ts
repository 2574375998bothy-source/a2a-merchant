import { readFileSync } from 'node:fs'
import { fields, type OrderScenario, type ScenarioSource } from '../../contracts.ts'
import { decimal } from './decimal.ts'
import { dataRoot, day, marketSnapshot } from './market.ts'

export function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120) throw Error('缺少有效文本')
  return value
}

export function count(value: unknown, minimum = 0) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) throw Error('数量或时间无效')
  return value
}

export function quantity(value: unknown, positive = false) {
  const input = text(value)
  const amount = decimal(input)
  amount.checkRange()
  if (positive && !amount.compare(0)) throw Error('需要正数')
  return input
}

export function flag(value: unknown) {
  if (typeof value !== 'boolean') throw Error('核验状态未知')
  return value
}

export function timestamp(value: unknown) {
  const input = text(value)
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(input) ||
      !Number.isFinite(Date.parse(input))) throw Error('需要带时区的有效时间')
  day(input.slice(0, 10))
  return input
}

// Project explicit keys only. Each side opens its own files, never a combined
// document that would need private fields filtered out after parsing.
export function scenarioSource(raw: Record<string, unknown>, id: string, owner: 'public' | 'carrier' | 'shipper',
                               kind: 'order' | 'operations' | 'authorization', decisionAt: string): ScenarioSource {
  const validFrom = timestamp(raw.validFrom), validUntil = timestamp(raw.validUntil)
  const at = Date.parse(timestamp(decisionAt))
  if (raw.synthetic !== true || raw.scenarioId !== id || raw.owner !== owner || raw.kind !== kind ||
      Date.parse(validFrom) > at || at >= Date.parse(validUntil)) throw Error('情境、归属或有效期不匹配')
  return { synthetic: true, scenarioId: id, version: text(raw.version), source: text(raw.source), validFrom, validUntil }
}

export function loadOrderScenario(id: string, root = dataRoot): OrderScenario {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(id)) throw Error('情境编号无效')
  const raw = fields(JSON.parse(readFileSync(new URL('scenarios/' + id + '/order.json', root), 'utf8')))
  const decisionAt = timestamp(raw.decisionAt), pickupAt = timestamp(raw.pickupAt), deliveryAt = timestamp(raw.deliveryAt)
  const source = scenarioSource(raw, id, 'public', 'order', decisionAt)
  const asOf = text(raw.asOf)
  const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' }).format(Date.parse(decisionAt))
  if (localDay !== asOf || Date.parse(decisionAt) > Date.parse(pickupAt) || Date.parse(pickupAt) >= Date.parse(deliveryAt) ||
      raw.lane !== 'Yakima → Los Angeles' || raw.cargo !== 'Gala · WA Extra Fancy · 88s Fine') throw Error('日期或订舱条件无效')
  const runId = 'SEA-YKM-LAX-' + asOf.replaceAll('-', '') + '-' + id
  return { ...source, decisionAt, runId, pickupAt, deliveryAt, lane: raw.lane, cargo: raw.cargo,
    temperatureF: count(raw.temperatureF), cartons: count(raw.cartons, 1), market: marketSnapshot(asOf, root) }
}
