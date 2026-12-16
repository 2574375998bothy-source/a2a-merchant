import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import type { BackhaulTask } from '../src/contracts.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  return 'http://127.0.0.1:' + addr.port
}

async function stop(child?: ChildProcess) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const closed = once(child, 'close')
  child.kill()
  await closed
}

type Packet = { path: string; body: string; action?: string; reply: string }
async function pair(t: TestContext, scenario = 'gala-jan', syntheticBudget?: string, limits: Record<string, string> = {}) {
  // Two copies of the application with disjoint private archives. No runtime imports here.
  const dir = mkdtempDisposableSync(join(tmpdir(), 'a2a-local-'))
  const keys = { buyer: randomUUID(), fleet: randomUUID(), reviewer: randomUUID(), confirm: randomUUID() }
  const packets: Packet[] = []
  let output = '', origin = '', local = ''
  let fleet: ChildProcess | undefined, shipper: ChildProcess | undefined
  const network = {
    offline: false, invalidCard: false, holdPlanning: false,
    before: async (_action: string): Promise<'drop' | 'pass'> => 'pass',
    after: async (_packet: Packet): Promise<'drop' | 'pass'> => 'pass'
  }
  const proxy = createServer(async (req, res) => {
    try {
      if (network.offline) return res.destroy()
      let body = ''
      for await (const part of req) body += part
      const path = req.url!
      const action = body && JSON.parse(body).message?.parts[0].data.action
      const headers = new Headers()
      for (const name of ['authorization', 'a2a-version', 'content-type', 'x-backhaul-instance']) {
        const value = req.headers[name]
        if (typeof value === 'string') headers.set(name, value)
      }
      if (await network.before(action) === 'drop') {
        packets.push({ path, action, body, reply: '' })
        return res.destroy()
      }
      const response = await fetch(origin + path, { headers, method: req.method, body: body || undefined })
      const text = await response.text()
      const packet = { path, action, body, reply: text }
      packets.push(packet)
      if (await network.after(packet) === 'drop') return res.destroy()
      const instance = response.headers.get('x-backhaul-instance')
      res.writeHead(response.status, { 'content-type': 'application/json', ...(instance && { 'x-backhaul-instance': instance }) })
      // The discovery endpoint advertises the HTTP address seen by the client.
      if (network.holdPlanning && path.startsWith('/a2a/tasks/')) {
        const start = packets.find(p => p.action === 'start')!
        return res.end(JSON.stringify(JSON.parse(start.reply).task))
      }
      res.end(path.startsWith('/.well-known/') ? text.replace(origin, relay).replace('apple-backhaul',
        network.invalidCard ? 'other' : 'apple-backhaul') : text)
    } catch { res.destroy() }
  })
  const relay = await listen(proxy)
  const addresses = new Set([relay])
  const safe = (s: string) => {
    assert.ok(!Object.values(keys).some(value => s.includes(value)), 'credential disclosed')
    assert.ok(!/review-private|floorCents|confirmLimit|enterpriseTotal|budgetCents|candidateId|policyId|:\s*(?:382500|290000)\b/.test(s),
      'private field disclosed')
  }
  t.after(async () => {
    network.offline = true
    proxy.closeAllConnections()
    await Promise.all([stop(shipper), stop(fleet), new Promise<void>(resolve => proxy.close(() => resolve()))])
    dir.remove()
    safe(output)
    for (const p of packets) { safe(p.body); safe(p.reply) }
    for (const url of addresses) {
      await assert.rejects(fetch(url, { signal: AbortSignal.timeout(500) }))
    }
    t.diagnostic('closed ' + [...addresses].map(s => new URL(s).port).join('/'))
  })
  const offset = join(dir.path, 'offset.txt')
  const advance = (ms: number) => writeFileSync(offset, String(ms))
  advance(0)
  for (const role of ['shipper', 'carrier']) {
    const root = join(dir.path, role)
    const extra = role === 'shipper' ? ['clients/shipper', 'data/economics/synthetic/shipper-lots'] :
      ['data/economics/synthetic/carrier-runs', 'data/economics/synthetic/carrier-costs']
    for (const p of ['src', 'package.json', 'data/decision/01_market', 'data/decision/catalog.csv',
      'data/decision/04_agent/market_as_of.csv', 'data/scenarios/' + scenario + '/order.json',
      'data/scenarios/' + scenario + '/' + role, ...extra]) {
      cpSync(p, join(root, p), { recursive: true })
    }
  }
  if (syntheticBudget) {
    const file = join(dir.path, 'shipper/data/scenarios', scenario, 'shipper/authorization.json')
    const row = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(row.synthetic, true)
    writeFileSync(file, JSON.stringify({ ...row, maxAllInFreightUsd: syntheticBudget }))
  }
  const hook = join(dir.path, 'clock.mjs')
  writeFileSync(hook, "import {readFileSync} from 'node:fs'; const now=Date.now; Date.now=()=>now()+Number(readFileSync(" +
    JSON.stringify(offset) + ", 'utf8'));")
  async function launch(side: 'shipper' | 'carrier', port = '0') {
    const buyer = side === 'shipper'
    const args = buyer ? ['clients/shipper/authorization.ts', scenario, relay] :
      ['src/main.ts', 'scenario', scenario, '--economics-v1']
    const child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, ...args, '--authorization-v1', '--negotiation-v1'], {
      cwd: join(dir.path, side), windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot, A2A_BUYER_TOKEN: keys.buyer, A2A_CONFIRM_TOKEN: keys.confirm,
        ...(buyer ? { A2A_SHIPPER_REVIEW_TOKEN: keys.reviewer, SHIPPER_PORT: port, ...limits } :
          { A2A_MERCHANT_TOKEN: keys.fleet, BACKHAUL_PORT: port }) }
    })
    if (buyer) shipper = child
    else fleet = child
    let started = ''
    child.stdout.on('data', chunk => { output += chunk; started += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    for (let i = 0; i < 200 && child.exitCode === null; i++) {
      const address = started.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
      if (address) { addresses.add(address); return address }
      await sleep(25)
    }
    safe(output)
    throw Error(side + ' startup failed: ' + output.slice(-480))
  }
  async function restart(side: 'shipper' | 'carrier') {
    if (side === 'shipper') {
      await stop(shipper)
      local = await launch(side, local ? new URL(local).port : '0')
    } else {
      await stop(fleet)
      origin = await launch(side, origin ? new URL(origin).port : '0')
    }
  }
  await restart('carrier')
  await restart('shipper')
  assert.notEqual(shipper?.pid, fleet?.pid)
  async function request(url: string, role: keyof typeof keys, method = 'GET', status: number | number[] = 200, body?: object, match?: string) {
    const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + keys[role], 'A2A-Version': '1.0',
      'Content-Type': 'application/json', ...(match && { 'If-Match': match }) }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000) })
    const text = await r.text()
    if (role !== 'fleet' || !r.ok) safe(text)
    if (role !== 'reviewer') assert.ok(!text.includes('reviewKey'))
    assert.ok([status].flat().includes(r.status), method + ' ' + new URL(url).pathname + ' status ' + r.status)
    return JSON.parse(text)
  }
  const command = (id: string, action = 'run', status: number | number[] = 200) =>
    request(local + '/tasks/' + id + '/' + action, 'buyer', 'POST', status)
  const startKey = async () => (await request(local + '/session', 'buyer')).startKey
  const start = async (key?: string, status = 200) => request(local + '/run', 'buyer', 'POST', status, undefined, key ?? await startKey())
  const view = (id: string, status = 200) => request(local + '/tasks/' + id, 'reviewer', 'GET', status)
  const human = (id: string, key: string, action = 'approve', status = 200) =>
    request(local + '/tasks/' + id + '/' + action, 'reviewer', 'POST', status, undefined, key)
  const review = (id: string, version: number, requestId: string = randomUUID(), status = 200) =>
    request(origin + '/api/tasks/' + id + '/review', 'fleet', 'POST', status,
      { version, action: 'approve', requestId, note: 'review-private' })
  const get = async (id: string): Promise<BackhaulTask> =>
    (await request(origin + '/a2a/tasks/' + id, 'buyer')).artifacts[0].parts[0].data
  const list = async (): Promise<BackhaulTask[]> => request(origin + '/api/tasks', 'fleet')
  const send = (message: object, status = 200) =>
    request(origin + '/a2a/message:send', 'buyer', 'POST', status, { message, configuration: { returnImmediately: true } })
  async function release(id: string) {
    // Synthetic human identities, supplied only by this test operator.
    const q = await view(id)
    await human(id, q.reviewKey)
    t.diagnostic('synthetic shipper human ' + new Date().toISOString() + ' V' + q.version)
    await review(id, q.version)
  }
  return { start, startKey, command, view, human, get, list, send, review, release, restart, advance, packets, network,
    manual: () => request(local + '/start', 'buyer', 'POST'),
    deny: async (id: string) => {
      await request(origin + '/api/tasks/' + id + '/review', 'buyer', 'POST', 403, {})
      await request(local + '/tasks/' + id + '/approve', 'buyer', 'POST', 403)
    } }
}

// Actual A2A traffic, with human roles simulated only in the test harness.
test('06 January: discover, pause, verify two human reviews and one booking across processes', async t => {
  const s = await pair(t)
  const first = await s.start()
  const { id } = first
  assert.equal(s.packets[0].path, '/.well-known/agent-card.json')
  assert.equal(first.step.reason, 'awaiting_shipper')
  t.diagnostic('awaiting_shipper ' + new Date().toISOString())
  assert.equal(first.offer.maxCents, 345000)
  assert.equal((await s.start()).id, id)
  assert.equal((await s.command(id)).step.reason, 'awaiting_shipper')
  assert.equal(s.packets.filter(p => p.body).length, 1)
  await s.deny(id)
  const q = await s.view(id)
  await s.human(id, q.reviewKey)
  t.diagnostic('synthetic shipper human ' + new Date().toISOString())
  await s.human(id, q.reviewKey, 'approve', 409)
  assert.equal((await s.command(id)).step.reason, 'awaiting_fleet')
  const receipt = randomUUID()
  await s.review(id, q.version, receipt)
  await s.review(id, q.version, receipt)
  await s.send({ role: 'ROLE_USER', messageId: randomUUID(), taskId: id, contextId: first.roomId,
    parts: [{ data: { action: 'confirm', version: first.version } }] }, 403)
  const repeated = await s.start()
  assert.equal(repeated.status, 'awaiting_confirmation')
  assert.equal(repeated.booking, undefined)
  const done = await s.command(id)
  const current = await s.get(id)
  assert.equal(current.status, 'completed')
  assert.ok(current.booking)
  assert.equal(current.booking.runId, current.offer?.runId)
  assert.equal(current.offer?.currency, 'USD')
  assert.equal(done.version, first.version)
  assert.deepEqual(done.offer, first.offer)
  assert.deepEqual(done.booking, current.booking)
  assert.deepEqual(done.offer, current.offer)
  assert.equal((await s.command(id)).booking.id, done.booking.id)
  const rows = await s.list()
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].booking, done.booking)
  assert.equal(rows[0].events.filter(e => e.type === 'approve').length, 1)
  assert.equal(rows[0].events.filter(e => e.type === 'confirm').length, 1)
  const messages = s.packets.filter(p => p.body).map(p => JSON.parse(p.body).message)
  assert.equal(messages.length, 2)
  assert.notEqual(messages[0].messageId, messages[1].messageId)
  assert.equal(messages[1].taskId, id)
  assert.equal(messages[1].contextId, current.roomId)
  assert.equal(messages[1].parts[0].data.version, current.version)
  t.diagnostic(JSON.stringify([current.offer, current.events.map(e => [e.at, e.type, e.version]), done.booking.id.slice(0, 8)]))
})

test('06 February: original cancellation is terminal, no booking', async t => {
  const s = await pair(t, 'gala-feb')
  const result = await s.start()
  assert.equal(result.step.reason, 'no_supported_bid')
  assert.equal(result.offer.maxCents, 345000)
  assert.equal(result.status, 'cancelled')
  assert.equal((await s.command(result.id)).step.reason, 'cancelled')
  assert.deepEqual((await s.list()).map(r => r.booking), [undefined])
})

test('06 V1 message receipts reject changed action and changed payload', async t => {
  const s = await pair(t)
  const start = { role: 'ROLE_USER', messageId: randomUUID(),
    parts: [{ data: { action: 'start', dock: 'reserved', driverAssist: false } }] }
  const task = (await s.send(start)).task
  await s.send({ ...start, parts: [{ data: { ...start.parts[0].data, driverAssist: true } }] }, 409)
  await s.send({ ...start, taskId: task.id, contextId: task.contextId, parts: [{ data: { action: 'cancel', version: 1 } }] }, 409)
  assert.equal((await s.list()).length, 1)
  assert.equal((await s.get(task.id)).version, 1)
})

test('06 synthetic automatic counter: lost start, delayed revision and exact receipts', async t => {
  const s = await pair(t, 'gala-jan', '3250', { A2A_REQUEST_TIMEOUT_MS: '800' })
  let dropped = false, delayed = false
  s.network.after = async p => {
    if (p.action === 'start' && !dropped) {
      dropped = true
      assert.equal((await s.list()).length, 1)
      return 'drop'
    }
    if (p.action === 'revise' && !delayed) {
      delayed = true
      await sleep(1050)
    }
    return 'pass'
  }
  const result = await s.start()
  assert.ok(dropped && delayed)
  const starts = s.packets.filter(p => p.action === 'start')
  assert.equal(starts.length, 2)
  assert.equal(starts[0].body, starts[1].body)
  assert.equal(result.version, 2)
  assert.equal(result.offer.maxCents, 320000)
  assert.equal(result.step.reason, 'awaiting_shipper')
  assert.equal(result.step.rounds, 2)
  const revisions = s.packets.filter(p => p.action === 'revise')
  assert.equal(revisions.length, 1)
  const msg = JSON.parse(revisions[0].body).message
  assert.equal(msg.parts[0].data.bidCents, 300000)
  assert.equal(msg.parts[0].data.version, 1)
  assert.equal(msg.taskId, result.id)
  assert.equal(msg.contextId, result.roomId)
  assert.notEqual(msg.messageId, JSON.parse(starts[0].body).message.messageId)
  await s.send(msg)
  await s.send({ ...msg, parts: [{ data: { ...msg.parts[0].data, bidCents: 299999 } }] }, 409)
  const rows = await s.list()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].events.filter(e => e.type === 'revise').length, 1)
  assert.equal((await s.command(result.id)).step.rounds, 2)
})

test('06 committed confirmation response lost: GET finds exactly the original booking', async t => {
  const s = await pair(t)
  const { id } = await s.start()
  t.diagnostic('awaiting_shipper ' + new Date().toISOString())
  await s.release(id)
  let committed = '', lostAt = ''
  s.network.after = async p => {
    if (p.action !== 'confirm') return 'pass'
    const rows = await s.list()
    committed = rows[0].booking!.id
    lostAt = new Date().toISOString()
    return 'drop'
  }
  const result = await s.command(id)
  assert.ok(committed)
  assert.equal(result.booking.id, committed)
  assert.equal(result.status, 'completed')
  const sent = s.packets.findIndex(p => p.action === 'confirm')
  assert.equal(s.packets[sent + 1].path, '/a2a/tasks/' + id)
  assert.equal((await s.command(id, 'resume')).booking.id, committed)
  assert.equal(s.packets.filter(p => p.action === 'confirm').length, 1)
  const rows = await s.list()
  assert.equal(rows.filter(r => r.booking).length, 1)
  assert.equal(rows[0].events.filter(e => e.type === 'confirm').length, 1)
  t.diagnostic(JSON.stringify([result.offer, rows[0].events.map(e => [e.at, e.type, e.version]),
    lostAt, new Date().toISOString(), committed.slice(0, 8)]))
})

test('06 invalid discovery, offline and lost first results never create a second order', async t => {
  const s = await pair(t)
  s.network.invalidCard = true
  assert.equal((await s.start(undefined, 409)).state, 'incompatible_service')
  s.network.invalidCard = false
  s.network.offline = true
  assert.equal((await s.start(undefined, 503)).state, 'unreachable')
  assert.equal((await s.list()).length, 0)
  s.network.offline = false
  s.network.after = async p => p.action === 'start' ? 'drop' : 'pass'
  assert.equal((await s.start(undefined, 409)).state, 'verification_required')
  assert.equal((await s.start(undefined, 409)).state, 'verification_required')
  assert.equal(s.packets.filter(p => p.action === 'start').length, 2)
  assert.equal((await s.list()).length, 1)
  await s.restart('carrier')
  assert.equal((await s.start(undefined, 409)).state, 'verification_required')
  assert.equal((await s.list()).length, 0)
})

test('06 delayed old view, intervening revision, stale review and revocation cannot authorize', async t => {
  const s = await pair(t)
  const first = await s.start()
  const id = first.id
  const old = await s.view(id)
  await s.release(id)
  const latch = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  let intercepted = false
  s.network.after = async p => {
    if (!intercepted && p.path.endsWith(id)) {
      intercepted = true
      ready.resolve()
      await latch.promise
    }
    return 'pass'
  }
  const delayed = s.view(id, 409)
  await Promise.race([ready.promise, delayed.then(() => assert.fail('expected held GET'))])
  try {
    await s.send({ role: 'ROLE_USER', messageId: randomUUID(), taskId: id, contextId: first.roomId,
      parts: [{ data: { action: 'revise', version: 1, ...first.terms, bidCents: first.offer.baseCents } }] })
    const revised = await s.command(id)
    assert.equal(revised.version, 2)
    assert.deepEqual(revised.offer, first.offer)
    assert.equal(revised.step.reason, 'awaiting_shipper')
  } finally { latch.resolve() }
  assert.equal((await delayed).state, 'stale_response')
  await s.human(id, old.reviewKey, 'approve', 409)
  await s.review(id, 1, randomUUID(), 409)
  await s.release(id)
  await s.human(id, (await s.view(id)).reviewKey, 'revoke')
  assert.equal((await s.command(id)).step.reason, 'awaiting_shipper')
  assert.equal((await s.get(id)).booking, undefined)
  assert.equal(s.packets.some(p => p.action === 'confirm'), false)
})

test('06 two authorized tasks race for one run, only one succeeds', async t => {
  const s = await pair(t)
  const a = await s.start(), b = await s.manual()
  assert.notEqual(a.id, b.id)
  await s.command(b.id)
  await Promise.all([s.release(a.id), s.release(b.id)])
  for (const id of [a.id, b.id]) assert.equal((await s.view(id)).state, 'ready')
  const both = Promise.withResolvers<void>()
  let count = 0
  // Both submit independently. The SQLite transaction, not the test, selects the winner.
  s.network.before = async action => {
    if (action === 'confirm') {
      if (++count === 2) both.resolve()
      await both.promise
    }
    return 'pass'
  }
  const results = await Promise.all([a.id, b.id].map(id => s.command(id, 'run', [200, 409])))
  assert.equal(count, 2)
  assert.equal(results.filter(r => r.booking && r.status === 'completed').length, 1)
  assert.equal(results.filter(r => r.state === 'blocked' && !r.booking).length, 1)
  assert.equal((await s.list()).filter(r => r.booking).length, 1)
})

test('06 quote expiry and room expiry override approval, even on resume', async t => {
  const s = await pair(t)
  const first = await s.start()
  await s.release(first.id)
  s.advance(Date.parse(first.expiresAt) - Date.now() + 2000)
  assert.equal((await s.command(first.id)).step.reason, 'expired')
  assert.ok((await s.get(first.id)).availableActions.includes('revise'))
  s.advance(25 * 3600000)
  assert.equal((await s.command(first.id)).step.reason, 'expired')
  assert.deepEqual((await s.get(first.id)).availableActions, [])
  assert.equal((await s.get(first.id)).booking, undefined)
})

for (const side of ['shipper', 'carrier'] as const) {
  for (const phase of ['pending', 'unknown'] as const) {
    test('06 restart ' + side + ' while ' + phase + ': fail closed, no automatic reconstruction', async t => {
      const s = await pair(t)
      const key = await s.startKey()
      const { id } = await s.start(key)
      if (phase === 'unknown') {
        await s.release(id)
        s.network.offline = true
        assert.equal((await s.command(id, 'run', 503)).state, 'unreachable')
        assert.equal((await s.get(id)).booking, undefined)
        s.network.offline = false
        s.network.after = async p => {
          if (p.action === 'confirm') {
            s.network.offline = true
            return 'drop'
          }
          return 'pass'
        }
        assert.equal((await s.command(id, 'run', 409)).state, 'verification_required')
        assert.ok((await s.get(id)).booking)
      } else {
        await s.human(id, (await s.view(id)).reviewKey)
        assert.equal((await s.command(id)).step.reason, 'awaiting_fleet')
      }
      await s.restart(side)
      s.network.offline = false
      assert.equal((await s.command(id, 'run', 409)).state, 'verification_required')
      assert.equal((await s.start(key, 409)).state, 'verification_required')
      const rows = await s.list()
      assert.equal(rows.length, side === 'shipper' ? 1 : 0)
      assert.equal(rows.filter(r => r.booking).length, side === 'shipper' && phase === 'unknown' ? 1 : 0)
      assert.equal(s.packets.filter(p => p.action === 'start').length, 1)
    })
  }
}

test('06 lost outbound confirmation rechecks authority and replays the same message once', async t => {
  const s = await pair(t)
  const { id } = await s.start()
  await s.release(id)
  let first = true
  s.network.before = async action => {
    if (action !== 'confirm' || !first) return 'pass'
    first = false
    return 'drop'
  }
  const done = await s.command(id)
  assert.ok(done.booking)
  const confirms = s.packets.filter(p => p.action === 'confirm')
  assert.equal(confirms.length, 2)
  assert.equal(confirms[0].body, confirms[1].body)
  assert.equal(s.packets[s.packets.indexOf(confirms[0]) + 1].path, '/a2a/tasks/' + id)
  assert.equal((await s.get(id)).events.filter(e => e.type === 'confirm').length, 1)
})

test('06 automatic and manual resume retain the original time and round budgets', async t => {
  const s = await pair(t, 'gala-jan', '3250', { NEGOTIATION_MAX_ROUNDS: '2', NEGOTIATION_TIMEOUT_MS: '30000' })
  const first = await s.start()
  assert.equal(first.step.rounds, 2)
  assert.equal(first.step.reason, 'round_limit')
  assert.equal((await s.command(first.id, 'step')).step.reason, 'round_limit')
  s.advance(31000)
  assert.equal((await s.command(first.id)).step.reason, 'time_limit')
  assert.equal((await s.command(first.id, 'resume')).step.reason, 'time_limit')
  assert.equal(s.packets.filter(p => p.body).length, 2)
  assert.equal((await s.get(first.id)).booking, undefined)
})

test('06 polling a held planning result stops without spending another round', async t => {
  const s = await pair(t)
  s.network.holdPlanning = true
  const pending = await s.start()
  assert.equal(pending.step.reason, 'poll_limit')
  assert.equal(pending.step.rounds, 1)
  assert.equal(pending.offer, undefined)
  s.network.holdPlanning = false
  assert.equal((await s.command(pending.id)).step.reason, 'awaiting_shipper')
  assert.equal(s.packets.filter(p => p.body).length, 1)
})

test('06 replacement fleet rejects the previous instance header before applying an inquiry', async t => {
  const s = await pair(t)
  let replaced = false
  s.network.before = async action => {
    if (action === 'start' && !replaced) {
      replaced = true
      await s.restart('carrier')
    }
    return 'pass'
  }
  assert.equal((await s.start(undefined, 409)).state, 'verification_required')
  assert.ok(replaced)
  assert.equal((await s.list()).length, 0)
  assert.ok(s.packets.some(p => p.reply.includes('INSTANCE_CHANGED')))
})
