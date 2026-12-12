import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from './index.ts'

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
