import { Fault, fields, identifier, type FreshDemand } from '../../contracts.ts'

export function freshFields(input: unknown, keys: string[]) {
  const value = fields(input)
  if (Object.keys(value).some(k => !keys.includes(k))) throw new Fault(400, 'INVALID_INPUT', '不支持的请求字段')
  return value
}

function integer(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Fault(400, 'INVALID_INPUT', '数量或金额超出范围')
  }
  return value
}

function clock(value: unknown) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new Fault(400, 'INVALID_INPUT', '请提供次日当地时间 HH:mm')
  }
  return value
}

export function freshDemand(input: unknown) {
  const data = freshFields(input, ['requestId', 'roomId', 'sku', 'cases', 'requestedBy'])
  const terms = { sku: identifier(data.sku, 'sku'), cases: integer(data.cases, 1, 100),
    requestedBy: clock(data.requestedBy) }
  return { requestId: identifier(data.requestId, 'requestId'), roomId: identifier(data.roomId, 'roomId'), terms }
}

// Canonicalized before receipts are written. Unshared buyer metadata is never persisted.
export function freshChanges(input: unknown): Partial<Omit<FreshDemand, 'sku'>> {
  const data = freshFields(input, ['requestId', 'version', 'cases', 'requestedBy', 'budgetSen',
    'mixBatches', 'minLongDays', 'maxShortCases', 'waiveFee'])
  const changes: Partial<Omit<FreshDemand, 'sku'>> = {}
  if ('cases' in data) changes.cases = integer(data.cases, 1, 100)
  if ('requestedBy' in data) changes.requestedBy = clock(data.requestedBy)
  if ('budgetSen' in data) changes.budgetSen = integer(data.budgetSen, 1, 100_000_000)
  if ('maxShortCases' in data) changes.maxShortCases = integer(data.maxShortCases, 0, 100)
  if ('minLongDays' in data) changes.minLongDays = integer(data.minLongDays, 1, 365)
  for (const key of ['mixBatches', 'waiveFee'] as const) {
    if (key in data) {
      if (typeof data[key] !== 'boolean') throw new Fault(400, 'INVALID_INPUT', '授权标记必须是布尔值')
      changes[key] = data[key]
    }
  }
  return changes
}
