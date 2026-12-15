import { createInterface } from 'node:readline/promises'
import type { BackhaulTask } from '../src/contracts.ts'
import { backhaulData } from '../src/resource/open-resources/index.ts'
import { localBackhaul } from './backhaul-client.ts'

const usd = (cents: number) => (cents < 0 ? '-$' : '$') + (Math.abs(cents) / 100).toFixed(2)
const flags = new Set(process.argv.slice(2))
const data = backhaulData()
const lost = flags.has('--loss') ? 10 : 0
const budget = (1000 - lost) * data.saleCents - 1000 * (data.purchaseCents + 100)
const costModel = flags.has('--marten') ? 'marten_26h1' : 'atri'
const agent = flags.has('--rules') ? 'rules' : 'mock'
const planning = agent === 'mock' && !flags.has('--sync') ? {} : undefined
const client = await localBackhaul({ costModel, reeferHours: flags.has('--delay') ? 46 : 40, agent, planning })
const prompt = flags.has('--interactive') ? createInterface({ input: process.stdin, output: process.stdout }) : null
const answers = prompt?.[Symbol.asyncIterator]()

async function quote(request: Promise<BackhaulTask>) {
  const pending = await request
  if (pending.status === 'planning') console.log('  V' + pending.version, '· 异步评估中，等待车队报价')
  const task = await client.waitForQuote(pending)
  const q = task.offer
  if (!q) throw new Error(task.reason)
  const prior = task.history?.at(-1)
  if (prior?.maxCents !== undefined) {
    console.log('  历史', task.history!.length, '轮 · 上轮最高支付', usd(prior.maxCents),
      '· 本轮变化', usd(q.maxCents - prior.maxCents), prior.review === 'approve' ? '· 上轮批准已失效' : '')
  }
  console.log('V' + task.version, '基础运费', usd(q.baseCents), '协助', usd(q.assistCents),
    '等候上限', usd(q.waitCapCents), '最高支付', usd(q.maxCents), '·', task.reason)
  if (task.advice) console.log('  车队建议 ·', task.advice.action, task.advice.message)
  return task
}

// The shipper alone knows the warehouse commitment and spending limit.
function reviseDock(task: BackhaulTask, dock: 'reserved' | 'guaranteed') {
  const { suggestion } = task.advice ?? {}
  const { driverAssist } = task.terms
  if (suggestion?.terms.dock === dock && suggestion.terms.driverAssist === driverAssist &&
      suggestion.offer.maxCents <= budget) {
    console.log('  货主核对月台和预算后，采纳建议并重新询价。')
    return client.send({ action: 'revise', ...suggestion.terms }, task)
  }
  const bidCents = budget - task.offer!.assistCents - (dock === 'reserved' ? 10000 : 7500)
  return client.send({ action: 'revise', dock, driverAssist, bidCents }, task)
}

async function review(task: BackhaulTask) {
  if (flags.has('--merchant') || prompt) {
    const tasks: BackhaulTask[] = await client.request('merchant', '/api/tasks')
    const stats = tasks.find(t => t.id === task.id)!.internal!
    console.log('  车队私有 · 底价', usd(stats.floorCents), '相对空返贡献', usd(stats.gainCents),
      '整趟收支差', usd(stats.balanceCents))
  }
  let ok = true
  if (answers) {
    process.stdout.write('车队负责人批准本版？输入 y 批准，其他输入拒绝 › ')
    const answer = await answers.next()
    ok = !answer.done && answer.value.trim() === 'y'
  }
  await client.review(task, ok ? 'approve' : 'reject')
  console.log('  车队' + (prompt ? '人工' : '模拟') + (ok ? '批准' : '拒绝') + ' V' + task.version)
  return ok
}

async function demo() {
  console.log('美国西海岸回程车 · 历史模拟 ·', data.referenceDate, '· 行情', data.reportDate)
  console.log('Merchant Agent ·', agent === 'mock' ? '本地模拟模型' : '纯规则')
  console.log('非油料成本参考 ·', costModel === 'atri' ? 'ATRI 全行业均值' : 'Marten 2026 上半年混合车队')
  console.log('货主私有 · 1,000 箱 Gala，预留 $1/箱，损耗', lost, '箱，最高总支出', usd(budget))
  let task = await quote(client.send({ action: 'start', dock: 'flexible', driverAssist: false }))
  task = await quote(reviseDock(task, 'reserved'))
  if (task.offer!.maxCents > budget) {
    await client.send({ action: 'cancel' }, task)
    console.log('预约方案仍超预算，货主退出，未预订。')
    return
  }
  if (!await review(task)) return
  const approved = task
  console.log('  仓库提出新增司机协助，货主继续协商。')
  task = await quote(client.send({ action: 'revise', ...approved.terms, driverAssist: true }, approved))
  console.log('  V2 批准不能沿用。货主保证月台，提议等候封顶 $75。')
  task = await quote(reviseDock(task, 'guaranteed'))
  if (task.offer!.maxCents > budget) {
    await client.send({ action: 'cancel' }, task)
    console.log('最终方案超预算，货主退出，未预订。')
    return
  }
  if (!await review(task)) return
  const done = await client.send({ action: 'confirm' }, task)
  console.log('货主确认 · 模拟预订', done.booking!.id, '· 任务', done.id, '· V' + done.booking!.version)
}
try { await demo() } finally {
  prompt?.close()
  await client.close()
}
