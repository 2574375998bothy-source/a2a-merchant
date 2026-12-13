import { readFileSync } from 'node:fs'
import type { FreshCatalog } from '../../contracts.ts'

function ensure(ok: unknown, key: string): asserts ok {
  if (!ok) throw new Error('FreshLink 公开目录字段无效或不允许公开：' + key)
}

// A new field, even in a product or a policy, needs an explicit disclosure decision.
function fields(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  ensure(value && typeof value === 'object' && !Array.isArray(value), keys.join(', '))
  ensure(Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)), keys.join(', '))
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !/[\u0000-\u001f]/.test(value)
}

function count(value: unknown, min = 1) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
}

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/

// Accept JSON only. Reject schema drift instead of returning a partially validated catalog.
export function parseCatalog(source: string): FreshCatalog {
  const data: unknown = JSON.parse(source)
  fields(data, ['version', 'supplier', 'currency', 'timeZone', 'deliveryDay', 'products', 'delivery', 'policies'])
  ensure(data.version === '1.0.0' && text(data.supplier), 'version / supplier')
  ensure(data.currency === 'MYR' && data.timeZone === 'Asia/Kuala_Lumpur' && data.deliveryDay === 'D+1',
    'currency / timeZone / deliveryDay')

  ensure(Array.isArray(data.products) && data.products.length, 'products')
  const skus = new Set<string>()
  for (const product of data.products) {
    fields(product, ['sku', 'name', 'pack', 'unit', 'coldChain', 'unitPriceSen', 'minimumCases', 'standardDaysLeft'])
    const { sku, name, pack, unit, coldChain, unitPriceSen, minimumCases, standardDaysLeft } = product
    ensure(text(sku) && /^[A-Z0-9]+-\d{3}$/.test(sku) && !skus.has(sku), 'sku')
    skus.add(sku)
    ensure(text(name) && text(pack) && unit === 'case' && text(coldChain), sku)
    ensure(count(unitPriceSen) && count(minimumCases) && count(standardDaysLeft), sku)
  }

  ensure(Array.isArray(data.delivery) && data.delivery.length, 'delivery')
  const zones = new Set<string>()
  for (const terms of data.delivery) {
    fields(terms, ['zone', 'service', 'from', 'until', 'minimumCases', 'feeSen'])
    const { zone, service, from, until, minimumCases, feeSen } = terms
    ensure(text(zone) && /^Z[1-9]\d*$/.test(zone) && !zones.has(zone), 'zone')
    zones.add(zone)
    ensure(text(from) && text(until) && clock.test(from) && clock.test(until) && from < until, zone)
    ensure(text(service) && count(minimumCases) && count(feeSen, 0), zone)
  }

  const policy = data.policies
  fields(policy, ['scope', 'discounts', 'batchMix', 'deliveryAdjustment', 'exceptions'])
  ensure(text(policy.scope) && Array.isArray(policy.discounts) && policy.discounts.every(text), 'scope / discounts')
  ensure([policy.batchMix, policy.deliveryAdjustment, policy.exceptions].every(flag => typeof flag === 'boolean'),
    'batchMix / deliveryAdjustment / exceptions')
  return data as FreshCatalog
}

let snapshot: FreshCatalog | undefined

function current() {
  return snapshot ??= parseCatalog(readFileSync(new URL('./freshlink.v1.json', import.meta.url), 'utf8'))
}

export function getCatalog() {
  return structuredClone(current())
}

export function getProduct(sku: string) {
  return structuredClone(current().products.find(product => product.sku === sku))
}

export function getDeliveryTerms(zone: string) {
  return structuredClone(current().delivery.find(terms => terms.zone === zone))
}

export function getPublicPolicies() {
  return structuredClone(current().policies)
}
