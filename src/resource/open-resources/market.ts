import { readFileSync } from 'node:fs'
import type { MarketField, MarketSnapshot, Observation } from '../../contracts.ts'
import { decimal } from './decimal.ts'

export const dataRoot = new URL('../../../data/', import.meta.url)
type Row = Record<string, string>
const fields: MarketField[] = ['purchase', 'sale', 'freight', 'diesel', 'capacity']
const currentColumns = [
  'as_of', 'purchase_date', 'purchase_usd_per_carton', 'sale_date', 'sale_age_days', 'sale_usd',
  'return_freight_date', 'return_freight_age_days', 'return_freight_usd', 'availability',
  'diesel_date', 'diesel_age_days', 'diesel_usd'
]
const units = {
  '01_freight.csv': '美元/车', '02_purchase.csv': '美元/箱', '03_sale.csv': '美元/箱',
  '04_diesel_weekly.csv': '美元/美制加仑', '05_capacity.csv': '1至5级'
}

function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error('市场输入无效 · ' + message)
}

// The generated tables have one physical line per record. Freight origins and
// commodity lists contain quoted commas. Reject malformed or ambiguous layouts.
function cells(line: string) {
  const values: string[] = []
  const pattern = /(?:"((?:[^"]|"")*)"|([^",]*)),/gy
  const input = line + ','
  while (pattern.lastIndex < input.length) {
    const match = pattern.exec(input)
    requireValue(match, 'CSV 引号')
    values.push(match[1]?.replaceAll('""', '"') ?? match[2])
  }
  return values
}

function rows(root: URL, path: string, columns?: string[]) {
  const lines = readFileSync(new URL('decision/' + path, root), 'utf8').replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/)
  const keys = cells(lines[0])
  requireValue(keys.every(Boolean) && keys.length === new Set(keys).size, path)
  const indices = (columns ?? keys).map(key => keys.indexOf(key))
  requireValue(!indices.includes(-1), path + ' 列不完整')
  return lines.slice(1).map(line => {
    const values = cells(line)
    requireValue(keys.length === values.length, path)
    return Object.fromEntries(indices.map(i => [keys[i], values[i]])) as Row
  })
}

function one(table: Row[], where: (row: Row) => boolean) {
  const found = table.filter(where)
  requireValue(found.length <= 1, '键重复')
  return found[0] as Row | undefined
}

export function day(value: string) {
  requireValue(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value), '日期格式')
  const time = Date.parse(value)
  requireValue(Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value, '日历日期')
  return time / 86400000
}

function positive(text: string) {
  const n = decimal(text)
  requireValue(n.compare(0) > 0, '价格')
  n.checkRange()
  return text
}

function freight(row: Row, observation: Observation): NonNullable<MarketSnapshot['freight']> {
  const lowUsd = positive(row.low_usd), highUsd = positive(row.high_usd)
  const rangeMidUsd = positive(row.range_mid_usd), referenceUsd = positive(row.reference_usd)
  const { basis } = row
  requireValue(decimal(lowUsd).compare(highUsd) <= 0 &&
    decimal(lowUsd).plus(highUsd).compare(decimal(rangeMidUsd).times(2)) === 0, '全区间')
  const mostly = basis === 'mostly'
  requireValue(mostly || basis === 'range', '运价口径')
  if (mostly) {
    const low = decimal(positive(row.mostly_low_usd)), high = decimal(positive(row.mostly_high_usd))
    requireValue(low.compare(high) <= 0 && low.compare(lowUsd) >= 0 && high.compare(highUsd) <= 0 &&
      low.plus(high).compare(decimal(referenceUsd).times(2)) === 0, '主流区间')
  } else {
    requireValue(!row.mostly_low_usd && !row.mostly_high_usd && decimal(rangeMidUsd).compare(referenceUsd) === 0, '区间中心')
  }
  requireValue(row.miles === '1250', '回程里程')
  return { ...observation, lane: 'return', unit: 'USD/truck', miles: Number(row.miles),
    lowUsd, highUsd, rangeMidUsd, referenceUsd, basis,
    ...(mostly && { mostlyLowUsd: row.mostly_low_usd, mostlyHighUsd: row.mostly_high_usd }),
    ...(row.reported_midpoint_usd && { reportedMidpointUsd: positive(row.reported_midpoint_usd) }) }
}

export function marketSnapshot(asOf: string, root = dataRoot): MarketSnapshot {
  const cutoff = day(asOf)
  const result: MarketSnapshot = { asOf, missing: [] }
  const selected = one(rows(root, '04_agent/market_as_of.csv', currentColumns), r => r.as_of === asOf)
  if (!selected) return { asOf, missing: fields.map(field => ({ field, reason: 'no_snapshot' })) }
  const input = selected
  const catalog = rows(root, 'catalog.csv', ['group', 'path', 'unit_or_context'])
  function source(file: keyof typeof units, date: string, lane = false) {
    const path = '01_market/' + file
    const entry = one(catalog, r => r.group === '01_market' && r.path === path)
    requireValue(entry?.unit_or_context === units[file], path)
    const row = one(rows(root, path), r => r.report_date === date && (!lane || r.lane === 'return'))
    if (row && lane) requireValue(row.origin === 'YAKIMA VALLEY AND WENATCHEE DISTRICT, WASHINGTON' &&
      row.destination === 'LOS ANGELES', '回程路线')
    return row
  }

  function read(field: MarketField, prefix: string, value: string, file: keyof typeof units) {
    const reportDate = input[prefix + '_date']
    const age = field === 'purchase' ? undefined : input[prefix + '_age_days']
    if (!reportDate) {
      requireValue(!value && !age, field + ' 缺少来源日期')
      result.missing.push({ field, reason: 'not_reported' })
      return
    }
    const ageDays = cutoff - day(reportDate)
    requireValue(ageDays > 0 && (field === 'purchase' ? ageDays === 1 : age === String(ageDays)), field + ' 日期或天数')
    const observation = { reportDate, ageDays }
    if (ageDays > 7 || !value) {
      result.missing.push({ field, ...observation, reason: ageDays > 7 ? 'outside_window' : 'not_reported' })
      return
    }
    const row = source(file, reportDate, field === 'freight' || field === 'capacity')
    if (!row) {
      result.missing.push({ field, ...observation, reason: 'missing_source' })
      return
    }
    const expected = field === 'diesel' ? row.usd_per_us_gallon : field === 'capacity' ? row.availability : row.reference_usd
    requireValue(decimal(positive(value)).compare(positive(expected)) === 0, field + ' 与来源不符')
    switch (field) {
      case 'purchase':
      case 'sale':
        requireValue(row.sku === 'WA_Gala_WAExtraFancy_tray_88_fine' && row.unit === 'USD/carton' &&
          row.market === (field === 'purchase' ? 'WA' : 'LA'), '苹果规格或单位')
        result[field] = { ...observation, usdPerCarton: value }
        break
      case 'freight':
        result.freight = freight(row, observation)
        break
      case 'diesel':
        requireValue(row.region === 'PADD5' && row.frequency === 'weekly', '柴油地区或频次')
        result.diesel = { ...observation, usdPerUsGallon: value, frequency: 'weekly' }
        break
      case 'capacity':
        requireValue(/^[1-5]$/.test(value), '运力等级')
        result.capacity = { ...observation, level: Number(value) }
    }
  }
  read('purchase', 'purchase', input.purchase_usd_per_carton, '02_purchase.csv')
  read('sale', 'sale', input.sale_usd, '03_sale.csv')
  read('freight', 'return_freight', input.return_freight_usd, '01_freight.csv')
  read('diesel', 'diesel', input.diesel_usd, '04_diesel_weekly.csv')
  read('capacity', 'return_freight', input.availability, '05_capacity.csv')
  return result
}

if (import.meta.main) console.log(JSON.stringify(marketSnapshot(process.argv[2]), null, 2))
