import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test, type TestContext } from 'node:test'
import { type FreshChoice } from '../../contracts.ts'
import { createFreshAdvisor } from './index.ts'

function candidate(id: string): FreshChoice {
  return {
    id,
    offer: {
      lines: [{ cases: 6, daysLeft: 5, unitPriceSen: 4800 }],
      feeSen: 1000, totalSen: 29800, arriveBy: '06:25', windowEnd: '06:30', explicitBatchAcceptance: false
    },
    approvalRequired: true, canSuggestLater: false
  }
}

async function mockModel(t: TestContext, respond: () => unknown) {
  const requests: { path?: string; auth?: string; body: string }[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ path: req.url, auth: req.headers.authorization, body })
    const reply = respond()
    if (reply === undefined) return // test client timeout
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(reply) } }], usage: { total_tokens: 41 }
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const config = { baseUrl: 'http://127.0.0.1:' + address.port + '/v1/', model: 'mock', apiKey: 'test-key' }
  return { config, requests }
}

test('offline strategy selects the first authorized option with a compatible suggestion', async () => {
  const advisor = createFreshAdvisor()
  const first = candidate('one')
  assert.equal(advisor.mode, 'rules')
  assert.deepEqual(await advisor.choose([first, candidate('two')]), {
    id: 'one', suggestion: 'request_dispatch', modelCalls: 0, tokens: 0
  })
  first.approvalRequired = false
  first.canSuggestLater = true
  assert.equal((await advisor.choose([first])).suggestion, 'ask_later')
  first.canSuggestLater = false
  assert.equal((await advisor.choose([first])).suggestion, 'offer')
  await assert.rejects(advisor.choose([]), { code: 'NO_CANDIDATE' })
})

test('model adapter sends allowlisted terms only and maps the chosen ID back locally', async t => {
  const { config, requests } = await mockModel(t, () => ({ id: 'option-2', suggestion: 'request_dispatch' }))
  const advisor = createFreshAdvisor(config)
  const choice = candidate('AM-01')
  Object.assign(choice, { budgetSen: 40000, runId: 'AM-01' })
  Object.assign(choice.offer, { incrementalCostSen: 900 })
  Object.assign(choice.offer.lines[0], { batchId: 'M2' })
  assert.equal(advisor.mode, 'model')
  assert.deepEqual(await advisor.choose([candidate('other'), choice]), {
    id: 'AM-01', suggestion: 'request_dispatch', modelCalls: 1, tokens: 41
  })
  const request = requests[0]
  assert.equal(request.path, '/v1/chat/completions')
  assert.equal(request.auth, 'Bearer test-key')
  assert.doesNotMatch(request.body, /AM-01|M2|test-key|budgetSen|incrementalCostSen|batchId|runId/)
  const options = JSON.parse(JSON.parse(request.body).messages[1].content)
  assert.equal(options[1].id, 'option-2')
  assert.equal(options[1].totalSen, 29800)
})

test('model cannot waive approval, forge a price, or select a missing candidate', async t => {
  const replies = [
    { id: 'option-1', suggestion: 'offer' },
    { id: 'option-1', suggestion: 'request_dispatch', totalSen: 0 },
    { id: 'option-2', suggestion: 'request_dispatch' }
  ]
  const { config, requests } = await mockModel(t, () => replies.shift())
  const advisor = createFreshAdvisor(config)
  await assert.rejects(advisor.choose([]), { code: 'NO_CANDIDATE' })
  for (let i = 0; i < 3; i++) {
    await assert.rejects(advisor.choose([candidate('one')]), { status: 502, code: 'MODEL_UNAVAILABLE' })
  }
  assert.equal(requests.length, 3)
})

test('invalid configuration and timeouts never fall back to offline selection', async t => {
  const { config } = await mockModel(t, () => undefined)
  assert.throws(() => createFreshAdvisor({ ...config, apiKey: '' }))
  assert.throws(() => createFreshAdvisor({ ...config, baseUrl: 'http://example.invalid/v1' }))
  assert.throws(() => createFreshAdvisor({ ...config, baseUrl: 'https://example.invalid/v1?key=private' }))
  const advisor = createFreshAdvisor({ ...config, timeoutMs: 100 })
  await assert.rejects(advisor.choose([candidate('one')]), { status: 504, code: 'MODEL_TIMEOUT' })
})
