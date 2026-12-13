import type { IncomingHttpHeaders } from 'node:http'
import { Fault, type Actor } from '../../contracts.ts'

export type Credentials = { buyer: string; merchant: string }
export type FreshTokens = { buyers: Record<string, string>; merchant: string }

// Bind the buyer to its store at startup. Neither protocol can select a store by request.
export function freshIdentity(tokens: FreshTokens): (headers: IncomingHttpHeaders) => Actor {
  const identities = new Map<string, Actor>()
  const register = (token: string, actor: Actor) => {
    if (typeof token !== 'string' || !/^[!-~]+$/.test(token) || identities.has('Bearer ' + token)) {
      throw new Error('FreshLink 的商家和各门店需要独立、非空的 Bearer 令牌')
    }
    identities.set('Bearer ' + token, actor)
  }
  register(tokens.merchant, { role: 'merchant', id: 'fresh-merchant' })
  const stores = Object.entries(tokens.buyers)
  if (!stores.length) throw new Error('FreshLink 至少需要一个门店身份')
  for (const [id, token] of stores) {
    if (!id.trim() || id !== id.trim() || id.length > 96 || /[\x00-\x1f]/.test(id) || id === 'fresh-merchant') {
      throw new Error('FreshLink 门店身份标识无效')
    }
    register(token, { role: 'buyer', id })
  }
  return headers => {
    const actor = identities.get(headers.authorization ?? '')
    if (!actor) throw new Fault(401, 'UNAUTHENTICATED', '请提供有效的门店或商家凭证')
    return { ...actor }
  }
}

export function assertCredentials(credentials?: Credentials) {
  if (credentials && (!credentials.buyer.trim() || !credentials.merchant.trim() ||
      credentials.buyer === credentials.merchant)) {
    throw new Error('请同时设置两个不同的 A2A_BUYER_TOKEN 和 A2A_MERCHANT_TOKEN')
  }
}

export function authenticate(headers: IncomingHttpHeaders, credentials?: Credentials): Actor {
  const token = headers.authorization
  if (credentials) {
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
