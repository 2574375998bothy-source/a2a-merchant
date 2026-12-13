export { getCatalog, getDeliveryTerms, getProduct, getPublicPolicies } from './freshlink.ts'

export type DeliveryOption = { days: number; unitPrice: number }

export function catalog(stock: number) {
  // Fastest first. The one-day option meets every valid delivery deadline.
  const options: DeliveryOption[] = [
    { days: 1, unitPrice: 110 },
    { days: 3, unitPrice: 100 },
    { days: 5, unitPrice: 95 }
  ]
  return { name: '模拟商品', stock, options }
}
