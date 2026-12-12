import type { Demand } from './planner.ts'

export class Fault extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export type Actor = {
  id: string
  role: 'buyer' | 'merchant'
  maxTotal?: number
}

export function assertRole(actor: Actor, role: Actor['role']) {
  if (actor.role !== role) throw new Fault(403, 'FORBIDDEN', '当前身份无权执行此操作')
}

export function fields(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Fault(400, 'INVALID_INPUT', '请求内容应为 JSON 对象')
  }
  return input as Record<string, unknown>
}

export function identifier(value: unknown, key: string): string {
  if (typeof value !== 'string' || value.length > 96 || !value.trim() || /[\x00-\x1f]/.test(value)) {
    throw new Fault(400, 'INVALID_INPUT', key + ' 必须是 1 至 96 个字符的有效标识')
  }
  return value
}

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

export function reviewNote(value: unknown) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > 500) {
    throw new Fault(400, 'INVALID_INPUT', '内部备注最多 500 个字符')
  }
  return value.trim()
}
