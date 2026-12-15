import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createDemo } from '../src/main.ts'

test('public demo validates origin and separates both roles and inventory per visit', async t => {
  const origin = 'https://demo.example'
  const server = createDemo(origin)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const call = (path: string, token?: string, data?: object, source = origin, host = 'demo.example') =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const headers = { Host: host, 'Content-Type': 'application/json', 'A2A-Version': '1.0',
        ...(source && { Origin: source }), ...(token && { Authorization: 'Bearer ' + token }) }
      const req = request({ hostname: '127.0.0.1', port: address.port, path, method: data ? 'POST' : 'GET', headers }, res => {
        let text = ''
        res.on('data', chunk => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode!, text }))
      })
      req.on('error', reject)
      req.end(JSON.stringify(data))
    })
  assert.match((await call('/')).text, /data-demo/)
  assert.match((await call('/.well-known/agent-card.json')).text, /https:\/\/demo.example\/a2a/)
  assert.equal((await call('/app.js')).status, 401)
  for (const source of ['', 'https://bad.example']) {
    assert.equal((await call('/demo/session', undefined, {}, source)).status, 403)
  }
  assert.equal((await call('/demo/session', undefined, {}, origin, 'other.example')).status, 403)
  const start = async () => JSON.parse((await call('/demo/session', undefined, {})).text)
  const a = await start(), b = await start()
  assert.equal((await call('/api/tasks', a.buyer)).status, 403)
  assert.equal((await call('/a2a/tasks', a.merchant)).status, 403)
  const submit = await call('/a2a/message:send', a.buyer, {
    message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [
      { data: { action: 'start', dock: 'flexible', driverAssist: false } }
    ] }, configuration: { returnImmediately: true }
  })
  assert.equal(submit.status, 200)
  const id = JSON.parse(submit.text).task.id
  assert.equal(JSON.parse((await call('/api/tasks', a.merchant)).text)[0].id, id)
  assert.deepEqual(JSON.parse((await call('/api/tasks', b.merchant)).text), [])
  assert.deepEqual(JSON.parse((await call('/a2a/tasks', b.buyer)).text).tasks, [])
  assert.notEqual((await call('/api/tasks/' + id + '/review', b.merchant,
    { action: 'approve', requestId: randomUUID(), version: 1 })).status, 200)
})
