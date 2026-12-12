import { Fault, identifier, type Demand } from '../../contracts.ts'

function integer(value: unknown, key: string, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new Fault(400, 'INVALID_INPUT', key + ' 必须是 1 至 ' + max + ' 的整数')
  }
  return value
}

export function demand(input: Record<string, unknown>): Demand {
  return {
    quantity: integer(input.quantity, '数量', 100),
    budget: integer(input.budget, '总预算', 1_000_000),
    maxDays: integer(input.maxDays, '交期天数', 30)
  }
}

export function change(input: Record<string, unknown>) {
  return {
    requestId: identifier(input.requestId, 'requestId'),
    version: integer(input.version, '方案版本', Number.MAX_SAFE_INTEGER)
  }
}
