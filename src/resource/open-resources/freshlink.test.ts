import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCatalog, getDeliveryTerms, getProduct, getPublicPolicies } from './index.ts'
import { parseCatalog } from './freshlink.ts'

test('FreshLink exposes only public terms for 12 products and two zones', () => {
  const catalog = getCatalog()
  assert.equal(catalog.version, '1.0.0')
  assert.equal(catalog.products.length, 12)
  assert.deepEqual(catalog.delivery.map(term => term.zone), ['Z1', 'Z2'])
  const early = getDeliveryTerms('Z1')!
  assert.equal(early.minimumCases, 8)
  assert.equal(early.feeSen, 1000)
  for (const [sku, cases, days, total] of [
    ['OAT-001', 8, 7, 31400], ['MILK-001', 6, 3, 29800], ['YOG-001', 8, 7, 33000]
  ] as const) {
    const product = getProduct(sku)!
    assert.equal(product.minimumCases, 1)
    assert.equal(product.standardDaysLeft, days)
    assert.equal(product.unitPriceSen * cases + early.feeSen, total)
  }
  assert.equal(getProduct('MISSING'), undefined)
  assert.equal(getDeliveryTerms('Z9'), undefined)
  assert.doesNotMatch(JSON.stringify(catalog), /reserved|onHand|stock|costSen|floor|capacity|AM-01|Y1|CAFE/i)
})

test('FreshLink isolates returned data, including product and policy references', () => {
  const snapshot = getCatalog()
  getCatalog().delivery.pop()
  getPublicPolicies().discounts.length = 0
  getDeliveryTerms('Z2')!.minimumCases = 1
  getProduct('MILK-001')!.unitPriceSen = 1
  assert.deepEqual(getCatalog(), snapshot)
})

test('public data loader fails closed on private fields, duplicates and invalid units or times', () => {
  const edits: ((catalog: ReturnType<typeof getCatalog>) => void)[] = [
    c => { Object.assign(c, { stores: [] }) },
    c => { Object.assign(c.products[0], { stock: 31 }) },
    c => { Object.assign(c.delivery[0], { runId: 'AM-01' }) },
    c => { Object.assign(c.policies, { floorSen: 1 }) },
    c => { c.products.push(c.products[0]) },
    c => { c.delivery.push(c.delivery[0]) },
    c => { c.products[0].unitPriceSen = 100.5 },
    c => { c.products[0].standardDaysLeft = -1 },
    c => { c.delivery[0].minimumCases = 0 },
    c => { c.delivery[0].until = '05:00' },
    c => { c.delivery[0].from = '01:61' },
    c => { c.version = 'unsupported' }
  ]
  for (const edit of edits) {
    const input = getCatalog()
    edit(input)
    assert.throws(() => parseCatalog(JSON.stringify(input)), /公开目录/)
  }
})
