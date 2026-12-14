import type { IncomingHttpHeaders } from 'node:http'
import { Fault, type Actor } from '../../contracts.ts'
import type { Merchant } from '../../coordination/task-manager/index.ts'

export type ProtocolRequest = {
  method: string
  path: string
  headers: IncomingHttpHeaders
  body: unknown
  merchant: Merchant
  authenticate: () => Actor
  baseUrl: string
}
export type WireRequest = Omit<ProtocolRequest, 'merchant' | 'authenticate'>
export type ProtocolResponse = { status: number; headers?: Record<string, string>; body?: unknown }
export type Fields = Record<string, unknown>

export function object(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Wire-level identifiers use protocol errors before business validation.
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 96) {
    throw new Fault(400, 'INVALID_ARGUMENT', 'Expected a non-empty identifier of at most 96 characters')
  }
  return value
}
