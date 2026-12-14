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

// Keep the canonical key order of full v1 revisions for durable receipt replay.
export function revision(input: Record<string, unknown>): Partial<Demand> | { restoreVersion: number } {
  if (Object.hasOwn(input, 'restoreVersion')) {
    if (Object.keys(input).some(key => !['requestId', 'version', 'restoreVersion'].includes(key))) {
      throw new Fault(400, 'INVALID_INPUT', '恢复历史需求时不能同时修改条件')
    }
    return { restoreVersion: integer(input.restoreVersion, '历史版本', Number.MAX_SAFE_INTEGER) }
  }
  const patch: Partial<Demand> = {}
  if (Object.hasOwn(input, 'quantity')) patch.quantity = integer(input.quantity, '数量', 100)
  if (Object.hasOwn(input, 'budget')) patch.budget = integer(input.budget, '总预算', 1_000_000)
  if (Object.hasOwn(input, 'maxDays')) patch.maxDays = integer(input.maxDays, '交期天数', 30)
  if (!Object.keys(patch).length || Object.keys(input).some(key =>
    !['requestId', 'version', 'quantity', 'budget', 'maxDays'].includes(key))) {
    throw new Fault(400, 'INVALID_INPUT', '请提供一项或多项有效的需求变更')
  }
  return patch
}

export function change(input: Record<string, unknown>) {
  return {
    requestId: identifier(input.requestId, 'requestId'),
    version: integer(input.version, '方案版本', Number.MAX_SAFE_INTEGER)
  }
}
