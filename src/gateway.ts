import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Fault, fields, type Actor } from './commands.ts'
import { protocol } from './protocols.ts'
import type { Merchant } from './service.ts'

type Credentials = { buyer: string; merchant: string }
type Result = { status: number; body?: unknown; headers?: Record<string, string> }

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/api.js', ['api.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
])

async function parseBody(req: IncomingMessage) {
  if (req.method !== 'POST') return undefined
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (type !== 'application/json' && type !== 'application/a2a+json') {
    throw new Fault(415, 'INVALID_TYPE', '请使用 JSON 提交请求')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 64 * 1024) throw new Fault(413, 'TOO_LARGE', '请求超出 64 KiB')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new Fault(400, 'INVALID_JSON', '无法解析 JSON')
  }
}

function authenticate(req: IncomingMessage, credentials?: Credentials): Actor {
  const token = req.headers.authorization
  if (credentials) {
    if (token === 'Bearer ' + credentials.buyer) return { role: 'buyer', id: 'api-buyer' }
    if (token === 'Bearer ' + credentials.merchant) return { role: 'merchant', id: 'api-approver' }
  } else {
    // Only the local simulator permits switching roles without credentials.
    const role = req.headers['x-demo-role']
    if (!token && role === 'merchant') return { role: 'merchant', id: 'demo-approver' }
    if ((!token && role === 'buyer') || token === 'Bearer demo-buyer') {
      return { role: 'buyer', id: 'demo-buyer' }
    }
  }
  throw new Fault(401, 'UNAUTHENTICATED', '请提供有效的身份凭证')
}

function api(merchant: Merchant, actor: Actor, method: string, path: string, body: unknown) {
  if (method === 'GET' && path === '/api/tasks') return merchant.list(actor)
  if (method === 'POST' && path === '/api/rooms') return merchant.open(actor, body)
  if (method === 'POST' && path === '/api/tasks') {
    const { path: flow } = fields(body)
    if (flow !== 'standard' && flow !== 'delegated') throw new Fault(400, 'INVALID_PATH', '请选择办理方式')
    return merchant.start(actor, body, flow)
  }
  const room = path.match(/^\/api\/rooms\/([^/]+)$/)
  if (method === 'GET' && room) return merchant.room(actor, room[1])
  const task = path.match(/^\/api\/tasks\/([^/]+)(?:\/([^/]+))?$/)
  if (task) {
    const [, id, action] = task
    if (method === 'GET' && !action) return merchant.get(actor, id)
    if (method === 'POST') {
      switch (action) {
        case 'approve':
        case 'reject':
        case 'request-revision':
          return merchant.review(actor, id, body, action)
        case 'cancel':
        case 'delegate':
        case 'revise':
        case 'confirm':
          return merchant[action](actor, id, body)
      }
    }
  }
  throw new Fault(404, 'NOT_FOUND', '未找到请求的操作')
}

function json(res: ServerResponse, result: Result) {
  const body = result.body === undefined ? undefined : JSON.stringify(result.body)
  res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8', ...result.headers })
  res.end(body)
}

export function gateway(merchant: Merchant, credentials?: Credentials) {
  if (credentials && (!credentials.buyer.trim() || !credentials.merchant.trim() ||
      credentials.buyer === credentials.merchant)) {
    throw new Error('请同时设置两个不同的 A2A_BUYER_TOKEN 和 A2A_MERCHANT_TOKEN')
  }

  return createServer({ requestTimeout: 15_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    try {
      const host = '127.0.0.1:' + req.socket.localPort
      const baseUrl = 'http://' + host
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== baseUrl)) {
        throw new Fault(403, 'INVALID_ORIGIN', '仅接受本地同源请求')
      }
      const path = new URL(req.url!, baseUrl).pathname
      const method = req.method!
      const file = files.get(path)
      if (method === 'GET' && file && !credentials) {
        const data = readFileSync(new URL('../web/' + file[0], import.meta.url))
        res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8' })
        res.end(data)
        return
      }

      const body = await parseBody(req)
      const result = protocol({
        method, path, body, baseUrl, merchant, headers: req.headers,
        authenticate: () => authenticate(req, credentials)
      })
      if (result) return json(res, result)
      if (method === 'GET' && path === '/api/catalog') {
        return json(res, { status: 200, body: merchant.catalog() })
      }
      if (path.startsWith('/api/')) {
        return json(res, { status: 200, body: api(merchant, authenticate(req, credentials), method, path, body) })
      }
      throw new Fault(404, 'NOT_FOUND', '未找到请求的资源')
    } catch (error) {
      const fault = error instanceof Fault ? error : new Fault(500, 'INTERNAL', '服务暂时不可用')
      if (!(error instanceof Fault)) console.error(error)
      if (fault.status === 401) res.setHeader('WWW-Authenticate', 'Bearer')
      json(res, { status: fault.status, body: { error: { code: fault.code, message: fault.message } } })
    }
  })
}
