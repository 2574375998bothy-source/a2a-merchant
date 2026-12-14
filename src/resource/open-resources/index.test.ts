import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog, deliveryOptions } from './index.ts'

test('public catalog reports current stock and isolates prices from caller edits', () => {
  const first = catalog(10)
  first.options[0].unitPrice = 0
  assert.deepEqual(catalog(3), {
    name: '模拟商品',
    stock: 3,
    options: [
      { days: 1, unitPrice: 110 },
      { days: 3, unitPrice: 100 },
      { days: 5, unitPrice: 95 }
    ]
  })
})

test('resource identity and service labels stay outside the public catalog', () => {
  const services = deliveryOptions()
  assert.equal(new Set(services.map(o => o.resourceId)).size, services.length)
  const extra = { ...services[1], resourceId: 'alternate', service: 'other' }
  assert.deepEqual(catalog(3, [services[1], extra]).options,
    [{ days: 3, unitPrice: 100 }, { days: 3, unitPrice: 100 }])
})
