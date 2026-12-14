import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Fault } from '../../contracts.ts'
import { backhaulProtocol } from './backhaul.ts'
import type { BackhaulManager, Merchant } from '../../coordination/task-manager/index.ts'
import { authenticate, assertCredentials, type Credentials } from '../../security-governance/authn-authz/index.ts'
import { protocol } from './protocols.ts'
import { api } from './rest.ts'
import type { ProtocolResponse } from './wire.ts'

export { protocol }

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

function json(res: ServerResponse, result: ProtocolResponse) {
  const body = result.body === undefined ? undefined : JSON.stringify(result.body)
  res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8', ...result.headers })
  res.end(body)
}

export function gateway(merchant: Merchant, credentials?: Credentials) {
  return serverFor({ merchant }, credentials)
}

export function backhaulGateway(backhaul: BackhaulManager, credentials: Credentials) {
  if (!credentials) throw new Error('冷链服务需要货主和车队凭证')
  return serverFor({ backhaul }, credentials)
}

function serverFor(service: { merchant: Merchant } | { backhaul: BackhaulManager }, credentials?: Credentials) {
  assertCredentials(credentials)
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
        const data = readFileSync(new URL('../../../web/' + file[0], import.meta.url))
        res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8' })
        res.end(data)
        return
      }

      const body = await parseBody(req)
      const identity = () => authenticate(req.headers, credentials)
      if ('backhaul' in service) {
        const result = backhaulProtocol({ method, path, body, baseUrl, headers: req.headers }, service.backhaul, identity)
        if (result) return json(res, result)
        throw new Fault(404, 'NOT_FOUND', 'Unknown backhaul route')
      }
      const { merchant } = service
      const result = protocol({
        method, path, body, baseUrl, merchant, headers: req.headers,
        authenticate: identity
      })
      if (result) return json(res, result)
      if (method === 'GET' && path === '/api/catalog') {
        return json(res, { status: 200, body: merchant.catalog() })
      }
      if (path.startsWith('/api/')) {
        return json(res, { status: 200, body: api(merchant, identity(), method, path, body) })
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
