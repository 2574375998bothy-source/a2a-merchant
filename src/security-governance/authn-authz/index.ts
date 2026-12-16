import type { IncomingHttpHeaders } from 'node:http'
import { Fault, type Actor } from '../../contracts.ts'

export type Credentials = { buyer: string; merchant: string; confirmer?: string }

export function assertCredentials(credentials?: Credentials) {
  if (credentials?.confirmer !== undefined && (!credentials.confirmer.trim() ||
      [credentials.buyer, credentials.merchant].includes(credentials.confirmer))) {
    throw new Error('确认端必须使用独立凭证')
  }
  if (credentials && (!credentials.buyer.trim() || !credentials.merchant.trim() ||
      credentials.buyer === credentials.merchant)) {
    throw new Error('请同时设置两个不同的 A2A_BUYER_TOKEN 和 A2A_MERCHANT_TOKEN')
  }
}

export function authenticate(headers: IncomingHttpHeaders, credentials?: Credentials): Actor {
  const token = headers.authorization
  if (credentials) {
    if (credentials.confirmer && token === 'Bearer ' + credentials.confirmer) {
      return { role: 'buyer', id: 'api-buyer', confirmationOnly: true }
    }
    if (token === 'Bearer ' + credentials.buyer) return { role: 'buyer', id: 'api-buyer' }
    if (token === 'Bearer ' + credentials.merchant) return { role: 'merchant', id: 'api-approver' }
  } else {
    const role = headers['x-demo-role']
    if (!token && role === 'merchant') return { role: 'merchant', id: 'demo-approver' }
    if ((!token && role === 'buyer') || token === 'Bearer demo-buyer') {
      return { role: 'buyer', id: 'demo-buyer' }
    }
  }
  throw new Fault(401, 'UNAUTHENTICATED', '请提供有效的身份凭证')
}

export function assertRole(actor: Actor, role: Actor['role']) {
  if (actor.role !== role) throw new Fault(403, 'FORBIDDEN', '当前身份无权执行此操作')
}
