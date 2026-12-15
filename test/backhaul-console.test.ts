import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import { runInNewContext } from 'node:vm'
import { backhaulGateway } from '../src/access/agent-gateway/index.ts'
import type { BackhaulTask } from '../src/contracts.ts'
import { createBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'

async function startConsole(t: TestContext) {
  const db = openDatabase(':memory:', 'backhaul')
  const tokens = { buyer: randomUUID(), merchant: randomUUID() }
  const service = createBackhaul(db)
  const server = backhaulGateway(service, tokens)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = once(server,'close')
    server.close()
    await closed
    db.close()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port
  const request = (path: string, init?: RequestInit) => fetch(base + path, init)
  return { request, tokens, service }
}

test('only the backhaul shell and fixed assets are public, scripts and API remain same-origin', async t => {
  const { request, tokens } = await startConsole(t)
  const shell = await request('/')
  const html = await shell.text()
  assert.equal(shell.status, 200)
  assert.match(shell.headers.get('content-security-policy') ?? '', /script-src 'self';/)
  assert.doesNotMatch(html, /<script>|fresh\(\)|https:\/\/fonts/)
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1])
  assert.ok(scripts.includes('/console/src/live.js'))
  const fonts = [...html.matchAll(/url\('(\/console\/vendor\/fonts\/[^']+\.woff2)'\)/g)]
  assert.ok(fonts.length > 0)
  for (const [, path] of fonts) {
    const response = await request(path)
    assert.equal(response.headers.get('content-type'), 'font/woff2')
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 4).toString(), 'wOF2')
  }
  assert.equal((await request('/console/vendor/fonts/unknown.woff2')).status, 401)
  for (const path of scripts) {
    const script = await request(path)
    assert.equal(script.status, 200)
    assert.match(script.headers.get('content-type') ?? '', /^text\/javascript/)
    const content = html + await script.text()
    for (const token of Object.values(tokens)) assert.ok(!content.includes(token))
  }
  for (const path of ['/api/tasks','/a2a/tasks','/console/build.py','/.local/backhaul.sqlite','/app.js']) {
    assert.equal((await request(path)).status, 401)
  }
  assert.equal((await request('/', { headers:{ Origin:'http://other.example' } })).status, 403)
  assert.equal((await request('/a2a/tasks', { headers:{ 'X-Demo-Role':'buyer' } })).status, 401)
})

type Client = {
  list(): Promise<BackhaulTask[]>
  submit(action: string, task?: BackhaulTask, fields?: object): Promise<BackhaulTask>
}

test('console clients replay lost writes, filter buyer history, recover and reject stale actions', async t => {
  const { request, tokens, service } = await startConsole(t)
  const fields = { dock:'flexible', driverAssist:false }
  service.execute({ role:'buyer', id:'another' }, { ...fields, requestId:'other', action:'start' })
  const source = await (await request('/console/src/api-adapter.js')).text()
  const client = runInNewContext(source + '\nbackhaulClient', { crypto, AbortSignal }) as
    (role: string, token: string, send: typeof request) => Client
  let dropped = false
  const buyer = client('buyer', tokens.buyer, async (path, init) => {
    const result = await request(path, init)
    if (init?.method === 'POST' && !dropped) {
      dropped = true
      await result.text()
      throw Error('lost reply after commit')
    }
    return result
  })
  const fleet = client('merchant', tokens.merchant, request)
  await assert.rejects(client('merchant', tokens.buyer, request).list(), { status:403 })
  await assert.rejects(client('buyer', tokens.merchant, request).list(), { status:403 })
  assert.equal((await buyer.list()).length, 0)
  const first = await buyer.submit('start', undefined, fields)
  assert.ok(dropped)
  assert.equal((await buyer.list()).length, 1)
  assert.equal((await fleet.list()).length, 2)
  assert.equal(first.events.length, 1)
  const returned = await fleet.submit('request-revision', first, { note:'private' })
  assert.equal(returned.status, 'needs_revision')
  assert.doesNotMatch(JSON.stringify(await buyer.list()), /private|internal|floorCents|note/)
  const second = await buyer.submit('revise', first, { ...fields, dock:'reserved', bidCents:245000 })
  await assert.rejects(fleet.submit('approve', first), { code:'STALE_VERSION' })
  await fleet.submit('approve', second)
  const third = await buyer.submit('revise', second, { ...second.terms, driverAssist:true })
  await assert.rejects(buyer.submit('confirm', second), { code:'STALE_VERSION' })
  assert.equal((await fleet.submit('reject', third)).status, 'declined')
  const next = await buyer.submit('start', undefined, fields)
  assert.equal((await buyer.submit('cancel', next)).status, 'cancelled')
})

test('the restored console rejects stale decisions and clears both views on sign-out', async t => {
  const { request, tokens } = await startConsole(t)
  const source = await (await request('/console/src/api-adapter.js')).text()
  type Pane = { rows: BackhaulTask[] }
  type Connection = {
    buyer: Pane; merchant: Pane
    connect(tokens: { buyer: string; merchant: string }): Promise<void>
    disconnect(): void
    submit(pane: Pane, action: string, row?: BackhaulTask, fields?: object): Promise<BackhaulTask>
  }
  const api = runInNewContext(source + '\nconsoleConnection(() => {})', {
    crypto, AbortSignal, fetch: request
  }) as Connection
  await api.connect(tokens)
  const fields = { dock: 'flexible', driverAssist: false }
  const first = await api.submit(api.buyer, 'start', undefined, fields)
  const snapshot = api.merchant.rows[0]
  assert.equal(snapshot.id, first.id)
  assert.ok(snapshot.internal)
  assert.ok(!api.buyer.rows[0].internal)
  const next = await api.submit(api.buyer, 'revise', first, { ...fields, dock: 'reserved', bidCents: 245000 })
  await assert.rejects(api.submit(api.merchant, 'approve', snapshot), /current version/)
  assert.equal(api.merchant.rows[0].version, 2)
  await api.submit(api.merchant, 'approve', next, { note: 'fleet only' })
  assert.equal(api.buyer.rows[0].status, 'awaiting_confirmation')
  assert.doesNotMatch(JSON.stringify(api.buyer.rows), /fleet only|floorCents/)
  assert.ok(!api.buyer.rows[0].booking)
  const booked = await api.submit(api.buyer, 'confirm', next)
  assert.ok(booked.booking)
  assert.equal(api.merchant.rows[0].booking?.id, booked.booking.id)
  api.disconnect()
  assert.equal(api.buyer.rows.length + api.merchant.rows.length, 0)
  await assert.rejects(api.submit(api.buyer, 'start', undefined, fields))
})
