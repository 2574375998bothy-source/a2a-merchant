import { readFileSync } from 'node:fs'

// Only publish the lane, cargo and fee schedule to the counterparty.
export function backhaulData(costModel: 'atri' | 'marten_26h1' = 'atri') {
  const raw = JSON.parse(readFileSync(new URL('../../../data/integrated/yakima_la.json', import.meta.url), 'utf8'))
  const { freight, vehicle, diesel, positioning, fee_reference_only: fees } = raw
  const apples = raw.gala_per_carton.find((a: { count_per_carton: number; appearance: string }) =>
    a.count_per_carton === 88 && a.appearance === 'fine')
  const miles = (name: string) => positioning.find((r: { source_id: string }) => r.source_id === name)?.road_miles
  const [light, heavy] = vehicle.fuel_economy.groups
  const wait = fees.shipper_charges.detention
  let nonFuel = Number(vehicle.operating.excluding_fuel_usd_per_mile)
  if (costModel === 'marten_26h1') {
    const research = JSON.parse(readFileSync(new URL('../../../data/research/results.json', import.meta.url), 'utf8'))
    const carrier = research.carrier.marten_26h1
    if (research.reference_date !== raw.reference_date || research.currency !== raw.currency ||
        carrier.hindsight_only !== false) throw new Error('复核口径不适用于当前历史日期')
    nonFuel = Number(carrier.nonfuel_per_mile)
  }
  const data = {
    referenceDate: String(raw.reference_date), reportDate: String(freight.report_date),
    lowCents: freight.return.low_usd * 100, centerCents: freight.return.center_usd * 100,
    outboundMiles: Number(freight.outbound.miles), returnMiles: Number(freight.return.miles),
    pickup: Number(miles('sea_yak')), empty: Number(miles('sea_la')), positioning: Number(miles('la_sm')),
    nonFuel,
    diesel: Number(diesel.usd_per_us_gallon), lightMpg: Number(light.mpg_us), heavyMpg: Number(heavy.mpg_us),
    reeferGph: Number(vehicle.refrigeration.diesel_us_gal_per_operating_hour),
    purchaseCents: Math.round(apples.shipping_point.derived_center_usd * 100),
    saleCents: Math.round(apples.terminal.derived_center_usd * 100),
    assistCents: fees.shipper_charges.driver_assist.usd_per_facility * 100,
    capCents: wait.cap_usd * 100, freeMinutes: Number(wait.free_minutes),
    stepMinutes: Number(wait.round_up_minutes), stepCents: wait.usd_per_hour * 100 * wait.round_up_minutes / 60
  }
  if (raw.currency !== 'USD' || fees.currency !== 'USD' || raw.reference_date !== '2026-09-01' ||
      freight.report_date >= raw.reference_date || !freight.return.origin.startsWith('YAKIMA') ||
      freight.return.destination !== 'LOS ANGELES' || data.lowCents > data.centerCents ||
      Object.entries(data).some(([k, v]) => !k.endsWith('Date') &&
        (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || (k.endsWith('Cents') && !Number.isSafeInteger(v))))) {
    throw new Error('冷链回程数据无效，请检查 data/integrated/yakima_la.json')
  }
  return data
}

export type BackhaulData = ReturnType<typeof backhaulData>
