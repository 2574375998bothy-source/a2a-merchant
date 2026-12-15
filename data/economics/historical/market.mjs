// Offline projection. The production loader owns lookup, validation and source selection.
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { marketSnapshot } from '../../../src/resource/open-resources/index.ts'

const [major, minor] = process.versions.node.split('.').map(Number)
if (major !== 24 || minor < 12) throw Error('Requires Node 24.12+ on 24.x')
const root = pathToFileURL(resolve(process.argv[2]) + sep)
const dates = JSON.parse(readFileSync(0, 'utf8'))
const allowed = {
  purchase: ['usdPerCarton'], sale: ['usdPerCarton'], diesel: ['usdPerUsGallon'],
  freight: ['lane', 'miles', 'lowUsd', 'referenceUsd', 'highUsd', 'basis'], capacity: ['level']
}
const projected = dates.map(date => {
  const market = marketSnapshot(date, root)
  const missing = market.missing.map(({ field, reason, reportDate, ageDays }) =>
    ({ field, reason, reportDate, ageDays }))
  const out = { asOf: market.asOf, missing }
  for (const [field, keys] of Object.entries(allowed)) {
    const data = market[field]
    if (data) out[field] = Object.fromEntries(['reportDate', 'ageDays', ...keys].map(k => [k, data[k]]))
  }
  return out
})
process.stdout.write(JSON.stringify(projected))
