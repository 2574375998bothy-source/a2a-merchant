// A small authenticated protocol client. All three requests are independent snapshots.
// No consumer forecasts, private budgets or decision code are part of the merchant server.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import type { FreshTask } from '../src/contracts.ts'
import { freshGateway } from '../src/access/agent-gateway/index.ts'
import { createFreshMerchant, freshAdvisor } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'

const cases = {
  cafe: { store: 'CAFE', sku: 'OAT-001', cases: 8, requestedBy: '06:30' },
  milk: { store: 'BREAKFAST', sku: 'MILK-001', cases: 6, requestedBy: '07:00' },
  yogurt: { store: 'MINIMART', sku: 'YOG-001', cases: 8, requestedBy: '07:00' }
}
type Scene = keyof typeof cases
const args = process.argv.slice(2)
const internal = args.includes('--merchant')
const rm = (sen: number) => 'RM' + (sen / 100).toFixed(2)

function print(task: FreshTask) {
  const offer = task.offer
  const lines = offer?.lines.map(l => l.cases + '箱×' + rm(l.unitPriceSen) + '（余' + l.daysLeft + '天）')
  const price = offer
    ? lines!.join(' + ') + '，运费 ' + rm(offer.feeSen) + '，合计 ' + rm(offer.totalSen) + '，' +
      offer.arriveBy + (offer.windowEnd ? '–' + offer.windowEnd : '')
    : '目录估算 ' + rm(task.estimateSen)
  console.log((task.path === 'standard' ? 'MCP' : 'A2A') + ' v' + task.version, price, task.status)
  console.log('  ' + task.reason)
}

async function demo(scene: Scene, variant = 'base') {
  const advisor = freshAdvisor(args.includes('--model'))
  const { store, ...terms } = cases[scene]
  const db = openDatabase(':memory:', 'freshlink')
  const service = createFreshMerchant(db, advisor, variant === 'short-one' ? 'base' : variant)
  const buyer = randomUUID()
  const merchant = randomUUID()
  const server = freshGateway(service, { buyers: { [store]: buyer }, merchant })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const base = 'http://127.0.0.1:' + address.port
    async function send(path: string, data?: object, token = buyer) {
      const response = await fetch(base + path, {
        method: data ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream', 'A2A-Version': '1.0', 'MCP-Protocol-Version': '2025-11-25' },
        body: data ? JSON.stringify(data) : undefined
      })
      const body = await response.json()
      if (!response.ok || body.error || body.result?.isError) throw new Error('联调失败 ' + path)
      return body
    }
    async function mcp(name: string, input: object) {
      const body = await send('/mcp', { jsonrpc: '2.0', id: randomUUID(), method: 'tools/call',
        params: { name, arguments: input } })
      return body.result.structuredContent
    }
    console.log('\n' + scene + ' · ' + variant + ' · ' + terms.sku + ' × ' + terms.cases + ' 箱')
    const catalog = await mcp('catalog', {})
    assert.ok(catalog.products.some((p: { sku: string }) => p.sku === terms.sku))
    const { id: roomId } = await mcp('open_room', { requestId: randomUUID() })
    let task: FreshTask = await mcp('quote', { roomId, requestId: randomUUID(), ...terms })
    const taskId = task.id
    console.log('同一任务', taskId)
    print(task)

    async function negotiate(conditions: object) {
      const action = task.path === 'standard' ? 'delegate' : 'revise'
      const data = { action, version: task.version, ...conditions }
      const reply = await send('/a2a/message:send', {
        configuration: { returnImmediately: true },
        message: { role: 'ROLE_USER', messageId: randomUUID(), taskId, contextId: roomId, parts: [{ data }] }
      })
      task = reply.task.artifacts[0].parts[0].data
      const until = Date.now() + 15_000
      while (task.status === 'negotiating' && Date.now() < until) {
        await pause(30)
        const update = await send('/a2a/tasks/' + taskId)
        task = update.artifacts[0].parts[0].data
      }
      assert.equal(task.id, taskId)
      assert.equal(task.roomId, roomId)
      print(task)
      if (task.status === 'needs_revision' || task.status === 'negotiating') {
        throw new Error('协商未完成。请检查模型连接、授权或资源变化。')
      }
      if (internal || advisor.mode === 'model') {
        const seller: FreshTask = await send('/api/tasks/' + taskId, undefined, merchant)
        if (advisor.mode === 'model' && seller.offer) assert.equal(seller.internal?.decision?.modelCalls, 1)
        if (internal && seller.internal) {
          const { route, incrementalCostSen, contributionDeltaSen, decision } = seller.internal
          if (route) console.log('  [商家] 待批加站', seller.offer?.arriveBy + '–' + seller.offer?.windowEnd,
            '下一站', route.direct, '→', route.after, '余', route.slackMin, '分钟')
          console.log('  [商家] 新增履约成本', rm(incrementalCostSen), '模型调用', decision?.modelCalls)
          if (contributionDeltaSen !== undefined) console.log('  [商家] 同组合扣除新增履约成本后金额变化',
            rm(contributionDeltaSen), '（非利润）')
        }
      }
      return task
    }

    if (scene === 'cafe' || task.status === 'unavailable') return
    if (scene === 'milk') {
      console.log('  只需 6 箱，申请顺路加站，授权预算 RM400。')
      await negotiate({ budgetSen: 40000 })
      return
    }
    console.log('  保留早班，可以按保质期搭配吗？')
    const first = await negotiate({ mixBatches: true })
    if (!first.offer) return
    const maxShortCases = variant === 'short-one' ? 1 : 2
    console.log('  短保最多 ' + maxShortCases + ' 箱，其余至少余 7 天。')
    const second = await negotiate({ maxShortCases, minLongDays: 7 })
    if (!second.offer || second.offer.totalSen <= 30000) return
    console.log('  如果能免运费，可放宽至 14:00 前。')
    const last = await negotiate({ requestedBy: '14:00', waiveFee: true })
    if (!last.offer || last.offer.totalSen > 30000) {
      console.log('  [请求样例本地判断] 当前没有可接受方案，停止。')
    } else {
      console.log('  [请求样例] 比标准价少付', rm(first.estimateSen - last.offer.totalSen), '，仍需店主明确接受条款。')
    }
  } finally {
    server.close()
    await once(server, 'close')
    await service.settle()
    db.close()
  }
}

async function main() {
  console.log('FreshLink · ' + (args.includes('--model') ? '真实商家模型联调' : '离线规则决策') +
    ' · 本机 HTTP · 不下单、不占用库存')
  if (args.includes('--variants')) {
    for (const name of ['stock-low', 'shelf-life', 'early-full', 'tight-stop']) await demo('milk', name)
    for (const name of ['noon-full', 'low-saving', 'short-one']) await demo('yogurt', name)
    return
  }
  const scenes = args.filter(a => !a.startsWith('--'))
  for (const scene of scenes.length ? scenes : Object.keys(cases)) {
    if (!Object.hasOwn(cases, scene)) throw new Error('请选择 cafe、milk 或 yogurt')
    await demo(scene as Scene)
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
