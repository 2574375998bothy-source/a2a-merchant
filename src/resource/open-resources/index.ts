export type DeliveryOption = { days: number; unitPrice: number }

export type ServiceOption = DeliveryOption & { resourceId: string; service: string }

export function deliveryOptions(): ServiceOption[] {
  return [
    { resourceId: 'demo-express', service: '优先', days: 1, unitPrice: 110 },
    { resourceId: 'demo-regular', service: '标准', days: 3, unitPrice: 100 },
    { resourceId: 'demo-economy', service: '经济', days: 5, unitPrice: 95 }
  ]
}

export function catalog(stock: number, services: readonly ServiceOption[] = deliveryOptions()) {
  const options: DeliveryOption[] = services.map(({ days, unitPrice }) => ({ days, unitPrice }))
  return { name: '模拟商品', stock, options }
}

export { backhaulData, type BackhaulData } from './backhaul.ts'
export { decimal } from './decimal.ts'
export { dataRoot, marketSnapshot } from './market.ts'
export { count, flag, loadOrderScenario, quantity, scenarioSource, text, timestamp } from './scenario.ts'
