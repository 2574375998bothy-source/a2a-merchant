import { Fault, type Review, type Status } from '../../contracts.ts'

export const reviewOutcomes = {
  approve: ['awaiting_confirmation', '商家已批准报价，提交时将重新核验库存。', '批准本版报价'],
  reject: ['declined', '商家已拒绝本次请求。', '拒绝本版报价'],
  'request-revision': ['needs_revision', '请调整数量、总预算或交期，重新提交需求。', '要求重新报价']
} as const satisfies Record<Review, readonly [status: Status, reason: string, label: string]>

export function reviewNote(value: unknown) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > 500) {
    throw new Fault(400, 'INVALID_INPUT', '内部备注最多 500 个字符')
  }
  return value.trim()
}
